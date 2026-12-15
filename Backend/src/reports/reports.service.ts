import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  ILike,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
  type FindOptionsWhere,
} from 'typeorm';
import ExcelJS from 'exceljs';
import { GeneratedReportEntity } from './entities/generated-report.entity';
import { GeneratedFormEntity } from './entities/generated-form.entity';
import { AssetEntity } from '../assets/entities/asset.entity';
import { RequisitionEntity } from '../requisitions/entities/requisition.entity';
import { UserEntity } from '../users/entities/user.entity';
import { AuditService } from '../audit/audit.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  bufferize,
  columnProportions,
  createReportDoc,
  drawTable,
  ensureSpace,
  phpFormat,
  withFormIdentity,
} from './forms/base-form.generator';
import { DOCUMENT_SERIES, allocateDocumentNumber } from './document-numbers';
import { randomInt } from 'node:crypto';
import { generateRecordPrint } from './forms/record-print.generator';
import {
  formatPrintDateTime,
  type PrintableRecord,
  type RecordKind,
} from './record-print';
import { loadAssetReturnHistory } from './asset-return-history';
import { parseDateBound } from '../common/utils/date-range.util';
import {
  OfficialFormType,
  AuditAction,
  UserRole,
  AssetClass,
  AssetStatus,
  AssetRequestStatus,
  AssetRequestType,
  RepairServiceType,
  RequisitionStatus,
} from '../../../packages/shared/src/enums';

// Form generators
import { generatePAR } from './forms/par.generator';
import { generateICS } from './forms/ics.generator';
import { generatePTR } from './forms/ptr.generator';
import { generateIIRUP } from './forms/iirup.generator';
import { generateRLSSDDP } from './forms/rlsddp.generator';
import { generateStickerCard } from './forms/sticker-card.generator';
import { generateReceiptReturnedProperty } from './forms/receipt-returned-property.generator';
import { generateReceiptReturnedSEP } from './forms/receipt-returned-sep.generator';
import { generateIAR } from './forms/iar.generator';
import { generateMoveIn } from './forms/move-in.generator';
import { generateMoveOut } from './forms/move-out.generator';
import { generateRIS } from './forms/ris.generator';
import { generateRSMI } from './forms/rsmi.generator';
import { generateRSPI } from './forms/rspi.generator';
import { generateRPCI } from './forms/rpci.generator';
import { generateRPCPPE } from './forms/rpcppe.generator';
import { generateWMR } from './forms/wmr.generator';
import { generateAnnexA4 } from './forms/annex-a4.generator';
import { AssetRequestEntity } from '../asset-requests/entities/asset-request.entity';
import { AssetRepairEntity } from '../assets/entities/asset-repair.entity';

// SVC: Improve — PDF management reports and COA official form generation

export interface GenerateFormInput {
  formType: OfficialFormType;
  assetId?: string;
  requisitionId?: string;
  targetOffice?: string;
  circumstances?: string;
  lossType?: 'Lost' | 'Stolen' | 'Damaged' | 'Destroyed';
  purpose?: string;
  requestingDivision?: string;
  returneeId?: string;
  /** CICC employee ID (e.g. CICC-0042) - what a custodian can actually see. */
  returneeEmployeeId?: string;
  receiverId?: string;
  dateFrom?: string;
  dateTo?: string;
  // Internal only (not on the HTTP DTO): links the stored form to the
  // Returns & Incidents request that produced it.
  assetRequestId?: string;
}

/** Optional period for the reports that take one (YYYY-MM-DD, end inclusive). */
export interface ReportRange {
  from?: string;
  to?: string;
}

/** A Between/MoreThanOrEqual/LessThanOrEqual filter for a report's date column, or undefined when the range is empty. */
function dateRangeFilter(range: ReportRange) {
  const from = parseDateBound(range.from, 'start');
  const to = parseDateBound(range.to, 'end');
  if (from && to) return Between(from, to);
  if (from) return MoreThanOrEqual(from);
  if (to) return LessThanOrEqual(to);
  return undefined;
}

/** True when a date falls inside the range, or the range is empty (no filter). For data pulled from raw SQL, where it cannot be pushed into a WHERE clause. */
function inDateRange(
  date: Date | string | null | undefined,
  range: ReportRange,
): boolean {
  const from = parseDateBound(range.from, 'start');
  const to = parseDateBound(range.to, 'end');
  if (!from && !to) return true;
  if (!date) return false;
  const t = new Date(date).getTime();
  if (from && t < from.getTime()) return false;
  if (to && t > to.getTime()) return false;
  return true;
}

