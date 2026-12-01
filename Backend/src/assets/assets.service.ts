import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { AssetEntity } from './entities/asset.entity';
import { AssetTransactionEntity } from './entities/asset-transaction.entity';
import { AssetDisposalEntity } from './entities/asset-disposal.entity';
import type {
  DisposalDecisionDto,
  DisposalRecommendationDto,
} from './dto/disposal.dto';
import { AuditService } from '../audit/audit.service';
import { HolderSummary, UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateAssetDto } from './dto/create-asset.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';
import { UpdateLifecycleDto } from './dto/update-lifecycle.dto';
import {
  AssetClass,
  AssetCondition,
  AssetStatus,
  AssetType,
  AuditAction,
  NotificationAlertType,
  RepairOutcome,
  RequisitionStatus,
  UserRole,
} from '../../../packages/shared/src/enums';
import { classifyRegisteredAsset } from '../../../packages/shared/src/utils/asset-classification';
import { SystemConfigService } from '../system-config/system-config.service';
import { REPEAT_REPAIR_WINDOW_MONTHS } from '../../../packages/shared/src/constants';
import {
  ReplacementEligibility,
  replacementEligibility,
} from './replacement-eligibility';
import {
  AssetRepairsService,
  RepairContext,
  repairDueDate,
} from './asset-repairs.service';
import { CompleteRepairDto, IssueLoanerDto } from './dto/repair.dto';
import { UserEntity } from '../users/entities/user.entity';
import { formatPrintDate, type PrintableRecord } from '../reports/record-print';
import { resolveAssetTypeScope } from '../common/utils/asset-type-scope.util';

/**
 * The asset's condition after a lifecycle move. Before this, nothing updated
 * it: an item under repair still read "serviceable", and a fixed one could
 * still read "for repair" — which also fed replacement eligibility.
 *   → under_repair                     serviceable becomes for_repair
 *   under_repair → issued / available  serviceable (it was repaired)
 *   under_repair → flagged for disposal unserviceable
 *   flagged for disposal → available   serviceable (restored to stock: found,
 *                                      or flagged in error — a justification is
 *                                      required, and an item that turns out to
 *                                      be damaged is flagged for repair next)
 * An explicit override (e.g. a damaged item written off) wins.
 */
export function conditionAfter(
  from: AssetStatus,
  to: AssetStatus,
  current: AssetCondition,
  override?: AssetCondition,
): AssetCondition {
  if (override) return override;
  if (to === AssetStatus.UNDER_REPAIR) {
    return current === AssetCondition.SERVICEABLE
      ? AssetCondition.FOR_REPAIR
      : current;
  }
  if (from === AssetStatus.UNDER_REPAIR) {
    return to === AssetStatus.FLAGGED_FOR_DISPOSAL
      ? AssetCondition.UNSERVICEABLE
      : AssetCondition.SERVICEABLE;
  }
  // Back in stock: an "available" item must not sit there marked unserviceable.
  if (
    from === AssetStatus.FLAGGED_FOR_DISPOSAL &&
    to === AssetStatus.AVAILABLE
  ) {
    return AssetCondition.SERVICEABLE;
  }
  return current;
}

/** Requisition states in which a replacement is still in flight. */
export const OPEN_REQUISITION_STATUSES = [
  RequisitionStatus.PENDING_SUPERVISOR,
  RequisitionStatus.PENDING_FULFILLMENT,
  RequisitionStatus.ON_HOLD,
];

// ─── State Machine ─────────────────────────────────────────────────────────
// Valid asset lifecycle transitions per CLAUDE.md section 5.4:
//
//   [Registered] → [Available] → [Issued] → [Returned] → [Available]
//                      │              │
//                      │              └──[Under Repair] → [Available]
//                      │
//                      └──[Transferred] → [Available (new location)]
//                      └──[Flagged for Disposal] → [Disposed]

/**
 * Whether an edit left a field as it was. The stored value and the submitted one
 * come in different shapes (a Date vs "2025-08-12T00:00:00.000Z", "46500.00" vs
 * 46500), so compare what they mean, not how they are written.
 */
function sameFieldValue(stored: unknown, submitted: unknown): boolean {
  const text = (v: unknown): string => {
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return '';
  };
  const a = text(stored);
  const b = text(submitted);
  if (a === b) return true;
  if (
    a !== '' &&
    b !== '' &&
    !Number.isNaN(Number(a)) &&
    !Number.isNaN(Number(b))
  ) {
    return Number(a) === Number(b);
  }
  const day = /^\d{4}-\d{2}-\d{2}/;
  return day.test(a) && day.test(b) && a.slice(0, 10) === b.slice(0, 10);
}

const VALID_TRANSITIONS: Record<string, AssetStatus[]> = {
  [AssetStatus.REGISTERED]: [
    AssetStatus.AVAILABLE,
    AssetStatus.FLAGGED_FOR_DISPOSAL,
  ],
  [AssetStatus.AVAILABLE]: [
    AssetStatus.ISSUED,
    AssetStatus.TRANSFERRED,
    AssetStatus.UNDER_REPAIR,
    AssetStatus.FLAGGED_FOR_DISPOSAL,
  ],
  [AssetStatus.ISSUED]: [
    AssetStatus.RETURNED,
    AssetStatus.UNDER_REPAIR,
    AssetStatus.FLAGGED_FOR_DISPOSAL,
  ],
  [AssetStatus.RETURNED]: [AssetStatus.AVAILABLE, AssetStatus.UNDER_REPAIR],
  [AssetStatus.TRANSFERRED]: [AssetStatus.AVAILABLE],
  // ISSUED here only hands a repaired item back to the holder who still
  // carries it (updateLifecycle enforces that); anyone else gets it via AVAILABLE.
  [AssetStatus.UNDER_REPAIR]: [
    AssetStatus.ISSUED,
    AssetStatus.AVAILABLE,
    AssetStatus.FLAGGED_FOR_DISPOSAL,
  ],
  // AVAILABLE here is a reversal — an item reported lost that turned up, or a
  // flag raised in error — and needs a written justification like the flag did
  // (updateLifecycle enforces it). DISPOSED stays terminal.
  [AssetStatus.FLAGGED_FOR_DISPOSAL]: [
    AssetStatus.DISPOSED,
    AssetStatus.AVAILABLE,
  ],
  [AssetStatus.DISPOSED]: [], // Terminal state — no further transitions
};

const CATALOGUE_ITEMS_MAX = 100;

/** One requestable line in the requisition item picker. */
export interface CatalogueItem {
  itemDescription: string;
  brand: string | null;
  itemCode: string | null;
  assetType: AssetType;
  assetClass: AssetClass;
  isSupply: boolean;
  /** Units available (PPE/SEP) or quantity on hand (IES). */
  available: number;
  conditions: string[];
  locations: string[];
}

interface RawCatalogueRow {
  itemDescription: string;
  brand: string | null;
  itemCode: string | null;
  assetType: AssetType;
  assetClass: AssetClass;
  units: string;
  quantity: string;
  conditions: string | null;
  locations: string | null;
}

// Map each transition to its corresponding audit action
const TRANSITION_AUDIT_ACTION: Record<string, AuditAction> = {
  [AssetStatus.AVAILABLE]: AuditAction.ASSET_UPDATED,
  [AssetStatus.ISSUED]: AuditAction.ASSET_ISSUED,
  [AssetStatus.RETURNED]: AuditAction.ASSET_RETURNED,
  [AssetStatus.TRANSFERRED]: AuditAction.ASSET_TRANSFERRED,
  [AssetStatus.UNDER_REPAIR]: AuditAction.ASSET_FLAGGED_REPAIR,
  [AssetStatus.FLAGGED_FOR_DISPOSAL]: AuditAction.ASSET_FLAGGED_DISPOSAL,
  [AssetStatus.DISPOSED]: AuditAction.ASSET_DISPOSED,
};

const disposalCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Manila',
});

function disposalCompletion(dto: UpdateLifecycleDto) {
  const date = dto.disposalDate;
  const method = dto.disposalMethod?.trim();
  const reference = dto.disposalReference?.trim();
  if (!date || !method || !reference || dto.disposalConfirmed !== true) {
    throw new BadRequestException(
      'Enter the disposal date, method and document reference, and confirm disposal is complete.',
    );
  }
  if (date > disposalCalendar.format(new Date())) {
    throw new BadRequestException('The disposal date cannot be in the future.');
  }
  return { date, method, reference };
}

export interface UploadedAssetPhoto {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}

// SVC: Obtain/Build & Deliver and Support — asset registry and lifecycle management

@Injectable()
export class AssetsService {
  constructor(
    @InjectRepository(AssetEntity)
    private readonly assetRepo: Repository<AssetEntity>,
    @InjectRepository(AssetTransactionEntity)
    private readonly txRepo: Repository<AssetTransactionEntity>,
    private readonly auditService: AuditService,
    private readonly usersService: UsersService,
    private readonly notificationsService: NotificationsService,
    private readonly systemConfig: SystemConfigService,
    private readonly repairs: AssetRepairsService,
  ) {}

