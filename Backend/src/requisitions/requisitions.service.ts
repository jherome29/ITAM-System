import {
  Injectable,
  Inject,
  forwardRef,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { RequisitionEntity } from './entities/requisition.entity';
import { RequisitionItemEntity } from './entities/requisition-item.entity';
import { RequisitionApprovalEntity } from './entities/requisition-approval.entity';
import { AssetEntity } from '../assets/entities/asset.entity';
import { UserEntity } from '../users/entities/user.entity';
import {
  AssetsService,
  OPEN_REQUISITION_STATUSES,
} from '../assets/assets.service';
import { ReplacementBasis } from '../assets/replacement-eligibility';
import { ReportsService } from '../reports/reports.service';
import { buildRequisitionPrint } from './requisition-print';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { CreateRequisitionDto } from './dto/create-requisition.dto';
import {
  ApproveRequisitionDto,
  RejectRequisitionDto,
  FulfillRequisitionDto,
  FulfilledItemDto,
} from './dto/approval.dto';
import {
  RequisitionStatus,
  RequisitionType,
  AuditAction,
  UserRole,
  NotificationAlertType,
  AssetClass,
  AssetCondition,
  AssetStatus,
  AssetType,
  OfficialFormType,
} from '../../../packages/shared/src/enums';
import { matchesRequisitionCatalogueItem } from '../../../packages/shared/src/catalogue-match';
import { resolveAssetTypeScope } from '../common/utils/asset-type-scope.util';
import { SystemConfigService } from '../system-config/system-config.service';
import { seesStock } from './stock-visibility';

// SVC: Engage & Design and Transition — multi-level approval workflow
// Approval routing (CLAUDE.md section 6, Module 2):
//   Submit → pending_supervisor
//   Supervisor approves → pending_fulfillment + notify IT Personnel
//   Asset unavailable → on_hold + notify IT Personnel
//   IT fulfills → fulfilled + update asset to 'issued'
//   SLA: >24h pending → SLA breach notification

/** How each fulfilling role is named in requester-facing notifications. */
const FULFILLER_LABEL: Partial<Record<UserRole, string>> = {
  [UserRole.ASSET_CUSTODIAN]: 'Asset Custodian',
  [UserRole.IT_PERSONNEL]: 'Asset Custodian',
  [UserRole.PROPERTY_CUSTODIAN]: 'Asset Custodian',
};

/** Who submitted a requisition — the full allowed profile (CLAUDE.md §8.4),
 *  so an approver or custodian can preview the requester's details. Never
 *  credential hashes. */
export interface RequesterSummary {
  id: string;
  name: string;
  employeeId: string;
  officeOrSection: string;
  division: string;
  role: string;
  email: string;
}

/** Item names compare ignoring case and stray spacing ("  usb DRIVES " = "USB drives"). */
function normalizeItemName(name: string | null | undefined): string {
  return (name ?? '').trim().replaceAll(/\s+/g, ' ').toLowerCase();
}

function toRequesterSummary(user?: UserEntity | null): RequesterSummary | null {
  if (!user) return null;
  return {
    id: user.id,
    name: `${user.firstName} ${user.lastName}`.trim(),
    employeeId: user.employeeId,
    officeOrSection: user.officeOrSection,
    division: user.division,
    role: user.role,
    email: user.email,
  };
}

/** The assigned approving officer, as shown to the requester. */
export interface ApproverSummary {
  id: string;
  name: string;
  employeeId: string;
}

function toApproverSummary(user?: UserEntity | null): ApproverSummary | null {
  if (!user) return null;
  return {
    id: user.id,
    name: `${user.firstName} ${user.lastName}`.trim(),
    employeeId: user.employeeId,
  };
}

/** The asset a replacement requisition replaces — enough for the approver to
 *  judge the request and the custodian to know what to collect. */
export interface ReplacedAssetSummary {
  id: string;
  itemDescription: string;
  propertyNumber: string | null;
  serialNumber: string | null;
  assetType: AssetType;
  assetClass: AssetClass;
  condition: string;
  status: string;
  acquisitionDate: Date | null;
  components: string | null;
}

function toReplacedAssetSummary(
  asset?: AssetEntity | null,
): ReplacedAssetSummary | null {
  if (!asset) return null;
  return {
    id: asset.id,
    itemDescription: asset.itemDescription,
    propertyNumber: asset.propertyNumber ?? null,
    serialNumber: asset.serialNumber ?? null,
    assetType: asset.assetType,
    assetClass: asset.assetClass,
    condition: asset.condition,
    status: asset.status,
    acquisitionDate: asset.acquisitionDate ?? null,
    components: asset.components ?? null,
  };
}

/** Swap the joined entities for minimal summaries before they leave the service. */
function withRequester<T extends RequisitionEntity>(
  req: T,
  requester: UserEntity | null | undefined = req.requestedBy,
  approver: UserEntity | null | undefined = req.supervisor,
  replaced: AssetEntity | null | undefined = req.replacedAsset,
): Omit<T, 'requestedBy' | 'supervisor' | 'replacedAsset'> & {
  requester: RequesterSummary | null;
  approver: ApproverSummary | null;
  replacedAsset: ReplacedAssetSummary | null;
} {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { requestedBy, supervisor, replacedAsset, ...rest } = req;
  return {
    ...rest,
    requester: toRequesterSummary(requester),
    approver: toApproverSummary(approver),
    replacedAsset: toReplacedAssetSummary(replaced),
  };
}

/**
 * Whether a requisition is the custodian's own: filed by the custodian who would
 * be the one to fulfil it (the IT Asset Custodian asking for ICT items, the
 * Property Custodian asking for Fixed assets or Supplies). Segregation of duties
 * bars them from fulfilling it, as it does for their own returns and incidents,
 * so another custodian of that type - or, failing one, the System Administrator -
 * handles it. A request for the other custodian's kind of item is not "own": that
 * custodian fulfils it as usual.
 */
export function isCustodianOwnRequisition(
  requesterRole: UserRole,
  items: Array<{ assetType: AssetType }>,
): boolean {
  if (
    requesterRole !== UserRole.ASSET_CUSTODIAN &&
    requesterRole !== UserRole.IT_PERSONNEL &&
    requesterRole !== UserRole.PROPERTY_CUSTODIAN
  ) {
    return false;
  }
  const scope = resolveAssetTypeScope(requesterRole) ?? [];
  return items.length > 0 && items.every((i) => scope.includes(i.assetType));
}

@Injectable()
export class RequisitionsService {
  private readonly logger = new Logger(RequisitionsService.name);

  constructor(
    @InjectRepository(RequisitionEntity)
    private readonly reqRepo: Repository<RequisitionEntity>,
    @InjectRepository(RequisitionItemEntity)
    private readonly itemRepo: Repository<RequisitionItemEntity>,
    @InjectRepository(RequisitionApprovalEntity)
    private readonly approvalRepo: Repository<RequisitionApprovalEntity>,
    @Inject(forwardRef(() => AssetsService))
    private readonly assetsService: AssetsService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly usersService: UsersService,
    private readonly systemConfig: SystemConfigService,
    private readonly reportsService: ReportsService,
  ) {}

  // ── Role-filtered list ─────────────────────────────────────────────────────
  // employees → own; supervisors → pending_supervisor; IT → pending_fulfillment; admin/mgmt → all
  // Optional `statusFilter` narrows within the role-allowed set.
  async findAll(
    requestingUserId: string,
    requestingRole: UserRole,
    page = 1,
    limit = 20,
    statusFilter?: string,
    includeRequester = false,
  ) {
    const qb = this.reqRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.items', 'items')
      .leftJoinAndSelect('r.requestedBy', 'requestedBy')
      .leftJoinAndSelect('r.supervisor', 'supervisor')
      .leftJoinAndSelect('r.replacedAsset', 'replacedAsset')
      .orderBy('r.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    switch (requestingRole) {
      case UserRole.EMPLOYEE:
        qb.where('r.requestedById = :id', { id: requestingUserId });
        break;
      case UserRole.SUPERVISOR:
        qb.where('r.supervisorId = :id AND r.status = :status', {
          id: requestingUserId,
          status: RequisitionStatus.PENDING_SUPERVISOR,
        });
        break;
      case UserRole.ASSET_CUSTODIAN:
        qb.where('r.status IN (:...statuses)', {
          statuses: [
            RequisitionStatus.PENDING_FULFILLMENT,
            RequisitionStatus.ON_HOLD,
          ],
        }).andWhere('r.requestedById != :me', { me: requestingUserId });
        break;
      case UserRole.IT_PERSONNEL:
        qb.where('r.status IN (:...statuses)', {
          statuses: [
            RequisitionStatus.PENDING_FULFILLMENT,
            RequisitionStatus.ON_HOLD,
          ],
        })
          .andWhere(
            // Filtering the joined `items` alias directly would constrain what
            // leftJoinAndSelect('r.items', 'items') hydrates (silently hiding
            // non-matching sibling items) and would skew skip/take pagination,
            // since a multi-item requisition yields multiple raw rows before
            // TypeORM re-collapses them. An EXISTS subquery instead filters
            // which requisitions (the `r` side) match, leaving `items` hydration
            // and pagination untouched — same shape as the `r.status` filter above.
            'EXISTS (SELECT 1 FROM requisition_items ri WHERE ri.requisition_id = r.id AND ri.asset_type = :itScope)',
            { itScope: AssetType.ICT },
          )
          // What they filed themselves is not theirs to fulfil (see
          // isCustodianOwnRequisition); they follow it under My Requisitions.
          .andWhere('r.requestedById != :me', { me: requestingUserId });
        break;
      case UserRole.PROPERTY_CUSTODIAN:
        qb.where('r.status IN (:...statuses)', {
          statuses: [
            RequisitionStatus.PENDING_FULFILLMENT,
            RequisitionStatus.ON_HOLD,
          ],
        })
          .andWhere(
            'EXISTS (SELECT 1 FROM requisition_items ri WHERE ri.requisition_id = r.id AND ri.asset_type IN (:...pcScope))',
            { pcScope: resolveAssetTypeScope(UserRole.PROPERTY_CUSTODIAN) },
          )
          .andWhere('r.requestedById != :me', { me: requestingUserId });
        break;
      // SYSTEM_ADMIN and MANAGEMENT see all
    }

    if (statusFilter) {
      qb.andWhere('r.status = :sf', { sf: statusFilter.toLowerCase() });
    }
    if (includeRequester) qb.addOrderBy('r.id', 'DESC');

    const [rows, total] = await qb.getManyAndCount();
    const data = rows.map((r) => withRequester(r));
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ── My requisitions (any authenticated role) ───────────────────────────────
  async findMine(userId: string, page = 1, limit = 20) {
    const [rows, total] = await this.reqRepo.findAndCount({
      where: { requestedById: userId },
      relations: {
        items: true,
        requestedBy: true,
        supervisor: true,
        replacedAsset: true,
      },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((r) => withRequester(r));
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ── What only the System Administrator can fulfil ──────────────────────────
  /**
   * Open requisitions (awaiting fulfilment, or on hold) filed by the custodian
   * who would fulfil them. They are kept out of that custodian's own queue, and
   * there may be no second custodian of the type, so the System Administrator
   * is the fallback - for exactly these.
   * SVC: Design & Transition - controlled asset movement authorization.
   */
  async fulfilmentFallback() {
    const rows = await this.reqRepo.find({
      where: {
        status: In([
          RequisitionStatus.PENDING_FULFILLMENT,
          RequisitionStatus.ON_HOLD,
        ]),
      },
      relations: {
        items: true,
        requestedBy: true,
        supervisor: true,
        replacedAsset: true,
      },
      order: { createdAt: 'ASC' },
      take: 200,
    });
    const data = rows
      .filter(
        (r) =>
          r.requestedBy &&
          isCustodianOwnRequisition(r.requestedBy.role, r.items),
      )
      .map((r) => withRequester(r));
    return { data, total: data.length };
  }

  // ── Decisions I made as an approver ────────────────────────────────────────
  // findAll() gives a supervisor only the PENDING queue, so a requisition left
  // every list they could read the moment they decided it. This is their
  // history. supervisorId is whoever the request was routed to (the alternate
  // approver when the primary was away), so it is the person who decided it.
  async findDecidedBy(approverId: string, page = 1, limit = 20) {
    const [rows, total] = await this.reqRepo.findAndCount({
      where: { supervisorId: approverId, supervisorDecidedAt: Not(IsNull()) },
      relations: {
        items: true,
        requestedBy: true,
        supervisor: true,
        replacedAsset: true,
      },
      order: { supervisorDecidedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((r) => withRequester(r));
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ── Replacement review (the custodians' watch list) ───────────────────────
  /**
   * Replacement requisitions (newest 200) with the criterion they were
   * justified on at submission — read from the immutable audit entry, since
   * the old unit's state changes once it is collected — plus held assets that
   * already qualify but have no open request. Scoped by the caller's asset types.
   * SVC: Design & Transition — replacement validation (CLAUDE.md §17).
   */
  async replacementReview(role: UserRole) {
    const scope = resolveAssetTypeScope(role);
    const qb = this.reqRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.items', 'items')
      .leftJoinAndSelect('r.requestedBy', 'requestedBy')
      .leftJoinAndSelect('r.supervisor', 'supervisor')
      .innerJoinAndSelect('r.replacedAsset', 'replacedAsset')
      .orderBy('r.createdAt', 'DESC')
      .take(200);
    if (scope && scope.length > 0) {
      qb.where('replacedAsset.assetType IN (:...scope)', { scope });
    }
    const rows = await qb.getMany();

    const [submissions, repairCounts, candidates] = await Promise.all([
      this.auditService.findByRecordsAndAction(
        rows.map((r) => r.id),
        AuditAction.REQUISITION_SUBMITTED,
      ),
      this.assetsService.recentRepairCounts(
        rows.map((r) => r.replacedAssetId!),
      ),
      this.assetsService.replacementCandidates(scope),
    ]);
    const basisById = new Map(
      submissions.map((a) => [
        a.affectedRecordId,
        (a.metadata?.replacementBasis as ReplacementBasis | undefined) ?? null,
      ]),
    );

    return {
      requests: rows.map((r) => ({
        ...withRequester(r),
        replacementBasis: basisById.get(r.id) ?? null,
        repairsInWindow: repairCounts.get(r.replacedAssetId!) ?? 0,
      })),
      candidates,
    };
  }

  // ── Detail for display — findOne() plus the requester summary ─────────────
  // Kept separate from findOne(), which approve/reject/fulfill load and then
  // save: the view shape (requester, no requestedBy) must never be persisted.
  async findOneForView(
    id: string,
    requestingUserId: string,
    requestingRole: UserRole,
  ) {
    const req = await this.findOne(id, requestingUserId, requestingRole);
    const lookup = (userId: string | null) =>
      userId ? this.usersService.findOne(userId).catch(() => null) : null;
    const [requester, approver, replaced, forms] = await Promise.all([
      lookup(req.requestedById),
      lookup(req.supervisorId),
      req.replacedAssetId
        ? this.assetsService.findOne(req.replacedAssetId).catch(() => null)
        : null,
      this.reportsService.formsForRequisition(req.id),
    ]);
    return {
      ...withRequester(req, requester, approver, replaced),
      // COA documents generated for this request (e.g. the receipt for the
      // unit surrendered on a replacement) — the requester's proof.
      documents: forms.map((f) => ({
        id: f.id,
        formType: f.formType,
        generatedAt: f.generatedAt,
      })),
    };
  }

  /**
   * A document generated for this requisition. Same read access as the
   * requisition itself (findOne's IDOR + scope guards), so the requester can
   * download their own receipt.
   */
  async getDocument(
    id: string,
    formId: string,
    requestingUserId: string,
    requestingRole: UserRole,
  ) {
    const req = await this.findOne(id, requestingUserId, requestingRole);
    const pdf = await this.reportsService.requisitionFormPdf(req.id, formId);
    return { ...pdf, requestNumber: req.requestNumber };
  }

  // ── Paper copy of a requisition ─────────────────────────────────────────────
  // CICC asked for a printout after every step, as proof beyond the digital record. Same read access as
  // the requisition itself (findOne's IDOR and scope guards): whoever can see it can print it.
  async printRecord(
    id: string,
    requestingUserId: string,
    requestingRole: UserRole,
    ipAddress: string,
  ) {
    const req = await this.findOne(id, requestingUserId, requestingRole);
    const lookup = (userId: string | null) =>
      userId ? this.usersService.findOne(userId).catch(() => null) : null;
    const [requester, approver, fulfiller, replaced, printer, holdEntries] =
      await Promise.all([
        lookup(req.requestedById),
        lookup(req.supervisorId),
        lookup(req.itPersonnelId),
        req.replacedAssetId
          ? this.assetsService.findOne(req.replacedAssetId).catch(() => null)
          : null,
        lookup(requestingUserId),
        this.auditService.findByRecordsAndAction(
          [req.id],
          AuditAction.REQUISITION_ON_HOLD,
        ),
      ]);
    const holders = await Promise.all(
      holdEntries.map(async (e) => lookup(e.userId)),
    );
    const record = buildRequisitionPrint({
      requisition: req,
      requester,
      approver,
      fulfiller,
      holds: holdEntries.map((e, i) => ({
        at: e.timestamp,
        by: holders[i]
          ? `${holders[i]?.firstName} ${holders[i]?.lastName}`.trim()
          : 'Custodian',
      })),
      replacedAsset: replaced,
    });
    const { form, buffer } = await this.reportsService.createRecordPrint(
      record,
      {
        id: requestingUserId,
        name: printer
          ? `${printer.firstName} ${printer.lastName}`.trim()
          : 'Unknown',
        role: requestingRole,
      },
      ipAddress,
    );
    return { buffer, documentNumber: form.documentNumber, id: form.id };
  }

  /** The prints made of this requisition so far. Same read access as the requisition. */
  async listPrints(
    id: string,
    requestingUserId: string,
    requestingRole: UserRole,
  ) {
    const req = await this.findOne(id, requestingUserId, requestingRole);
    return this.reportsService.recordPrints('requisition', req.id);
  }

  // ── Requisition stats — dashboard counts in flat shape matching frontend ────
  // SVC: Improve — personal requisition status overview
  async getStats(
    userId: string,
    userRole: UserRole,
  ): Promise<{
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    fulfilled: number;
    onHold: number;
  }> {
    // For employees/supervisors: count their own requisitions by status
    // For IT/Admin/Mgmt: count all requisitions by status
    const qb = this.reqRepo
      .createQueryBuilder('r')
      .select('r.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('r.status');

    if (userRole === UserRole.EMPLOYEE || userRole === UserRole.SUPERVISOR) {
      qb.where('r.requestedById = :userId', { userId });
    }

    // Scope to the caller's asset-type custody, mirroring findAll()'s
    // EXISTS-subquery pattern (same join shape used there for
    // IT_PERSONNEL/PROPERTY_CUSTODIAN). SYSTEM_ADMIN and
    // MANAGEMENT get undefined back from resolveAssetTypeScope and stay
    // unscoped, matching findAll()'s "see all" behavior for those roles.
    const assetTypeScope = resolveAssetTypeScope(userRole);
    if (assetTypeScope && assetTypeScope.length > 0) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM requisition_items ri WHERE ri.requisition_id = r.id AND ri.asset_type IN (:...statsScope))',
        { statsScope: assetTypeScope },
      );
    }

    const rows = await qb.getRawMany<{ status: string; count: string }>();

    const byStatus: Record<string, number> = {};
    rows.forEach((r) => {
      byStatus[r.status] = Number.parseInt(r.count, 10);
    });

    const total = Object.values(byStatus).reduce((s, c) => s + c, 0);

    return {
      total,
      pending:
        (byStatus[RequisitionStatus.PENDING_SUPERVISOR] ?? 0) +
        (byStatus[RequisitionStatus.PENDING_FULFILLMENT] ?? 0),
      approved: byStatus[RequisitionStatus.PENDING_FULFILLMENT] ?? 0,
      rejected: byStatus[RequisitionStatus.REJECTED] ?? 0,
      fulfilled: byStatus[RequisitionStatus.FULFILLED] ?? 0,
      onHold: byStatus[RequisitionStatus.ON_HOLD] ?? 0,
    };
  }

  // ── Single requisition with full approval timeline ─────────────────────────
  async findIssuedSupplies(
    page: number,
    search: string,
    order: 'ASC' | 'DESC' = 'DESC',
  ) {
    const limit = 20;
    const query = this.itemRepo
      .createQueryBuilder('item')
      .innerJoinAndSelect('item.requisition', 'req')
      .where('req.status = :status', { status: RequisitionStatus.FULFILLED })
      .andWhere('(item.assetType = :supplies OR item.assetClass = :ies)', {
        supplies: AssetType.SUPPLIES,
        ies: AssetClass.IES,
      })
      .orderBy('req.fulfilledAt', order, 'NULLS LAST')
      .addOrderBy('item.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (search) {
      query
        .innerJoin('req.requestedBy', 'requester')
        .andWhere(
          "CONCAT_WS(' ', item.itemDescription, req.requestNumber, requester.firstName, requester.lastName, requester.employeeId, requester.officeOrSection) ILIKE :search",
          { search: `%${search}%` },
        );
    }

    const [items, total] = await query.getManyAndCount();
    const requesters = await this.usersService.findHolderSummaries(
      items.map((item) => item.requisition.requestedById),
    );
    const byId = new Map(
      requesters.map((requester) => [requester.id, requester]),
    );
    return {
      data: items.map((item) => ({
        id: item.id,
        itemDescription: item.itemDescription,
        quantity: item.quantity,
        requisitionId: item.requisition.id,
        requestNumber: item.requisition.requestNumber,
        fulfilledAt: item.requisition.fulfilledAt,
        requester: byId.get(item.requisition.requestedById) ?? null,
        stockLinked:
          item.assetClass === AssetClass.IES && Boolean(item.fulfilledAssetId),
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async findOne(
    id: string,
    requestingUserId?: string,
    requestingRole?: UserRole,
  ): Promise<RequisitionEntity & { approvals: RequisitionApprovalEntity[] }> {
    const req = await this.reqRepo.findOne({
      where: { id },
      relations: { items: true },
    });
    if (!req) throw new NotFoundException(`Requisition "${id}" not found`);

    // IDOR guard — Employees may only view their own requisitions (OWASP ASVS 4.2.1)
    if (
      requestingRole === UserRole.EMPLOYEE &&
      req.requestedById !== requestingUserId
    ) {
      throw new ForbiddenException(
        'You do not have permission to view this requisition',
      );
    }

    // Custodial scope guard — the same "ANY item in scope" rule findAll() uses,
    // so a direct GET by id can't reach what the role's queue would never list
    // (ICT requests for Property roles, supply requests for IT Personnel).
    // A requester can always read their own requisition, whatever it contains.
    const scope = requestingRole
      ? resolveAssetTypeScope(requestingRole)
      : undefined;
    if (
      scope &&
      req.requestedById !== requestingUserId &&
      !req.items.some((item) => scope.includes(item.assetType))
    ) {
      throw new ForbiddenException(
        'This requisition is outside your asset-type scope',
      );
    }

    const approvals = await this.approvalRepo.find({
      where: { requisitionId: id },
      order: { actionedAt: 'ASC' },
    });

    return Object.assign(req, { approvals });
  }

  // ── Submit new requisition ─────────────────────────────────────────────────
  // Status: draft → pending_supervisor
  /**
   * Replacement requisitions must be justified before they enter the approval
   * queue (CLAUDE.md §17). The requester must be the current custodian of the
   * named asset and the asset must meet a criterion — no longer serviceable,
   * past its class's useful life, or reported lost/stolen/damaged (see
   * replacementEligibility). The request is for exactly one unit of the same
   * asset type (so it reaches the custodian of the old item), and only one
   * replacement may be open per asset. Returns the criterion met, for the
   * audit trail.
   */
  private async validateReplacement(
    dto: CreateRequisitionDto,
    requestedById: string,
  ): Promise<ReplacementBasis> {
    if (!dto.replacedAssetId) {
      throw new BadRequestException(
        'A replacement requisition must identify the asset being replaced.',
      );
    }

    const asset = await this.assetsService.findOne(dto.replacedAssetId);

    if (asset.custodianId !== requestedById) {
      throw new ForbiddenException(
        'You can only request a replacement for an asset currently assigned to you.',
      );
    }

    const eligibility = (
      await this.assetsService.replacementEligibilityFor([asset])
    ).get(asset.id)!;
    if (!eligibility.eligible || !eligibility.basis) {
      throw new BadRequestException(
        `Replacement not justified for "${asset.itemDescription}": ${eligibility.reason}`,
      );
    }

    const [item, ...extra] = dto.items;
    if (extra.length > 0 || item.quantity !== 1) {
      throw new BadRequestException(
        'A replacement requisition is for exactly one unit.',
      );
    }
    if (item.assetType !== asset.assetType) {
      throw new BadRequestException(
        `"${asset.itemDescription}" is ${asset.assetType} — its replacement must be an ${asset.assetType} item too.`,
      );
    }

    const open = await this.reqRepo.findOne({
      where: {
        replacedAssetId: asset.id,
        status: In(OPEN_REQUISITION_STATUSES),
      },
    });
    if (open) {
      throw new ConflictException(
        `${open.requestNumber} already requests a replacement for "${asset.itemDescription}".`,
      );
    }

    return eligibility.basis;
  }

  /**
   * Segregation of duties — nobody decides on their own requisition, whatever
   * their role (System Admin included). Enforced here, not only in the UI.
   */
  private assertNotOwnRequisition(req: RequisitionEntity, deciderId: string) {
    if (req.requestedById === deciderId) {
      throw new ForbiddenException(
        'You cannot approve or reject your own requisition.',
      );
    }
  }

  /** An approver who can take a request: active, a Supervisor, available, and not the requester. */
  private isUsableApprover(
    candidate: UserEntity | null | undefined,
    requesterId: string,
  ): candidate is UserEntity {
    return (
      !!candidate &&
      candidate.id !== requesterId &&
      candidate.isActive &&
      candidate.role === UserRole.SUPERVISOR &&
      !this.usersService.isUnavailable(candidate)
    );
  }

  /**
   * Who approves this requester's requisition — never the requester
   * (segregation of duties, CLAUDE.md §8.2). Without this, a Supervisor's own
   * request resolved to themselves and sat unapprovable in their own queue.
   *
   *   1. A Supervisor requester's own designated alternate approver, if usable —
   *      the backup they nominated is the natural next approver.
   *   2. Another Supervisor in the requester's section, then division.
   *   3. Otherwise refuse, rather than create a request nobody can approve.
   */
  private async resolvePrimaryApprover(
    requester: UserEntity,
  ): Promise<UserEntity> {
    if (
      requester.role === UserRole.SUPERVISOR &&
      requester.alternateApproverId
    ) {
      const ownAlternate = await this.usersService
        .findOne(requester.alternateApproverId)
        .catch(() => null);
      if (this.isUsableApprover(ownAlternate, requester.id)) {
        return ownAlternate;
      }
    }

    const supervisor = await this.usersService.findSupervisorForSection(
      requester.officeOrSection,
      requester.division,
      requester.id,
    );
    if (!supervisor) {
      throw new BadRequestException(
        requester.role === UserRole.SUPERVISOR
          ? 'No other approver is available for your requisition. Ask the System Administrator to designate an alternate approver for you, or to assign another supervisor to your division.'
          : 'No supervisor is configured for your section — contact your System Administrator.',
      );
    }
    return supervisor;
  }

  async create(
    dto: CreateRequisitionDto,
    requestedById: string,
    userRole: UserRole,
    ipAddress: string,
  ) {
    // Repairs of an asset you hold are not requisitions — they go through
    // Returns & Incidents (asset-requests), which hands the item to its
    // custodian and moves it to under_repair. The enum value stays for
    // historical rows.
    if (dto.requisitionType === RequisitionType.REPAIR) {
      throw new BadRequestException(
        'Repairs are requested from My Assigned Assets → Request repair, not as a requisition.',
      );
    }

    // A replacement requisition must name an asset the requester holds that has
    // actually met a replacement criterion, before anything else runs (§17).
    const replacementBasis =
      dto.requisitionType === RequisitionType.REPLACEMENT
        ? await this.validateReplacement(dto, requestedById)
        : null;

    // Resolve the requester's own Supervisor server-side — per CLAUDE.md §6
    // requesters do not nominate an approver, the org chart (division /
    // officeOrSection) determines it. Without this, supervisorId stays null
    // forever and the Supervisor's pending-approvals queue is always empty
    // (findAll() filters on r.supervisorId = :id).
    const requester = await this.usersService.findOne(requestedById);
    const supervisor = await this.resolvePrimaryApprover(requester);

    // Alternate Approver (CLAUDE.md §5, §17) — if the resolved primary is
    // currently unavailable and has a usable designated backup, route to them.
    // One hop only: an unusable alternate falls back to the primary (the SLA
    // watcher is the backstop). "Usable" = active SUPERVISOR, not itself away,
    // and never the requester.
    let approverId = supervisor.id;
    let approverEntity = supervisor;
    let routedToAlternate = false;
    if (
      this.usersService.isUnavailable(supervisor) &&
      supervisor.alternateApproverId
    ) {
      const alt = await this.usersService
        .findOne(supervisor.alternateApproverId)
        .catch(() => null);
      if (this.isUsableApprover(alt, requestedById)) {
        approverId = alt.id;
        approverEntity = alt;
        routedToAlternate = true;
      }
    }

    const submittedAt = new Date();
    const slaHours = this.systemConfig.getSlaApprovalHours();
    const slaDeadline = new Date(
      submittedAt.getTime() + slaHours * 60 * 60 * 1_000,
    );

    // Resolve catalogue matches server-side before acquiring the numbering lock.
    // A requester who cannot see stock describes what they need; a brand they
    // send by hand would make fulfilment demand that exact item, so it is ignored.
    const requesterSeesStock = seesStock(userRole);
    const items = await Promise.all(
      dto.items.map(async (item) => {
        const assetClass =
          item.assetType === AssetType.SUPPLIES
            ? AssetClass.IES
            : item.assetClass;
        const catalogueBrand = requesterSeesStock
          ? item.catalogueBrand
          : undefined;
        return {
          ...item,
          assetClass: assetClass ?? null,
          catalogueBrand: catalogueBrand ?? null,
          inInventory: await this.assetsService.isInCatalogue(
            item.itemDescription,
            item.assetType,
            assetClass,
            catalogueBrand,
          ),
        };
      }),
    );

    // Request number REQ-YYYY-NNNN. It was `count()+1` over every year with no
    // lock, so simultaneous submissions drew the same number, the UNIQUE
    // constraint rejected the loser and the user got a 500 (6 of 8 simultaneous
    // submissions failed live) — and a new year never restarted at 0001. The
    // count and the insert now run under a transaction-scoped advisory lock, so
    // submissions queue for a few milliseconds instead of colliding (same
    // pattern as AssetRequestsService).
    //
    // `count()+1` was still wrong on its own: it assumes the year's numbers are
    // contiguous. Once any row is deleted (old test data cleaned up, etc.) the
    // count undercounts relative to the highest number actually in use, so the
    // computed "next" number collides with an existing row and every
    // subsequent submission 409s forever (found live on the Railway UAT site,
    // 2026-11-28, after a cleanup left a 23-number gap). Use the highest
    // existing number instead — padded to 4 digits, string order matches
    // numeric order, so this needs no casting.
    const saved = await this.reqRepo.manager.transaction(async (em) => {
      await em.query(
        "SELECT pg_advisory_xact_lock(hashtext('requisition_number'))",
      );
      const repo = em.getRepository(RequisitionEntity);
      const year = submittedAt.getFullYear();
      const rows = await repo
        .createQueryBuilder('r')
        .select('r.requestNumber', 'requestNumber')
        .where('r.requestNumber LIKE :p', { p: `REQ-${year}-%` })
        .getRawMany<{ requestNumber: string }>();
      const lastNumber = rows.reduce((max, row) => {
        const n = parseInt(row.requestNumber.split('-')[2], 10);
        return Number.isFinite(n) && n > max ? n : max;
      }, 0);

      const requisition = await repo.save(
        repo.create({
          requestNumber: `REQ-${year}-${String(lastNumber + 1).padStart(4, '0')}`,
          requestedById,
          requisitionType: dto.requisitionType,
          justification: dto.justification,
          requiredDate: new Date(dto.requiredDate),
          replacedAssetId:
            dto.requisitionType === RequisitionType.REPLACEMENT
              ? (dto.replacedAssetId ?? null)
              : null,
          supervisorId: approverId,
          ...(routedToAlternate ? { alternateRoutedAt: new Date() } : {}),
          status: RequisitionStatus.PENDING_SUPERVISOR,
          submittedAt,
          slaDeadline,
        }),
      );
      const itemRepo = em.getRepository(RequisitionItemEntity);
      requisition.items = await itemRepo.save(
        items.map((item) =>
          itemRepo.create({ ...item, requisitionId: requisition.id }),
        ),
      );
      return requisition;
    });
    const requestNumber = saved.requestNumber;

    // Notify the approver. When routed to an alternate, ALTERNATE_APPROVER
    // replaces the ordinary pending-approval notice and explains the why.
    if (routedToAlternate) {
      await this.notificationsService.notify(
        approverId,
        NotificationAlertType.ALTERNATE_APPROVER,
        'Requisition Routed to You (Alternate Approver)',
        `Requisition ${requestNumber} has been routed to you because ${supervisor.firstName} ${supervisor.lastName} is unavailable. Please review it.`,
        saved.id,
        'requisition',
      );
    } else {
      await this.notificationsService.notify(
        approverId,
        NotificationAlertType.PENDING_APPROVAL,
        'New Requisition Awaiting Approval',
        `${replacementBasis ? 'Replacement requisition' : 'Requisition'} ${requestNumber} requires your approval. Required by: ${dto.requiredDate}.`,
        saved.id,
        'requisition',
      );
    }

    // Audit log
    await this.auditService.log({
      userId: requestedById,
      userRole,
      action: AuditAction.REQUISITION_SUBMITTED,
      affectedRecordId: saved.id,
      affectedRecordType: 'requisition',
      ipAddress,
      metadata: {
        requestNumber,
        requisitionType: dto.requisitionType,
        itemCount: dto.items.length,
        ...(replacementBasis
          ? { replacedAssetId: dto.replacedAssetId, replacementBasis }
          : {}),
      },
    });

    if (routedToAlternate) {
      await this.auditService.log({
        userId: requestedById,
        userRole,
        action: AuditAction.REQUISITION_REASSIGNED,
        affectedRecordId: saved.id,
        affectedRecordType: 'requisition',
        ipAddress,
        metadata: {
          reason: 'primary_unavailable',
          primaryApproverId: supervisor.id,
          alternateApproverId: approverId,
        },
      });
    }

    // Match findOne/findMine's shape (requester + approver summaries, not raw
    // relations) — the frontend renders this response directly without a
    // refetch, so an un-hydrated `supervisor` relation showed every new
    // requisition's approving officer as "Not yet assigned" until reload.
    return withRequester(saved, requester, approverEntity);
  }

  // ── Supervisor approves ────────────────────────────────────────────────────
  // Status: pending_supervisor → pending_fulfillment
  async approve(
    id: string,
    supervisorId: string,
    userRole: UserRole,
    dto: ApproveRequisitionDto,
    ipAddress: string,
  ): Promise<RequisitionEntity> {
    const req = await this.findOne(id);

    if (req.status !== RequisitionStatus.PENDING_SUPERVISOR) {
      throw new BadRequestException(
        `Cannot approve requisition with status "${req.status}". Must be "pending_supervisor".`,
      );
    }

    this.assertNotOwnRequisition(req, supervisorId);

    // SYSTEM_ADMIN is permitted by the controller's @Roles guard to approve
    // on any supervisor's behalf — skip the ownership check for that role.
    if (
      userRole !== UserRole.SYSTEM_ADMIN &&
      req.supervisorId &&
      req.supervisorId !== supervisorId
    ) {
      throw new ForbiddenException(
        'You are not the designated supervisor for this requisition.',
      );
    }

    // Create approval record
    await this.approvalRepo.save(
      this.approvalRepo.create({
        requisitionId: id,
        approverId: supervisorId,
        action: 'approved',
        comments: dto.comments ?? '',
      }),
    );

    req.status = RequisitionStatus.PENDING_FULFILLMENT;
    req.supervisorDecision = 'approved';
    req.supervisorComments = dto.comments ?? '';
    req.supervisorDecidedAt = new Date();
    const saved = await this.reqRepo.save(req);

    // Whoever can fulfil these items — the same custodial split that
    // findAll() and assertItemsInScope() use: ICT → IT Personnel,
    // Fixed/Supplies → Property Custodian.
    const fulfillerRoles = new Set<UserRole>(
      req.items.map((item) =>
        item.assetType === AssetType.ICT
          ? UserRole.IT_PERSONNEL
          : UserRole.PROPERTY_CUSTODIAN,
      ),
    );

    // Notify requester — naming the custodian who will actually act on it, so a
    // supply request isn't described as waiting on IT.
    const fulfillerLabel = [...fulfillerRoles]
      .map((role) => FULFILLER_LABEL[role])
      .join(' / ');
    await this.notificationsService.notify(
      req.requestedById,
      NotificationAlertType.REQUISITION_APPROVED,
      'Requisition Approved',
      `Your requisition ${req.requestNumber} has been approved and is now pending fulfillment by the ${fulfillerLabel}.` +
        (await this.replacementHandoverNote(req)),
      id,
      'requisition',
    );
    const fulfillers = (
      await Promise.all(
        [...fulfillerRoles].map((role) => this.usersService.findByRole(role)),
      )
    ).flat();
    await Promise.all(
      [...new Map(fulfillers.map((u) => [u.id, u])).values()]
        .filter((u) => u.id !== req.requestedById)
        .map((u) =>
          this.notificationsService.notify(
            u.id,
            NotificationAlertType.PENDING_APPROVAL,
            'Requisition Ready for Fulfillment',
            req.requisitionType === RequisitionType.REPLACEMENT
              ? `Replacement requisition ${req.requestNumber} has been approved and is awaiting fulfillment. Collect the old unit from the requester when you hand over the replacement.`
              : `Requisition ${req.requestNumber} has been approved and is awaiting fulfillment.`,
            id,
            'requisition',
          ),
        ),
    );

    // Audit log
    await this.auditService.log({
      userId: supervisorId,
      userRole,
      action: AuditAction.REQUISITION_APPROVED,
      affectedRecordId: id,
      affectedRecordType: 'requisition',
      ipAddress,
      metadata: { requestNumber: req.requestNumber, comments: dto.comments },
    });

    return saved;
  }

  // ── Supervisor rejects ────────────────────────────────────────────────────
  // Status: pending_supervisor → rejected
  async reject(
    id: string,
    supervisorId: string,
    userRole: UserRole,
    dto: RejectRequisitionDto,
    ipAddress: string,
  ): Promise<RequisitionEntity> {
    const req = await this.findOne(id);

    if (req.status !== RequisitionStatus.PENDING_SUPERVISOR) {
      throw new BadRequestException(
        `Cannot reject requisition with status "${req.status}".`,
      );
    }

    this.assertNotOwnRequisition(req, supervisorId);

    // Same ownership guard as approve() — a Supervisor may only reject the
    // requisitions nominated to them; SYSTEM_ADMIN bypasses per the
    // controller's @Roles guard.
    if (
      userRole !== UserRole.SYSTEM_ADMIN &&
      req.supervisorId &&
      req.supervisorId !== supervisorId
    ) {
      throw new ForbiddenException(
        'You are not the designated supervisor for this requisition.',
      );
    }

    await this.approvalRepo.save(
      this.approvalRepo.create({
        requisitionId: id,
        approverId: supervisorId,
        action: 'rejected',
        comments: dto.comments,
      }),
    );

    req.status = RequisitionStatus.REJECTED;
    req.supervisorDecision = 'rejected';
    req.supervisorComments = dto.comments;
    req.supervisorDecidedAt = new Date();
    const saved = await this.reqRepo.save(req);

    // Notify requester
    await this.notificationsService.notify(
      req.requestedById,
      NotificationAlertType.REQUISITION_REJECTED,
      'Requisition Rejected',
      `Your requisition ${req.requestNumber} was rejected. Reason: ${dto.comments}`,
      id,
      'requisition',
    );

    // Audit log
    await this.auditService.log({
      userId: supervisorId,
      userRole,
      action: AuditAction.REQUISITION_REJECTED,
      affectedRecordId: id,
      affectedRecordType: 'requisition',
      ipAddress,
      metadata: { requestNumber: req.requestNumber, comments: dto.comments },
    });

    return saved;
  }

  // ── Scope guard for whole-requisition status transitions (fulfill/hold) ───
  // NOTE — this is deliberately STRICTER than findAll()'s visibility rule,
  // and deliberately asymmetric with it. Do not "harmonize" the two:
  //   - findAll() is read-only and uses an inclusive "ANY item matches scope"
  //     rule, so a caller with a partial interest in a mixed requisition can
  //     still see it in their queue.
  //   - fulfill()/putOnHold() perform a whole-requisition status transition —
  //     RequisitionStatus has no partial-fulfillment state — so authorization
  //     here must be conjunctive: EVERY item on the requisition must be
  //     within the caller's asset-type scope, or the transition is rejected.
  //     Otherwise a caller could fulfill/hold (and thus control the fate of)
  //     line items outside their custodial authority just because one item
  //     on the same requisition happened to be in scope.
  //
  // Known, accepted, currently-dormant limitation: under this rule a
  // genuinely mixed-assetType requisition (e.g. one ICT item + one Fixed
  // item) becomes fulfillable by no one, since SYSTEM_ADMIN/MANAGEMENT are
  // not on the fulfill/hold guard lists either. This is unreachable today —
  // the real requisition-submission form only ever submits a single line
  // item — so it's a real but dormant gap, not fixed here. Candidate future
  // fixes: a partial-fulfillment status, per-item fulfillment, or create-time
  // validation that all items on one requisition share a single custodial
  // scope.
  /**
   * Who may fulfil or hold this requisition. Never the person who filed it. The
   * System Administrator only when it is a custodian's own (the fallback);
   * otherwise the custodian whose asset types the items are.
   */
  private async assertMayFulfil(
    req: RequisitionEntity,
    actorId: string,
    actorRole: UserRole,
  ): Promise<void> {
    if (req.requestedById === actorId) {
      throw new ForbiddenException(
        'You cannot fulfil or hold a requisition you filed yourself. Another custodian, or the System Administrator, handles it.',
      );
    }
    if (actorRole === UserRole.SYSTEM_ADMIN) {
      const requester = await this.usersService
        .findOne(req.requestedById)
        .catch(() => null);
      if (!requester || !isCustodianOwnRequisition(requester.role, req.items)) {
        throw new ForbiddenException(
          "The System Administrator fulfils only a custodian's own requisition; this one is handled by the custodian queue.",
        );
      }
      return;
    }
    this.assertItemsInScope(req, actorRole);
  }

  private assertItemsInScope(req: RequisitionEntity, userRole: UserRole): void {
    const scope = resolveAssetTypeScope(userRole);
    if (!scope) return; // unscoped role — nothing to enforce
    const outOfScope = req.items.filter(
      (item) => !scope.includes(item.assetType),
    );
    if (outOfScope.length > 0) {
      throw new ForbiddenException(
        `Cannot act on requisition "${req.requestNumber}": item(s) ` +
          `[${outOfScope.map((item) => item.itemDescription).join(', ')}] ` +
          `fall outside your permitted asset-type scope [${scope.join(', ')}]`,
      );
    }
  }

  // ── IT Personnel marks on hold (asset unavailable) ────────────────────────
  // Status: pending_fulfillment → on_hold
  async putOnHold(
    id: string,
    itPersonnelId: string,
    userRole: UserRole,
    reason: string,
    ipAddress: string,
  ): Promise<RequisitionEntity> {
    const req = await this.findOne(id);
    await this.assertMayFulfil(req, itPersonnelId, userRole);

    if (req.status !== RequisitionStatus.PENDING_FULFILLMENT) {
      throw new BadRequestException(
        `Cannot place on hold: status is "${req.status}". Must be "pending_fulfillment".`,
      );
    }

    req.status = RequisitionStatus.ON_HOLD;
    req.fulfillmentNotes = reason;
    const saved = await this.reqRepo.save(req);

    // Notify requester
    await this.notificationsService.notify(
      req.requestedById,
      NotificationAlertType.PENDING_APPROVAL,
      'Requisition On Hold',
      `Your requisition ${req.requestNumber} is on hold. Reason: ${reason}`,
      id,
      'requisition',
    );

    await this.auditService.log({
      userId: itPersonnelId,
      userRole,
      action: AuditAction.REQUISITION_ON_HOLD,
      affectedRecordId: id,
      affectedRecordType: 'requisition',
      ipAddress,
      metadata: { requestNumber: req.requestNumber, reason },
    });

    return saved;
  }

  // ── IT Personnel fulfills ─────────────────────────────────────────────────
  // Status: pending_fulfillment | on_hold → fulfilled
  private async recordHandover(
    em: EntityManager,
    req: RequisitionEntity,
    picks: FulfilledItemDto[],
    custodianId: string,
    userRole: UserRole,
    ipAddress: string,
    stockDecrements: { assetId: string; from: number; to: number }[],
    issuedUnits: { assetId: string; assetClass: AssetClass }[],
  ) {
    const lines = new Map(req.items.map((line) => [line.id, line]));
    const supplyLine = (line: RequisitionItemEntity) =>
      line.assetType === AssetType.SUPPLIES ||
      line.assetClass === AssetClass.IES;
    const selected = new Map<string, string[]>();
    for (const pick of picks) {
      if (!lines.has(pick.requisitionItemId)) {
        throw new BadRequestException(
          'One of the selected items belongs to a different requisition.',
        );
      }
      const assetIds = selected.get(pick.requisitionItemId) ?? [];
      assetIds.push(pick.assetId);
      selected.set(pick.requisitionItemId, assetIds);
    }
    for (const line of req.items) {
      const expected = supplyLine(line) ? 1 : line.quantity;
      if (selected.get(line.id)?.length !== expected) {
        throw new BadRequestException(
          `Select ${expected} inventory record(s) for ${line.itemDescription}.`,
        );
      }
    }

    const assetRepo = em.getRepository(AssetEntity);
    const resolvedClasses = new Map<string, AssetClass>();
    const issuedAssetIds = new Set<string>();
    // Acquire asset locks in the same order across fulfillments.
    const sortedPicks = [...picks].sort((a, b) =>
      a.assetId.localeCompare(b.assetId),
    );
    for (const { requisitionItemId, assetId } of sortedPicks) {
      const line = lines.get(requisitionItemId)!;
      const isSupply = supplyLine(line);
      const asset = await assetRepo.findOne({
        where: { id: assetId },
        lock: { mode: 'pessimistic_write' },
      });
      const expectedType = isSupply ? AssetType.SUPPLIES : line.assetType;
      if (
        !asset ||
        asset.assetType !== expectedType ||
        (asset.assetClass === AssetClass.IES) !== isSupply ||
        // Only a line picked from the catalogue names an exact item. A described
        // line (inInventory is only a hint) may take any unit of its type.
        (line.catalogueBrand != null &&
          !matchesRequisitionCatalogueItem(line, asset))
      ) {
        throw new BadRequestException(
          `Select a matching inventory record for ${line.itemDescription}.`,
        );
      }
      if (
        asset.status !== AssetStatus.AVAILABLE ||
        asset.condition !== AssetCondition.SERVICEABLE ||
        (!isSupply && asset.custodianId)
      ) {
        throw new BadRequestException(
          `${asset.itemDescription} is no longer available for issuance.`,
        );
      }
      const lineClass = resolvedClasses.get(line.id);
      if (lineClass && lineClass !== asset.assetClass) {
        throw new BadRequestException(
          `Select assets of the same class for ${line.itemDescription}.`,
        );
      }
      resolvedClasses.set(line.id, asset.assetClass);

      if (isSupply) {
        if (asset.quantity < line.quantity) {
          throw new BadRequestException(
            `Insufficient stock for ${line.itemDescription}: requested ${line.quantity}, available ${asset.quantity}.`,
          );
        }
        const from = asset.quantity;
        asset.quantity -= line.quantity;
        await assetRepo.save(asset);
        stockDecrements.push({ assetId, from, to: asset.quantity });
      } else {
        if (issuedAssetIds.has(assetId)) {
          throw new BadRequestException(
            'Select a different asset for each unit.',
          );
        }
        issuedAssetIds.add(assetId);
        await this.assetsService.updateLifecycle(
          assetId,
          {
            status: AssetStatus.ISSUED,
            custodianId: req.requestedById,
            notes: `Issued for requisition ${req.requestNumber}.`,
          },
          custodianId,
          userRole,
          ipAddress,
          resolveAssetTypeScope(userRole),
          { issuance: { manager: em, requisitionId: req.id } },
        );
        issuedUnits.push({ assetId, assetClass: asset.assetClass });
      }
    }
    // The existing foreign key stores the first unit. The audit records every
    // selected unit, and each asset receives its own issue transaction.
    for (const line of req.items) {
      line.fulfilledAssetId = selected.get(line.id)![0];
      line.assetClass = resolvedClasses.get(line.id)!;
    }
  }

  async fulfill(
    id: string,
    itPersonnelId: string,
    userRole: UserRole,
    dto: FulfillRequisitionDto,
    ipAddress: string,
  ): Promise<RequisitionEntity> {
    const req = await this.findOne(id);
    await this.assertMayFulfil(req, itPersonnelId, userRole);

    const fulfillableStatuses = [
      RequisitionStatus.PENDING_FULFILLMENT,
      RequisitionStatus.ON_HOLD,
    ];
    if (!fulfillableStatuses.includes(req.status)) {
      throw new BadRequestException(
        `Cannot fulfill requisition with status "${req.status}".`,
      );
    }

    // Replacement: the new unit is checked before anything is written, so a
    // wrong pick leaves the old unit with its holder and the request open.
    const newUnit =
      req.requisitionType === RequisitionType.REPLACEMENT
        ? await this.replacementUnitFor(req, dto)
        : null;

    // Replacement: the old unit comes back as the new one goes out. Runs
    // before the fulfillment write so a refused lifecycle transition leaves
    // the requisition untouched and the custodian sees why.
    const surrender =
      req.requisitionType === RequisitionType.REPLACEMENT
        ? await this.surrenderReplacedAsset(
            req,
            itPersonnelId,
            userRole,
            ipAddress,
          )
        : null;

    // Item-linking + supply decrement + status flip run in one transaction:
    // an insufficient-stock throw on any IES line rolls the whole fulfillment
    // back (no partial link, no status change). stockDecrements and
    // issuedUnits are declared outside the callback so the post-commit
    // low-stock sweep, form generation and the audit metadata can all read
    // what actually happened — generating a form inside this transaction
    // would read the asset's pre-commit state on a separate connection (the
    // same reason the replacement path generates its receipt after commit).
    const stockDecrements: { assetId: string; from: number; to: number }[] = [];
    const issuedUnits: { assetId: string; assetClass: AssetClass }[] = [];

    const saved = await this.reqRepo.manager.transaction(async (em) => {
      if (
        (dto.recordHandover ||
          req.items.some((item) => item.catalogueBrand != null)) &&
        req.requisitionType !== RequisitionType.REPLACEMENT
      ) {
        const repo = em.getRepository(RequisitionEntity);
        const latest = await repo
          .createQueryBuilder('r')
          .setLock('pessimistic_write')
          .where('r.id = :id', { id })
          .getOne();
        if (!latest || !fulfillableStatuses.includes(latest.status)) {
          throw new BadRequestException(
            'This requisition has already been processed.',
          );
        }
        await this.recordHandover(
          em,
          req,
          dto.fulfilledItems ?? [],
          itPersonnelId,
          userRole,
          ipAddress,
          stockDecrements,
          issuedUnits,
        );
        req.itPersonnelId = itPersonnelId;
        req.fulfilledAt = new Date();
        req.fulfillmentNotes = dto.notes ?? '';
        req.status = RequisitionStatus.FULFILLED;
        return repo.save(req);
      }
      const itemRepo = em.getRepository(RequisitionItemEntity);
      const assetRepo = em.getRepository(AssetEntity);

      // Reject a fulfilledItems entry naming an id that is not on THIS
      // requisition before any write — otherwise the itemRepo.update below
      // would overwrite the fulfilledAssetId link on another requisition's
      // item. Thrown inside the transaction, so it rolls the whole
      // fulfillment back (consistent with the insufficient-stock 400).
      for (const { requisitionItemId } of dto.fulfilledItems ?? []) {
        if (!req.items.some((i) => i.id === requisitionItemId)) {
          throw new BadRequestException(
            `Requisition item "${requisitionItemId}" does not belong to this requisition.`,
          );
        }
      }

      // A supply (IES) line must leave stock. The custodian may pick the stock
      // record; when none is named — the Fulfil screen sends no pick for an
      // ordinary supply requisition — the server finds it. Without this the
      // request closed with nothing deducted, so stock never moved and the
      // low-stock alerts never fired.
      const links = [...(dto.fulfilledItems ?? [])];
      for (const item of req.items) {
        if (item.assetClass !== AssetClass.IES) continue;
        if (links.some((l) => l.requisitionItemId === item.id)) continue;
        const stock = await this.resolveSupplyStock(assetRepo, item);
        links.push({ requisitionItemId: item.id, assetId: stock.id });
      }

      if (links.length) {
        for (const { requisitionItemId, assetId } of links) {
          const reqItem = req.items.find((i) => i.id === requisitionItemId);
          if (!reqItem) {
            throw new BadRequestException(
              `Requisition item "${requisitionItemId}" does not belong to this requisition.`,
            );
          }

          const linkedAsset = await assetRepo.findOne({
            where: { id: assetId },
            lock: { mode: 'pessimistic_write' },
          });
          if (
            req.requisitionType !== RequisitionType.REPLACEMENT &&
            reqItem.catalogueBrand != null &&
            (!linkedAsset ||
              linkedAsset.assetType !== reqItem.assetType ||
              !matchesRequisitionCatalogueItem(reqItem, linkedAsset))
          ) {
            throw new BadRequestException(
              `Select a matching inventory record for ${reqItem.itemDescription}.`,
            );
          }
          if (
            linkedAsset &&
            ([AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.DISPOSED].includes(
              linkedAsset.status,
            ) ||
              [
                AssetCondition.UNSERVICEABLE,
                AssetCondition.FOR_DISPOSAL,
              ].includes(linkedAsset.condition))
          ) {
            throw new BadRequestException(
              'Unserviceable assets and assets for disposal cannot fulfill a requisition.',
            );
          }

          await itemRepo.update(requisitionItemId, {
            fulfilledAssetId: assetId,
          });

          // Mutate the eager-loaded row too: RequisitionEntity.items is
          // { cascade: true, eager: true }, so the em.save(req) below
          // re-persists req.items — without this it would cascade the stale
          // fulfilledAssetId: null straight back over the update() above,
          // inside the same transaction.
          reqItem.fulfilledAssetId = assetId;

          // SVC: Deliver and Support — issuing a supply (IES) line draws down
          // its stock. PPE/SEP items are unit assets and are left untouched.
          if (reqItem.assetClass === AssetClass.IES) {
            // Pessimistic write lock (SELECT … FOR UPDATE): serialises
            // concurrent fulfillments drawing from the same supply row so the
            // insufficient-stock guard below cannot be bypassed by a
            // read-then-write race (two txns both reading the pre-decrement
            // quantity, both subtracting, last write wins).
            const supply = linkedAsset;
            if (!supply) {
              throw new BadRequestException(
                `Supply asset "${assetId}" not found.`,
              );
            }
            if (reqItem.quantity > supply.quantity) {
              throw new BadRequestException(
                `Insufficient stock: requested ${reqItem.quantity}, available ${supply.quantity}`,
              );
            }
            const from = supply.quantity;
            supply.quantity = from - reqItem.quantity;
            await assetRepo.save(supply);
            stockDecrements.push({ assetId, from, to: supply.quantity });
          }
        }
      }

      req.itPersonnelId = itPersonnelId;
      req.fulfilledAt = new Date();
      req.fulfillmentNotes = dto.notes ?? '';
      req.status = RequisitionStatus.FULFILLED;
      return em.getRepository(RequisitionEntity).save(req);
    });

    // Replacement: hand the new unit to the requester in the same step (PAR /
    // ICS follow from the asset page as for any issuance). Pre-validated above,
    // so a failure here is unexpected — logged, and the custodian can still
    // issue it from Custody & Issuance.
    const issued = newUnit
      ? await this.issueReplacementUnit(
          req,
          newUnit,
          itPersonnelId,
          userRole,
          ipAddress,
        )
      : false;

    // After the transaction commits: give each decremented supply an immediate
    // low-stock check rather than waiting for the daily sweep. Runs outside the
    // txn, so a failure here (e.g. notify infra down inside _sendLowStockAlert)
    // must not reject fulfill() — the fulfillment is already committed and the
    // requester notification + audit log still need to run. Log and move on;
    // the daily checkLowStock cron is the backstop.
    for (const { assetId } of stockDecrements) {
      try {
        await this.assetsService.notifyLowStockIfBelowThreshold(assetId);
      } catch (e) {
        this.logger.error(
          `post-fulfillment low-stock check failed for asset ${assetId}`,
          e instanceof Error ? e.stack : String(e),
        );
      }
    }

    // CLAUDE.md §6 Module 2: "IT Personnel confirms issuance → PAR or ICS
    // generated." One per unit issued above (PPE → PAR, SEP → ICS); a failure
    // is logged by generateIssuanceForm, never thrown here.
    for (const { assetId, assetClass } of issuedUnits) {
      await this.generateIssuanceForm(
        req,
        assetId,
        assetClass,
        itPersonnelId,
        userRole,
        ipAddress,
      );
    }

    // Describe the completed handover using the issuance and stock records.
    const issuedCount = issuedUnits.length + Number(issued);
    const suppliesReleased = stockDecrements.reduce(
      (total, stock) => total + stock.from - stock.to,
      0,
    );
    const requestedUnits = req.items.reduce(
      (total, item) =>
        item.assetType === AssetType.SUPPLIES ||
        item.assetClass === AssetClass.IES
          ? total
          : total + item.quantity,
      0,
    );
    let title = 'Requisition fulfillment recorded';
    if (suppliesReleased) {
      title = issuedCount
        ? 'Assets issued and supplies released'
        : 'Supplies released';
    } else if (issuedCount) {
      title =
        issuedCount === 1 ? 'Asset issued to you' : 'Assets issued to you';
    }
    const handoverNotes = [
      `Fulfillment was recorded for requisition ${req.requestNumber}.`,
    ];
    if (issued && newUnit) {
      const propertyNumber = newUnit.propertyNumber
        ? ` (${newUnit.propertyNumber})`
        : '';
      handoverNotes.push(
        `"${newUnit.itemDescription}"${propertyNumber} is now issued to you.`,
      );
    } else if (issuedCount) {
      const assets =
        issuedCount === 1 ? 'One asset was' : `${issuedCount} assets were`;
      handoverNotes.push(
        `${assets} issued to you. See My Assigned Assets for details.`,
      );
    }
    if (suppliesReleased) {
      const supplies =
        suppliesReleased === 1
          ? 'One supply unit was'
          : `${suppliesReleased} supply units were`;
      handoverNotes.push(`${supplies} released to you.`);
    }
    if (requestedUnits > issuedCount) {
      handoverNotes.push(
        'Check with the custodian about the remaining asset handover.',
      );
    }
    if (surrender?.outcome === 'returned') {
      handoverNotes.push(
        `"${surrender.itemDescription}" has been received back and is no longer assigned to you.`,
      );
    }

    await this.notificationsService.notify(
      req.requestedById,
      NotificationAlertType.REQUISITION_FULFILLED,
      title,
      handoverNotes.join(' '),
      id,
      'requisition',
    );

    // Audit log
    await this.auditService.log({
      userId: itPersonnelId,
      userRole,
      action: AuditAction.REQUISITION_FULFILLED,
      affectedRecordId: id,
      affectedRecordType: 'requisition',
      ipAddress,
      metadata: {
        requestNumber: req.requestNumber,
        notes: dto.notes,
        fulfilledItems: dto.fulfilledItems,
        stockDecrements,
        ...(surrender ? { replacedAsset: surrender } : {}),
        ...(newUnit ? { issuedAssetId: newUnit.id, issued } : {}),
      },
    });

    return saved;
  }

  /**
   * The stock record a supply line is drawn from when the custodian did not
   * name one: same item (case and spacing ignored), same asset type, still
   * available. Oldest delivery first (FIFO), and the first record that holds
   * the whole quantity — a line is drawn from one record. The caller re-reads
   * the chosen row under a write lock, so a race cannot overdraw it.
   */
  private async resolveSupplyStock(
    assetRepo: Repository<AssetEntity>,
    item: RequisitionItemEntity,
  ): Promise<AssetEntity> {
    const sameItem = (a: AssetEntity) =>
      normalizeItemName(a.itemDescription) ===
      normalizeItemName(item.itemDescription);
    const received = (a: AssetEntity) =>
      new Date(a.dateOfDelivery ?? a.createdAt).getTime();

    const matches = (
      await assetRepo.find({
        where: {
          assetClass: AssetClass.IES,
          assetType: item.assetType,
          status: AssetStatus.AVAILABLE,
        },
      })
    )
      .filter(sameItem)
      .sort((a, b) => received(a) - received(b));

    if (matches.length === 0) {
      throw new BadRequestException(
        `No stock on record for "${item.itemDescription}". Register the stock first, or place the requisition on hold.`,
      );
    }
    const enough = matches.find((a) => a.quantity >= item.quantity);
    if (!enough) {
      const largest = Math.max(...matches.map((a) => a.quantity));
      throw new BadRequestException(
        `Insufficient stock: requested ${item.quantity}, available ${largest}`,
      );
    }
    return enough;
  }

  /**
   * The unit a replacement is fulfilled with, when the custodian picked one:
   * an available unit of the same asset type, not the old unit itself.
   * Returns null when no unit was linked (it is then issued separately).
   */
  private async replacementUnitFor(
    req: RequisitionEntity,
    dto: FulfillRequisitionDto,
  ): Promise<AssetEntity | null> {
    const [item] = req.items;
    const link = dto.fulfilledItems?.find(
      (f) => f.requisitionItemId === item?.id,
    );
    if (!item || !link) return null;
    if (link.assetId === req.replacedAssetId) {
      throw new BadRequestException(
        'The replacement must be a different unit from the one being replaced.',
      );
    }
    const unit = await this.assetsService.findOne(link.assetId);
    if (unit.assetType !== item.assetType) {
      throw new BadRequestException(
        `"${unit.itemDescription}" is ${unit.assetType} — this request needs an ${item.assetType} unit.`,
      );
    }
    if (unit.assetClass === AssetClass.IES) {
      throw new BadRequestException(
        'A replacement is a unit asset, not a supply item.',
      );
    }
    if (unit.status !== AssetStatus.AVAILABLE) {
      throw new BadRequestException(
        `"${unit.itemDescription}" is ${String(unit.status).replaceAll('_', ' ')}, not available.`,
      );
    }
    return unit;
  }

  private async issueReplacementUnit(
    req: RequisitionEntity,
    unit: AssetEntity,
    userId: string,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<boolean> {
    try {
      await this.assetsService.updateLifecycle(
        unit.id,
        {
          status: AssetStatus.ISSUED,
          custodianId: req.requestedById,
          notes: `${req.requestNumber}: issued as a replacement`,
        },
        userId,
        userRole,
        ipAddress,
        resolveAssetTypeScope(userRole),
      );
      await this.generateIssuanceForm(
        req,
        unit.id,
        unit.assetClass,
        userId,
        userRole,
        ipAddress,
      );
      return true;
    } catch (e) {
      this.logger.error(
        `${req.requestNumber}: could not issue replacement unit ${unit.id}`,
        e instanceof Error ? e.stack : String(e),
      );
      return false;
    }
  }

  /** Requester-facing hand-over instructions for an approved replacement. */
  private async replacementHandoverNote(req: RequisitionEntity) {
    if (
      req.requisitionType !== RequisitionType.REPLACEMENT ||
      !req.replacedAssetId
    ) {
      return '';
    }
    const old = await this.assetsService
      .findOne(req.replacedAssetId)
      .catch(() => null);
    if (!old || old.status === AssetStatus.FLAGGED_FOR_DISPOSAL) return '';
    const parts = old.components
      ? ` with its components (${old.components})`
      : '';
    return ` Bring your current "${old.itemDescription}"${parts} when you collect the replacement — it will be returned to custody.`;
  }

  /**
   * On fulfilling a replacement, take the old unit back: an issued asset still
   * held by the requester becomes `returned` (custodian cleared) and its COA
   * receipt is generated, linked to this requisition. A lost/stolen or
   * disposal-flagged unit has nothing to hand back and stays on the holder's
   * record until COA relief. A receipt failure is logged, never thrown — the
   * custodian can generate it from Reports & Forms.
   */
  private async surrenderReplacedAsset(
    req: RequisitionEntity,
    userId: string,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<{
    assetId: string;
    itemDescription: string;
    outcome: 'returned' | 'kept' | 'unchanged';
  } | null> {
    if (!req.replacedAssetId) return null;
    const old = await this.assetsService
      .findOne(req.replacedAssetId)
      .catch(() => null);
    if (!old) return null;
    const summary = { assetId: old.id, itemDescription: old.itemDescription };

    if (
      old.custodianId !== req.requestedById ||
      old.status !== AssetStatus.ISSUED
    ) {
      return {
        ...summary,
        outcome:
          old.status === AssetStatus.FLAGGED_FOR_DISPOSAL
            ? 'kept'
            : 'unchanged',
      };
    }

    await this.assetsService.updateLifecycle(
      old.id,
      {
        status: AssetStatus.RETURNED,
        notes: `${req.requestNumber}: surrendered on replacement`,
      },
      userId,
      userRole,
      ipAddress,
      resolveAssetTypeScope(userRole),
    );

    await this.reportsService
      .generateFormRecord(
        {
          formType:
            old.assetClass === AssetClass.PPE
              ? OfficialFormType.RECEIPT_RETURNED_PROPERTY
              : OfficialFormType.RECEIPT_RETURNED_SEP,
          assetId: old.id,
          requisitionId: req.id,
          returneeId: req.requestedById,
        },
        userId,
        userRole,
        ipAddress,
      )
      .catch((e: unknown) =>
        this.logger.error(
          `${req.requestNumber}: could not generate the return receipt for ${old.id}`,
          e instanceof Error ? e.stack : String(e),
        ),
      );

    return { ...summary, outcome: 'returned' };
  }

  /**
   * CLAUDE.md §6 Module 2: issuing a unit asset generates its COA
   * acknowledgment — PAR for PPE, ICS for SEP. Supplies (IES) are covered by
   * RIS/RSMI/RSPI instead, not a per-unit form. Never thrown: a failure here
   * must not undo an already-committed issuance, so it is logged and the
   * custodian can generate the form from Reports & Forms.
   */
  private async generateIssuanceForm(
    req: RequisitionEntity,
    assetId: string,
    assetClass: AssetClass,
    userId: string,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<void> {
    const formType =
      assetClass === AssetClass.PPE
        ? OfficialFormType.PAR
        : assetClass === AssetClass.SEP
          ? OfficialFormType.ICS
          : null;
    if (!formType) return;
    await this.reportsService
      .generateFormRecord(
        { formType, assetId, requisitionId: req.id },
        userId,
        userRole,
        ipAddress,
      )
      .catch((e: unknown) =>
        this.logger.error(
          `${req.requestNumber}: could not generate ${formType} for asset ${assetId}`,
          e instanceof Error ? e.stack : String(e),
        ),
      );
  }

  // ── SLA breach check — called by a scheduled job (SchedulerService) ───────
  // SVC: Improve — audit-readiness: surface pending_supervisor requisitions that
  // have blown the configured SLA approval window. Fires exactly once per
  // requisition (dedup via slaBreachNotifiedAt) and reaches the Module 5 alert
  // recipient set: the nominated supervisor, the requester, and every
  // System Administrator + Management user for oversight. Returns the count of
  // requisitions newly notified (always non-negative — SchedulerService.runWatcher
  // owns the -1 "errored" sentinel).
  async checkSlaBreaches(): Promise<number> {
    const now = new Date();
    const slaHours = this.systemConfig.getSlaApprovalHours();
    const breached = await this.reqRepo
      .createQueryBuilder('r')
      .where('r.status = :status', {
        status: RequisitionStatus.PENDING_SUPERVISOR,
      })
      .andWhere('r.slaDeadline < :now', { now })
      .andWhere('r.slaBreachNotifiedAt IS NULL')
      .getMany();

    if (breached.length === 0) return 0;

    const [admins, management] = await Promise.all([
      this.usersService.findByRole(UserRole.SYSTEM_ADMIN),
      this.usersService.findByRole(UserRole.MANAGEMENT),
    ]);
    const oversight = [...admins, ...management].map((u) => u.id);

    await Promise.all(
      breached.map(async (req) => {
        const targets = new Set<string>([req.requestedById, ...oversight]);
        if (req.supervisorId) targets.add(req.supervisorId);
        await Promise.all(
          [...targets].map((uid) =>
            this.notificationsService.notify(
              uid,
              NotificationAlertType.SLA_BREACH,
              'SLA Breach — Requisition Overdue',
              `Requisition ${req.requestNumber} has exceeded the ${slaHours}-hour approval SLA.`,
              req.id,
              'requisition',
            ),
          ),
        );
        // Alternate Approver (CLAUDE.md §5, §17) — resolve a usable alternate
        // BEFORE the stamp is written. The `slaBreachNotifiedAt` stamp is what
        // removes this row from the `slaBreachNotifiedAt IS NULL` query, so the
        // stamp and the reassignment MUST land in one write: a crash between two
        // separate writes would leave the requisition marked-as-handled yet
        // never reassigned. The breach notices above already reached the primary
        // (still `req.supervisorId` in memory), preserving spec §6.2 ordering.
        let current: UserEntity | null = null;
        let alt: UserEntity | null = null;
        if (req.alternateRoutedAt == null && req.supervisorId) {
          current = await this.usersService
            .findOne(req.supervisorId)
            .catch(() => null);
          const altId = current?.alternateApproverId ?? null;
          if (altId) {
            const candidate = await this.usersService
              .findOne(altId)
              .catch(() => null);
            // Never hand a request to its own requester (e.g. supervisor A's
            // request sits with B, and B's designated alternate is A).
            if (this.isUsableApprover(candidate, req.requestedById)) {
              alt = candidate;
            }
          }
        }

        await this.reqRepo.update(req.id, {
          slaBreachNotifiedAt: new Date(),
          ...(alt
            ? { supervisorId: alt.id, alternateRoutedAt: new Date() }
            : {}),
        });

        if (alt) {
          await this.notificationsService.notify(
            alt.id,
            NotificationAlertType.ALTERNATE_APPROVER,
            'Requisition Reassigned to You (Alternate Approver)',
            `Requisition ${req.requestNumber} was reassigned to you after its approval SLA passed with no decision from ${current!.firstName} ${current!.lastName}.`,
            req.id,
            'requisition',
          );
          const requester = await this.usersService
            .findOne(req.requestedById)
            .catch(() => null);
          await this.auditService.log({
            userId: req.requestedById,
            userRole: requester?.role ?? UserRole.EMPLOYEE,
            action: AuditAction.REQUISITION_REASSIGNED,
            affectedRecordId: req.id,
            affectedRecordType: 'requisition',
            ipAddress: '',
            metadata: {
              reason: 'sla_breach',
              primaryApproverId: current!.id,
              alternateApproverId: alt.id,
              systemInitiated: true,
            },
          });
        }
      }),
    );

    return breached.length;
  }

  // ── Pending-approval nudge — called by the same scheduled job ─────────────
  // SVC: Engage — Module 5 alert: a requisition still sitting in
  // pending_supervisor once it has burned through half the configured SLA
  // approval window — but before the deadline itself, since breached ones are
  // checkSlaBreaches' job — earns its nominated supervisor a single reminder.
  // Deduped via pendingNudgeNotifiedAt so a supervisor is nudged at most once
  // per requisition. Returns the count newly nudged (always non-negative —
  // SchedulerService.runWatcher owns the -1 "errored" sentinel).
  async checkPendingApprovalNudges(): Promise<number> {
    const now = new Date();
    const slaHours = this.systemConfig.getSlaApprovalHours();
    const nudgeThreshold = new Date(
      now.getTime() - (slaHours / 2) * 60 * 60 * 1000,
    );

    const pending = await this.reqRepo
      .createQueryBuilder('r')
      .where('r.status = :status', {
        status: RequisitionStatus.PENDING_SUPERVISOR,
      })
      .andWhere('r.submittedAt < :nudgeThreshold', { nudgeThreshold })
      .andWhere('r.slaDeadline >= :now', { now }) // breached ones: checkSlaBreaches
      .andWhere('r.pendingNudgeNotifiedAt IS NULL')
      .getMany();

    await Promise.all(
      pending.map(async (req) => {
        if (req.supervisorId) {
          await this.notificationsService.notify(
            req.supervisorId,
            NotificationAlertType.PENDING_APPROVAL,
            'Requisition Approaching its Approval SLA',
            `Requisition ${req.requestNumber} has been awaiting your approval for over ${Math.round(slaHours / 2)} hours.`,
            req.id,
            'requisition',
          );
        }
        await this.reqRepo.update(req.id, {
          pendingNudgeNotifiedAt: new Date(),
        });
      }),
    );

    return pending.length;
  }
}
