import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { AssetRepairEntity } from './entities/asset-repair.entity';
import { AssetEntity } from './entities/asset.entity';
import { UserEntity } from '../users/entities/user.entity';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { UpdateRepairDto } from './dto/repair.dto';
import {
  AssetStatus,
  AssetType,
  AuditAction,
  NotificationAlertType,
  RepairOutcome,
  UserRole,
} from '../../../packages/shared/src/enums';
import { ReportsService } from '../reports/reports.service';
import { buildRepairPrint } from './repair-print';
import { REPAIR_DEFAULT_TURNAROUND_DAYS } from '../../../packages/shared/src/constants';
import { resolveAssetTypeScope } from '../common/utils/asset-type-scope.util';

// SVC: Deliver & Support — maintenance and repair. One record per stay in
// `under_repair`; AssetsService.updateLifecycle opens and closes them, so a
// repair is recorded whichever screen moved the asset.

const MS_PER_DAY = 24 * 60 * 60 * 1_000;
const DECIDING_ROLES = new Set([
  UserRole.ASSET_CUSTODIAN,
  UserRole.IT_PERSONNEL,
  UserRole.PROPERTY_CUSTODIAN,
]);
// Roles that may requisition (CLAUDE.md §4) — only they can be offered a replacement.
const REQUISITION_ROLES = new Set([
  UserRole.ASSET_CUSTODIAN,
  UserRole.EMPLOYEE,
  UserRole.SUPERVISOR,
  UserRole.IT_PERSONNEL,
]);

function custodianRoleFor(assetType: AssetType): UserRole {
  return assetType === AssetType.ICT
    ? UserRole.IT_PERSONNEL
    : UserRole.PROPERTY_CUSTODIAN;
}

// One Asset Custodian role covers every asset type since the 2026-11-25 merge.
const CUSTODIAN_LABEL = 'Asset Custodian';

function fullName(u?: UserEntity | null): string {
  return u ? `${u.firstName} ${u.lastName}`.trim() : '';
}

/** YYYY-MM-DD of a Date in UTC (repair dates are calendar days). */
function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * When the repair is due: its expected completion date, or the default
 * turnaround from when it was opened.
 */
export function repairDueDate(
  r: Pick<AssetRepairEntity, 'expectedCompletionDate' | 'openedAt'>,
): string {
  if (r.expectedCompletionDate)
    return String(r.expectedCompletionDate).slice(0, 10);
  return isoDay(
    new Date(
      new Date(r.openedAt).getTime() +
        REPAIR_DEFAULT_TURNAROUND_DAYS * MS_PER_DAY,
    ),
  );
}

export interface RepairContext {
  /** Returns & Incidents request that sent it in. */
  assetRequestId?: string;
  /** What the holder reported. */
  problem?: string;
  /** Diagnosis / work recorded when the repair is closed. */
  findings?: string;
  actionTaken?: string;
}

@Injectable()
export class AssetRepairsService {
  constructor(
    @InjectRepository(AssetRepairEntity)
    private readonly repo: Repository<AssetRepairEntity>,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly usersService: UsersService,
    private readonly reportsService: ReportsService,
  ) {}