/** An audit export is held in memory and drawn row by row, so it is bounded. */
const AUDIT_REPORT_ROW_LIMIT = 10_000;

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(GeneratedReportEntity)
    private readonly reportRepo: Repository<GeneratedReportEntity>,
    @InjectRepository(GeneratedFormEntity)
    private readonly formRepo: Repository<GeneratedFormEntity>,
    @InjectRepository(AssetEntity)
    private readonly assetRepo: Repository<AssetEntity>,
    @InjectRepository(RequisitionEntity)
    private readonly reqRepo: Repository<RequisitionEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(AssetRequestEntity)
    private readonly assetRequestRepo: Repository<AssetRequestEntity>,
    @InjectRepository(AssetRepairEntity)
    private readonly repairRepo: Repository<AssetRepairEntity>,
    private readonly auditService: AuditService,
    private readonly systemConfig: SystemConfigService,
  ) {}

  async findAll(page = 1, limit = 50) {
    const [data, total] = await this.reportRepo.findAndCount({
      order: { generatedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, total, page, limit };
  }

  async findAllForms(
    page = 1,
    limit = 50,
    filter: {
      formType?: OfficialFormType;
      search?: string;
      viewerId?: string;
      generatedFrom?: string;
      generatedTo?: string;
    } = {},
  ) {
    // The archive includes a viewer's own paper copies alongside the shared official forms.
    // Other copies are only accessible through the original record's permissions.
    if (filter.formType === OfficialFormType.RECORD_PRINT && !filter.viewerId) {
      return { data: [], total: 0, page, limit };
    }
    const search = filter.search?.trim();
    const generatedAt = dateRangeFilter({
      from: filter.generatedFrom,
      to: filter.generatedTo,
    });
    const where: FindOptionsWhere<GeneratedFormEntity> = {
      formType: filter.formType ?? Not(OfficialFormType.RECORD_PRINT),
      ...(generatedAt ? { generatedAt } : {}),
      ...(search
        ? {
            documentNumber: ILike(
              '%' + search.replace(/[\\%_]/g, '\\$&') + '%',
            ),
          }
        : {}),
    };
    const ownCopies: FindOptionsWhere<GeneratedFormEntity> = {
      ...where,
      formType: OfficialFormType.RECORD_PRINT,
      generatedById: filter.viewerId,
    };
    const [forms, total] = await this.formRepo.findAndCount({
      where:
        filter.formType === OfficialFormType.RECORD_PRINT
          ? ownCopies
          : !filter.formType && filter.viewerId
            ? [where, ownCopies]
            : where,
      order: { generatedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    // Names for the ids, so the archive can say which laptop and whose slip
    // instead of "asset 3fa85f64…". One lookup per kind for the whole page.
    const ids = (pick: (f: GeneratedFormEntity) => string | null) => [
      ...new Set(
        forms.map(pick).filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const requestIds = ids((f) =>
      f.formType === OfficialFormType.RECORD_PRINT
        ? f.relatedAssetRequestId
        : null,
    );
    const repairIds = ids((f) => f.relatedAssetRepairId);
    const [requests, repairs] = await Promise.all([
      requestIds.length
        ? this.assetRequestRepo.find({
            where: { id: In(requestIds) },
            select: { id: true, requestNumber: true, assetId: true },
          })
        : [],
      repairIds.length
        ? this.repairRepo.find({
            where: { id: In(repairIds) },
            select: { id: true, assetId: true },
          })
        : [],
    ]);
    const requestById = new Map(requests.map((r) => [r.id, r]));
    const repairById = new Map(repairs.map((r) => [r.id, r]));
    const assetIds = [
      ...new Set([
        ...ids((f) => f.relatedAssetId),
        ...requests.map((r) => r.assetId),
        ...repairs.map((r) => r.assetId),
      ]),
    ];
    const requisitionIds = ids((f) => f.relatedRequisitionId);
    const userIds = ids((f) => f.generatedById);
    const [assets, requisitions, users] = await Promise.all([
      assetIds.length
        ? this.assetRepo.find({ where: { id: In(assetIds) } })
        : [],
      requisitionIds.length
        ? this.reqRepo.find({ where: { id: In(requisitionIds) } })
        : [],
      userIds.length ? this.userRepo.find({ where: { id: In(userIds) } }) : [],
    ]);
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const requisitionById = new Map(requisitions.map((r) => [r.id, r]));
    const userById = new Map(users.map((u) => [u.id, u]));

    const data = forms.map((f) => {
      const request = f.relatedAssetRequestId
        ? requestById.get(f.relatedAssetRequestId)
        : undefined;
      const repair = f.relatedAssetRepairId
        ? repairById.get(f.relatedAssetRepairId)
        : undefined;
      const assetId = f.relatedAssetId ?? request?.assetId ?? repair?.assetId;
      const asset = assetId ? assetById.get(assetId) : undefined;
      const author = userById.get(f.generatedById);
      return {
        ...f,
        assetLabel: asset
          ? `${asset.itemDescription}${asset.propertyNumber ? ` (${asset.propertyNumber})` : ''}`
          : null,
        requisitionNumber: f.relatedRequisitionId
          ? (requisitionById.get(f.relatedRequisitionId)?.requestNumber ?? null)
          : null,
        requestNumber: request?.requestNumber ?? null,
        generatedByName: author
          ? `${author.firstName} ${author.lastName}`
          : null,
      };
    });
    return { data, total, page, limit };
  }

  /**
   * getKpi — Management dashboard KPIs.
   * SVC: Improve — executive-level inventory and process metrics.
   *
   * `recordCompleteness` is the share of assets that have both a property
   * number and a serial number. It is a data-quality measure, NOT inventory
   * accuracy: accuracy means agreement with a physical count, which the system
   * does not record (it used to be exposed as `inventoryAccuracy`, which read
   * as one).
   */
  async getKpi() {
    const totalAssets = await this.assetRepo.count();
    const completeAssets = await this.assetRepo
      .createQueryBuilder('a')
      // Blank text is as missing as NULL: an empty serial number is not a serial number.
      .where("COALESCE(TRIM(a.propertyNumber), '') <> ''")
      .andWhere("COALESCE(TRIM(a.serialNumber), '') <> ''")
      .getCount();
    const recordCompleteness =
      totalAssets > 0 ? Math.round((completeAssets / totalAssets) * 100) : 100;

    const decidedRows = await this.reqRepo
      .createQueryBuilder('r')
      .select(
        'EXTRACT(EPOCH FROM (r.supervisorDecidedAt - r.submittedAt)) / 3600',
        'hours',
      )
      .where('r.supervisorDecidedAt IS NOT NULL')
      .andWhere('r.submittedAt IS NOT NULL')
      .getRawMany<{ hours: string }>();

    // null when nothing has been decided yet, so "no data" never reads as an instant
    // 0-hour turnaround. Three decimals keep a sub-hour average (shown in minutes).
    const avgApprovalHours =
      decidedRows.length > 0
        ? Math.round(
            (decidedRows.reduce((s, r) => s + Number.parseFloat(r.hours), 0) /
              decidedRows.length) *
              1000,
          ) / 1000
        : null;

    const withinSla = await this.reqRepo
      .createQueryBuilder('r')
      .where('r.supervisorDecidedAt IS NOT NULL')
      .andWhere('r.slaDeadline IS NOT NULL')
      .andWhere('r.supervisorDecidedAt <= r.slaDeadline')
      .getCount();
    // A requisition still waiting past its deadline is a breach already. Only
    // counting the decided ones left the stalled ones invisible, so the
    // dashboard read "SLA compliance 100%" beside "4 requisitions past SLA".
    // Requisitions still inside their window are not assessable yet and stay out.
    const pendingPastSla = await this.reqRepo
      .createQueryBuilder('r')
      .where('r.status = :pending', {
        pending: RequisitionStatus.PENDING_SUPERVISOR,
      })
      .andWhere('r.slaDeadline < :now', { now: new Date() })
      .getCount();
    const assessed = decidedRows.length + pendingPastSla;
    const slaComplianceRate =
      assessed > 0 ? Math.round((withinSla / assessed) * 100) : 100;

    const totalRequisitions = await this.reqRepo.count();

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const fulfilledThisMonth = await this.reqRepo
      .createQueryBuilder('r')
      .where('r.status = :status', { status: 'fulfilled' })
      .andWhere('r.fulfilledAt >= :start', { start: startOfMonth })
      .getCount();

    return {
      recordCompleteness,
      avgApprovalHours,
      slaComplianceRate,
      totalAssets,
      totalRequisitions,
      fulfilledThisMonth,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * generate — Builds a management report as a PDF or Excel buffer and persists metadata.
   * SVC: Improve — management reporting and COA audit readiness.
   * Returns `{ buffer, report }` so the controller can stream the binary directly.
   */
  async generate(
    reportType: string,
    format: 'PDF' | 'Excel',
    generatedById: string,
    userRole: UserRole,
    ipAddress: string,
    range: ReportRange = {},
  ): Promise<{ buffer: Buffer; report: GeneratedReportEntity }> {
    // Role matrix (CLAUDE.md 4): the audit trail is for the System Administrator
    // and Management. The endpoint is open to IT and the property custodian for
    // the other reports, so this one is checked here.
    if (
      reportType === 'AUDIT_TRAIL' &&
      userRole !== UserRole.SYSTEM_ADMIN &&
      userRole !== UserRole.MANAGEMENT
    ) {
      throw new ForbiddenException(
        'The audit trail report is limited to the System Administrator and Management',
      );
    }

    const buffer =
      format === 'PDF'
        ? await this.buildPdfReport(reportType, range)
        : await this.buildExcelReport(reportType, range);

    const ext = format === 'PDF' ? 'pdf' : 'xlsx';
    const report = this.reportRepo.create({
      reportType,
      format,
      filePath: `generated/reports/${reportType}_${Date.now()}.${ext}`,
      generatedById,
    });
    const saved = await this.reportRepo.save(report);

    await this.auditService.log({
      userId: generatedById,
      userRole,
      action: AuditAction.REPORT_GENERATED,
      affectedRecordId: saved.id,
      affectedRecordType: 'report',
      ipAddress,
      metadata: { reportType, format },
    });

    return { buffer, report: saved };
  }

  // ── PDF report builder ─────────────────────────────────────────────────────
  private async buildPdfReport(
    reportType: string,
    range: ReportRange,
  ): Promise<Buffer> {
    const { rows, headers, title } = await this.fetchReportData(
      reportType,
      range,
    );

    const doc = createReportDoc();

    // Header bar
    doc.rect(40, 40, doc.page.width - 80, 36).fill('#1a4d7a');
    doc
      .fillColor('white')
      .font('Helvetica-Bold')
      .fontSize(14)
      .text('AIMRS — ' + title, 50, 52, { width: doc.page.width - 100 });
    doc
      .fillColor('#555')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `Generated: ${new Date().toLocaleString('en-PH')}  |  ${this.systemConfig.getEntityName()}`,
        50,
        85,
      );

    // The same table the COA forms use: it measures each row (a description that wraps gets the
    // height it needs, instead of printing over the next row), repeats the column header on every
    // page and never draws below the margin, where pdfkit would answer with a stray page.
    const cells = rows.map((row) => row.map((cell) => String(cell ?? '—')));
    const widths = columnProportions(headers.map(String), cells);
    const y = drawTable(
      doc,
      headers.map((header, i) => ({
        header: String(header),
        width: widths[i],
      })),
      cells,
      100,
    );

    const footerY = ensureSpace(doc, y, 12);
    doc
      .fillColor('#555')
      .font('Helvetica')
      .fontSize(7)
      .text(`Total records: ${rows.length}`, 40, footerY, { lineBreak: false });

    return bufferize(doc);
  }

  // ── Excel report builder ───────────────────────────────────────────────────
  private async buildExcelReport(
    reportType: string,
    range: ReportRange,
  ): Promise<Buffer> {
    const { rows, headers, title } = await this.fetchReportData(
      reportType,
      range,
    );

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AIMRS — CICC';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet(title.slice(0, 31));

    // Title row
    sheet.mergeCells(1, 1, 1, headers.length);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `AIMRS — ${title}`;
    titleCell.font = { bold: true, size: 13, color: { argb: 'FF1A4D7A' } };
    titleCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE8F0F7' },
    };

    // Generated date row
    sheet.mergeCells(2, 1, 2, headers.length);
    sheet.getCell(2, 1).value =
      `Generated: ${new Date().toLocaleString('en-PH')} | ${this.systemConfig.getEntityName()}`;
    sheet.getCell(2, 1).font = {
      italic: true,
      size: 9,
      color: { argb: 'FF555555' },
    };

    // Header row
    const headerRow = sheet.addRow(headers);
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1A4D7A' },
      };
      cell.alignment = { vertical: 'middle' };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFB0C4D8' } } };
    });

    // Data rows
    rows.forEach((row, ri) => {
      const r = sheet.addRow(row);
      if (ri % 2 === 0) {
        r.eachCell((cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' },
          };
        });
      }
    });

    // Auto-width columns
    sheet.columns.forEach((col) => {
      let max = 12;
      col.eachCell?.({ includeEmpty: false }, (cell) => {
        const len = (cell.text ?? '').length;
        if (len > max) max = len;
      });
      col.width = Math.min(max + 2, 40);
    });

    const buf = await workbook.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  // ── Data fetcher — returns typed rows for a given report type ─────────────
  private async fetchReportData(
    reportType: string,
    range: ReportRange = {},
  ): Promise<{
    headers: string[];
    rows: (string | number | null)[][];
    title: string;
  }> {
    switch (reportType) {
      case 'ASSET_MASTER_LIST': {
        const acquisitionDate = dateRangeFilter(range);
        const assets = await this.assetRepo.find({
          where: acquisitionDate ? { acquisitionDate } : undefined,
          order: { createdAt: 'DESC' },
        });
        return {
          title: 'Asset Master List',
          headers: [
            'Property #',
            'Description',
            'Brand',
            'Serial #',
            'Class',
            'Type',
            'Condition',
            'Status',
            'Division / Section',
            'Acquisition Cost',
            'Acquired',
          ],
          rows: assets.map((a) => [
            a.propertyNumber ?? '—',
            a.itemDescription,
            a.brand ?? '—',
            a.serialNumber ?? '—',
            a.assetClass,
            a.assetType,
            (a.condition ?? '—').replaceAll('_', ' '),
            a.status.replaceAll('_', ' '),
            `${a.division ?? '—'} / ${a.officeOrSection ?? '—'}`,
            a.acquisitionCost == null ? '—' : phpFormat(a.acquisitionCost),
            a.acquisitionDate
              ? new Date(a.acquisitionDate).toLocaleDateString('en-PH')
              : '—',
          ]),
        };
      }

      case 'REQUISITION_HISTORY': {
        const submittedAt = dateRangeFilter(range);
        const reqs = await this.reqRepo.find({
          where: submittedAt ? { submittedAt } : undefined,
          relations: { items: true },
          order: { createdAt: 'DESC' },
        });
        return {
          title: 'Requisition History Log',
          headers: [
            'Request #',
            'Type',
            'Status',
            'Items',
            'Submitted',
            'Required Date',
            'Fulfilled At',
          ],
          rows: reqs.map((r) => [
            r.requestNumber,
            r.requisitionType,
            r.status.replaceAll('_', ' '),
            r.items.map((i) => i.itemDescription).join('; '),
            new Date(r.submittedAt).toLocaleDateString('en-PH'),
            new Date(r.requiredDate).toLocaleDateString('en-PH'),
            r.fulfilledAt
              ? new Date(r.fulfilledAt).toLocaleDateString('en-PH')
              : '—',
          ]),
        };
      }

      case 'ASSET_ISSUANCE': {
        const updatedAt = dateRangeFilter(range);
        const issued = await this.assetRepo.find({
          where: {
            status: AssetStatus.ISSUED,
            ...(updatedAt ? { updatedAt } : {}),
          },
          order: { updatedAt: 'DESC' },
        });
        return {
          title: 'Asset Issuance Record',
          headers: [
            'Property #',
            'Description',
            'Brand',
            'Serial #',
            'Division / Section',
            'Location',
          ],
          rows: issued.map((a) => [
            a.propertyNumber ?? '—',
            a.itemDescription,
            a.brand ?? '—',
            a.serialNumber ?? '—',
            `${a.division ?? '—'} / ${a.officeOrSection ?? '—'}`,
            a.officeLocation ?? '—',
          ]),
        };
      }

      case 'ASSET_RETURN': {
        const allReturns = await loadAssetReturnHistory(this.assetRepo.manager);
        const returns = allReturns.filter((entry) =>
          inDateRange(entry.received_at, range),
        );
        const missing = 'Not recorded';
        return {
          title: 'Asset Return Record',
          headers: [
            'Received (Manila)',
            'Request no.',
            'Asset',
            'Property #',
            'Returned by',
            'Received by',
            'Condition on receipt',
            'Source',
          ],
          rows: returns.map((entry) => [
            formatPrintDateTime(entry.received_at),
            entry.request_number ?? missing,
            entry.item_description ?? missing,
            entry.property_number ?? missing,
            entry.returned_by ?? missing,
            entry.received_by ?? missing,
            entry.condition?.replaceAll('_', ' ') ?? missing,
            entry.source,
          ]),
        };
      }

      case 'PHYSICAL_COUNT': {
        // What is still on the books: disposed assets are gone, and the count
        // sheet in the app already leaves them out.
        const assets = await this.assetRepo.find({
          where: { status: Not(AssetStatus.DISPOSED) },
          order: { condition: 'ASC' },
        });
        return {
          title: 'Physical Count Summary',
          headers: [
            'Property #',
            'Description',
            'Class',
            'Type',
            'Condition',
            'Status',
            'Location',
          ],
          rows: assets.map((a) => [
            a.propertyNumber ?? '—',
            a.itemDescription,
            a.assetClass,
            a.assetType,
            (a.condition ?? '—').replaceAll('_', ' '),
            a.status.replaceAll('_', ' '),
            a.officeLocation ?? '—',
          ]),
        };
      }

      // SVC: Improve — repair history: turnaround, outcomes, repeat repairs.
      case 'REPAIR_HISTORY': {
        const repairsQb = this.repairRepo
          .createQueryBuilder('r')
          .leftJoinAndSelect('r.asset', 'asset')
          .leftJoinAndSelect('r.holder', 'holder')
          .orderBy('r.openedAt', 'DESC');
        const openedFrom = parseDateBound(range.from, 'start');
        const openedTo = parseDateBound(range.to, 'end');
        if (openedFrom)
          repairsQb.andWhere('r.openedAt >= :openedFrom', { openedFrom });
        if (openedTo)
          repairsQb.andWhere('r.openedAt <= :openedTo', { openedTo });
        const repairs = await repairsQb.getMany();
        const day = (d: Date | string | null) =>
          d ? new Date(d).toISOString().slice(0, 10) : '—';
        const turnaround = (r: AssetRepairEntity) =>
          r.completedAt
            ? `${Math.max(0, Math.round((new Date(r.completedAt).getTime() - new Date(r.openedAt).getTime()) / 86_400_000))} d`
            : 'open';
        return {
          title: 'Repair History',
          headers: [
            'Property #',
            'Description',
            'Holder',
            'Opened',
            'Service',
            'Problem / Findings',
            'Action Taken',
            'Outcome',
            'Closed',
            'Turnaround',
          ],
          rows: repairs.map((r) => [
            r.asset?.propertyNumber ?? '—',
            r.asset?.itemDescription ?? '—',
            r.holder
              ? `${r.holder.firstName} ${r.holder.lastName}`
              : 'In stock',
            day(r.openedAt),
            r.serviceType === RepairServiceType.EXTERNAL
              ? `External${r.serviceProvider ? ` — ${r.serviceProvider}` : ''}`
              : 'In-house',
            [r.reportedProblem, r.findings].filter(Boolean).join(' / ') || '—',
            r.actionTaken ?? '—',
            (r.outcome ?? 'in progress').replaceAll('_', ' '),
            day(r.completedAt),
            turnaround(r),
          ]),
        };
      }

      case 'DISPOSAL': {
        const disposalQb = this.assetRepo
          .createQueryBuilder('a')
          .where('a.status IN (:...statuses)', {
            statuses: [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.DISPOSED],
          })
          .orderBy('a.updatedAt', 'DESC');
        const updatedFrom = parseDateBound(range.from, 'start');
        const updatedTo = parseDateBound(range.to, 'end');
        if (updatedFrom)
          disposalQb.andWhere('a.updatedAt >= :updatedFrom', { updatedFrom });
        if (updatedTo)
          disposalQb.andWhere('a.updatedAt <= :updatedTo', { updatedTo });
        const disposal = await disposalQb.getMany();
        return {
          title: 'Disposal Documentation Report',
          headers: [
            'Property #',
            'Description',
            'Brand',
            'Serial #',
            'Class',
            'Condition',
            'Status',
            'Acquisition Cost',
          ],
          rows: disposal.map((a) => [
            a.propertyNumber ?? '—',
            a.itemDescription,
            a.brand ?? '—',
            a.serialNumber ?? '—',
            a.assetClass,
            (a.condition ?? '—').replaceAll('_', ' '),
            a.status.replaceAll('_', ' '),
            a.acquisitionCost == null ? '—' : phpFormat(a.acquisitionCost),
          ]),
        };
      }

      // SVC: Improve - the audit trail as a document, for COA review.
      case 'AUDIT_TRAIL': {
        const { data: entries, total } = await this.auditService.findAll(
          1,
          AUDIT_REPORT_ROW_LIMIT,
          undefined,
          range.from,
          range.to,
        );
        const users = entries.length
          ? await this.userRepo.find({
              where: { id: In([...new Set(entries.map((e) => e.userId))]) },
            })
          : [];
        const byId = new Map(users.map((u) => [u.id, u]));
        const who = (id: string) => {
          const u = byId.get(id);
          return u ? `${u.firstName} ${u.lastName} (${u.employeeId})` : id;
        };
        return {
          title:
            total > entries.length
              ? `Audit Trail Report (latest ${entries.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} entries)`
              : 'Audit Trail Report',
          headers: [
            'Timestamp (UTC)',
            'User',
            'Role',
            'Action',
            'Record Type',
            'Record ID',
            'IP Address',
          ],
          rows: entries.map((e) => [
            e.timestamp.toISOString().slice(0, 19).replace('T', ' '),
            who(e.userId),
            e.userRole,
            e.action,
            e.affectedRecordType,
            e.affectedRecordId,
            e.ipAddress,
          ]),
        };
      }

      default:
        throw new BadRequestException(`Unknown report type: ${reportType}`);
    }
  }

  /**
   * generateForm — Generates a COA official form as a PDF Buffer.
   * SVC: Deliver and Support / Improve — asset issuance, requisition fulfillment, and management reporting.
   */
  async generateForm(
    input: GenerateFormInput,
    generatedById: string,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<Buffer> {
    const { buffer } = await this.generateFormRecord(
      input,
      generatedById,
      userRole,
      ipAddress,
    );
    return buffer;
  }

  /**
   * Same as generateForm() but also returns the stored record — used where the
   * caller must link to the saved form (Returns & Incidents documents).
   */
  async generateFormRecord(
    input: GenerateFormInput,
    generatedById: string,
    userRole: UserRole,
    ipAddress: string,
  ): Promise<{ form: GeneratedFormEntity; buffer: Buffer }> {
    // A record printout is made by the Print copy button on the record (createRecordPrint), which has
    // already checked that the caller may see it; the COA form generator has no record to draw.
    if (input.formType === OfficialFormType.RECORD_PRINT) {
      throw new BadRequestException(
        'A record printout is made with the Print copy button on the record itself.',
      );
    }
    const series = DOCUMENT_SERIES[input.formType];
    const identity = {
      entityName: this.systemConfig.getEntityName(),
      fundCluster: this.systemConfig.getFundCluster(),
    };

    // The number is taken and the form stored in one transaction: a form that
    // fails to generate (no custodian, unknown asset) hands its number back
    // instead of leaving a hole in the series.
    const saved = await this.formRepo.manager.transaction(async (em) => {
      const documentNumber = series
        ? await allocateDocumentNumber(em, series, new Date().getFullYear())
        : null;
      // The agency name, Fund Cluster and number in the header are read by the
      // generators from the request's context rather than fixed text.
      return withFormIdentity(
        { ...identity, documentNumber: documentNumber ?? undefined },
        () =>
          this.buildFormRecord(
            input,
            generatedById,
            documentNumber,
            em.getRepository(GeneratedFormEntity),
          ),
      );
    });

    // After the commit, so the trail never records a form that was rolled back.
    await this.auditService.log({
      userId: generatedById,
      userRole,
      action: AuditAction.FORM_GENERATED,
      affectedRecordId: saved.form.id,
      affectedRecordType: 'form',
      ipAddress,
      metadata: {
        formType: input.formType,
        documentNumber: saved.form.documentNumber ?? undefined,
        assetId: input.assetId,
        requisitionId: input.requisitionId,
        assetRequestId: input.assetRequestId,
      },
    });

    return saved;
  }

  private async buildFormRecord(
    input: GenerateFormInput,
    generatedById: string,
    documentNumber: string | null,
    formRepo: Repository<GeneratedFormEntity>,
  ): Promise<{ form: GeneratedFormEntity; buffer: Buffer }> {
    const { formType } = input;
    let buffer: Buffer;

    // ── Helper: load a single asset or throw ────────────────────────────────
    const getAsset = async (id?: string): Promise<AssetEntity> => {
      if (!id)
        throw new NotFoundException('assetId is required for this form type');
      const asset = await this.assetRepo.findOne({ where: { id } });
      if (!asset) throw new NotFoundException(`Asset ${id} not found`);
      return asset;
    };

    // ── Helper: load a user by ID ────────────────────────────────────────────
    const getUser = async (id?: string | null): Promise<UserEntity | null> => {
      if (!id) return null;
      return this.userRepo.findOne({ where: { id } });
    };

    // ── Helper: load the current custodian of an asset ───────────────────────
    const getCustodian = async (asset: AssetEntity): Promise<UserEntity> => {
      if (!asset.custodianId)
        throw new NotFoundException(
          `Asset ${asset.id} has no assigned custodian`,
        );
      const user = await getUser(asset.custodianId);
      if (!user)
        throw new NotFoundException(`Custodian ${asset.custodianId} not found`);
      return user;
    };

    // ── Helper: who returned the asset ──────────────────────────────────────
    // A completed return clears the custodian, so by the time the receipt is
    // generated there is none. Fall back to the requester of the most recent
    // completed return request (Returns & Incidents) for that asset.
    const getReturnee = async (asset: AssetEntity): Promise<UserEntity> => {
      if (input.returneeId) {
        const u = await getUser(input.returneeId);
        if (!u)
          throw new NotFoundException(`User ${input.returneeId} not found`);
        return u;
      }
      if (input.returneeEmployeeId) {
        const u = await this.userRepo.findOne({
          where: { employeeId: input.returneeEmployeeId },
        });
        if (!u)
          throw new NotFoundException(
            `No employee with ID ${input.returneeEmployeeId}`,
          );
        return u;
      }
      if (asset.custodianId) return getCustodian(asset);
      const lastReturn = await this.assetRequestRepo.findOne({
        where: {
          assetId: asset.id,
          type: AssetRequestType.RETURN,
          status: AssetRequestStatus.COMPLETED,
        },
        order: { completedAt: 'DESC' },
      });
      // A unit collected by a replacement requisition never had a return
      // request: the holder is whoever asked for its replacement.
      const replacement = lastReturn
        ? null
        : await this.reqRepo.findOne({
            where: {
              replacedAssetId: asset.id,
              status: RequisitionStatus.FULFILLED,
            },
            order: { fulfilledAt: 'DESC' },
          });
      const holderId = lastReturn?.requestedById ?? replacement?.requestedById;
      const u = await getUser(holderId);
      if (!u) {
        throw new NotFoundException(
          `Asset ${asset.id} has no current custodian or completed return — enter the returnee's employee ID.`,
        );
      }
      return u;
    };

    // ── Helper: load the generating user ────────────────────────────────────
    const getIssuer = async (): Promise<UserEntity> => {
      const u = await getUser(generatedById);
      if (!u) throw new NotFoundException('Generating user not found');
      return u;
    };

    // ── Helper: date range ───────────────────────────────────────────────────
    const getDateRange = () => ({
      from: input.dateFrom
        ? new Date(input.dateFrom)
        : new Date(new Date().getFullYear(), 0, 1),
      to: input.dateTo ? new Date(input.dateTo) : new Date(),
    });

    switch (formType) {
      // ── Group A: Asset forms ───────────────────────────────────────────────

      case OfficialFormType.PAR: {
        const asset = await getAsset(input.assetId);
        const recipient = await getCustodian(asset);
        const issuer = await getIssuer();
        buffer = await generatePAR(asset, recipient, issuer);
        break;
      }

      case OfficialFormType.ICS: {
        const asset = await getAsset(input.assetId);
        const recipient = await getCustodian(asset);
        const issuer = await getIssuer();
        buffer = await generateICS(asset, recipient, issuer);
        break;
      }

      case OfficialFormType.PTR: {
        const asset = await getAsset(input.assetId);
        const releasingOfficer = await getIssuer();
        // A transfer report with no destination is not a report; the form used
        // to print the placeholder "Target Office/Section" instead.
        if (!input.targetOffice?.trim())
          throw new BadRequestException(
            'targetOffice is required for a Property Transfer Report',
          );
        buffer = await generatePTR(
          asset,
          releasingOfficer,
          input.targetOffice.trim(),
        );
        break;
      }

      case OfficialFormType.IIRUP: {
        const asset = await getAsset(input.assetId);
        const inspector = await getIssuer();
        buffer = await generateIIRUP(asset, inspector);
        break;
      }

      case OfficialFormType.RLSDDP: {
        const asset = await getAsset(input.assetId);
        // The accountable officer is whoever holds the property (the requester,
        // when Returns & Incidents generates it after custody was cleared), not
        // the custodian who happens to be generating the report.
        const officer =
          input.returneeId || input.returneeEmployeeId
            ? await getReturnee(asset)
            : asset.custodianId
              ? await getCustodian(asset)
              : await getIssuer();
        buffer = await generateRLSSDDP(
          asset,
          officer,
          input.lossType ?? 'Damaged',
          input.circumstances ?? '',
        );
        break;
      }

      case OfficialFormType.STICKER_CARD: {
        const asset = await getAsset(input.assetId);
        buffer = await generateStickerCard([asset]);
        break;
      }

      case OfficialFormType.RECEIPT_RETURNED_PROPERTY: {
        const asset = await getAsset(input.assetId);
        const returnee = await getReturnee(asset);
        const receiver = await getIssuer();
        buffer = await generateReceiptReturnedProperty(
          asset,
          returnee,
          receiver,
        );
        break;
      }

      case OfficialFormType.RECEIPT_RETURNED_SEP: {
        const asset = await getAsset(input.assetId);
        const returnee = await getReturnee(asset);
        const receiver = await getIssuer();
        buffer = await generateReceiptReturnedSEP(asset, returnee, receiver);
        break;
      }

      case OfficialFormType.IAR: {
        const asset = await getAsset(input.assetId);
        const inspector = await getIssuer();
        buffer = await generateIAR(asset, inspector);
        break;
      }

      case OfficialFormType.MOVE_IN: {
        const asset = await getAsset(input.assetId);
        const requester = await getIssuer();
        buffer = await generateMoveIn(
          asset,
          requester,
          input.requestingDivision ?? requester.division,
        );
        break;
      }

      case OfficialFormType.MOVE_OUT: {
        const asset = await getAsset(input.assetId);
        const requester = await getIssuer();
        buffer = await generateMoveOut(
          asset,
          requester,
          input.requestingDivision ?? requester.division,
          input.purpose ?? '',
        );
        break;
      }

      // ── Group B: Requisition form ──────────────────────────────────────────

      case OfficialFormType.RIS: {
        if (!input.requisitionId)
          throw new NotFoundException('requisitionId is required for RIS');
        const req = await this.reqRepo.findOne({
          where: { id: input.requisitionId },
          relations: { items: true },
        });
        if (!req)
          throw new NotFoundException(
            `Requisition ${input.requisitionId} not found`,
          );
        const requester = (await getUser(req.requestedById))!;
        const supervisor = await getUser(req.supervisorId);
        const issuer = await getIssuer();
        buffer = await generateRIS(req, requester, supervisor, issuer);
        break;
      }

      // ── Group C: Batch/Period forms ────────────────────────────────────────

      case OfficialFormType.RSMI: {
        const { from, to } = getDateRange();
        const reqs = await this.reqRepo.find({
          where: { fulfilledAt: Between(from, to) },
          relations: { items: true },
          order: { fulfilledAt: 'ASC' },
        });
        // Supplies only: the report is of supplies and materials, and a
        // laptop or a desk in the same requisition belongs on the PAR/ICS.
        const supplyLines = reqs.flatMap((r) =>
          r.items
            .filter((i) => i.assetClass === AssetClass.IES)
            .map((i) => ({ requestNumber: r.requestNumber, line: i })),
        );
        // Unit cost and stock number come from the stock the line was issued
        // from; a line fulfilled before stock was linked has neither.
        const stockIds = [
          ...new Set(
            supplyLines.flatMap(({ line }) =>
              line.fulfilledAssetId ? [line.fulfilledAssetId] : [],
            ),
          ),
        ];
        const stock = stockIds.length
          ? await this.assetRepo.find({ where: { id: In(stockIds) } })
          : [];
        const stockById = new Map(stock.map((a) => [a.id, a]));
        const items = supplyLines.map(({ requestNumber, line }) => {
          const unit = line.fulfilledAssetId
            ? stockById.get(line.fulfilledAssetId)
            : undefined;
          return {
            requestNumber,
            itemDescription: line.itemDescription,
            assetType: line.assetType,
            quantity: line.quantity,
            // Postgres returns decimals as strings.
            acquisitionCost: unit ? Number(unit.acquisitionCost) : null,
            stockNumber: unit?.itemCode || null,
          };
        });
        buffer = await generateRSMI(items, from, to);
        break;
      }

      case OfficialFormType.RSPI: {
        const { from, to } = getDateRange();
        const assets = await this.assetRepo.find({
          where: { assetClass: AssetClass.SEP, status: AssetStatus.ISSUED },
          order: { createdAt: 'ASC' },
        });
        const filtered = assets.filter((a) => {
          const d = a.createdAt ? new Date(a.createdAt) : null;
          return d && d >= from && d <= to;
        });
        buffer = await generateRSPI(filtered, from, to);
        break;
      }

      case OfficialFormType.RPCI: {
        const { to } = getDateRange();
        const assets = await this.assetRepo.find({
          where: [
            { assetClass: AssetClass.IES },
            { assetClass: AssetClass.SEP },
          ],
          order: { assetClass: 'ASC', itemDescription: 'ASC' },
        });
        buffer = await generateRPCI(assets, to);
        break;
      }

      case OfficialFormType.RPCPPE: {
        const { to } = getDateRange();
        const assets = await this.assetRepo.find({
          where: { assetClass: AssetClass.PPE },
          order: { propertyNumber: 'ASC' },
        });
        buffer = await generateRPCPPE(assets, to);
        break;
      }

      case OfficialFormType.WMR: {
        const { from, to } = getDateRange();
        const assets = await this.assetRepo.find({
          where: { status: AssetStatus.DISPOSED },
          order: { updatedAt: 'DESC' },
        });
        const filtered = assets.filter((a) => {
          const d = a.updatedAt ? new Date(a.updatedAt) : null;
          return d && d >= from && d <= to;
        });
        buffer = await generateWMR(filtered, from, to);
        break;
      }

      case OfficialFormType.ANNEX_A4: {
        const { from, to } = getDateRange();
        const assets = await this.assetRepo.find({
          where: { assetClass: AssetClass.SEP },
          order: { createdAt: 'ASC' },
        });
        const filtered = assets.filter((a) => {
          const d = a.createdAt ? new Date(a.createdAt) : null;
          return d && d >= from && d <= to;
        });
        // The ICS an item was issued under is the one stored with it, oldest
        // first so a re-issue's later number wins.
        const icsForms = filtered.length
          ? await this.formRepo.find({
              where: {
                formType: OfficialFormType.ICS,
                relatedAssetId: In(filtered.map((a) => a.id)),
              },
              select: { relatedAssetId: true, documentNumber: true },
              order: { generatedAt: 'ASC' },
            })
          : [];
        const icsNumber = new Map(
          icsForms.map((f) => [f.relatedAssetId, f.documentNumber]),
        );
        const enriched = await Promise.all(
          filtered.map(async (a) => {
            const custodian = a.custodianId
              ? await getUser(a.custodianId)
              : null;
            return {
              ...a,
              custodianName: custodian
                ? `${custodian.firstName} ${custodian.lastName}`
                : undefined,
              icsNumber: icsNumber.get(a.id) ?? null,
            };
          }),
        );
        buffer = await generateAnnexA4(enriched, from, to);
        break;
      }

      default:
        throw new NotFoundException(
          `Unsupported form type: ${formType as string}`,
        );
    }

    // ── Persist form record with PDF content ──────────────────────────────
    const form = formRepo.create({
      formType,
      documentNumber,
      relatedAssetId: input.assetId ?? null,
      relatedRequisitionId: input.requisitionId ?? null,
      relatedAssetRequestId: input.assetRequestId ?? null,
      filePath: 'stored',
      generatedById,
      pdfContent: buffer,
    });
    const saved = await formRepo.save(form);

    return { form: saved, buffer };
  }

  // ── Record printouts (schema 018) ──────────────────────────────────────────

  private static readonly PRINT_LINK = {
    requisition: 'relatedRequisitionId',
    asset_request: 'relatedAssetRequestId',
    repair: 'relatedAssetRepairId',
    custody: 'relatedAssetId',
  } as const;

  /** Eight characters without the look-alikes (0 O 1 I), as K7Q2-9DXM: easy to read aloud and to type. */
  private newVerificationCode(): string {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const pick = () => alphabet[randomInt(alphabet.length)];
    return `${Array.from({ length: 4 }, pick).join('')}-${Array.from({ length: 4 }, pick).join('')}`;
  }

  /**
   * A numbered paper copy of one record. The caller (the service that owns the record) has already checked
   * that the user may see it. Every print is stored, so a paper copy can be checked against what the system
   * showed at that moment; a later print of the same record is the next copy and says REPRINT.
   * SVC: Deliver and Support - proof beyond the digital record.
   */
  async createRecordPrint(
    record: PrintableRecord,
    printedBy: { id: string; name: string; role: UserRole },
    ipAddress: string,
  ): Promise<{ form: GeneratedFormEntity; buffer: Buffer }> {
    const link = ReportsService.PRINT_LINK[record.kind];
    const prior = await this.formRepo.find({
      where: {
        formType: OfficialFormType.RECORD_PRINT,
        [link]: record.recordId,
      },
      select: { id: true, generatedAt: true },
      order: { generatedAt: 'ASC' },
    });
    const copy = prior.length + 1;
    const code = this.newVerificationCode();
    const identity = {
      entityName: this.systemConfig.getEntityName(),
      fundCluster: this.systemConfig.getFundCluster(),
    };

    // Number and row in one transaction, as for every other form: a print that fails to draw gives its
    // number back, so the series has no gaps.
    const saved = await this.formRepo.manager.transaction(async (em) => {
      const documentNumber = await allocateDocumentNumber(
        em,
        DOCUMENT_SERIES[OfficialFormType.RECORD_PRINT] as string,
        new Date().getFullYear(),
      );
      const buffer = await withFormIdentity(
        { ...identity, documentNumber },
        () =>
          generateRecordPrint(record, {
            printNumber: documentNumber,
            printedAt: new Date(),
            printedBy: { name: printedBy.name, role: printedBy.role },
            copy,
            firstPrintedAt: prior[0]?.generatedAt,
            verificationCode: code,
          }),
      );
      const repo = em.getRepository(GeneratedFormEntity);
      const form = await repo.save(
        repo.create({
          formType: OfficialFormType.RECORD_PRINT,
          documentNumber,
          [link]: record.recordId,
          verificationCode: code,
          filePath: 'stored',
          generatedById: printedBy.id,
          pdfContent: buffer,
        }),
      );
      return { form, buffer };
    });

    // After the commit, so the trail never records a print that was rolled back.
    await this.auditService.log({
      userId: printedBy.id,
      userRole: printedBy.role,
      action: AuditAction.FORM_GENERATED,
      affectedRecordId: saved.form.id,
      affectedRecordType: 'form',
      ipAddress,
      metadata: {
        formType: OfficialFormType.RECORD_PRINT,
        documentNumber: saved.form.documentNumber ?? undefined,
        recordKind: record.kind,
        recordReference: record.reference,
        copy,
      },
    });
    return saved;
  }

  /** The prints of one record, oldest first, with who made each (no PDF blob). */
  async recordPrints(kind: RecordKind, recordId: string) {
    const link = ReportsService.PRINT_LINK[kind];
    const forms = await this.formRepo.find({
      where: { formType: OfficialFormType.RECORD_PRINT, [link]: recordId },
      select: {
        id: true,
        documentNumber: true,
        generatedAt: true,
        generatedById: true,
        verificationCode: true,
      },
      order: { generatedAt: 'ASC' },
    });
    const users = forms.length
      ? await this.userRepo.find({
          where: { id: In([...new Set(forms.map((f) => f.generatedById))]) },
        })
      : [];
    const names = new Map(
      users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]),
    );
    return forms.map((f, i) => ({
      id: f.id,
      documentNumber: f.documentNumber,
      verificationCode: f.verificationCode,
      generatedAt: f.generatedAt,
      copy: i + 1,
      printedByName: names.get(f.generatedById) ?? 'Unknown',
    }));
  }

  /** A stored print, only if it belongs to this record: the link is what lets the people on the record read it. */
  async recordPrintPdf(kind: RecordKind, recordId: string, formId: string) {
    const link = ReportsService.PRINT_LINK[kind];
    const form = await this.formRepo
      .createQueryBuilder('f')
      .select(['f.id', 'f.documentNumber', 'f.pdfContent'])
      .where(
        `f.id = :formId AND f.${link} = :recordId AND f.formType = :type`,
        {
          formId,
          recordId,
          type: OfficialFormType.RECORD_PRINT,
        },
      )
      .getOne();
    if (!form?.pdfContent) throw new NotFoundException('Printout not found');
    return { documentNumber: form.documentNumber, buffer: form.pdfContent };
  }

  /**
   * COA forms generated for a requisition (no PDF blob), oldest first. Record
   * printouts are the same table but not an official document: they have their
   * own Paper copy list, so they stay out of "Official documents".
   */
  formsForRequisition(requisitionId: string) {
    return this.formRepo.find({
      where: {
        relatedRequisitionId: requisitionId,
        formType: Not(OfficialFormType.RECORD_PRINT),
      },
      select: { id: true, formType: true, generatedAt: true },
      order: { generatedAt: 'ASC' },
    });
  }

  /**
   * A form's PDF, only if it was generated for this requisition — the link is
   * what lets the requester read it (generated forms are otherwise
   * custodian / admin only).
   */
  async requisitionFormPdf(requisitionId: string, formId: string) {
    const form = await this.formRepo
      .createQueryBuilder('f')
      .select(['f.id', 'f.formType', 'f.pdfContent'])
      .where('f.id = :formId AND f.relatedRequisitionId = :requisitionId', {
        formId,
        requisitionId,
      })
      .getOne();
    if (!form?.pdfContent) throw new NotFoundException('Document not found');
    return { formType: form.formType, buffer: form.pdfContent };
  }

  /**
   * downloadForm — Retrieves the stored PDF buffer for a previously generated form.
   * SVC: Improve — audit-reference retrieval of generated COA documents.
   */
  async downloadForm(
    id: string,
    viewerId?: string,
  ): Promise<{ form: GeneratedFormEntity; buffer: Buffer }> {
    const form = await this.formRepo
      .createQueryBuilder('f')
      .select([
        'f.id',
        'f.formType',
        'f.generatedAt',
        'f.generatedById',
        'f.documentNumber',
        'f.pdfContent',
      ])
      .where('f.id = :id', { id })
      .getOne();

    // This archive provides personal paper copies. Shared access goes through the original record.
    if (
      !form ||
      (form.formType === OfficialFormType.RECORD_PRINT &&
        (!viewerId || form.generatedById !== viewerId))
    )
      throw new NotFoundException(`Form record ${id} not found`);
    if (!form.pdfContent)
      throw new NotFoundException(
        `Form ${id} has no stored PDF — it may have been generated before this feature was enabled`,
      );

    return { form, buffer: form.pdfContent };
  }
}
