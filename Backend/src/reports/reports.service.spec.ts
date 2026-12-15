import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Between, ILike, MoreThanOrEqual, Not } from 'typeorm';
import { ReportsService } from './reports.service';
import { GeneratedReportEntity } from './entities/generated-report.entity';
import { GeneratedFormEntity } from './entities/generated-form.entity';
import { AssetEntity } from '../assets/entities/asset.entity';
import { RequisitionEntity } from '../requisitions/entities/requisition.entity';
import { UserEntity } from '../users/entities/user.entity';
import { AssetRequestEntity } from '../asset-requests/entities/asset-request.entity';
import { AssetRepairEntity } from '../assets/entities/asset-repair.entity';
import { AuditService } from '../audit/audit.service';
import { SystemConfigService } from '../system-config/system-config.service';
import PDFDocument from 'pdfkit';
import {
  AuditAction,
  UserRole,
  AssetStatus,
  AssetClass,
  AssetCondition,
  AssetType,
  OfficialFormType,
  RequisitionStatus,
} from '../../../packages/shared/src/enums';

const makeAsset = (overrides: Partial<AssetEntity> = {}): AssetEntity =>
  ({
    id: 'a-1',
    itemDescription: 'Test Laptop',
    propertyNumber: 'P-001',
    brand: 'Dell',
    serialNumber: 'SN-001',
    assetClass: AssetClass.PPE,
    assetType: AssetType.ICT,
    condition: AssetCondition.SERVICEABLE,
    status: AssetStatus.AVAILABLE,
    division: 'IT Division',
    officeOrSection: 'Network Ops',
    officeLocation: 'Main Building',
    acquisitionCost: 50000,
    acquisitionDate: new Date('2024-01-01'),
    custodianId: null,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    ...overrides,
  }) as AssetEntity;