  // ── View ─────────────────────────────────────────────────────────────────
  toView(
    r: AssetRepairEntity,
    viewer?: UserEntity,
    people: Record<string, UserEntity | null> = {},
  ) {
    const due = repairDueDate(r);
    const open = !r.completedAt;
    const completedBy = r.completedById ? people[r.completedById] : null;
    return {
      id: r.id,
      assetRequestId: r.assetRequestId,
      openedAt: r.openedAt,
      reportedProblem: r.reportedProblem,
      serviceType: r.serviceType,
      serviceProvider: r.serviceProvider,
      expectedCompletionDate: r.expectedCompletionDate,
      dueDate: due,
      // What the due date would be with no expected date, so the screen can say
      // so without repeating the turnaround rule.
      defaultDueDate: repairDueDate({
        expectedCompletionDate: null,
        openedAt: r.openedAt,
      }),
      overdue: open && due < isoDay(new Date()),
      findings: r.findings,
      actionTaken: r.actionTaken,
      outcome: r.outcome,
      completedAt: r.completedAt,
      completedBy: completedBy
        ? {
            id: completedBy.id,
            name: fullName(completedBy),
            employeeId: completedBy.employeeId,
          }
        : null,
      // The full allowed profile (CLAUDE.md §8.4) — the custodian (and admin on
      // the fallback case) can already act on this repair, so previewing the
      // holder's details here is the same access, just richer than name + ID.
      holder: r.holder
        ? {
            id: r.holder.id,
            name: fullName(r.holder),
            employeeId: r.holder.employeeId,
            officeOrSection: r.holder.officeOrSection,
            division: r.holder.division,
            role: r.holder.role,
            email: r.holder.email,
          }
        : null,
      asset: r.asset
        ? {
            id: r.asset.id,
            itemDescription: r.asset.itemDescription,
            propertyNumber: r.asset.propertyNumber ?? null,
            serialNumber: r.asset.serialNumber ?? null,
            assetType: r.asset.assetType,
            assetClass: r.asset.assetClass,
            status: r.asset.status,
            condition: r.asset.condition,
            components: r.asset.components ?? null,
          }
        : null,
      custodianLabel: r.asset ? CUSTODIAN_LABEL : null,
      loaner: r.loaner
        ? {
            id: r.loaner.id,
            itemDescription: r.loaner.itemDescription,
            propertyNumber: r.loaner.propertyNumber ?? null,
            serialNumber: r.loaner.serialNumber ?? null,
            status: r.loaner.status,
            expectedReturnDate: r.loaner.expectedReturnDate ?? null,
            // Still out with the person it was lent to.
            withHolder:
              r.loaner.status === AssetStatus.ISSUED &&
              !!r.holderId &&
              r.loaner.custodianId === r.holderId,
          }
        : null,
      canAct: viewer ? this.canAct(r, viewer) : false,
    };
  }

  private async views(rows: AssetRepairEntity[], viewer?: UserEntity) {
    const ids = [
      ...new Set(
        rows.map((r) => r.completedById).filter((x): x is string => !!x),
      ),
    ];
    const users = await Promise.all(
      ids.map((id) => this.usersService.findOne(id).catch(() => null)),
    );
    const people = Object.fromEntries(ids.map((id, i) => [id, users[i]]));
    return rows.map((r) => this.toView(r, viewer, people));
  }

  private query() {
    return this.repo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.asset', 'asset')
      .leftJoinAndSelect('r.holder', 'holder')
      .leftJoinAndSelect('r.loaner', 'loaner');
  }

  async load(id: string): Promise<AssetRepairEntity> {
    const r = await this.query().where('r.id = :id', { id }).getOne();
    if (!r) throw new NotFoundException(`Repair "${id}" not found`);
    return r;
  }

  // ── Access ───────────────────────────────────────────────────────────────
  private assertCanRead(r: AssetRepairEntity, user: UserEntity) {
    const scope = resolveAssetTypeScope(user.role);
    if (scope && !scope.includes(r.asset.assetType)) {
      throw new ForbiddenException(
        'This repair is outside your asset-type scope.',
      );
    }
  }

  /**
   * Who may update / close a repair: the custodian role for the asset type,
   * never the holder themself (segregation of duties). A custodian's own item
   * falls back to the System Administrator, as in Returns & Incidents.
   */
  canAct(r: AssetRepairEntity, user: UserEntity): boolean {
    if (r.completedAt || !r.asset) return false;
    if (r.holderId === user.id) return false;
    if (user.role === UserRole.SYSTEM_ADMIN) {
      return (
        r.holder?.role === UserRole.ASSET_CUSTODIAN ||
        r.holder?.role === custodianRoleFor(r.asset.assetType)
      );
    }
    const scope = resolveAssetTypeScope(user.role);
    return (
      DECIDING_ROLES.has(user.role) && !!scope?.includes(r.asset.assetType)
    );
  }

  assertCanAct(r: AssetRepairEntity, user: UserEntity) {
    if (r.completedAt) {
      throw new BadRequestException('This repair is already closed.');
    }
    if (this.canAct(r, user)) return;
    throw new ForbiddenException(
      r.holderId === user.id
        ? 'Your own item is handled by another custodian or the System Administrator.'
        : `This repair is handled by the ${CUSTODIAN_LABEL}.`,
    );
  }

  // ── Paper copy of a repair ───────────────────────────────────────────────
  // CICC asked for a printout after every step. The item's holder may print it (they signed for the item and
  // are told it is under repair, but the repair queue itself is the custodians'); custodians, the System
  // Administrator and Management read within their scope, as for the queue. Nobody else.
  private assertCanPrint(r: AssetRepairEntity, user: UserEntity) {
    if (r.holderId === user.id) return;
    const readers = [
      UserRole.ASSET_CUSTODIAN,
      UserRole.IT_PERSONNEL,
      UserRole.PROPERTY_CUSTODIAN,
      UserRole.SYSTEM_ADMIN,
      UserRole.MANAGEMENT,
    ];
    if (!readers.includes(user.role)) {
      throw new ForbiddenException('You do not have access to this repair.');
    }
    this.assertCanRead(r, user);
  }