  // ── List all assets (paginated, optional search + status filter) ──────────
  async findAll(
    page = 1,
    limit = 20,
    search?: string,
    status?: string,
    assetTypeScope?: AssetType[],
    requestedAssetType?: string,
    requestedAssetClass?: string,
    custody = false,
    disposalQueue = false,
    excludeDisposed = false,
  ) {
    // Narrow within the caller's already-authorized scope only — never widen
    // it. Property Custodian's UI splits Fixed and Supplies into separate
    // list tabs; this lets either tab ask for just its own subtype. Reassigns
    // the existing `assetTypeScope` param in place so the WHERE-clause
    // construction below (and every test already covering it) needs zero
    // changes.
    if (requestedAssetType) {
      if (!Object.values(AssetType).includes(requestedAssetType as AssetType)) {
        throw new BadRequestException('Invalid assetType filter.');
      }
      if (
        assetTypeScope &&
        !assetTypeScope.includes(requestedAssetType as AssetType)
      ) {
        throw new ForbiddenException('Not authorized for this asset type.');
      }
      assetTypeScope = [requestedAssetType as AssetType];
    }

    const qb = this.assetRepo
      .createQueryBuilder('a')
      .orderBy('a.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (assetTypeScope && assetTypeScope.length > 0) {
      qb.andWhere('a.assetType IN (:...assetTypeScope)', { assetTypeScope });
    }

    if (status) {
      qb.andWhere('a.status = :status', { status: status.toLowerCase() });
    }
    if (excludeDisposed) {
      qb.andWhere('a.status != :disposedStatus', {
        disposedStatus: AssetStatus.DISPOSED,
      });
    }

    if (custody) {
      qb.andWhere(
        'a.assetClass != :suppliesClass AND a.assetType != :suppliesType',
        {
          suppliesClass: AssetClass.IES,
          suppliesType: AssetType.SUPPLIES,
        },
      );
      qb.addOrderBy('a.id', 'DESC');
    }
    if (disposalQueue) {
      qb.andWhere(
        'a.status = :disposalStatus AND a.condition = :disposalCondition',
        {
          disposalStatus: AssetStatus.FLAGGED_FOR_DISPOSAL,
          disposalCondition: AssetCondition.UNSERVICEABLE,
        },
      );
      qb.addOrderBy('a.id', 'DESC');
    }

    if (requestedAssetClass) {
      if (
        !Object.values(AssetClass).includes(requestedAssetClass as AssetClass)
      ) {
        throw new BadRequestException('Invalid assetClass filter.');
      }
      qb.andWhere('a.assetClass = :assetClass', {
        assetClass: requestedAssetClass,
      });
    }

    if (search) {
      const q = `%${search}%`;
      qb.andWhere(
        '(LOWER(a.itemDescription) LIKE LOWER(:q) OR LOWER(a.propertyNumber) LIKE LOWER(:q) OR LOWER(a.serialNumber) LIKE LOWER(:q) OR LOWER(a.brand) LIKE LOWER(:q))',
        { q },
      );
    }

    const [rows, total] = await qb.getManyAndCount();
    const data = await this.withTransferDestinations(
      await this.withHolders(rows),
    );
    const issuances = new Map(
      (custody && data.length
        ? await this.findLatestIssuances(data.map((asset) => asset.id))
        : []
      ).map((issue) => [issue.assetId, issue]),
    );
    return {
      data: custody
        ? data.map((asset) => ({
            ...asset,
            lastIssuedAt: issuances.get(asset.id)?.issuedAt ?? null,
            lastIssuedFor: issuances.get(asset.id)?.requestNumber ?? null,
            lastIssuedRequisitionId:
              issuances.get(asset.id)?.requisitionId ?? null,
          }))
        : data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private findLatestIssuances(assetIds: string[]) {
    // Earlier handovers recorded their asset IDs on the fulfillment audit in
    // the same transaction. Newer handovers also record the exact issue ID.
    return this.assetRepo.manager.query<
      {
        assetId: string;
        issuedAt: Date;
        requestNumber: string | null;
        requisitionId: string | null;
      }[]
    >(
      `SELECT issue.asset_id AS "assetId", issue.timestamp AS "issuedAt",
              COALESCE(source.request_number, previous.request_number) AS "requestNumber",
              COALESCE(source.id, previous.id) AS "requisitionId"
       FROM (
         SELECT DISTINCT ON (asset_id) id, asset_id, performed_by_id, timestamp
         FROM asset_transactions
         WHERE asset_id = ANY($1::uuid[]) AND action = $2
         ORDER BY asset_id, timestamp DESC, id DESC
       ) issue
       LEFT JOIN LATERAL (
         SELECT req.id, req.request_number
         FROM audit_logs log
         JOIN requisitions req ON req.id::text = log.metadata->>'requisitionId'
         WHERE log.action = $4 AND log.affected_record_id = issue.asset_id
           AND log.metadata->>'assetTransactionId' = issue.id::text
         LIMIT 1
       ) source ON TRUE
       LEFT JOIN LATERAL (
         SELECT req.id, req.request_number
         FROM audit_logs log
         JOIN requisitions req ON req.id = log.affected_record_id
         WHERE log.action = $3 AND log.affected_record_type = 'requisition'
           AND log.timestamp = issue.timestamp AND log.user_id = issue.performed_by_id
           AND log.metadata->'fulfilledItems'
             @> jsonb_build_array(jsonb_build_object('assetId', issue.asset_id::text))
         ORDER BY log.id
         LIMIT 1
       ) previous ON source.request_number IS NULL`,
      [
        assetIds,
        AuditAction.ASSET_ISSUED,
        AuditAction.REQUISITION_FULFILLED,
        AuditAction.ASSET_ISSUED,
      ],
    );
  }

  // A transferred asset still shows the place it left until it arrives, so the
  // list says where it went: the destination of its latest transfer. One batched
  // lookup, and none at all when nothing in the page is transferred.
  private async withTransferDestinations<
    T extends { id: string; status?: AssetStatus },
  >(assets: T[]): Promise<Array<T & { transferredTo: string | null }>> {
    const transferred = assets
      .filter((a) => a.status === AssetStatus.TRANSFERRED)
      .map((a) => a.id);
    const latest = new Map<string, string>();
    if (transferred.length > 0) {
      const moves = await this.txRepo.find({
        where: {
          assetId: In(transferred),
          action: AuditAction.ASSET_TRANSFERRED,
        },
        order: { timestamp: 'DESC' },
      });
      for (const move of moves) {
        if (move.toLocation && !latest.has(move.assetId)) {
          latest.set(move.assetId, move.toLocation);
        }
      }
    }
    return assets.map((a) => ({
      ...a,
      transferredTo: latest.get(a.id) ?? null,
    }));
  }

  // Custody & Issuance has to say who holds each asset, but the list only has the
  // holder's id. One batched lookup (name + employee ID only) rather than a join,
  // so the entity stays free of a user relation and nothing else about the person
  // leaves the service.
  private async withHolders<T extends { custodianId: string | null }>(
    assets: T[],
  ): Promise<Array<T & { custodian: HolderSummary | null }>> {
    const heldBy = assets
      .map((a) => a.custodianId)
      .filter((id): id is string => id !== null);
    const found =
      heldBy.length > 0
        ? await this.usersService.findHolderSummaries(heldBy)
        : [];
    const holders = new Map(found.map((h) => [h.id, h]));
    return assets.map((a) => ({
      ...a,
      custodian: a.custodianId ? (holders.get(a.custodianId) ?? null) : null,
    }));
  }

  // Available inventory for custodians.
  async findCatalogue(page = 1, limit = 20) {
    const [data, total] = await this.assetRepo.findAndCount({
      where: { status: AssetStatus.AVAILABLE },
      order: { itemDescription: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // Employee suggestions include items regardless of quantity or availability.
  async findEmployeeItemNames(
    assetType: AssetType.FIXED | AssetType.SUPPLIES,
    search?: string,
  ): Promise<string[]> {
    const name = 'BTRIM(a.itemDescription)';
    const normalizedName = `LOWER(${name})`;
    const query = this.assetRepo
      .createQueryBuilder('a')
      .select(`MIN(${name})`, 'name')
      .where('a.assetType = :assetType', { assetType })
      .andWhere('a.assetType IN (:...types)', {
        types: [AssetType.FIXED, AssetType.SUPPLIES],
      })
      .andWhere('a.status <> :disposed', { disposed: AssetStatus.DISPOSED })
      .andWhere(`${name} <> ''`);
    const term = search?.trim();
    if (term) {
      query.andWhere(`STRPOS(${normalizedName}, LOWER(:term)) > 0`, { term });
    }

    const rows = await query
      .groupBy(normalizedName)
      .orderBy(normalizedName, 'ASC')
      .limit(30)
      .getRawMany<{ name: string }>();
    return rows.map((row) => row.name);
  }

  // Identical items collapse into one row for custodians' stock checks.
  // Supplies sum their quantity on hand, and asset identifiers stay private.
  async findCatalogueItems(opts: {
    search?: string;
    assetType?: string;
    assetClass?: string;
    limit?: number;
  }): Promise<CatalogueItem[]> {
    const { search, assetType, assetClass } = opts;
    if (
      assetType &&
      !Object.values(AssetType).includes(assetType as AssetType)
    ) {
      throw new BadRequestException('Invalid assetType filter.');
    }
    if (
      assetClass &&
      !Object.values(AssetClass).includes(assetClass as AssetClass)
    ) {
      throw new BadRequestException('Invalid assetClass filter.');
    }
    const limit = Math.min(
      Math.max(Number(opts.limit) || 50, 1),
      CATALOGUE_ITEMS_MAX,
    );

    const qb = this.assetRepo
      .createQueryBuilder('a')
      .select('a.itemDescription', 'itemDescription')
      .addSelect('a.brand', 'brand')
      .addSelect('MIN(a.itemCode)', 'itemCode')
      .addSelect('a.assetType', 'assetType')
      .addSelect('a.assetClass', 'assetClass')
      .addSelect('COUNT(*)', 'units')
      .addSelect('COALESCE(SUM(a.quantity), 0)', 'quantity')
      // chr(31) (ASCII unit separator) — location text itself contains commas.
      .addSelect(
        'STRING_AGG(DISTINCT a.condition::text, chr(31))',
        'conditions',
      )
      .addSelect(
        'STRING_AGG(DISTINCT COALESCE(a.officeLocation, a.officeOrSection), chr(31))',
        'locations',
      )
      .where('a.status = :status', { status: AssetStatus.AVAILABLE })
      .andWhere('(a.assetClass <> :ies OR a.quantity > 0)', {
        ies: AssetClass.IES,
      });

    if (assetType) qb.andWhere('a.assetType = :assetType', { assetType });
    if (assetClass) qb.andWhere('a.assetClass = :assetClass', { assetClass });
    if (search?.trim()) {
      qb.andWhere(
        '(LOWER(a.itemDescription) LIKE LOWER(:q) OR LOWER(a.brand) LIKE LOWER(:q) OR LOWER(a.itemCode) LIKE LOWER(:q))',
        { q: `%${search.trim()}%` },
      );
    }

    const rows = await qb
      .groupBy('a.itemDescription')
      .addGroupBy('a.brand')
      .addGroupBy('a.assetType')
      .addGroupBy('a.assetClass')
      .orderBy('a.itemDescription', 'ASC')
      .limit(limit)
      .getRawMany<RawCatalogueRow>();

    const split = (s: string | null) =>
      (s ?? '')
        .split('\u001f')
        .map((x) => x.trim())
        .filter(Boolean);

    return rows.map((r) => {
      const isSupply = r.assetClass === AssetClass.IES;
      return {
        itemDescription: r.itemDescription,
        brand: r.brand ?? null,
        itemCode: r.itemCode ?? null,
        assetType: r.assetType,
        assetClass: r.assetClass,
        isSupply,
        available: Number(isSupply ? r.quantity : r.units),
        conditions: split(r.conditions),
        locations: split(r.locations),
      };
    });
  }

  // ── Does live inventory hold this item right now? ─────────────────────────
  // Used at requisition submission to tag each line inInventory, so the
  // custodian can tell picked-from-stock lines from typed-in ones.
  async isInCatalogue(
    itemDescription: string,
    assetType: AssetType,
    assetClass?: AssetClass,
    catalogueBrand?: string,
  ): Promise<boolean> {
    const query = this.assetRepo
      .createQueryBuilder('a')
      .where('a.status = :status', { status: AssetStatus.AVAILABLE })
      .andWhere('LOWER(TRIM(a.itemDescription)) = :desc', {
        desc: itemDescription.trim().toLowerCase(),
      })
      .andWhere('a.assetType = :assetType', { assetType })
      .andWhere('(a.assetClass <> :ies OR a.quantity > 0)', {
        ies: AssetClass.IES,
      });
    if (assetClass)
      query.andWhere('a.assetClass = :assetClass', { assetClass });
    if (catalogueBrand !== undefined)
      query.andWhere("COALESCE(a.brand, '') = :catalogueBrand", {
        catalogueBrand,
      });
    return (await query.getCount()) > 0;
  }

  // ── Asset stats — IT Personnel & Management dashboard counts ──────────────
  // SVC: Improve — inventory overview KPIs
  async getStats(assetTypeScope?: AssetType[]): Promise<{
    total: number;
    available: number;
    issued: number;
    returned: number;
    underRepair: number;
    flaggedForDisposal: number;
    transferred: number;
    disposed: number;
    byClass: Record<string, number>;
    byType: Record<string, number>;
    inventoryByType: Record<string, number>;
  }> {
    const hasScope = !!assetTypeScope && assetTypeScope.length > 0;

    // Count by status
    const statusQb = this.assetRepo
      .createQueryBuilder('a')
      .select('a.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('a.status');
    if (hasScope) {
      statusQb.andWhere('a.assetType IN (:...assetTypeScope)', {
        assetTypeScope,
      });
    }
    const statusRows = await statusQb.getRawMany<{
      status: string;
      count: string;
    }>();

    // Count by asset class
    const classQb = this.assetRepo
      .createQueryBuilder('a')
      .select('a.assetClass', 'assetClass')
      .addSelect('COUNT(*)', 'count')
      .groupBy('a.assetClass');
    if (hasScope) {
      classQb.andWhere('a.assetType IN (:...assetTypeScope)', {
        assetTypeScope,
      });
    }
    const classRows = await classQb.getRawMany<{
      assetClass: string;
      count: string;
    }>();

    // Count by asset type
    const typeQb = this.assetRepo
      .createQueryBuilder('a')
      .select('a.assetType', 'assetType')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        'COUNT(*) FILTER (WHERE a.status != :disposedStatus)',
        'inventoryCount',
      )
      .setParameter('disposedStatus', AssetStatus.DISPOSED)
      .groupBy('a.assetType');
    if (hasScope) {
      typeQb.andWhere('a.assetType IN (:...assetTypeScope)', {
        assetTypeScope,
      });
    }
    const typeRows = await typeQb.getRawMany<{
      assetType: string;
      count: string;
      inventoryCount: string;
    }>();

    const byStatus: Record<string, number> = {};
    statusRows.forEach((r) => {
      byStatus[r.status] = Number.parseInt(r.count, 10);
    });

    const byClass: Record<string, number> = {};
    classRows.forEach((r) => {
      byClass[r.assetClass] = Number.parseInt(r.count, 10);
    });

    const byType: Record<string, number> = {};
    const inventoryByType: Record<string, number> = {};
    typeRows.forEach((r) => {
      byType[r.assetType] = Number.parseInt(r.count, 10);
      inventoryByType[r.assetType] = Number.parseInt(r.inventoryCount, 10);
    });

    const total = Object.values(byStatus).reduce((s, c) => s + c, 0);

    return {
      total,
      available: byStatus[AssetStatus.AVAILABLE] ?? 0,
      issued: byStatus[AssetStatus.ISSUED] ?? 0,
      returned: byStatus[AssetStatus.RETURNED] ?? 0,
      underRepair: byStatus[AssetStatus.UNDER_REPAIR] ?? 0,
      flaggedForDisposal: byStatus[AssetStatus.FLAGGED_FOR_DISPOSAL] ?? 0,
      transferred: byStatus[AssetStatus.TRANSFERRED] ?? 0,
      disposed: byStatus[AssetStatus.DISPOSED] ?? 0,
      byClass,
      byType,
      inventoryByType,
    };
  }

  // ── Single asset with full lifecycle history ───────────────────────────────
  // `assetTypeScope`, when provided, restricts which asset types the caller
  // may read/act on (mirrors findAll()'s scoping — see asset-type-scope.util).
  // Every write-side method below routes through here first, so an
  // out-of-scope asset is rejected before any mutation is attempted.
  // ── Assets assigned to one user ────────────────────────────────────────────
  // SVC: Engage — the holder's own accountability view.
  /**
   * The caller's assets, each with whether a replacement may be requisitioned
   * for it (same rule RequisitionsService.create enforces) and the number of an
   * already-open replacement requisition, so the UI never offers a second one.
   */
  async findMine(userId: string): Promise<
    Array<
      AssetEntity & {
        replacement: ReplacementEligibility & {
          openRequestNumber: string | null;
        };
        /** While under repair: where it is and when it is due back. */
        repair: {
          serviceType: string;
          serviceProvider: string | null;
          openedAt: Date;
          dueDate: string;
        } | null;
      }
    >
  > {
    const assets = await this.assetRepo.find({
      where: { custodianId: userId },
      order: { updatedAt: 'DESC' },
    });
    if (assets.length === 0) return [];

    // Raw table read (not RequisitionEntity) keeps AssetsService free of an
    // import on the requisitions module, which already depends on this one.
    const open: Array<{ assetId: string; requestNumber: string }> =
      await this.assetRepo.manager
        .createQueryBuilder()
        .select('r.replaced_asset_id', 'assetId')
        .addSelect('r.request_number', 'requestNumber')
        .from('requisitions', 'r')
        .where('r.replaced_asset_id IN (:...ids)', {
          ids: assets.map((a) => a.id),
        })
        .andWhere('r.status IN (:...statuses)', {
          statuses: OPEN_REQUISITION_STATUSES,
        })
        .getRawMany();

    const eligibility = await this.replacementEligibilityFor(assets);
    const repairs = await this.repairs.openForAssets(
      assets
        .filter((a) => a.status === AssetStatus.UNDER_REPAIR)
        .map((a) => a.id),
    );
    return assets.map((asset) => {
      const repair = repairs.get(asset.id);
      return Object.assign(asset, {
        replacement: {
          ...eligibility.get(asset.id)!,
          openRequestNumber:
            open.find((r) => r.assetId === asset.id)?.requestNumber ?? null,
        },
        repair: repair
          ? {
              serviceType: repair.serviceType,
              serviceProvider: repair.serviceProvider,
              openedAt: repair.openedAt,
              dueDate: repairDueDate(repair),
            }
          : null,
      });
    });
  }

  /**
   * Replacement eligibility for each asset, keyed by id — the one place that
   * gathers the inputs (config thresholds, recent repair counts), so the
   * holder's button and RequisitionsService's guard always agree.
   */
  async replacementEligibilityFor(
    assets: AssetEntity[],
  ): Promise<Map<string, ReplacementEligibility>> {
    const usefulLife = this.systemConfig.getUsefulLifeYears();
    const limit = this.systemConfig.getRepeatRepairLimit();
    const counts = await this.recentRepairCounts(assets.map((a) => a.id));
    const now = Date.now();
    return new Map(
      assets.map((a) => [
        a.id,
        replacementEligibility(a, usefulLife, now, {
          count: counts.get(a.id) ?? 0,
          limit,
        }),
      ]),
    );
  }

  /** Completed repairs per asset within the repeat-repair look-back window. */
  recentRepairCounts(assetIds: string[]): Promise<Map<string, number>> {
    const since = new Date();
    since.setUTCMonth(since.getUTCMonth() - REPEAT_REPAIR_WINDOW_MONTHS);
    return this.repairs.repairedCountsSince(assetIds, since);
  }

  /**
   * Held assets that already qualify for a replacement but have no open
   * replacement requisition — the custodians' watch list.
   * SVC: Improve — surfaces items that keep failing or have aged out.
   */
  async replacementCandidates(assetTypeScope?: AssetType[]) {
    const qb = this.assetRepo
      .createQueryBuilder('a')
      .where('a.custodianId IS NOT NULL')
      .andWhere('a.status IN (:...statuses)', {
        statuses: [AssetStatus.ISSUED, AssetStatus.FLAGGED_FOR_DISPOSAL],
      });
    if (assetTypeScope && assetTypeScope.length > 0) {
      qb.andWhere('a.assetType IN (:...scope)', { scope: assetTypeScope });
    }
    const held = await qb.getMany();
    if (held.length === 0) return [];

    const [eligibility, counts, open] = await Promise.all([
      this.replacementEligibilityFor(held),
      this.recentRepairCounts(held.map((a) => a.id)),
      this.assetRepo.manager
        .createQueryBuilder()
        .select('r.replaced_asset_id', 'assetId')
        .from('requisitions', 'r')
        .where('r.replaced_asset_id IN (:...ids)', {
          ids: held.map((a) => a.id),
        })
        .andWhere('r.status IN (:...statuses)', {
          statuses: OPEN_REQUISITION_STATUSES,
        })
        .getRawMany<{ assetId: string }>(),
    ]);
    const requested = new Set(open.map((r) => r.assetId));
    const due = held.filter(
      (a) => eligibility.get(a.id)?.eligible && !requested.has(a.id),
    );
    const holders = await Promise.all(
      [...new Set(due.map((a) => a.custodianId!))].map((id) =>
        this.usersService.findOne(id).catch(() => null),
      ),
    );
    const byId = new Map(
      holders.filter((u): u is UserEntity => !!u).map((u) => [u.id, u]),
    );
    return due.map((a) => {
      const holder = byId.get(a.custodianId!);
      return {
        id: a.id,
        itemDescription: a.itemDescription,
        propertyNumber: a.propertyNumber ?? null,
        assetType: a.assetType,
        assetClass: a.assetClass,
        status: a.status,
        condition: a.condition,
        acquisitionDate: a.acquisitionDate ?? null,
        // Name + employee ID only (CLAUDE.md §8.4).
        holder: holder
          ? {
              name: `${holder.firstName} ${holder.lastName}`.trim(),
              employeeId: holder.employeeId,
            }
          : null,
        repairsInWindow: counts.get(a.id) ?? 0,
        eligibility: eligibility.get(a.id)!,
      };
    });
  }

  async findByInventoryTag(
    value: string | undefined,
    assetTypeScope?: AssetType[],
  ) {
    const tag = typeof value === 'string' ? value.trim() : '';
    if (!tag || tag.length > 255) {
      throw new BadRequestException(
        'Enter a valid barcode, QR value, or property number.',
      );
    }
    const query = this.assetRepo
      .createQueryBuilder('asset')
      .where(
        '(LOWER(asset.barcodeValue) = LOWER(:tag) OR LOWER(asset.qrCode) = LOWER(:tag) OR LOWER(asset.propertyNumber) = LOWER(:tag))',
        { tag },
      );
    if (assetTypeScope?.length) {
      query.andWhere('asset.assetType IN (:...assetTypes)', {
        assetTypes: assetTypeScope,
      });
    }
    const matches = await query.take(2).getMany();
    if (!matches.length)
      throw new NotFoundException('No asset found with that inventory tag.');
    if (matches.length > 1)
      throw new ConflictException(
        'This inventory tag matches multiple assets. Use the property number on the label.',
      );
    return matches[0];
  }

  async findOne(
    id: string,
    assetTypeScope?: AssetType[],
  ): Promise<AssetEntity> {
    const asset = await this.assetRepo.findOne({
      where: { id },
      relations: { locationHistory: true },
    });
    if (!asset)
      throw new NotFoundException(`Asset with ID "${id}" was not found`);
    if (
      assetTypeScope &&
      assetTypeScope.length > 0 &&
      !assetTypeScope.includes(asset.assetType)
    ) {
      throw new ForbiddenException(
        `Asset "${id}" has asset type "${asset.assetType}", which is outside ` +
          `your permitted scope [${assetTypeScope.join(', ')}]`,
      );
    }
    return asset;
  }

  async custodyPrintRecord(
    id: string,
    assetTypeScope?: AssetType[],
  ): Promise<PrintableRecord> {
    const asset = await this.findOne(id, assetTypeScope);
    if (
      asset.assetType === AssetType.SUPPLIES ||
      asset.assetClass === AssetClass.IES
    ) {
      throw new BadRequestException(
        'Custody records apply to ICT and fixed assets.',
      );
    }

    const [[{ custodian }], [issue]] = await Promise.all([
      this.withHolders([asset]),
      this.findLatestIssuances([id]),
    ]);
    const holder = custodian
      ? `${custodian.name} (${custodian.employeeId})`
      : 'Not issued';
    const location = [asset.officeOrSection, asset.officeLocation]
      .filter(Boolean)
      .join(' / ');
    return {
      kind: 'custody',
      recordId: id,
      title: 'ASSET CUSTODY RECORD',
      reference: asset.propertyNumber || asset.id,
      status: asset.status.replaceAll('_', ' '),
      facts: [
        { label: 'Asset', value: asset.itemDescription },
        {
          label: 'Property number',
          value: asset.propertyNumber || 'Not recorded',
        },
        { label: 'Serial number', value: asset.serialNumber || 'Not recorded' },
        { label: 'Asset type', value: asset.assetType },
        { label: 'Location', value: location || 'Not recorded' },
        { label: 'Condition', value: asset.condition.replaceAll('_', ' ') },
        { label: 'Held by', value: holder },
        {
          label: 'Last issued',
          value: issue?.issuedAt
            ? formatPrintDate(issue.issuedAt)
            : 'Not recorded',
        },
        {
          label: 'Requisition no.',
          value: issue?.requestNumber ?? 'Not recorded',
        },
        {
          label: 'Expected return',
          value: asset.expectedReturnDate
            ? formatPrintDate(new Date(asset.expectedReturnDate))
            : 'Not recorded',
        },
      ],
      notes: [],
      events: [],
      signatories: [
        {
          label: 'Asset holder',
          name: custodian?.name ?? '',
          role: 'Asset holder',
        },
        { label: 'Asset custodian', name: '', role: 'Asset custodian' },
      ],
    };
  }

  // ── Register new asset (IT Personnel only) ────────────────────────────────
  // SVC: Obtain/Build — asset registration with all CICC-required fields
  async create(
    dto: CreateAssetDto,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
  ): Promise<AssetEntity> {
    // No existing record to run findOne()'s scope check against yet — check
    // the incoming DTO's assetType directly before anything is persisted.
    if (
      assetTypeScope &&
      assetTypeScope.length > 0 &&
      !assetTypeScope.includes(dto.assetType)
    ) {
      throw new ForbiddenException(
        `Cannot register an asset of type "${dto.assetType}"; your role is ` +
          `permitted to register [${assetTypeScope.join(', ')}] only`,
      );
    }
    const assetClass = classifyRegisteredAsset(
      dto.assetType,
      dto.acquisitionCost,
    );
    if (
      dto.condition === AssetCondition.UNSERVICEABLE ||
      dto.condition === AssetCondition.FOR_DISPOSAL
    ) {
      throw new BadRequestException(
        'Register the asset first, then record its assessment with Mark Unserviceable.',
      );
    }
    if (!assetClass) {
      throw new BadRequestException(
        'A positive acquisition cost per item is required to classify ICT and Fixed assets as PPE or SEP',
      );
    }
    const asset = this.assetRepo.create({
      ...dto,
      assetClass,
      status: AssetStatus.REGISTERED,
    });
    const saved = await this.assetRepo.save(asset);

    // Every creation must generate an audit log entry (CLAUDE.md section 8.3)
    await this.auditService.log({
      userId: performedById,
      userRole,
      action: AuditAction.ASSET_CREATED,
      affectedRecordId: saved.id,
      affectedRecordType: 'asset',
      ipAddress,
      metadata: {
        propertyNumber: saved.propertyNumber,
        assetClass: saved.assetClass,
        assetType: saved.assetType,
      },
    });

    return saved;
  }

  // ── Update editable asset fields (IT Personnel only) ─────────────────────
  // SVC: Deliver and Support — correction of asset record details
  async update(
    id: string,
    dto: UpdateAssetDto,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
  ): Promise<AssetEntity> {
    const existing = await this.findOne(id, assetTypeScope); // throws Not Found / Forbidden
    if (dto.condition !== undefined && dto.condition !== existing.condition) {
      if (
        [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.DISPOSED].includes(
          existing.status,
        )
      ) {
        throw new BadRequestException(
          'The condition is recorded in the disposal history.',
        );
      }
      if (
        [AssetCondition.UNSERVICEABLE, AssetCondition.FOR_DISPOSAL].includes(
          dto.condition,
        )
      ) {
        throw new BadRequestException(
          'Use Mark Unserviceable in Update Lifecycle so the assessment is recorded with its reason.',
        );
      }
    }

    // Re-arm the low-stock dedup stamp: whenever a PATCH moves an IES supply
    // line back above its reorder level — by raising quantity, by LOWERING
    // reorderLevel, or both — clear lowStockNotifiedAt so checkLowStock() can
    // alert again the next time it runs low. Evaluated against the effective
    // post-patch state (patch value wins, else the stored value, else the
    // system default), so a reorderLevel-only PATCH that lifts a line out of
    // "low" still re-arms it instead of leaving the stamp stuck forever.
    // Reuses the asset already loaded above rather than issuing a second
    // findOne.
    const patch: UpdateAssetDto & {
      lowStockNotifiedAt?: Date | null;
    } = { ...dto };
    if (patch.quantity !== undefined || patch.reorderLevel !== undefined) {
      const effectiveQty = patch.quantity ?? existing.quantity;
      const effectiveThreshold =
        patch.reorderLevel ??
        existing.reorderLevel ??
        this.systemConfig.getDefaultReorderLevel();
      if (effectiveQty > effectiveThreshold) patch.lowStockNotifiedAt = null;
    }
    await this.assetRepo.update(id, patch);

    await this.auditService.log({
      userId: performedById,
      userRole,
      action: AuditAction.ASSET_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'asset',
      ipAddress,
      // Only what actually changed: the edit form sends every field, so listing
      // the keys it sent made each save read as "changed everything".
      metadata: {
        updatedFields: Object.keys(dto).filter(
          (field) =>
            !sameFieldValue(
              (existing as unknown as Record<string, unknown>)[field],
              (dto as Record<string, unknown>)[field],
            ),
        ),
      },
    });

    return this.findOne(id, assetTypeScope);
  }

  async savePhoto(
    id: string,
    file: UploadedAssetPhoto | undefined,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
  ): Promise<AssetEntity> {
    await this.findOne(id, assetTypeScope);
    if (!file)
      throw new BadRequestException('Select a device photo to upload.');
    const b = file.buffer;
    const detected =
      b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
        ? 'image/jpeg'
        : b.length >= 8 &&
            b
              .subarray(0, 8)
              .equals(
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              )
          ? 'image/png'
          : b.length >= 12 &&
              b.subarray(0, 4).toString() === 'RIFF' &&
              b.subarray(8, 12).toString() === 'WEBP'
            ? 'image/webp'
            : null;
    if (!detected || detected !== file.mimetype) {
      throw new BadRequestException(
        'Photo must be a valid JPEG, PNG, or WebP image.',
      );
    }
    await this.assetRepo.update(id, {
      photoData: b,
      photoMimeType: detected,
      photoFileName: file.originalname
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .slice(0, 255),
    });
    await this.auditService.log({
      userId: performedById,
      userRole,
      action: AuditAction.ASSET_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'asset',
      ipAddress,
      metadata: { updatedFields: ['photo'] },
    });
    return this.findOne(id, assetTypeScope);
  }

  async getPhoto(id: string, assetTypeScope?: AssetType[]) {
    await this.findOne(id, assetTypeScope);
    const asset = await this.assetRepo
      .createQueryBuilder('asset')
      .addSelect('asset.photoData')
      .where('asset.id = :id', { id })
      .getOne();
    if (!asset?.photoData || !asset.photoMimeType)
      throw new NotFoundException('Asset photo not found');
    return {
      data: asset.photoData,
      mimeType: asset.photoMimeType,
      fileName: asset.photoFileName,
    };
  }

  async deletePhoto(
    id: string,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
  ) {
    await this.findOne(id, assetTypeScope);
    await this.assetRepo.update(id, {
      photoData: null,
      photoMimeType: null,
      photoFileName: null,
    });
    await this.auditService.log({
      userId: performedById,
      userRole,
      action: AuditAction.ASSET_UPDATED,
      affectedRecordId: id,
      affectedRecordType: 'asset',
      ipAddress,
      metadata: { updatedFields: ['photo'], removed: true },
    });
    return this.findOne(id, assetTypeScope);
  }

  // ── Lifecycle transition (IT Personnel only) ───────────────────────────────
  // SVC: Deliver and Support — controlled state transitions with audit trail
  async listDisposalCases(
    page: number,
    limit: number,
    role: UserRole,
    search?: string,
  ) {
    const result = await this.findAll(
      page,
      limit,
      search,
      AssetStatus.FLAGGED_FOR_DISPOSAL,
      resolveAssetTypeScope(role),
    );
    const cases = await this.assetRepo.manager
      .getRepository(AssetDisposalEntity)
      .findBy({
        assetId: In(result.data.map(({ id }) => id)),
        closedAt: IsNull(),
      });
    const statusByAsset = new Map(
      cases.map((entry) => [entry.assetId, entry.status]),
    );
    return {
      ...result,
      data: result.data.map((asset) => ({
        ...asset,
        disposalStatus: statusByAsset.get(asset.id) ?? 'awaiting_review',
      })),
    };
  }

  async getDisposalCase(id: string, role: UserRole) {
    const asset = await this.findOne(id, resolveAssetTypeScope(role));
    if (asset.status !== AssetStatus.DISPOSED)
      this.assertFlaggedForDisposal(asset);
    const [disposalCase, flag] = await Promise.all([
      asset.status === AssetStatus.DISPOSED
        ? this.assetRepo.manager.getRepository(AssetDisposalEntity).findOneBy({
            assetId: id,
            status: 'completed',
          })
        : this.activeDisposalCase(this.assetRepo.manager, id),
      this.txRepo.findOne({
        where: { assetId: id, action: AuditAction.ASSET_FLAGGED_DISPOSAL },
        order: { timestamp: 'DESC' },
        select: { notes: true },
      }),
    ]);
    return { asset, reason: flag?.notes ?? null, disposalCase };
  }

  async recordDisposalRecommendation(
    id: string,
    dto: DisposalRecommendationDto,
    user: UserEntity,
    ipAddress: string,
  ) {
    return this.assetRepo.manager.transaction(async (manager) => {
      const asset = await this.lockAssetForDisposal(manager, id, user.role);
      this.assertFlaggedForDisposal(asset);
      if (await this.activeDisposalCase(manager, id)) {
        throw new ConflictException(
          'A recommendation has already been recorded for this flag.',
        );
      }
      if (dto.reviewDate > disposalCalendar.format(new Date())) {
        throw new BadRequestException(
          'The review date cannot be in the future.',
        );
      }
      const repo = manager.getRepository(AssetDisposalEntity);
      const entry = await repo.save(
        repo.create({
          assetId: id,
          status:
            dto.recommendation === 'proceed'
              ? 'pending_approval'
              : 'not_recommended',
          recommendation: {
            recommendation: dto.recommendation,
            proposedMethod: dto.proposedMethod.trim(),
            reviewDate: dto.reviewDate,
            minutesReference: dto.minutesReference.trim(),
            recordedById: user.id,
            recordedAt: new Date().toISOString(),
          },
          closedAt: null,
        }),
      );
      await this.auditService.log(
        {
          userId: user.id,
          userRole: user.role,
          action: AuditAction.ASSET_UPDATED,
          affectedRecordId: id,
          affectedRecordType: 'asset',
          ipAddress,
          metadata: {
            operation: 'disposal_recommendation_recorded',
            disposalCaseId: entry.id,
            status: entry.status,
            recommendation: entry.recommendation,
          },
        },
        manager,
      );
      if (entry.status === 'pending_approval') {
        // This lookup includes the unified role and the legacy role for the asset type.
        const recipientRole =
          asset.assetType === AssetType.ICT
            ? UserRole.IT_PERSONNEL
            : UserRole.PROPERTY_CUSTODIAN;
        await this.notifyDisposal(
          asset,
          recipientRole,
          'Disposal pending approval',
          'Management recommends proceeding. Record the authorized official’s decision.',
          manager,
        );
      }
      return entry;
    });
  }

  async recordDisposalDecision(
    id: string,
    dto: DisposalDecisionDto,
    user: UserEntity,
    ipAddress: string,
  ) {
    return this.assetRepo.manager.transaction(async (manager) => {
      const asset = await this.lockAssetForDisposal(manager, id, user.role);
      this.assertFlaggedForDisposal(asset);
      const entry = await this.activeDisposalCase(manager, id);
      if (entry?.status !== 'pending_approval' || entry.id !== dto.caseId) {
        throw new ConflictException(
          'The disposal case must be pending approval.',
        );
      }
      if (
        dto.decisionDate < entry.recommendation.reviewDate ||
        dto.decisionDate > disposalCalendar.format(new Date())
      ) {
        throw new BadRequestException(
          'The decision date must be between the review date and today.',
        );
      }
      entry.status = dto.decision;
      entry.decision = {
        decision: dto.decision,
        official: dto.official.trim(),
        decisionDate: dto.decisionDate,
        decisionReference: dto.decisionReference.trim(),
        recordedById: user.id,
        recordedAt: new Date().toISOString(),
      };
      await manager.getRepository(AssetDisposalEntity).save(entry);
      await this.auditService.log(
        {
          userId: user.id,
          userRole: user.role,
          action: AuditAction.ASSET_UPDATED,
          affectedRecordId: id,
          affectedRecordType: 'asset',
          ipAddress,
          metadata: {
            operation: 'disposal_decision_recorded',
            disposalCaseId: entry.id,
            decision: entry.decision,
          },
        },
        manager,
      );
      await this.notifyDisposal(
        asset,
        UserRole.MANAGEMENT,
        'Official disposal decision recorded',
        dto.decision === 'approved'
          ? 'The authorized official approved disposal.'
          : 'The authorized official rejected disposal.',
        manager,
      );
      return entry;
    });
  }

  private async notifyDisposal(
    asset: AssetEntity,
    role: UserRole,
    title: string,
    message: string,
    manager: EntityManager,
  ) {
    const recipients = await this.usersService.findByRole(role, manager);
    await this.notificationsService.notifyMany(
      recipients.map(({ id }) => id),
      {
        alertType: NotificationAlertType.DISPOSAL_UPDATE,
        title,
        message: `${asset.itemDescription} — ${message}`,
        relatedRecordId: asset.id,
        relatedRecordType: 'asset_disposal',
      },
      manager,
    );
  }

  private activeDisposalCase(manager: EntityManager, assetId: string) {
    return manager.getRepository(AssetDisposalEntity).findOneBy({
      assetId,
      closedAt: IsNull(),
    });
  }

  private assertFlaggedForDisposal(asset: AssetEntity) {
    if (asset.status !== AssetStatus.FLAGGED_FOR_DISPOSAL) {
      throw new ConflictException(
        'The asset is no longer flagged for disposal.',
      );
    }
  }

  private async lockAssetForDisposal(
    manager: EntityManager,
    id: string,
    role: UserRole,
  ) {
    const asset = await manager.getRepository(AssetEntity).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!asset) throw new NotFoundException('Asset not found.');
    const scope = resolveAssetTypeScope(role);
    if (scope && !scope.includes(asset.assetType)) {
      throw new ForbiddenException(
        'This asset is outside your inventory scope.',
      );
    }
    return asset;
  }

  async updateLifecycle(
    id: string,
    dto: UpdateLifecycleDto,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
    // Internal callers only (never from the HTTP DTO): who/what sent it to
    // repair, the repair's findings on the way out, and a condition override.
    context: RepairContext & {
      condition?: AssetCondition;
      issuance?: { manager: EntityManager; requisitionId: string };
      disposal?: { manager: EntityManager; asset: AssetEntity };
      returnReceipt?: {
        manager: EntityManager;
        holderId: string;
        received?: true;
      };
    } = {},
  ): Promise<AssetEntity> {
    const receipt = context.returnReceipt;
    const asset = receipt
      ? await receipt.manager.getRepository(AssetEntity).findOne({
          where: {
            id,
            status: receipt.received
              ? AssetStatus.RETURNED
              : AssetStatus.ISSUED,
            custodianId: receipt.received ? IsNull() : receipt.holderId,
          },
          lock: { mode: 'pessimistic_write' },
        })
      : (context.disposal?.asset ?? (await this.findOne(id, assetTypeScope)));
    if (!asset)
      throw new ConflictException(
        receipt?.received
          ? 'The returned asset is no longer awaiting inspection routing.'
          : 'The asset is no longer issued to the requester.',
      );
    if (
      receipt &&
      assetTypeScope &&
      !assetTypeScope.includes(asset.assetType)
    ) {
      throw new ForbiddenException(
        'This asset is outside your inventory scope.',
      );
    }
    const targetStatus = dto.status;
    const restoring =
      asset.status === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      targetStatus === AssetStatus.AVAILABLE;
    if (
      !context.disposal &&
      (targetStatus === AssetStatus.DISPOSED ||
        restoring ||
        (targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL && !receipt))
    ) {
      return this.assetRepo.manager.transaction(async (manager) => {
        const lockedAsset = await this.lockAssetForDisposal(
          manager,
          id,
          userRole,
        );
        if (
          targetStatus === AssetStatus.DISPOSED ||
          asset.status === AssetStatus.FLAGGED_FOR_DISPOSAL
        ) {
          this.assertFlaggedForDisposal(lockedAsset);
        }
        return this.updateLifecycle(
          id,
          dto,
          performedById,
          userRole,
          ipAddress,
          assetTypeScope,
          {
            ...context,
            disposal: { manager, asset: lockedAsset },
          },
        );
      });
    }

    // ── Business rule: validate state machine transition ──────────────────
    const allowedTargets = VALID_TRANSITIONS[asset.status];
    const reclassify =
      asset.status === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      !context.condition &&
      asset.condition !== AssetCondition.UNSERVICEABLE;
    const returnedForDisposal =
      receipt?.received && targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL;
    if (
      !allowedTargets.includes(targetStatus) &&
      !reclassify &&
      !returnedForDisposal
    ) {
      throw new BadRequestException(
        `Invalid lifecycle transition: "${asset.status}" → "${targetStatus}". ` +
          `Allowed transitions from "${asset.status}": [${allowedTargets.join(', ') || 'none'}]`,
      );
    }

    // ── Business rule: a supply line is stock, not a unit ──────────────────
    // Supplies (IES) leave stock through requisition fulfilment, which draws the
    // quantity down. Issuing the whole line here would flip its status with the
    // stock untouched — 120 reams "held" by one person.
    if (
      asset.assetClass === AssetClass.IES &&
      (targetStatus === AssetStatus.ISSUED ||
        targetStatus === AssetStatus.TRANSFERRED)
    ) {
      throw new BadRequestException(
        'A supply line cannot be issued or transferred as a unit. Supplies are issued from stock through a requisition — fulfil it and the quantity is drawn down.',
      );
    }

    // Who holds the asset after this transition (and the hand-back-from-repair
    // rule) — resolved before anything is written.
    const backToHolder = await this.resolveIssueRecipient(asset, dto);

    // ── Business rule: a disposal flag requires documented justification ──
    // (CLAUDE.md §6 Module 1) — enforced here, not just in the UI.
    if (
      targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      !dto.notes?.trim()
    ) {
      throw new BadRequestException(
        'A justification (notes) is required to flag an asset for disposal.',
      );
    }
    // Reversing the flag needs one too: it takes a written-off item (and the
    // holder's relief from accountability) back, so say why it is being restored.
    if (
      asset.status === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      targetStatus === AssetStatus.AVAILABLE &&
      !dto.notes?.trim()
    ) {
      throw new BadRequestException(
        'A justification (notes) is required to restore a flagged asset to stock — say why (e.g. found, or flagged in error).',
      );
    }

    const disposal =
      targetStatus === AssetStatus.DISPOSED
        ? disposalCompletion(dto)
        : undefined;
    if (disposal && asset.condition !== AssetCondition.UNSERVICEABLE) {
      throw new BadRequestException(
        'Confirm the asset is Unserviceable before recording disposal.',
      );
    }
    const disposalManager = context.disposal?.manager;
    const entry = disposalManager
      ? await this.activeDisposalCase(disposalManager, id)
      : null;
    if (disposal) {
      if (
        entry?.status !== 'approved' ||
        !entry.decision ||
        entry.id !== dto.disposalCaseId
      ) {
        throw new ConflictException(
          'Record the authorized official’s approval before completing disposal.',
        );
      }
      if (disposal.date < entry.decision.decisionDate) {
        throw new BadRequestException(
          'The disposal date cannot precede the approval date.',
        );
      }
    }
    if (disposalManager && entry && (disposal || restoring)) {
      entry.status = disposal ? 'completed' : 'withdrawn';
      entry.closedAt = new Date();
      if (disposal) {
        entry.completion = {
          ...disposal,
          recordedById: performedById,
          recordedAt: entry.closedAt.toISOString(),
        };
      }
      await disposalManager.getRepository(AssetDisposalEntity).save(entry);
    }
    const notes = disposal
      ? `Disposal date: ${disposal.date}. Method: ${disposal.method}. Document reference: ${disposal.reference}.`
      : dto.notes;

    // ── Apply the transition ───────────────────────────────────────────────
    const previousStatus = asset.status;
    const previousHolder = asset.custodianId;
    asset.status = targetStatus;
    asset.condition = conditionAfter(
      previousStatus,
      targetStatus,
      asset.condition,
      context.condition ??
        (targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL
          ? AssetCondition.UNSERVICEABLE
          : undefined),
    );

    this.applyCustody(asset, dto, targetStatus, backToHolder);
    const arrival = this.applyArrival(asset, previousStatus, dto);

    const manager =
      disposalManager ?? context.issuance?.manager ?? receipt?.manager;
    const saved = await (
      manager?.getRepository(AssetEntity) ?? this.assetRepo
    ).save(asset);

    // Repair record: one per stay in under_repair, whichever screen moved it.
    if (targetStatus === AssetStatus.UNDER_REPAIR) {
      await this.repairs.open(
        saved,
        previousHolder,
        performedById,
        {
          ...context,
          problem: context.problem ?? dto.notes,
        },
        ...(receipt ? [receipt.manager] : []),
      );
    } else if (previousStatus === AssetStatus.UNDER_REPAIR) {
      await this.repairs.close(
        saved,
        targetStatus,
        performedById,
        userRole,
        ipAddress,
        {
          ...context,
          actionTaken: context.actionTaken ?? dto.notes,
        },
        ...(manager ? [manager] : []),
      );
    }

    // ── Record transaction in asset history ────────────────────────────────
    const txRepo =
      manager?.getRepository(AssetTransactionEntity) ?? this.txRepo;
    const tx = txRepo.create({
      assetId: id,
      action:
        TRANSITION_AUDIT_ACTION[targetStatus] ?? AuditAction.ASSET_UPDATED,
      performedById,
      fromLocation: dto.fromLocation,
      toLocation: dto.toLocation,
      notes,
    });
    const savedTx = await txRepo.save(tx);

    // ── Audit log entry (CLAUDE.md section 8.3 — every state change logged)
    await this.auditService.log(
      {
        userId: performedById,
        userRole,
        action:
          TRANSITION_AUDIT_ACTION[targetStatus] ?? AuditAction.ASSET_UPDATED,
        affectedRecordId: id,
        affectedRecordType: 'asset',
        ipAddress,
        metadata: {
          fromStatus: previousStatus,
          toStatus: targetStatus,
          custodianId: dto.custodianId,
          notes,
          // Where a transfer went (and came from) — the history screen reads this,
          // not the transactions table — and where an arrival now sits.
          ...(dto.toLocation ? { toLocation: dto.toLocation } : {}),
          ...(dto.fromLocation ? { fromLocation: dto.fromLocation } : {}),
          ...arrival,
          ...(entry
            ? { disposalCaseId: entry.id, disposalCaseStatus: entry.status }
            : {}),
          ...(disposal ? { disposal } : {}),
          ...(targetStatus === AssetStatus.RETURNED
            ? {
                assetTransactionId: savedTx.id,
                assetRequestId: context.assetRequestId,
                returnedById: previousHolder,
                returnCondition: asset.condition,
                itemDescription: asset.itemDescription,
                propertyNumber: asset.propertyNumber,
              }
            : {}),
          ...(context.issuance
            ? {
                requisitionId: context.issuance.requisitionId,
                assetTransactionId: savedTx.id,
              }
            : {}),
        },
      },
      ...(manager ? [manager] : []),
    );

    if (
      manager &&
      targetStatus === AssetStatus.FLAGGED_FOR_DISPOSAL &&
      previousStatus !== targetStatus
    ) {
      await this.notifyDisposal(
        saved,
        UserRole.MANAGEMENT,
        'Asset flagged for disposal',
        'A committee recommendation is needed.',
        manager,
      );
    } else if (manager && disposal) {
      await this.notifyDisposal(
        saved,
        UserRole.MANAGEMENT,
        'Disposal completed',
        'The Asset Custodian recorded the completed disposal.',
        manager,
      );
    }

    return saved;
  }

  /**
   * Arrival at the destination (transferred → available): the registry takes the
   * office/section and room the custodian confirms. Any other transition ignores
   * them. Returns what was applied, for the audit entry.
   */
  private applyArrival(
    asset: AssetEntity,
    previousStatus: AssetStatus,
    dto: UpdateLifecycleDto,
  ): { officeOrSection?: string; officeLocation?: string } {
    if (
      previousStatus !== AssetStatus.TRANSFERRED ||
      dto.status !== AssetStatus.AVAILABLE
    ) {
      return {};
    }
    const applied: { officeOrSection?: string; officeLocation?: string } = {};
    const office = dto.officeOrSection?.trim();
    const room = dto.officeLocation?.trim();
    if (office) {
      asset.officeOrSection = office;
      applied.officeOrSection = office;
    }
    if (room) {
      asset.officeLocation = room;
      applied.officeLocation = room;
    }
    return applied;
  }

  /**
   * Record a repair's outcome and move the asset accordingly:
   *   repaired     → back to its holder (issued), or into stock (available)
   *                  when it has none or `returnToStock` is set
   *   unrepairable → flagged for disposal, findings as the justification;
   *                  the holder keeps accountability (and can request a
   *                  replacement) until COA relief
   * The repair record itself is closed inside updateLifecycle.
   * SVC: Deliver & Support — maintenance and repair.
   */
  async completeRepair(
    repairId: string,
    dto: CompleteRepairDto,
    user: UserEntity,
    ipAddress: string,
  ) {
    const repair = await this.repairs.load(repairId);
    this.repairs.assertCanAct(repair, user);
    if (repair.asset.status !== AssetStatus.UNDER_REPAIR) {
      throw new BadRequestException(
        `The asset is "${repair.asset.status.replaceAll('_', ' ')}", not under repair.`,
      );
    }
    // Re-checked here, not only in the DTO: the closing record must say what was done.
    if ((dto.actionTaken ?? '').trim().length < 5) {
      throw new BadRequestException(
        'Describe the work done in at least 5 characters.',
      );
    }
    const unrepairable = dto.outcome === RepairOutcome.UNREPAIRABLE;
    if (unrepairable && !dto.findings?.trim()) {
      throw new BadRequestException(
        'Record the findings — they are the justification for the disposal flag.',
      );
    }

    let target = AssetStatus.FLAGGED_FOR_DISPOSAL;
    if (!unrepairable) {
      target =
        repair.asset.custodianId && !dto.returnToStock
          ? AssetStatus.ISSUED
          : AssetStatus.AVAILABLE;
    }
    await this.updateLifecycle(
      repair.assetId,
      {
        status: target,
        notes: unrepairable
          ? `Unrepairable: ${dto.findings!.trim()}`
          : `Repaired: ${dto.actionTaken.trim()}`,
      },
      user.id,
      user.role,
      ipAddress,
      // Admin (fallback decider) is unscoped; custodians stay in their scope.
      resolveAssetTypeScope(user.role),
      { findings: dto.findings, actionTaken: dto.actionTaken },
    );
    return this.repairs.findOneForUser(repairId, user);
  }

  /**
   * Lend the holder of an item under repair an available unit of the same
   * asset type. Issued to them with an expected return date (the repair's due
   * date unless one is given), so the overdue-return watcher covers it; the
   * repair closing brings that date forward (AssetRepairsService.recallLoaner).
   * Same permission as acting on the repair.
   * SVC: Deliver & Support — continuity of service during repair.
   */
  async issueLoaner(
    repairId: string,
    dto: IssueLoanerDto,
    user: UserEntity,
    ipAddress: string,
  ) {
    const repair = await this.repairs.load(repairId);
    this.repairs.assertCanAct(repair, user);
    if (!repair.holderId) {
      throw new BadRequestException(
        'This item was in stock when it went in — there is no holder to lend a unit to.',
      );
    }
    if (
      repair.loaner &&
      repair.loaner.status === AssetStatus.ISSUED &&
      repair.loaner.custodianId === repair.holderId
    ) {
      throw new ConflictException(
        `"${repair.loaner.itemDescription}" is already out on loan for this repair.`,
      );
    }
    if (dto.assetId === repair.assetId) {
      throw new BadRequestException('An item cannot be its own loaner.');
    }

    const scope = resolveAssetTypeScope(user.role);
    const loaner = await this.findOne(dto.assetId, scope);
    if (loaner.assetType !== repair.asset.assetType) {
      throw new BadRequestException(
        `A loaner for an ${repair.asset.assetType} item must be ${repair.asset.assetType} too.`,
      );
    }
    if (loaner.assetClass === AssetClass.IES) {
      throw new BadRequestException(
        'A loaner is a unit asset, not a supply item.',
      );
    }
    if (loaner.status !== AssetStatus.AVAILABLE) {
      throw new BadRequestException(
        `"${loaner.itemDescription}" is ${loaner.status.replaceAll('_', ' ')}, not available.`,
      );
    }

    const today = new Date().toISOString().slice(0, 10);
    const returnBy = (dto.expectedReturnDate ?? repairDueDate(repair)).slice(
      0,
      10,
    );
    if (returnBy < today) {
      throw new BadRequestException(
        'The loaner return date cannot be in the past.',
      );
    }

    await this.updateLifecycle(
      loaner.id,
      {
        status: AssetStatus.ISSUED,
        custodianId: repair.holderId,
        expectedReturnDate: returnBy,
        notes: `Loaner while "${repair.asset.itemDescription}" is under repair`,
      },
      user.id,
      user.role,
      ipAddress,
      scope,
    );
    await this.repairs.attachLoaner(repair, loaner, returnBy, user, ipAddress);
    return this.repairs.findOneForUser(repairId, user);
  }

  /**
   * ISSUED is reachable from AVAILABLE (a fresh issue) and from UNDER_REPAIR —
   * but only to hand a repaired item back to the holder who still carries it.
   * Giving a repaired item to someone else goes through AVAILABLE first, so
   * the original holder's accountability is closed explicitly. Returns true
   * for a hand-back.
   */
  private async resolveIssueRecipient(
    asset: AssetEntity,
    dto: UpdateLifecycleDto,
  ): Promise<boolean> {
    if (dto.status !== AssetStatus.ISSUED) return false;

    const recipient = dto.employeeId
      ? await this.usersService.findByEmployeeId(dto.employeeId)
      : null;
    if (dto.employeeId && !recipient) {
      throw new BadRequestException(
        `No user found with employee ID "${dto.employeeId}".`,
      );
    }

    if (asset.status === AssetStatus.UNDER_REPAIR) {
      if (!asset.custodianId) {
        throw new BadRequestException(
          'This repaired asset has no holder to return it to — make it "available" first, then issue it.',
        );
      }
      if (recipient && recipient.id !== asset.custodianId) {
        throw new BadRequestException(
          'A repaired asset goes back to its holder. To give it to someone else, make it "available" first.',
        );
      }
      return true;
    }

    if (asset.status !== AssetStatus.AVAILABLE) {
      throw new BadRequestException(
        `Asset cannot be issued. Current status is "${asset.status}". ` +
          `Asset must be "available" before it can be issued.`,
      );
    }
    if (recipient) asset.custodianId = recipient.id;
    else if (dto.custodianId !== undefined) asset.custodianId = dto.custodianId;
    return false;
  }

  /** Custodian and loan-date bookkeeping for the target status. */
  private applyCustody(
    asset: AssetEntity,
    dto: UpdateLifecycleDto,
    targetStatus: AssetStatus,
    backToHolder: boolean,
  ): void {
    // Record the expected return date when a loaned asset is issued — this
    // arms the overdue-return watcher (checkOverdueReturns). A fresh issue
    // without a date clears any stale value; a hand-back from repair keeps the
    // loan's existing date unless a new one is given. Always re-arm the
    // overdue stamp, or the asset would be excluded from the watcher forever.
    if (targetStatus === AssetStatus.ISSUED) {
      if (dto.expectedReturnDate) {
        asset.expectedReturnDate = new Date(dto.expectedReturnDate);
      } else if (!backToHolder) {
        asset.expectedReturnDate = null;
      }
      asset.overdueNotifiedAt = null;
      return;
    }

    if (dto.custodianId !== undefined) asset.custodianId = dto.custodianId;

    // Back in stock, returned or disposed: nobody holds it any more. AVAILABLE
    // used to keep a stale holder after a repair, so the item sat in the
    // catalogue and on the old holder's "My Assigned Assets" at once.
    if (
      targetStatus === AssetStatus.AVAILABLE ||
      targetStatus === AssetStatus.RETURNED ||
      targetStatus === AssetStatus.DISPOSED
    ) {
      asset.custodianId = null;
      asset.expectedReturnDate = null;
      asset.overdueNotifiedAt = null;
    }
  }

  // ── Generate QR code identifier ───────────────────────────────────────────
  // SVC: Obtain/Build — QR tagging for physical asset identification
  async generateQr(
    id: string,
    performedById: string,
    userRole: UserRole,
    ipAddress: string,
    assetTypeScope?: AssetType[],
  ): Promise<{ qrCode: string; barcodeValue: string; assetId: string }> {
    const asset = await this.findOne(id, assetTypeScope);

    // Generate deterministic identifiers based on property number + UUID
    const base =
      asset.propertyNumber || id.replaceAll('-', '').substring(0, 12);
    const qrCode = `AIMRS-QR-${base.toUpperCase()}`;
    const barcodeValue = `AIMRS-BC-${base.toUpperCase()}`;

    await this.assetRepo.update(id, { qrCode, barcodeValue });

    // Audit log for QR generation
    await this.auditService.log({
      userId: performedById,
      userRole,
      action: AuditAction.QR_GENERATED,
      affectedRecordId: id,
      affectedRecordType: 'asset',
      ipAddress,
      metadata: { qrCode, barcodeValue },
    });

    return { qrCode, barcodeValue, assetId: id };
  }

  // ── Overdue-return watcher — called by SchedulerService ──────────────────
  // SVC: Deliver and Support — surface loaned assets that are past their
  // recorded expectedReturnDate. Fires exactly once per asset (dedup via
  // overdueNotifiedAt) and reaches the Module 5 recipient set: the current
  // holder plus every active user in the owning custodian role (IT Personnel
  // for ICT, Property Custodian for Fixed/Supplies). Returns the count of
  // assets newly notified — never negative; SchedulerService.runWatcher owns
  // the -1 "errored" sentinel.
  async checkOverdueReturns(): Promise<number> {
    const overdue = await this.assetRepo
      .createQueryBuilder('a')
      .where('a.status = :status', { status: AssetStatus.ISSUED })
      // `date` column vs. SQL CURRENT_DATE — an asset is overdue only once the
      // due day has fully passed, not from 00:00 on the due date itself.
      .andWhere('a.expectedReturnDate < CURRENT_DATE')
      .andWhere('a.overdueNotifiedAt IS NULL')
      .getMany();

    await Promise.all(
      overdue.map(async (asset) => {
        const ownerRole =
          asset.assetType === AssetType.ICT
            ? UserRole.IT_PERSONNEL
            : UserRole.PROPERTY_CUSTODIAN;
        const custodians = await this.usersService.findByRole(ownerRole);

        // Dedup: a user who both holds the asset and sits in the owning
        // custodian role gets a single notification.
        const targets = new Set<string>(custodians.map((u) => u.id));
        if (asset.custodianId) targets.add(asset.custodianId);

        const dueDate = new Date(asset.expectedReturnDate as Date)
          .toISOString()
          .slice(0, 10);
        await Promise.all(
          [...targets].map((uid) =>
            this.notificationsService.notify(
              uid,
              NotificationAlertType.OVERDUE_RETURN,
              'Asset Return Overdue',
              `Asset "${asset.itemDescription}" (${asset.propertyNumber ?? asset.id}) was due back on ${dueDate}.`,
              asset.id,
              'asset',
            ),
          ),
        );
        await this.assetRepo.update(asset.id, {
          overdueNotifiedAt: new Date(),
        });
      }),
    );

    return overdue.length;
  }

  // ── Low-stock threshold for one asset ────────────────────────────────────
  // Per-item reorder_level wins; the SystemConfig default reorder level is the
  // system fallback for IES lines that never had one configured.
  private lowStockThreshold(asset: AssetEntity): number {
    return asset.reorderLevel ?? this.systemConfig.getDefaultReorderLevel();
  }

  // ── Shared per-asset low-stock alert ─────────────────────────────────────
  // SVC: Deliver and Support — Module 5 "low stock" alert. Fans a single
  // notification out to every Property Custodian + every System Admin
  // (Set-deduped by user id), then stamps lowStockNotifiedAt so neither the
  // bulk watcher nor the fulfillment hook re-fires for this asset until it is
  // restocked. The caller is responsible for confirming the asset is IES,
  // at/below threshold, and unstamped before invoking this.
  private async _sendLowStockAlert(asset: AssetEntity): Promise<void> {
    const [custodians, admins] = await Promise.all([
      this.usersService.findByRole(UserRole.PROPERTY_CUSTODIAN),
      this.usersService.findByRole(UserRole.SYSTEM_ADMIN),
    ]);
    const targets = new Set<string>(
      [...custodians, ...admins].map((u) => u.id),
    );
    await Promise.all(
      [...targets].map((uid) =>
        this.notificationsService.notify(
          uid,
          NotificationAlertType.LOW_STOCK,
          'Low Stock',
          `"${asset.itemDescription}" is down to ${asset.quantity} unit(s) ` +
            `(reorder level ${this.lowStockThreshold(asset)}).`,
          asset.id,
          'asset',
        ),
      ),
    );
    await this.assetRepo.update(asset.id, { lowStockNotifiedAt: new Date() });
  }

  // ── Low-stock watcher — called by SchedulerService ──────────────────────
  // SVC: Deliver and Support — surface IES supply lines that have fallen to
  // or below their reorder level (per-item reorderLevel, else the SystemConfig
  // default reorder level). Fires exactly once per asset (dedup via
  // lowStockNotifiedAt) via the shared _sendLowStockAlert helper. Returns the
  // count of assets newly notified — never negative; SchedulerService.runWatcher
  // owns the -1 "errored" sentinel.
  async checkLowStock(): Promise<number> {
    const fallback = this.systemConfig.getDefaultReorderLevel();
    const low = await this.assetRepo
      .createQueryBuilder('a')
      .where('a.assetClass = :cls', { cls: AssetClass.IES })
      .andWhere('a.quantity <= COALESCE(a.reorderLevel, :fallback)', {
        fallback,
      })
      .andWhere('a.lowStockNotifiedAt IS NULL')
      .getMany();

    for (const asset of low) {
      await this._sendLowStockAlert(asset);
    }

    return low.length;
  }

  // ── Single-asset low-stock check — used by requisition fulfillment ──────
  // SVC: Deliver and Support — after fulfill() decrements a supply line, this
  // gives the just-touched asset an immediate low-stock check instead of
  // waiting for the daily sweep. Returns true only when an alert was actually
  // sent (asset exists, is IES, is unstamped, and is at/below threshold).
  async notifyLowStockIfBelowThreshold(assetId: string): Promise<boolean> {
    const asset = await this.assetRepo.findOne({ where: { id: assetId } });
    if (!asset || asset.assetClass !== AssetClass.IES) return false;
    if (asset.lowStockNotifiedAt) return false;
    if (asset.quantity > this.lowStockThreshold(asset)) return false;
    await this._sendLowStockAlert(asset);
    return true;
  }
}