describe('ReportsService', () => {
  let service: ReportsService;

  const mockReportRepo = {
    findAndCount: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  // A form and its number are stored in one transaction; the manager hands the
  // same repository back so assertions on mockFormRepo still see the save.
  const mockEntityManager = {
    query: jest.fn(),
    getRepository: jest.fn(),
  };

  const mockFormRepo = {
    find: jest.fn(),
    findAndCount: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: { transaction: jest.fn() },
  };

  const mockAssetRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    count: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: { query: jest.fn() },
  };

  const mockReqRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    count: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockUserRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
  };

  const mockAssetRequestRepo = {
    findOne: jest.fn(),
  };

  const mockRepairRepo = {
    createQueryBuilder: jest.fn(),
  };

  const mockAuditService = {
    log: jest.fn().mockResolvedValue(undefined),
    findAll: jest.fn(),
  };

  const mockSystemConfig = {
    getEntityName: jest.fn(() => 'CICC TEST ENTITY'),
    getFundCluster: jest.fn(() => ''),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: getRepositoryToken(GeneratedReportEntity),
          useValue: mockReportRepo,
        },
        {
          provide: getRepositoryToken(GeneratedFormEntity),
          useValue: mockFormRepo,
        },
        { provide: getRepositoryToken(AssetEntity), useValue: mockAssetRepo },
        {
          provide: getRepositoryToken(RequisitionEntity),
          useValue: mockReqRepo,
        },
        { provide: getRepositoryToken(UserEntity), useValue: mockUserRepo },
        {
          provide: getRepositoryToken(AssetRequestEntity),
          useValue: mockAssetRequestRepo,
        },
        {
          provide: getRepositoryToken(AssetRepairEntity),
          useValue: mockRepairRepo,
        },
        { provide: AuditService, useValue: mockAuditService },
        { provide: SystemConfigService, useValue: mockSystemConfig },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
    jest.clearAllMocks();
    mockAuditService.log.mockResolvedValue(undefined);
    mockEntityManager.getRepository.mockReturnValue(mockFormRepo);
    mockEntityManager.query.mockResolvedValue([{ last_value: 7 }]);
    mockFormRepo.manager.transaction.mockImplementation(
      (run: (em: typeof mockEntityManager) => Promise<unknown>) =>
        run(mockEntityManager),
    );
  });

  // ── findAll() ─────────────────────────────────────────────────────────────
  describe('findAll()', () => {
    it('returns paginated generated report list', async () => {
      mockReportRepo.findAndCount.mockResolvedValue([[], 0]);
      const result = await service.findAll();
      expect(result).toMatchObject({ data: [], total: 0, page: 1, limit: 50 });
    });
  });

  // ── findAllForms() ────────────────────────────────────────────────────────
  describe('findAllForms()', () => {
    it('returns paginated generated form list', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);
      const result = await service.findAllForms();
      expect(result).toMatchObject({ data: [], total: 0, page: 1, limit: 50 });
    });

    it('counts personal paper copies together with official forms', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 24]);
      const result = await service.findAllForms(1, 1, { viewerId: 'u-1' });

      expect(result.total).toBe(24);
      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: [
            { formType: Not(OfficialFormType.RECORD_PRINT) },
            { formType: OfficialFormType.RECORD_PRINT, generatedById: 'u-1' },
          ],
          take: 1,
        }),
      );
    });

    // The archive used to show "asset 3fa85f64…" and no author: a custodian
    // could not tell which of fifty PARs was for which laptop.
    it('labels each form with its asset, requisition and author', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([
        [
          {
            id: 'f-1',
            formType: OfficialFormType.PAR,
            documentNumber: 'PAR-2026-0007',
            generatedById: 'u-1',
            relatedAssetId: 'a-1',
            relatedRequisitionId: 'r-1',
            relatedAssetRequestId: null,
            filePath: 'stored',
            generatedAt: new Date('2026-10-15T08:00:00Z'),
          },
          {
            id: 'f-2',
            formType: OfficialFormType.RPCI,
            documentNumber: null,
            generatedById: 'u-gone',
            relatedAssetId: null,
            relatedRequisitionId: null,
            relatedAssetRequestId: null,
            filePath: 'stored',
            generatedAt: new Date('2026-10-14T08:00:00Z'),
          },
        ],
        2,
      ]);
      mockAssetRepo.find.mockResolvedValue([
        {
          id: 'a-1',
          itemDescription: 'Dell Latitude',
          propertyNumber: 'P-001',
        },
      ]);
      mockReqRepo.find.mockResolvedValue([
        { id: 'r-1', requestNumber: 'REQ-0031' },
      ]);
      mockUserRepo.find.mockResolvedValue([
        { id: 'u-1', firstName: 'Ian', lastName: 'Cruz' },
      ]);

      const { data } = await service.findAllForms();

      expect(data[0]).toMatchObject({
        id: 'f-1',
        documentNumber: 'PAR-2026-0007',
        assetLabel: 'Dell Latitude (P-001)',
        requisitionNumber: 'REQ-0031',
        generatedByName: 'Ian Cruz',
      });
      expect(data[1]).toMatchObject({
        assetLabel: null,
        requisitionNumber: null,
        generatedByName: null,
      });
    });

    // The archive is searched by form type and by the number written on the
    // paper copy; filtering only the rows already on screen would miss the rest.
    it('filters by generated date range', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms(1, 15, {
        generatedFrom: '2026-09-01',
        generatedTo: '2026-09-30',
      });

      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            formType: Not(OfficialFormType.RECORD_PRINT),
            generatedAt: Between(
              new Date('2026-09-01T00:00:00.000Z'),
              new Date('2026-09-30T23:59:59.999Z'),
            ),
          },
        }),
      );
    });

    it('filters by form type and by document number on the server', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms(2, 15, {
        formType: OfficialFormType.PAR,
        search: 'PAR-2026',
      });

      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 15,
          take: 15,
          where: {
            formType: OfficialFormType.PAR,
            documentNumber: ILike('%PAR-2026%'),
          },
        }),
      );
    });

    // Printouts have their own access-checked routes (a custodian may only read
    // the ones in their asset-type scope); the archive is not scoped, so a
    // printout listed here would be readable across scopes.
    it('never lists record printouts, even when asked for them by type', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms();
      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { formType: Not(OfficialFormType.RECORD_PRINT) },
        }),
      );

      mockFormRepo.findAndCount.mockClear();
      const asked = await service.findAllForms(1, 15, {
        formType: OfficialFormType.RECORD_PRINT,
      });
      expect(asked).toMatchObject({ data: [], total: 0, page: 1, limit: 15 });
      expect(mockFormRepo.findAndCount).not.toHaveBeenCalled();
    });

    it('treats % and _ in the search as text, not wildcards', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms(1, 15, { search: '50%_off' });

      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            formType: Not(OfficialFormType.RECORD_PRINT),
            documentNumber: ILike('%50\\%\\_off%'),
          },
        }),
      );
    });

    it('applies only the printout exclusion when no filter is given', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms();

      // Only the standing exclusion of record printouts; no type or search.
      expect(mockFormRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { formType: Not(OfficialFormType.RECORD_PRINT) },
        }),
      );
    });

    it('does not look anything up for an empty page', async () => {
      mockFormRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findAllForms();

      expect(mockAssetRepo.find).not.toHaveBeenCalled();
      expect(mockUserRepo.find).not.toHaveBeenCalled();
    });
  });

  // ── getKpi() ──────────────────────────────────────────────────────────────
  describe('getKpi()', () => {
    const makeQb = (
      getCountResult = 0,
      getRawManyResult: Record<string, string>[] = [],
    ) => ({
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(getCountResult),
      getRawMany: jest.fn().mockResolvedValue(getRawManyResult),
    });

    // clearAllMocks() keeps queued mockReturnValueOnce values, so a test that
    // queues more query builders than the code consumes would leak them into
    // the next test. These tests depend on the exact order, so start clean.
    beforeEach(() => {
      mockReqRepo.createQueryBuilder.mockReset();
      mockAssetRepo.createQueryBuilder.mockReset();
    });

    it('computes KPIs correctly when data exists', async () => {
      mockAssetRepo.count.mockResolvedValue(10);
      mockReqRepo.count.mockResolvedValue(5);
      // completeAssets QB
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeQb(8));
      // decidedRows QB -> withinSla QB -> pendingPastSla QB -> fulfilledThisMonth QB
      mockReqRepo.createQueryBuilder
        .mockReturnValueOnce(makeQb(0, [{ hours: '2.5' }, { hours: '1.5' }]))
        .mockReturnValueOnce(makeQb(2))
        .mockReturnValueOnce(makeQb(0))
        .mockReturnValueOnce(makeQb(3));

      const result = await service.getKpi();
      expect(result.totalAssets).toBe(10);
      expect(result.recordCompleteness).toBe(80); // 8/10 * 100
      expect(result.avgApprovalHours).toBe(2); // (2.5+1.5)/2
      expect(result.slaComplianceRate).toBe(100); // 2/2 * 100
      expect(result.fulfilledThisMonth).toBe(3);
      expect(result.generatedAt).toBeDefined();
    });

    // "Record completeness" only asked IS NOT NULL, so an asset saved with an empty serial number or property
    // number (the dev database has one of each) counted as complete: the dashboard said 100% beside two gaps.
    it('counts a blank property or serial number as missing, not as complete', async () => {
      mockAssetRepo.count.mockResolvedValue(10);
      mockReqRepo.count.mockResolvedValue(0);
      const assetQb = makeQb(8);
      mockAssetRepo.createQueryBuilder.mockReturnValue(assetQb);
      mockReqRepo.createQueryBuilder
        .mockReturnValueOnce(makeQb(0, []))
        .mockReturnValueOnce(makeQb(0))
        .mockReturnValueOnce(makeQb(0))
        .mockReturnValueOnce(makeQb(0));

      await service.getKpi();

      const conditions = [
        ...assetQb.where.mock.calls,
        ...assetQb.andWhere.mock.calls,
      ]
        .map((call) => String(call[0]))
        .join(' AND ');
      expect(conditions).toContain(
        "COALESCE(TRIM(a.propertyNumber), '') <> ''",
      );
      expect(conditions).toContain("COALESCE(TRIM(a.serialNumber), '') <> ''");
    });

    it('returns 100% defaults and no avg when no data exists', async () => {
      mockAssetRepo.count.mockResolvedValue(0);
      mockReqRepo.count.mockResolvedValue(0);
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeQb(0));
      mockReqRepo.createQueryBuilder
        .mockReturnValueOnce(makeQb(0, []))
        .mockReturnValueOnce(makeQb(0))
        .mockReturnValueOnce(makeQb(0))
        .mockReturnValueOnce(makeQb(0));

      const result = await service.getKpi();
      expect(result.recordCompleteness).toBe(100);
      expect(result.avgApprovalHours).toBeNull();
      expect(result.slaComplianceRate).toBe(100);
    });

    // SLA compliance only looked at requisitions that had ALREADY been decided,
    // so the ones that blew through the 24-hour deadline and were still waiting
    // never counted: the dashboard read "SLA compliance 100%" right beside "4
    // requisitions past the 24-hour approval SLA".
    describe('SLA compliance counts requisitions still waiting past their deadline', () => {
      const run = async (
        decided: number,
        onTime: number,
        stillLate: number,
      ) => {
        mockAssetRepo.count.mockResolvedValue(0);
        mockReqRepo.count.mockResolvedValue(0);
        mockAssetRepo.createQueryBuilder.mockReturnValue(makeQb(0));
        const pendingQb = makeQb(stillLate);
        mockReqRepo.createQueryBuilder
          .mockReturnValueOnce(
            makeQb(
              0,
              Array.from({ length: decided }, () => ({ hours: '1' })),
            ),
          )
          .mockReturnValueOnce(makeQb(onTime))
          .mockReturnValueOnce(pendingQb)
          .mockReturnValueOnce(makeQb(0));
        return { result: await service.getKpi(), pendingQb };
      };

      it('a requisition still waiting past its deadline is a breach, not invisible', async () => {
        // 2 decided in time, 1 still waiting past its deadline -> 2 of 3.
        const { result } = await run(2, 2, 1);
        expect(result.slaComplianceRate).toBe(67);
      });

      it('four stalled requisitions drag a perfect record down (the dashboard case)', async () => {
        // 1 decided in time, 4 stalled -> 1 of 5, not "100%".
        const { result } = await run(1, 1, 4);
        expect(result.slaComplianceRate).toBe(20);
      });

      it('a decision made after the deadline is a breach too (unchanged)', async () => {
        const { result } = await run(2, 1, 0);
        expect(result.slaComplianceRate).toBe(50);
      });

      it('only counts requisitions awaiting the supervisor whose deadline has passed', async () => {
        const { pendingQb } = await run(0, 0, 0);
        expect(pendingQb.where).toHaveBeenCalledWith('r.status = :pending', {
          pending: RequisitionStatus.PENDING_SUPERVISOR,
        });
        expect(pendingQb.andWhere).toHaveBeenCalledWith(
          'r.slaDeadline < :now',
          { now: expect.any(Date) as Date },
        );
      });
    });
  });

  // ── generate() ────────────────────────────────────────────────────────────
  describe('generate()', () => {
    beforeEach(() => {
      jest
        .spyOn(service as any, 'buildPdfReport')
        .mockResolvedValue(Buffer.from('mock-pdf'));
      jest
        .spyOn(service as any, 'buildExcelReport')
        .mockResolvedValue(Buffer.from('mock-xlsx'));
      mockReportRepo.create.mockReturnValue({
        id: 'r-1',
        reportType: 'ASSET_MASTER_LIST',
      });
      mockReportRepo.save.mockResolvedValue({
        id: 'r-1',
        reportType: 'ASSET_MASTER_LIST',
      });
    });

    it('builds PDF, saves report record, and logs audit', async () => {
      const result = await service.generate(
        'ASSET_MASTER_LIST',
        'PDF',
        'u-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(result.buffer).toEqual(Buffer.from('mock-pdf'));
      expect(mockReportRepo.save).toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REPORT_GENERATED }),
      );
    });

    // The audit trail names every user and every record; the role matrix
    // (CLAUDE.md 4) gives it to the System Administrator and Management only.
    it.each([UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN])(
      'refuses the Audit Trail Report to %s',
      async (role) => {
        await expect(
          service.generate('AUDIT_TRAIL', 'PDF', 'u-1', role, '127.0.0.1'),
        ).rejects.toThrow(ForbiddenException);
        expect(mockReportRepo.save).not.toHaveBeenCalled();
      },
    );

    it.each([UserRole.SYSTEM_ADMIN, UserRole.MANAGEMENT])(
      'gives the Audit Trail Report to %s',
      async (role) => {
        const result = await service.generate(
          'AUDIT_TRAIL',
          'PDF',
          'u-1',
          role,
          '127.0.0.1',
        );
        expect(result.buffer).toEqual(Buffer.from('mock-pdf'));
      },
    );

    it('builds Excel and stores xlsx extension in filePath', async () => {
      const result = await service.generate(
        'ASSET_MASTER_LIST',
        'Excel',
        'u-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(result.buffer).toEqual(Buffer.from('mock-xlsx'));
      expect(mockReportRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ format: 'Excel' }),
      );
    });
  });

  // ── generate() — real builders (covers buildPdfReport / buildExcelReport) ──
  // These tests do NOT spy on the private builders so the actual PDF/Excel
  // generation code executes and counts toward coverage.
  describe('generate() — real builders', () => {
    beforeEach(() => {
      // One asset row is enough to drive the PDF/Excel table-rendering paths.
      mockAssetRepo.find.mockResolvedValue([makeAsset()]);
      mockReportRepo.create.mockReturnValue({
        id: 'r-1',
        reportType: 'ASSET_MASTER_LIST',
      });
      mockReportRepo.save.mockResolvedValue({
        id: 'r-1',
        reportType: 'ASSET_MASTER_LIST',
      });
    });

    it('runs real buildPdfReport and returns a non-empty Buffer', async () => {
      const result = await service.generate(
        'ASSET_MASTER_LIST',
        'PDF',
        'u-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(Buffer.isBuffer(result.buffer)).toBe(true);
      expect(result.buffer.length).toBeGreaterThan(100);
    }, 15000);

    it('runs real buildExcelReport and returns a non-empty Buffer', async () => {
      const result = await service.generate(
        'ASSET_MASTER_LIST',
        'Excel',
        'u-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(Buffer.isBuffer(result.buffer)).toBe(true);
      expect(result.buffer.length).toBeGreaterThan(100);
    }, 15000);

    it('PDF builder handles multi-page reports when row count exceeds page height', async () => {
      // 40+ rows guarantees the page-break branch inside buildPdfReport is hit
      mockAssetRepo.find.mockResolvedValue(
        Array.from({ length: 40 }, (_, i) =>
          makeAsset({ propertyNumber: `P-${String(i).padStart(3, '0')}` }),
        ),
      );
      const result = await service.generate(
        'ASSET_MASTER_LIST',
        'PDF',
        'u-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(result.buffer.length).toBeGreaterThan(100);
    }, 15000);

    // The report builder drew every row 16pt tall. A description that wrapped in its column printed
    // its second line over the next row, and a wrapped line near the foot of the page made pdfkit add
    // a page holding two words: the Audit Trail report came out 171 pages long with 84 of them stray.
    it('lays out wrapped cells without overprinting a row or drawing below the margin', async () => {
      const text = jest.spyOn(PDFDocument.prototype, 'text');
      try {
        mockAssetRepo.find.mockResolvedValue(
          Array.from({ length: 40 }, (_, i) =>
            makeAsset({
              propertyNumber: `P-${String(i).padStart(3, '0')}`,
              itemDescription: 'forensic mobile rack calibration writeblocker '
                .repeat(12)
                .trim(),
            }),
          ),
        );
        await service.generate(
          'ASSET_MASTER_LIST',
          'PDF',
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        );

        const drawn = text.mock.calls.map(([t, , y]) => ({
          text: String(t),
          y: typeof y === 'number' ? y : undefined,
        }));
        const LANDSCAPE_FOOT = 612 - 40;
        const body = drawn.filter((d) => !/^Page \d+ of \d+$/.test(d.text));
        expect(
          body.every((d) => d.y === undefined || d.y <= LANDSCAPE_FOOT),
        ).toBe(true);

        // Row 1 starts further down than row 0 by more than the old fixed 16pt.
        const rowStarts = drawn
          .filter((d) => /^P-00[01]$/.test(d.text))
          .map((d) => d.y as number);
        expect(rowStarts).toHaveLength(2);
        expect(rowStarts[1] - rowStarts[0]).toBeGreaterThan(24);

        expect(
          drawn.filter((d) => /^Page \d+ of \d+$/.test(d.text)).length,
        ).toBeGreaterThan(1);
      } finally {
        text.mockRestore();
      }
    }, 15000);
  });

  // ── fetchReportData() — private, tested via direct access ─────────────────
  describe('fetchReportData() — private', () => {
    type ReportData = {
      title: string;
      headers: string[];
      rows: (string | number | null)[][];
    };
    type ServiceWithFetch = {
      fetchReportData: (
        t: string,
        range?: { from?: string; to?: string },
      ) => Promise<ReportData>;
    };

    // Typed accessor avoids no-unsafe-call while still reaching the private method
    const fetch = (
      type: string,
      range?: { from?: string; to?: string },
    ): Promise<ReportData> =>
      (service as unknown as ServiceWithFetch).fetchReportData(type, range);

    const makeDisposalQb = (assets: AssetEntity[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(assets),
    });

    it('ASSET_MASTER_LIST maps assets and handles null/non-null acquisitionCost', async () => {
      const nullCostAsset = makeAsset({
        acquisitionCost: null as any,
        acquisitionDate: null as any,
      });
      const fullAsset = makeAsset({
        acquisitionCost: 50000,
        acquisitionDate: new Date('2024-01-01'),
      });
      mockAssetRepo.find.mockResolvedValue([nullCostAsset, fullAsset]);

      const r = await fetch('ASSET_MASTER_LIST');

      expect(r.title).toBe('Asset Master List');
      expect(r.rows).toHaveLength(2);
      expect(r.rows[0][9]).toBe('—'); // null cost → fallback
      // "PHP", as the COA forms print it: the PDF font has no peso sign and drew "±50,000".
      expect(r.rows[1][9]).toBe('PHP 50,000.00');
      expect(r.rows[0][10]).toBe('—'); // null date → fallback
    });

    it('ASSET_MASTER_LIST filters by acquisitionDate when a range is given', async () => {
      mockAssetRepo.find.mockResolvedValue([]);

      await fetch('ASSET_MASTER_LIST', {
        from: '2026-09-01',
        to: '2026-09-30',
      });

      expect(mockAssetRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            acquisitionDate: Between(
              new Date('2026-09-01T00:00:00.000Z'),
              new Date('2026-09-30T23:59:59.999Z'),
            ),
          },
        }),
      );
    });

    it('ASSET_MASTER_LIST supports an open-ended range (from only)', async () => {
      mockAssetRepo.find.mockResolvedValue([]);

      await fetch('ASSET_MASTER_LIST', { from: '2026-09-01' });

      expect(mockAssetRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            acquisitionDate: MoreThanOrEqual(
              new Date('2026-09-01T00:00:00.000Z'),
            ),
          },
        }),
      );
    });

    it('REQUISITION_HISTORY maps reqs and shows — for null fulfilledAt', async () => {
      mockReqRepo.find.mockResolvedValue([
        {
          requestNumber: 'REQ-001',
          requisitionType: 'SUPPLY',
          status: 'pending_supervisor',
          items: [{ itemDescription: 'Ballpen' }],
          submittedAt: new Date('2024-01-01'),
          requiredDate: new Date('2024-01-05'),
          fulfilledAt: null,
        },
      ]);

      const r = await fetch('REQUISITION_HISTORY');

      expect(r.title).toBe('Requisition History Log');
      expect(r.rows[0][2]).toBe('pending supervisor'); // replaceAll('_', ' ')
      expect(r.rows[0][3]).toBe('Ballpen'); // items joined
      expect(r.rows[0][6]).toBe('—'); // null fulfilledAt
    });

    it('REQUISITION_HISTORY filters by submittedAt when a range is given', async () => {
      mockReqRepo.find.mockResolvedValue([]);

      await fetch('REQUISITION_HISTORY', {
        from: '2026-09-01',
        to: '2026-09-30',
      });

      expect(mockReqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            submittedAt: Between(
              new Date('2026-09-01T00:00:00.000Z'),
              new Date('2026-09-30T23:59:59.999Z'),
            ),
          },
        }),
      );
    });

    it('ASSET_ISSUANCE returns issued asset rows', async () => {
      mockAssetRepo.find.mockResolvedValue([
        makeAsset({ status: AssetStatus.ISSUED }),
      ]);

      const r = await fetch('ASSET_ISSUANCE');

      expect(r.title).toBe('Asset Issuance Record');
      expect(r.rows).toHaveLength(1);
    });

    it('ASSET_ISSUANCE filters by updatedAt when a range is given, on top of the issued-status filter', async () => {
      mockAssetRepo.find.mockResolvedValue([]);

      await fetch('ASSET_ISSUANCE', { from: '2026-09-01', to: '2026-09-30' });

      expect(mockAssetRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: AssetStatus.ISSUED,
            updatedAt: Between(
              new Date('2026-09-01T00:00:00.000Z'),
              new Date('2026-09-30T23:59:59.999Z'),
            ),
          },
        }),
      );
    });

    it('ASSET_RETURN shows receipt-time details and labels audit-only gaps', async () => {
      mockAssetRepo.manager.query.mockResolvedValue([
        {
          received_at: new Date('2026-11-27T05:03:00Z'),
          request_number: 'AR-2026-0015',
          item_description: 'Test laptop',
          property_number: 'P-001',
          returned_by: 'Test Holder',
          received_by: 'Test Custodian',
          condition: AssetCondition.FOR_REPAIR,
          source: 'Return request',
        },
        {
          received_at: new Date('2026-11-27T05:00:00Z'),
          request_number: 'AR-2026-0009',
          source: 'Audit only',
        },
      ]);

      const r = await fetch('ASSET_RETURN');

      expect(r.title).toBe('Asset Return Record');
      expect(r.rows).toEqual([
        [
          '11/27/2026 1:03 PM',
          'AR-2026-0015',
          'Test laptop',
          'P-001',
          'Test Holder',
          'Test Custodian',
          'for repair',
          'Return request',
        ],
        [
          '11/27/2026 1:00 PM',
          'AR-2026-0009',
          'Not recorded',
          'Not recorded',
          'Not recorded',
          'Not recorded',
          'Not recorded',
          'Audit only',
        ],
      ]);
    });

    it('ASSET_RETURN keeps only the rows whose received_at falls inside the range', async () => {
      mockAssetRepo.manager.query.mockResolvedValue([
        {
          received_at: new Date('2026-11-27T05:03:00Z'),
          request_number: 'AR-2026-0015',
          source: 'Return request',
        },
        {
          received_at: new Date('2026-11-01T05:00:00Z'),
          request_number: 'AR-2026-0001',
          source: 'Return request',
        },
      ]);

      const r = await fetch('ASSET_RETURN', { to: '2026-11-20' });

      expect(r.rows).toHaveLength(1);
      expect(r.rows[0][1]).toBe('AR-2026-0001');
    });

    it('PHYSICAL_COUNT counts what is still on the books, not disposed assets', async () => {
      mockAssetRepo.find.mockResolvedValue([makeAsset()]);

      const r = await fetch('PHYSICAL_COUNT');

      expect(r.title).toBe('Physical Count Summary');
      expect(r.rows).toHaveLength(1);
      // Disposed assets are off the books: the count sheet in the app leaves
      // them out, and the exported summary used to disagree with it.
      expect(mockAssetRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: Not(AssetStatus.DISPOSED) },
        }),
      );
    });

    it('DISPOSAL uses createQueryBuilder and handles null/non-null cost', async () => {
      const nullCost = makeAsset({
        status: AssetStatus.FLAGGED_FOR_DISPOSAL,
        acquisitionCost: null as any,
      });
      const withCost = makeAsset({
        status: AssetStatus.DISPOSED,
        acquisitionCost: 25000,
      });
      mockAssetRepo.createQueryBuilder.mockReturnValue(
        makeDisposalQb([nullCost, withCost]),
      );

      const r = await fetch('DISPOSAL');

      expect(r.title).toBe('Disposal Documentation Report');
      expect(r.rows[0][7]).toBe('—'); // null cost
      expect(r.rows[1][7]).toBe('PHP 25,000.00'); // not "₱": the PDF font prints it as "±"
    });

    it('DISPOSAL filters by updatedAt when a range is given', async () => {
      const qb = makeDisposalQb([]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await fetch('DISPOSAL', { from: '2026-09-01', to: '2026-09-30' });

      expect(qb.andWhere).toHaveBeenCalledWith('a.updatedAt >= :updatedFrom', {
        updatedFrom: new Date('2026-09-01T00:00:00.000Z'),
      });
      expect(qb.andWhere).toHaveBeenCalledWith('a.updatedAt <= :updatedTo', {
        updatedTo: new Date('2026-09-30T23:59:59.999Z'),
      });
    });

    it('REPAIR_HISTORY lists each repair with service, outcome and turnaround', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            asset: makeAsset(),
            holder: { firstName: 'Ana', lastName: 'Cruz' },
            openedAt: new Date('2026-10-01T00:00:00Z'),
            serviceType: 'external',
            serviceProvider: 'Dell Service Center',
            reportedProblem: 'Does not charge',
            findings: 'Faulty DC jack',
            actionTaken: 'Replaced DC jack',
            outcome: 'repaired',
            completedAt: new Date('2026-10-05T00:00:00Z'),
          },
          {
            asset: makeAsset(),
            holder: null,
            openedAt: new Date('2026-10-08T00:00:00Z'),
            serviceType: 'in_house',
            serviceProvider: null,
            reportedProblem: null,
            findings: null,
            actionTaken: null,
            outcome: null,
            completedAt: null,
          },
        ]),
      };
      mockRepairRepo.createQueryBuilder.mockReturnValue(qb);

      const r = await fetch('REPAIR_HISTORY');

      expect(r.title).toBe('Repair History');
      expect(r.rows[0]).toEqual(
        expect.arrayContaining([
          'Ana Cruz',
          'External — Dell Service Center',
          'Does not charge / Faulty DC jack',
          'repaired',
          '4 d',
        ]),
      );
      expect(r.rows[1]).toEqual(
        expect.arrayContaining(['In stock', 'In-house', 'in progress', 'open']),
      );
    });

    it('REPAIR_HISTORY filters by openedAt when a range is given', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      mockRepairRepo.createQueryBuilder.mockReturnValue(qb);

      await fetch('REPAIR_HISTORY', { from: '2026-09-01', to: '2026-09-30' });

      expect(qb.andWhere).toHaveBeenCalledWith('r.openedAt >= :openedFrom', {
        openedFrom: new Date('2026-09-01T00:00:00.000Z'),
      });
      expect(qb.andWhere).toHaveBeenCalledWith('r.openedAt <= :openedTo', {
        openedTo: new Date('2026-09-30T23:59:59.999Z'),
      });
    });

    it('rejects a report type it does not know instead of returning an asset list', async () => {
      await expect(fetch('UNKNOWN_REPORT_TYPE')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockAssetRepo.find).not.toHaveBeenCalled();
    });

    describe('AUDIT_TRAIL', () => {
      const entry = (over: object = {}) => ({
        timestamp: new Date('2026-10-15T08:30:00Z'),
        userId: 'u-1',
        userRole: UserRole.IT_PERSONNEL,
        action: AuditAction.FORM_GENERATED,
        affectedRecordType: 'form',
        affectedRecordId: 'form-1',
        ipAddress: '10.0.0.5',
        ...over,
      });

      it('lists who did what, to which record, from where', async () => {
        mockAuditService.findAll.mockResolvedValue({
          data: [entry()],
          total: 1,
        });
        mockUserRepo.find.mockResolvedValue([
          {
            id: 'u-1',
            firstName: 'Ian',
            lastName: 'Cruz',
            employeeId: 'CICC-IT-001',
          },
        ]);

        const r = await fetch('AUDIT_TRAIL', {
          from: '2026-10-01',
          to: '2026-10-15',
        });

        expect(mockAuditService.findAll).toHaveBeenCalledWith(
          1,
          10_000,
          undefined,
          '2026-10-01',
          '2026-10-15',
        );
        expect(r.title).toBe('Audit Trail Report');
        expect(r.headers).toEqual([
          'Timestamp (UTC)',
          'User',
          'Role',
          'Action',
          'Record Type',
          'Record ID',
          'IP Address',
        ]);
        expect(r.rows[0]).toEqual([
          '2026-10-15 08:30:00',
          'Ian Cruz (CICC-IT-001)',
          UserRole.IT_PERSONNEL,
          AuditAction.FORM_GENERATED,
          'form',
          'form-1',
          '10.0.0.5',
        ]);
      });

      it('falls back to the account id when the account can no longer be found', async () => {
        mockAuditService.findAll.mockResolvedValue({
          data: [entry({ userId: 'u-gone' })],
          total: 1,
        });
        mockUserRepo.find.mockResolvedValue([]);

        const r = await fetch('AUDIT_TRAIL');

        expect(r.rows[0][1]).toBe('u-gone');
      });

      it('says so in the title when the export is capped', async () => {
        mockAuditService.findAll.mockResolvedValue({
          data: [entry()],
          total: 12_345,
        });
        mockUserRepo.find.mockResolvedValue([]);

        const r = await fetch('AUDIT_TRAIL');

        expect(r.title).toBe('Audit Trail Report (latest 1 of 12,345 entries)');
      });
    });
  });

  // ── generateForm() — error-path coverage ──────────────────────────────────
  // Happy-path tests would require mocking all 18 form generators; these error
  // paths cover the helper functions (getAsset, getCustodian, getIssuer) and the
  // default unsupported-type branch without needing generator mocks.
  describe('generateForm() — error paths', () => {
    it('throws NotFoundException when assetId is missing for PAR', async () => {
      await expect(
        service.generateForm(
          { formType: OfficialFormType.PAR },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when asset record is not found', async () => {
      mockAssetRepo.findOne.mockResolvedValue(null);
      await expect(
        service.generateForm(
          { formType: OfficialFormType.PAR, assetId: 'a-missing' },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when asset has no custodian assigned', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      await expect(
        service.generateForm(
          { formType: OfficialFormType.PAR, assetId: 'a-1' },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when custodian user record is not found', async () => {
      mockAssetRepo.findOne.mockResolvedValue(
        makeAsset({ custodianId: 'u-missing' }),
      );
      mockUserRepo.findOne.mockResolvedValue(null); // getCustodian → getUser returns null
      await expect(
        service.generateForm(
          { formType: OfficialFormType.PAR, assetId: 'a-1' },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when requisitionId is missing for RIS', async () => {
      await expect(
        service.generateForm(
          { formType: OfficialFormType.RIS },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException for unsupported form type', async () => {
      await expect(
        service.generateForm(
          { formType: 'UNSUPPORTED_TYPE' as OfficialFormType },
          'u-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── Receipt of Returned Property — returnee resolution ───────────────────
  // After a completed return the asset has no custodian, so the returnee comes
  // from returneeId or the last completed Returns & Incidents return request.
  describe('generateFormRecord() — receipt returnee', () => {
    const employee = {
      id: 'emp-1',
      firstName: 'Ana',
      lastName: 'Reyes',
      employeeId: 'CICC-EMP-001',
      division: 'Operations',
      officeOrSection: 'Cybercrime Operations',
    };
    const issuer = {
      ...employee,
      id: 'it-1',
      firstName: 'Ian',
      lastName: 'Cruz',
    };

    beforeEach(() => {
      mockFormRepo.create.mockImplementation((x: object) => x);
      mockFormRepo.save.mockImplementation((x: object) =>
        Promise.resolve({ id: 'form-1', ...x }),
      );
      mockUserRepo.findOne.mockImplementation(
        ({ where: { id } }: { where: { id: string } }) =>
          Promise.resolve([employee, issuer].find((u) => u.id === id) ?? null),
      );
    });

    it('uses the explicit returneeId and links the stored form to the request', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      const { form, buffer } = await service.generateFormRecord(
        {
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
          assetId: 'a-1',
          returneeId: 'emp-1',
          assetRequestId: 'ar-1',
        },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
      expect(form).toMatchObject({
        id: 'form-1',
        relatedAssetRequestId: 'ar-1',
        formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
      });
      expect(mockAssetRequestRepo.findOne).not.toHaveBeenCalled();
    });

    it('falls back to the requester of the last completed return when the asset has no custodian', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      mockAssetRequestRepo.findOne.mockResolvedValue({
        requestedById: 'emp-1',
      });
      const { form } = await service.generateFormRecord(
        { formType: OfficialFormType.RECEIPT_RETURNED_SEP, assetId: 'a-1' },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(form.relatedAssetRequestId).toBeNull();
      expect(mockAssetRequestRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            assetId: 'a-1',
            type: 'return',
            status: 'completed',
          }),
        }),
      );
    });

    it('still uses the current custodian when there is one', async () => {
      mockAssetRepo.findOne.mockResolvedValue(
        makeAsset({ custodianId: 'emp-1' }),
      );
      await service.generateFormRecord(
        {
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
          assetId: 'a-1',
        },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(mockAssetRequestRepo.findOne).not.toHaveBeenCalled();
    });

    it('404s when no returnee can be determined', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      mockAssetRequestRepo.findOne.mockResolvedValue(null);
      await expect(
        service.generateFormRecord(
          {
            formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
            assetId: 'a-1',
          },
          'it-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('404s when the given returneeId does not exist', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      await expect(
        service.generateFormRecord(
          {
            formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
            assetId: 'a-1',
            returneeId: 'nobody',
          },
          'it-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── document numbers ──────────────────────────────────────────────────────
  // CICC asked for a paper copy after every step. The owning service (requisitions, requests, repairs)
  // checks who may see the record and hands over a plain description; this numbers, draws, stores and
  // records the print. A second print of the same record is a new numbered copy, marked REPRINT.
  describe('createRecordPrint()', () => {
    const printable = {
      kind: 'requisition' as const,
      recordId: '11111111-1111-4111-8111-111111111111',
      title: 'REQUISITION RECORD',
      reference: 'REQ-2026-0054',
      status: 'Approved, waiting for the custodian',
      facts: [],
      notes: [],
      events: [
        {
          at: new Date('2026-10-18T06:30:00Z'),
          what: 'Filed',
          by: 'Juan dela Cruz',
        },
      ],
      signatories: [
        { label: 'Requester', name: 'Juan dela Cruz', role: 'Employee' },
      ],
    };
    const by = { id: 'u-1', name: 'Maria Santos', role: UserRole.SUPERVISOR };

    beforeEach(() => {
      mockFormRepo.find.mockResolvedValue([]);
      mockFormRepo.create.mockImplementation((v: object) => ({
        id: 'f-1',
        ...v,
      }));
      mockFormRepo.save.mockImplementation((v: object) => Promise.resolve(v));
    });

    it('numbers the print from the PR series and stores it linked to the record', async () => {
      const { form, buffer } = await service.createRecordPrint(
        printable,
        by,
        '10.0.0.1',
      );

      expect(form.documentNumber).toBe(`PR-${new Date().getFullYear()}-0007`);
      expect(mockEntityManager.query).toHaveBeenCalledWith(
        expect.stringContaining('document_counters'),
        ['PR', new Date().getFullYear()],
      );
      expect(mockFormRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          formType: 'RECORD_PRINT',
          relatedRequisitionId: printable.recordId,
          generatedById: 'u-1',
        }),
      );
      expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
    });

    it('links a return / incident request and a repair through their own columns', async () => {
      await service.createRecordPrint(
        { ...printable, kind: 'asset_request' },
        by,
        '10.0.0.1',
      );
      await service.createRecordPrint(
        { ...printable, kind: 'repair' },
        by,
        '10.0.0.1',
      );

      expect(mockFormRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ relatedAssetRequestId: printable.recordId }),
      );
      expect(mockFormRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ relatedAssetRepairId: printable.recordId }),
      );
    });

    it('gives the paper a verification code that is also stored', async () => {
      const { form } = await service.createRecordPrint(
        printable,
        by,
        '10.0.0.1',
      );

      expect(form.verificationCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    });

    it('counts a later print of the same record as a copy, and finds the first print date', async () => {
      const first = new Date('2026-10-17T02:00:00Z');
      mockFormRepo.find.mockResolvedValue([
        { id: 'a', generatedAt: first },
        { id: 'b', generatedAt: new Date() },
      ]);
      const text = jest.spyOn(PDFDocument.prototype, 'text');
      try {
        await service.createRecordPrint(printable, by, '10.0.0.1');
        const drawn = text.mock.calls.map(([t]) => String(t));
        expect(drawn.some((t) => t.includes('REPRINT: copy 3'))).toBe(true);
      } finally {
        text.mockRestore();
      }
    });

    it('writes the print to the audit trail after it is stored', async () => {
      await service.createRecordPrint(printable, by, '10.0.0.1');

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-1',
          action: 'form_generated',
          ipAddress: '10.0.0.1',
          metadata: expect.objectContaining({
            formType: 'RECORD_PRINT',
            recordKind: 'requisition',
            recordReference: 'REQ-2026-0054',
            copy: 1,
          }),
        }),
      );
    });

    it('cannot be made through the COA form generator', async () => {
      await expect(
        service.generateForm(
          { formType: 'RECORD_PRINT' as never },
          'u-1',
          UserRole.IT_PERSONNEL,
          '10.0.0.1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('formsForRequisition()', () => {
    it('leaves record printouts out, so they never show up as official COA documents', async () => {
      mockFormRepo.find.mockResolvedValue([]);

      await service.formsForRequisition('r-1');

      expect(mockFormRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            relatedRequisitionId: 'r-1',
            formType: Not(OfficialFormType.RECORD_PRINT),
          },
        }),
      );
    });
  });

  describe('recordPrints() / recordPrintPdf()', () => {
    it('lists the prints of one record with who printed them, oldest first', async () => {
      mockFormRepo.find.mockResolvedValue([
        {
          id: 'f-1',
          documentNumber: 'PR-2026-0001',
          generatedAt: new Date('2026-10-17T02:00:00Z'),
          generatedById: 'u-1',
          verificationCode: 'AAAA-BBBB',
        },
        {
          id: 'f-2',
          documentNumber: 'PR-2026-0002',
          generatedAt: new Date('2026-10-18T02:00:00Z'),
          generatedById: 'u-2',
          verificationCode: 'CCCC-DDDD',
        },
      ]);
      mockUserRepo.find.mockResolvedValue([
        { id: 'u-1', firstName: 'Juan', lastName: 'dela Cruz' },
        { id: 'u-2', firstName: 'Maria', lastName: 'Santos' },
      ]);

      const list = await service.recordPrints('requisition', 'r-1');

      expect(
        list.map((p) => [p.documentNumber, p.copy, p.printedByName]),
      ).toEqual([
        ['PR-2026-0001', 1, 'Juan dela Cruz'],
        ['PR-2026-0002', 2, 'Maria Santos'],
      ]);
      expect(mockFormRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { formType: 'RECORD_PRINT', relatedRequisitionId: 'r-1' },
        }),
      );
    });

    it('hands back the stored PDF only for a print of that record', async () => {
      const qb = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue({
          pdfContent: Buffer.from('%PDF-x'),
          documentNumber: 'PR-2026-0001',
        }),
      };
      mockFormRepo.createQueryBuilder.mockReturnValue(qb);

      const pdf = await service.recordPrintPdf('repair', 'rep-1', 'f-1');

      expect(pdf.documentNumber).toBe('PR-2026-0001');
      expect(qb.where).toHaveBeenCalledWith(
        expect.stringContaining('relatedAssetRepairId'),
        expect.objectContaining({ recordId: 'rep-1', formId: 'f-1' }),
      );
    });

    it('answers 404 when the print belongs to a different record', async () => {
      mockFormRepo.createQueryBuilder.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      });

      await expect(
        service.recordPrintPdf('requisition', 'r-1', 'f-x'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('generateFormRecord() — document numbers', () => {
    const year = new Date().getFullYear();
    const user = {
      id: 'emp-1',
      firstName: 'Juan',
      lastName: 'dela Cruz',
      employeeId: 'CICC-EMP-001',
      role: UserRole.EMPLOYEE,
      division: 'Operations',
      officeOrSection: 'Field',
    };

    beforeEach(() => {
      mockFormRepo.create.mockImplementation((x: object) => x);
      mockFormRepo.save.mockImplementation((x: object) =>
        Promise.resolve({ id: 'form-1', ...x }),
      );
      mockUserRepo.findOne.mockResolvedValue(user);
      mockAssetRepo.findOne.mockResolvedValue(
        makeAsset({ custodianId: 'emp-1' }),
      );
    });

    const generate = (formType: OfficialFormType, extra = {}) =>
      service.generateFormRecord(
        { formType, assetId: 'a-1', ...extra },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    it('stores the number it allocated with the form and prints it on the PDF', async () => {
      const text = jest.spyOn(PDFDocument.prototype, 'text');

      const { form } = await generate(OfficialFormType.PAR);

      expect(mockEntityManager.query).toHaveBeenCalledWith(
        expect.stringContaining('document_counters'),
        ['PAR', year],
      );
      expect(form.documentNumber).toBe(`PAR-${year}-0007`);
      expect(
        text.mock.calls.some(([t]) => String(t).includes(`PAR-${year}-0007`)),
      ).toBe(true);
      text.mockRestore();
    });

    it('names the holder - not the person generating it - as the accountable officer on an RLSDDP', async () => {
      const issuer = {
        ...user,
        id: 'it-1',
        firstName: 'Ian',
        lastName: 'Torres',
        role: UserRole.IT_PERSONNEL,
      };
      const holder = { ...user, id: 'emp-1' };
      mockUserRepo.findOne.mockImplementation(
        ({ where }: { where: { id?: string } }) =>
          Promise.resolve(where.id === 'emp-1' ? holder : issuer),
      );
      const text = jest.spyOn(PDFDocument.prototype, 'text');

      await generate(OfficialFormType.RLSDDP, {
        lossType: 'Damaged',
        circumstances: 'Dropped during a field operation.',
      });

      const printed = text.mock.calls.map(([t]) => String(t));
      expect(printed).toContain(' Juan dela Cruz');
      expect(printed).not.toContain(' Ian Torres');
      text.mockRestore();
    });

    it('names the requester on an RLSDDP generated after custody was cleared', async () => {
      const issuer = {
        ...user,
        id: 'it-1',
        firstName: 'Ian',
        lastName: 'Torres',
      };
      const requester = {
        ...user,
        id: 'emp-9',
        firstName: 'Ana',
        lastName: 'Lim',
      };
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      mockUserRepo.findOne.mockImplementation(
        ({ where }: { where: { id?: string } }) =>
          Promise.resolve(where.id === 'emp-9' ? requester : issuer),
      );
      const text = jest.spyOn(PDFDocument.prototype, 'text');

      await generate(OfficialFormType.RLSDDP, {
        lossType: 'Damaged',
        returneeId: 'emp-9',
      });

      const printed = text.mock.calls.map(([t]) => String(t));
      expect(printed).toContain(' Ana Lim');
      expect(printed).not.toContain(' Ian Torres');
      text.mockRestore();
    });

    it('falls back to the person generating an RLSDDP when the asset has no holder', async () => {
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      mockUserRepo.findOne.mockResolvedValue({
        ...user,
        id: 'it-1',
        firstName: 'Ian',
        lastName: 'Torres',
      });
      const text = jest.spyOn(PDFDocument.prototype, 'text');

      await generate(OfficialFormType.RLSDDP, { lossType: 'Lost' });

      expect(text.mock.calls.map(([t]) => String(t))).toContain(' Ian Torres');
      text.mockRestore();
    });

    it('prints on the Annex A.4 the ICS number each item was really issued under', async () => {
      mockAssetRepo.find.mockResolvedValue([
        makeAsset({
          id: 'a-1',
          assetClass: AssetClass.SEP,
          createdAt: new Date('2026-06-01T00:00:00Z'),
        }),
      ]);
      mockFormRepo.find.mockResolvedValue([
        { relatedAssetId: 'a-1', documentNumber: 'ICS-2026-0003' },
      ]);
      const text = jest.spyOn(PDFDocument.prototype, 'text');

      await generate(OfficialFormType.ANNEX_A4, {
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
      });

      expect(mockFormRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ formType: OfficialFormType.ICS }),
        }),
      );
      expect(text.mock.calls.map(([t]) => String(t))).toContain(
        'ICS-2026-0003',
      );
      text.mockRestore();
    });

    it('allocates and saves inside one transaction', async () => {
      await generate(OfficialFormType.PTR, { targetOffice: 'Records' });

      expect(mockFormRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(mockEntityManager.getRepository).toHaveBeenCalledWith(
        GeneratedFormEntity,
      );
    });

    it('does not number a periodic report', async () => {
      mockAssetRepo.find.mockResolvedValue([]);

      const { form } = await generate(OfficialFormType.RPCI);

      expect(mockEntityManager.query).not.toHaveBeenCalled();
      expect(form.documentNumber).toBeNull();
    });

    it('a form that fails to generate takes no number and leaves no audit entry', async () => {
      mockAssetRepo.findOne.mockResolvedValue(null);

      await expect(generate(OfficialFormType.PAR)).rejects.toThrow(
        NotFoundException,
      );

      // The allocation was inside the transaction that threw, so it is rolled
      // back with it - the series keeps no hole.
      expect(mockFormRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });

    it('audits the form once it is stored, with its number', async () => {
      await generate(OfficialFormType.PAR);

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          affectedRecordId: 'form-1',
          metadata: expect.objectContaining({
            documentNumber: `PAR-${year}-0007`,
          }),
        }),
      );
    });
  });

  // ── returnee lookups and required inputs ──────────────────────────────────
  describe('generateFormRecord() — returnee lookup and required inputs', () => {
    const holder = {
      id: 'emp-1',
      firstName: 'Juan',
      lastName: 'dela Cruz',
      employeeId: 'CICC-0042',
      role: UserRole.EMPLOYEE,
      division: 'Operations',
      officeOrSection: 'Field',
    };
    const issuer = { ...holder, id: 'it-1', employeeId: 'CICC-IT-001' };

    beforeEach(() => {
      mockFormRepo.create.mockImplementation((x: object) => x);
      mockFormRepo.save.mockImplementation((x: object) =>
        Promise.resolve({ id: 'form-1', ...x }),
      );
      mockAssetRepo.findOne.mockResolvedValue(makeAsset({ custodianId: null }));
      mockAssetRequestRepo.findOne.mockResolvedValue(null);
      mockReqRepo.findOne.mockResolvedValue(null);
      mockUserRepo.findOne.mockImplementation(
        ({ where }: { where: { id?: string; employeeId?: string } }) =>
          Promise.resolve(
            [holder, issuer].find(
              (u) =>
                (where.id && u.id === where.id) ||
                (where.employeeId && u.employeeId === where.employeeId),
            ) ?? null,
          ),
      );
    });

    const receipt = (extra: object = {}) =>
      service.generateFormRecord(
        {
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
          assetId: 'a-1',
          ...extra,
        },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    // The page used to ask for a "Returnee User UUID" nobody can see anywhere.
    it('finds the returnee by employee ID', async () => {
      await receipt({ returneeEmployeeId: 'CICC-0042' });

      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { employeeId: 'CICC-0042' },
      });
    });

    it('404s on an employee ID that belongs to nobody', async () => {
      await expect(
        receipt({ returneeEmployeeId: 'CICC-9999' }),
      ).rejects.toThrow(NotFoundException);
    });

    // A unit handed back through a replacement requisition has no return
    // request and no custodian, so its receipt used to 404 for want of a name.
    it('takes the holder from the replacement requisition that collected the unit', async () => {
      mockReqRepo.findOne.mockResolvedValue({ requestedById: 'emp-1' });

      const { form } = await receipt();

      expect(mockReqRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            replacedAssetId: 'a-1',
            status: RequisitionStatus.FULFILLED,
          }),
        }),
      );
      expect(form.formType).toBe(OfficialFormType.RECEIPT_RETURNED_PROPERTY);
    });

    it('asks for the receiving office on a Property Transfer Report', async () => {
      mockAssetRepo.findOne.mockResolvedValue(
        makeAsset({ custodianId: 'emp-1' }),
      );

      await expect(
        service.generateFormRecord(
          { formType: OfficialFormType.PTR, assetId: 'a-1' },
          'it-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── RSMI / RPCI content ───────────────────────────────────────────────────
  describe('generateFormRecord() — RSMI and RPCI content', () => {
    beforeEach(() => {
      mockFormRepo.create.mockImplementation((x: object) => x);
      mockFormRepo.save.mockImplementation((x: object) =>
        Promise.resolve({ id: 'form-1', ...x }),
      );
    });

    const drawn = async (run: () => Promise<unknown>) => {
      const text = jest.spyOn(PDFDocument.prototype, 'text');
      await run();
      const out = text.mock.calls.map(([t]) => String(t));
      text.mockRestore();
      return out;
    };

    it('RSMI lists only supplies, priced from the stock they were issued from', async () => {
      mockReqRepo.find.mockResolvedValue([
        {
          requestNumber: 'REQ-0031',
          items: [
            {
              assetClass: AssetClass.IES,
              assetType: AssetType.SUPPLIES,
              itemDescription: 'Bond Paper A4',
              quantity: 3,
              fulfilledAssetId: 'stock-1',
            },
            {
              assetClass: AssetClass.PPE,
              assetType: AssetType.ICT,
              itemDescription: 'Server Rack',
              quantity: 1,
              fulfilledAssetId: 'unit-9',
            },
            {
              assetClass: AssetClass.IES,
              assetType: AssetType.SUPPLIES,
              itemDescription: 'Ink Cartridge',
              quantity: 2,
              fulfilledAssetId: null,
            },
          ],
        },
      ]);
      // Postgres hands decimals back as strings.
      mockAssetRepo.find.mockResolvedValue([
        { id: 'stock-1', acquisitionCost: '250.00', itemCode: 'SUP-0001' },
      ]);

      const out = await drawn(() =>
        service.generateFormRecord(
          { formType: OfficialFormType.RSMI },
          'it-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      );

      expect(out).toContain('Bond Paper A4');
      expect(out).toContain('Ink Cartridge');
      expect(out).not.toContain('Server Rack');
      expect(out).toContain('SUP-0001');
      expect(out).toContain('TOTAL AMOUNT: PHP 750.00');
      expect(out).not.toContain('PHP 0.00');
    });

    it('RPCI carries the stock on record, with the physical count left to the counter', async () => {
      mockAssetRepo.find.mockResolvedValue([
        {
          itemDescription: 'Bond Paper A4',
          assetClass: AssetClass.IES,
          acquisitionCost: '250.00',
          condition: AssetCondition.SERVICEABLE,
          quantity: 48,
        },
      ]);

      const out = await drawn(() =>
        service.generateFormRecord(
          { formType: OfficialFormType.RPCI },
          'it-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      );

      expect(out).toContain('48');
      expect(out).toContain('Serviceable');
    });
  });

  // ── downloadForm() ────────────────────────────────────────────────────────
  describe('downloadForm()', () => {
    const makeFormQb = (returnValue: object | null) => ({
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(returnValue),
    });

    it('allows only the author to download a paper copy from the archive', async () => {
      const pdfContent = Buffer.from('pdf-data');
      mockFormRepo.createQueryBuilder.mockReturnValue(
        makeFormQb({
          id: 'f-1',
          formType: OfficialFormType.RECORD_PRINT,
          generatedById: 'u-1',
          pdfContent,
        }),
      );

      await expect(service.downloadForm('f-1', 'u-1')).resolves.toMatchObject({
        buffer: pdfContent,
      });
      await expect(service.downloadForm('f-1', 'u-2')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns form and buffer when found with pdfContent', async () => {
      const pdfContent = Buffer.from('pdf-data');
      mockFormRepo.createQueryBuilder.mockReturnValue(
        makeFormQb({ id: 'f-1', pdfContent }),
      );

      const result = await service.downloadForm('f-1');

      expect(result.buffer).toEqual(pdfContent);
      expect(result.form).toMatchObject({ id: 'f-1' });
    });

    it('refuses a record printout, which is only served through its own record', async () => {
      mockFormRepo.createQueryBuilder.mockReturnValue(
        makeFormQb({
          id: 'f-1',
          formType: OfficialFormType.RECORD_PRINT,
          pdfContent: Buffer.from('pdf-data'),
        }),
      );

      await expect(service.downloadForm('f-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when form record does not exist', async () => {
      mockFormRepo.createQueryBuilder.mockReturnValue(makeFormQb(null));

      await expect(service.downloadForm('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when form has no stored pdfContent', async () => {
      mockFormRepo.createQueryBuilder.mockReturnValue(
        makeFormQb({ id: 'f-1', pdfContent: null }),
      );

      await expect(service.downloadForm('f-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