  async printRecord(id: string, user: UserEntity, ipAddress: string) {
    const r = await this.load(id);
    this.assertCanPrint(r, user);
    const lookup = async (userId: string | null) =>
      userId ? this.usersService.findOne(userId).catch(() => null) : null;
    const [openedBy, completedBy] = await Promise.all([
      lookup(r.openedById),
      lookup(r.completedById),
    ]);
    const record = buildRepairPrint({
      repair: r,
      asset: r.asset,
      holder: r.holder,
      loaner: r.loaner,
      openedBy,
      completedBy,
    });
    const { form, buffer } = await this.reportsService.createRecordPrint(
      record,
      {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        role: user.role,
      },
      ipAddress,
    );
    return { buffer, documentNumber: form.documentNumber, id: form.id };
  }

  async listPrints(id: string, user: UserEntity) {
    const r = await this.load(id);
    this.assertCanPrint(r, user);
    return this.reportsService.recordPrints('repair', r.id);
  }

  async printPdf(id: string, formId: string, user: UserEntity) {
    const r = await this.load(id);
    this.assertCanPrint(r, user);
    return this.reportsService.recordPrintPdf('repair', r.id, formId);
  }

  // ── Reads ────────────────────────────────────────────────────────────────
  async list(user: UserEntity, status?: string) {
    const qb = this.query().orderBy('r.openedAt', 'DESC').take(300);
    const scope = resolveAssetTypeScope(user.role);
    if (scope) qb.where('asset.assetType IN (:...scope)', { scope });
    if (status === 'open') qb.andWhere('r.completedAt IS NULL');
    if (status === 'closed') qb.andWhere('r.completedAt IS NOT NULL');
    return this.views(await qb.getMany(), user);
  }

  async findOneForUser(id: string, user: UserEntity) {
    const r = await this.load(id);
    this.assertCanRead(r, user);
    const [view] = await this.views([r], user);
    return view;
  }

  /** Repair history of one asset, newest first (asset detail page). */
  async listForAsset(assetId: string, user: UserEntity) {
    const rows = await this.query()
      .where('r.assetId = :assetId', { assetId })
      .orderBy('r.openedAt', 'DESC')
      .getMany();
    rows.forEach((r) => this.assertCanRead(r, user));
    return this.views(rows, user);
  }

  /** Open repairs for these assets, keyed by asset id (holder's view). */
  async openForAssets(
    assetIds: string[],
  ): Promise<Map<string, AssetRepairEntity>> {
    if (assetIds.length === 0) return new Map();
    const rows = await this.repo.find({
      where: { assetId: In(assetIds), completedAt: IsNull() },
    });
    return new Map(rows.map((r) => [r.assetId, r]));
  }

  /**
   * Repairs closed as "repaired" since `since`, keyed by asset id — the count
   * the repeat-repair replacement rule measures. Assets with none are absent.
   */
  async repairedCountsSince(
    assetIds: string[],
    since: Date,
  ): Promise<Map<string, number>> {
    if (assetIds.length === 0) return new Map();
    const rows: Array<{ assetId: string; count: string }> = await this.repo
      .createQueryBuilder('r')
      .select('r.assetId', 'assetId')
      .addSelect('COUNT(*)', 'count')
      .where('r.assetId IN (:...assetIds)', { assetIds })
      .andWhere('r.outcome = :outcome', { outcome: RepairOutcome.REPAIRED })
      .andWhere('r.completedAt >= :since', { since })
      .groupBy('r.assetId')
      .getRawMany();
    return new Map(rows.map((r) => [r.assetId, Number(r.count)]));
  }

  /** Every repair (open and closed) for the Repair History report. */
  history() {
    return this.query().orderBy('r.openedAt', 'DESC').getMany();
  }

