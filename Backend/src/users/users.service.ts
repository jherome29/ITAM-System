import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { UserEntity } from './entities/user.entity';
import {
  CreateUserDto,
  UpdateUserDto,
  AssignRoleDto,
  ResetPasswordDto,
  AvailabilityDto,
} from './dto/user.dto';
import { AuditService } from '../audit/audit.service';
import { AuditAction, UserRole } from '../../../packages/shared/src/enums';
import { BCRYPT_ROUNDS } from '../../../packages/shared/src/constants';

// SVC: Plan — user account management (System Admin only)

/** The minimal view of a person that other lists may show (who holds an asset). */
export interface HolderSummary {
  id: string;
  name: string;
  employeeId: string;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly auditService: AuditService,
  ) {}

  async findAll(page = 1, limit = 50, search?: string, role?: string) {
    const qb = this.userRepo
      .createQueryBuilder('u')
      .orderBy('u.lastName', 'ASC')
      .addOrderBy('u.firstName', 'ASC')
      .skip((page - 1) * limit)
      .take(limit);

    if (search) {
      const q = `%${search}%`;
      qb.where(
        '(LOWER(u.firstName) LIKE LOWER(:q) OR LOWER(u.lastName) LIKE LOWER(:q) OR LOWER(u.email) LIKE LOWER(:q) OR LOWER(u.employeeId) LIKE LOWER(:q))',
        { q },
      );
    }

    // Server-side role filter — callers that only want one role (e.g. the
    // alternate-approver picker fetching supervisors) must not paginate past
    // CICC's ~362 personnel to find them.
    if (role === UserRole.ASSET_CUSTODIAN) {
      qb.andWhere('u.role IN (:...roles)', {
        roles: [
          UserRole.ASSET_CUSTODIAN,
          UserRole.IT_PERSONNEL,
          UserRole.PROPERTY_CUSTODIAN,
        ],
      });
    } else if (role) {
      qb.andWhere('u.role = :role', { role });
    }

    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }

  async findOne(id: string, manager?: EntityManager): Promise<UserEntity> {
    const repo = manager?.getRepository(UserEntity) ?? this.userRepo;
    const user = await repo.findOne({ where: { id } });
    if (!user) throw new NotFoundException(`User "${id}" not found`);
    return user;
  }

  async findByEmployeeId(employeeId: string): Promise<UserEntity | null> {
    return this.userRepo.findOne({ where: { employeeId } });
  }

  async findByRole(
    role: UserRole,
    manager?: EntityManager,
  ): Promise<UserEntity[]> {
    const repo = manager?.getRepository(UserEntity) ?? this.userRepo;
    return repo.find({
      where:
        role === UserRole.IT_PERSONNEL || role === UserRole.PROPERTY_CUSTODIAN
          ? [
              { role: UserRole.ASSET_CUSTODIAN, isActive: true },
              { role, isActive: true },
            ]
          : { role, isActive: true },
      order: { lastName: 'ASC' },
    });
  }

  /**
   * Name + employee ID for a set of users, one query. Used to show who holds an
   * asset in the custodians' lists — deliberately nothing else about the person
   * (CLAUDE.md §8.4 data minimisation). Each person is looked up once however
   * many assets they hold.
   */
  async findHolderSummaries(ids: string[]): Promise<HolderSummary[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const users = await this.userRepo.find({
      where: { id: In(unique) },
      select: { id: true, firstName: true, lastName: true, employeeId: true },
    });
    return users.map((u) => ({
      id: u.id,
      name: `${u.firstName} ${u.lastName}`.trim(),
      employeeId: u.employeeId,
    }));
  }

  /**
   * "Currently unavailable" — the flag is on AND (there is no end date, or the
   * end date is still in the future). Read-time computation: nothing clears the
   * flag automatically. Used by requisition routing (create + SLA watcher).
   */
  isUnavailable(user: UserEntity): boolean {
    if (!user.unavailable) return false;
    if (user.unavailableUntil === null || user.unavailableUntil === undefined) {
      return true;
    }
    return user.unavailableUntil.getTime() > Date.now();
  }

  /**
   * Resolve the Supervisor accountable for a requester's section, per
   * CLAUDE.md §6 ("Supervisor — reviews and approves/rejects requests from
   * their section"). Requesters never nominate their own approver — the org
   * chart determines it. Prefers an exact officeOrSection match; falls back
   * to any active Supervisor in the same division if no section match exists.
   */
  /**
   * The approving supervisor for a section (falling back to the division).
   * `excludeUserId` skips one user — the requester — so a supervisor's own
   * requisition is never routed back to them (segregation of duties).
   */
  async findSupervisorForSection(
    officeOrSection: string,
    division: string,
    excludeUserId?: string,
  ): Promise<UserEntity | null> {
    const notRequester = excludeUserId ? { id: Not(excludeUserId) } : {};
    const bySection = await this.userRepo.findOne({
      where: {
        role: UserRole.SUPERVISOR,
        officeOrSection,
        isActive: true,
        ...notRequester,
      },
    });
    if (bySection) return bySection;

    return this.userRepo.findOne({
      where: {
        role: UserRole.SUPERVISOR,
        division,
        isActive: true,
        ...notRequester,
      },
    });
  }

  async create(
    dto: CreateUserDto,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<UserEntity> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const user = this.userRepo.create({
      employeeId: dto.employeeId,
      firstName: dto.firstName,
      lastName: dto.lastName,
      email: dto.email,
      passwordHash,
      role: dto.role,
      division: dto.division,
      officeOrSection: dto.officeOrSection,
    });
    const saved = await this.userRepo.save(user);

    // Every account creation must generate an audit log entry (CLAUDE.md section 8.3)
    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_CREATED,
      affectedRecordId: saved.id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: {
        employeeId: saved.employeeId,
        role: saved.role,
      },
    });

    return saved;
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<UserEntity> {
    const target = await this.findOne(id);

    const touchesApproval =
      dto.alternateApproverId !== undefined ||
      dto.unavailable !== undefined ||
      dto.unavailableUntil !== undefined;

    if (touchesApproval && target.role !== UserRole.SUPERVISOR) {
      throw new BadRequestException(
        'Alternate approver and availability apply only to supervisors.',
      );
    }

    if (dto.alternateApproverId != null) {
      if (dto.alternateApproverId === id) {
        throw new BadRequestException(
          'A supervisor cannot be their own alternate.',
        );
      }
      const alt = await this.userRepo.findOne({
        where: { id: dto.alternateApproverId },
      });
      if (!alt || !alt.isActive || alt.role !== UserRole.SUPERVISOR) {
        throw new BadRequestException(
          'Alternate approver must be an active supervisor.',
        );
      }
    }

    // Build the write set field-by-field — never spread the whole DTO.
    // `@IsOptional()` lets `null` past validation for `unavailable`, and a
    // spread would carry that `null` into the NOT NULL column (Postgres 500).
    // Copying only present-and-valid keys turns that into a clean 400.
    const patch: Record<string, unknown> = {};
    for (const k of [
      'firstName',
      'lastName',
      'email',
      'division',
      'officeOrSection',
      'alternateApproverId',
    ] as const) {
      if (dto[k] !== undefined) patch[k] = dto[k];
    }
    if (dto.unavailable !== undefined) {
      if (typeof dto.unavailable !== 'boolean') {
        throw new BadRequestException('unavailable must be true or false');
      }
      patch.unavailable = dto.unavailable;
    }
    if (dto.unavailableUntil !== undefined) {
      patch.unavailableUntil =
        dto.unavailableUntil === null ? null : new Date(dto.unavailableUntil);
    }
    await this.userRepo.update(id, patch);

    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { updatedFields: Object.keys(dto) },
    });

    return this.findOne(id);
  }

  /**
   * Supervisor self-service availability toggle. Writes ONLY the availability
   * fields, ONLY on the caller's own row — it cannot reach alternateApproverId
   * or any other user. Audited as USER_UPDATED with a self marker.
   */
  async setOwnAvailability(
    userId: string,
    dto: AvailabilityDto,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<UserEntity> {
    await this.findOne(userId);

    await this.userRepo.update(userId, {
      unavailable: dto.unavailable,
      unavailableUntil:
        dto.unavailableUntil == null ? null : new Date(dto.unavailableUntil),
    });

    await this.auditService.log({
      userId,
      userRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: userId,
      affectedRecordType: 'user',
      ipAddress,
      metadata: {
        self: true,
        unavailable: dto.unavailable,
        unavailableUntil: dto.unavailableUntil ?? null,
      },
    });

    return this.findOne(userId);
  }

  async assignRole(
    id: string,
    dto: AssignRoleDto,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<UserEntity> {
    const user = await this.findOne(id);
    const previousRole = user.role;
    await this.userRepo.update(id, { role: dto.role });

    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.ROLE_ASSIGNED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { previousRole, newRole: dto.role },
    });

    return this.findOne(id);
  }

  async resetPassword(
    id: string,
    dto: ResetPasswordDto,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<{ message: string }> {
    const user = await this.findOne(id);
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.userRepo.update(id, {
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      tokenVersion: user.tokenVersion + 1,
    });

    // NOTE: No dedicated AuditAction exists for password resets — reusing
    // USER_UPDATED with a metadata marker. Flagged for the team: consider
    // adding a PASSWORD_RESET value to AuditAction (packages/shared).
    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { action: 'password_reset' },
    });

    return { message: 'Password reset successfully' };
  }

  async unlock(
    id: string,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<{ message: string }> {
    const user = await this.findOne(id);
    await this.userRepo.update(id, {
      failedLoginAttempts: 0,
      lockedUntil: null,
    });

    // NOTE: No dedicated AuditAction exists for account unlocks — reusing
    // USER_UPDATED with a metadata marker. Flagged for the team: consider
    // adding an ACCOUNT_UNLOCKED value to AuditAction (packages/shared).
    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { action: 'account_unlocked' },
    });

    return { message: `Account ${user.employeeId} unlocked` };
  }

  /**
   * Force sign-out: invalidate every JWT ever issued for this account without
   * touching the password, lock state, or active flag. Incrementing
   * tokenVersion makes JwtStrategy.validate() reject the stale value on the
   * user's next request (SECURITY.md §4.3). The recoverable middle ground
   * between "reset their password" and "deactivate the account" when a session
   * may be compromised or a device was lost.
   * SVC: Plan — account/session lifecycle management
   */
  async revokeSessions(
    id: string,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<{ message: string }> {
    const user = await this.findOne(id);
    await this.userRepo.update(id, { tokenVersion: user.tokenVersion + 1 });

    // NOTE: reuses USER_UPDATED with a metadata marker, matching
    // unlock()/activate()/resetPassword() — audit_logs.action is a native
    // Postgres enum, so a dedicated value would need a migration. Flagged for
    // the team alongside the others.
    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { action: 'sessions_revoked', employeeId: user.employeeId },
    });

    return { message: `All sessions revoked for ${user.employeeId}` };
  }

  /**
   * Deactivate — NEVER delete.
   * Deletion would break the audit trail referencing this user.
   * SVC: Plan — account lifecycle management
   */
  async deactivate(
    id: string,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<{ message: string }> {
    const user = await this.findOne(id);
    if (!user.isActive) {
      throw new NotFoundException(`User "${id}" is already inactive`);
    }
    await this.userRepo.update(id, { isActive: false });

    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_DEACTIVATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { employeeId: user.employeeId },
    });

    return {
      message: `User ${user.employeeId} (${user.firstName} ${user.lastName}) deactivated`,
    };
  }

  /**
   * Reactivate a deactivated account. The counterpart to deactivate() — without
   * it, an admin-deactivated account can only be restored by a direct DB write.
   * Also clears any login lockout so the account is immediately usable again.
   * SVC: Plan — account lifecycle management
   */
  async activate(
    id: string,
    performedById: string,
    performedByRole: UserRole,
    ipAddress: string,
  ): Promise<{ message: string }> {
    const user = await this.findOne(id);
    if (user.isActive) {
      throw new BadRequestException(`User "${id}" is already active`);
    }
    await this.userRepo.update(id, {
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
    });

    // NOTE: No dedicated AuditAction for reactivation — reusing USER_UPDATED with
    // a metadata marker, matching resetPassword()/unlock(). Flagged for the team:
    // consider adding a USER_REACTIVATED value to AuditAction (packages/shared).
    await this.auditService.log({
      userId: performedById,
      userRole: performedByRole,
      action: AuditAction.USER_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'user',
      ipAddress,
      metadata: { action: 'account_reactivated', employeeId: user.employeeId },
    });

    return {
      message: `User ${user.employeeId} (${user.firstName} ${user.lastName}) reactivated`,
    };
  }
}