  // ── Progress ─────────────────────────────────────────────────────────────
  async update(
    id: string,
    dto: UpdateRepairDto,
    user: UserEntity,
    ipAddress: string,
  ) {
    const r = await this.load(id);
    this.assertCanAct(r, user);

    const changes: Partial<AssetRepairEntity> = {};
    if (dto.serviceType !== undefined) changes.serviceType = dto.serviceType;
    if (dto.serviceProvider !== undefined)
      changes.serviceProvider = dto.serviceProvider.trim() || null;
    if (dto.findings !== undefined)
      changes.findings = dto.findings.trim() || null;
    if (dto.actionTaken !== undefined)
      changes.actionTaken = dto.actionTaken.trim() || null;
    if (dto.expectedCompletionDate !== undefined) {
      changes.expectedCompletionDate = dto.expectedCompletionDate
        ? dto.expectedCompletionDate.slice(0, 10)
        : null;
      // A new due date re-arms the overdue alert.
      changes.overdueNotifiedAt = null;
    }
    await this.repo.update(r.id, changes);

    await this.auditService.log({
      userId: user.id,
      userRole: user.role,
      action: AuditAction.REPAIR_UPDATED,
      affectedRecordId: r.id,
      affectedRecordType: 'asset_repair',
      ipAddress,
      metadata: { assetId: r.assetId, changes: Object.keys(changes) },
    });
    return this.findOneForUser(id, user);
  }

  /**
   * Record the loaner AssetsService.issueLoaner just issued, and tell the
   * holder what they have and when it is due back.
   */
  async attachLoaner(
    r: AssetRepairEntity,
    loaner: AssetEntity,
    returnBy: string,
    user: UserEntity,
    ipAddress: string,
  ) {
    await this.repo.update(r.id, { loanerAssetId: loaner.id });
    await this.auditService.log({
      userId: user.id,
      userRole: user.role,
      action: AuditAction.REPAIR_UPDATED,
      affectedRecordId: r.id,
      affectedRecordType: 'asset_repair',
      ipAddress,
      metadata: {
        assetId: r.assetId,
        loanerAssetId: loaner.id,
        loanerReturnBy: returnBy,
      },
    });
    if (r.holderId) {
      await this.notificationsService.notify(
        r.holderId,
        NotificationAlertType.REPAIR_UPDATE,
        'Loaner Issued',
        `While "${r.asset.itemDescription}" is being repaired, "${loaner.itemDescription}"` +
          `${loaner.propertyNumber ? ` (${loaner.propertyNumber})` : ''} is issued to you as a loaner. ` +
          `Collect it from the ${CUSTODIAN_LABEL} and return it by ${returnBy}, or when your item is back.`,
        r.id,
        'asset_repair',
      );
    }
  }

  // ── Lifecycle hooks (called by AssetsService.updateLifecycle) ────────────
  /** The asset just entered under_repair: start its repair record. */
  async open(
    asset: AssetEntity,
    holderId: string | null,
    openedById: string,
    ctx: RepairContext = {},
    manager?: EntityManager,
  ) {
    const repo = manager?.getRepository(AssetRepairEntity) ?? this.repo;
    const existing = await repo.findOne({
      where: { assetId: asset.id, completedAt: IsNull() },
    });
    if (existing) return existing;
    return repo.save(
      repo.create({
        assetId: asset.id,
        holderId,
        assetRequestId: ctx.assetRequestId ?? null,
        openedById,
        openedAt: new Date(),
        reportedProblem: ctx.problem?.trim() || null,
      }),
    );
  }

  /**
   * The asset just left under_repair: close its record with the outcome and
   * tell the holder it went in with what happened.
   */
  async close(
    asset: AssetEntity,
    target: AssetStatus,
    closedById: string,
    userRole: UserRole,
    ipAddress: string,
    ctx: RepairContext = {},
    manager?: EntityManager,
  ) {
    const repo = manager?.getRepository(AssetRepairEntity) ?? this.repo;
    const r = await repo.findOne({
      where: { assetId: asset.id, completedAt: IsNull() },
      relations: { loaner: true },
    });
    if (!r) return null;
    const loanerDueBy = await this.recallLoaner(r, manager);
    const outcome =
      target === AssetStatus.FLAGGED_FOR_DISPOSAL
        ? RepairOutcome.UNREPAIRABLE
        : RepairOutcome.REPAIRED;
    const changes: Partial<AssetRepairEntity> = {
      outcome,
      completedById: closedById,
      completedAt: new Date(),
      ...(ctx.findings?.trim() ? { findings: ctx.findings.trim() } : {}),
      ...(ctx.actionTaken?.trim()
        ? { actionTaken: ctx.actionTaken.trim() }
        : {}),
    };
    await repo.update(r.id, changes);
    Object.assign(r, changes);

    await this.auditService.log(
      {
        userId: closedById,
        userRole,
        action: AuditAction.REPAIR_COMPLETED,
        affectedRecordId: r.id,
        affectedRecordType: 'asset_repair',
        ipAddress,
        metadata: {
          assetId: asset.id,
          outcome,
          resultingStatus: target,
          ...(loanerDueBy
            ? { loanerAssetId: r.loanerAssetId, loanerDueBy }
            : {}),
        },
      },
      ...(manager ? [manager] : []),
    );
    await this.notifyHolder(r, asset, target, !!loanerDueBy, manager);
    return r;
  }

  /**
   * The repair is closing: a loaner still out with the holder is now due —
   * its expected return date moves up to today (re-arming the overdue-return
   * watcher) unless it was already earlier. Returns the due date, or null
   * when there is nothing to bring back.
   */
  private async recallLoaner(
    r: AssetRepairEntity,
    manager = this.repo.manager,
  ): Promise<string | null> {
    const loaner = r.loaner;
    if (
      !loaner ||
      !r.holderId ||
      loaner.status !== AssetStatus.ISSUED ||
      loaner.custodianId !== r.holderId
    ) {
      return null;
    }
    const today = isoDay(new Date());
    const current = loaner.expectedReturnDate
      ? String(loaner.expectedReturnDate).slice(0, 10)
      : null;
    if (!current || current > today) {
      await manager.update(AssetEntity, loaner.id, {
        expectedReturnDate: today,
        overdueNotifiedAt: null,
      });
      return today;
    }
    return current;
  }

  private async notifyHolder(
    r: AssetRepairEntity,
    asset: AssetEntity,
    target: AssetStatus,
    loanerDue = false,
    manager?: EntityManager,
  ) {
    if (!r.holderId) return;
    const label = CUSTODIAN_LABEL;
    const item = `"${asset.itemDescription}"`;
    let title = 'Repair Completed';
    let message: string;
    if (r.outcome === RepairOutcome.UNREPAIRABLE) {
      const holder = await this.usersService
        .findOne(r.holderId, ...(manager ? [manager] : []))
        .catch(() => null);
      title = 'Repair Not Possible';
      message =
        `${item} could not be repaired${r.findings ? ` (${r.findings})` : ''}. ` +
        'It has been flagged for disposal and stays on your accountability record until COA grants relief.' +
        (holder && REQUISITION_ROLES.has(holder.role)
          ? ' You can request a replacement from My Assigned Assets.'
          : '');
    } else if (target === AssetStatus.ISSUED) {
      message = `${item} has been repaired and is back under your custody. Collect it from the ${label}.`;
    } else {
      message = `${item} has been repaired and returned to stock — it is no longer assigned to you.`;
    }
    if (r.outcome === RepairOutcome.REPAIRED && r.actionTaken) {
      message += ` Work done: ${r.actionTaken}`;
    }
    if (loanerDue && r.loaner) {
      message += ` Please return the loaner "${r.loaner.itemDescription}" to the ${label}.`;
    }
    await this.notificationsService.notify(
      r.holderId,
      NotificationAlertType.REPAIR_UPDATE,
      title,
      message,
      r.id,
      'asset_repair',
      ...(manager ? [manager] : []),
    );
  }

  // ── Watcher ──────────────────────────────────────────────────────────────
  /**
   * SVC: Improve — alert the custodian role once per repair that is past its
   * due date (expected completion, or the default turnaround). A new expected
   * date re-arms it. Returns the number newly alerted.
   */
  async checkOverdue(): Promise<number> {
    const today = isoDay(new Date());
    const open = await this.query()
      .where('r.completedAt IS NULL')
      .andWhere('r.overdueNotifiedAt IS NULL')
      .getMany();
    const overdue = open.filter((r) => r.asset && repairDueDate(r) < today);
    if (overdue.length === 0) return 0;

    const byRole = new Map<UserRole, UserEntity[]>();
    for (const role of [UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN]) {
      byRole.set(role, await this.usersService.findByRole(role));
    }
    await Promise.all(
      overdue.map(async (r) => {
        const custodians = (
          byRole.get(custodianRoleFor(r.asset.assetType)) ?? []
        ).filter((u) => u.id !== r.holderId);
        await Promise.all(
          custodians.map((u) =>
            this.notificationsService.notify(
              u.id,
              NotificationAlertType.REPAIR_OVERDUE,
              'Repair Overdue',
              `"${r.asset.itemDescription}" (${r.asset.propertyNumber ?? 'no property number'}) was due back from repair on ${repairDueDate(r)}` +
                (r.serviceProvider ? ` (${r.serviceProvider})` : '') +
                '. Update its expected completion date or record the outcome.',
              r.id,
              'asset_repair',
            ),
          ),
        );
        await this.repo.update(r.id, { overdueNotifiedAt: new Date() });
      }),
    );
    return overdue.length;
  }
}
