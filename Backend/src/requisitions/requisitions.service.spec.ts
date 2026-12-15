import { IsNull, Not } from 'typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  RequisitionsService,
  isCustodianOwnRequisition,
} from './requisitions.service';
import { RequisitionEntity } from './entities/requisition.entity';
import { RequisitionItemEntity } from './entities/requisition-item.entity';
import { RequisitionApprovalEntity } from './entities/requisition-approval.entity';
import { AssetEntity } from '../assets/entities/asset.entity';
import { AssetsService } from '../assets/assets.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import {
  RequisitionStatus,
  RequisitionType,
  UserRole,
  AuditAction,
  NotificationAlertType,
  AssetType,
  AssetClass,
  AssetCondition,
  AssetStatus,
  OfficialFormType,
} from '../../../packages/shared/src/enums';
import { SLA_APPROVAL_HOURS } from '../../../packages/shared/src/constants';
import { SystemConfigService } from '../system-config/system-config.service';
import { ReportsService } from '../reports/reports.service';
import { replacementEligibility } from '../assets/replacement-eligibility';

// ── Helpers ───────────────────────────────────────────────────────────────────
const makeReq = (
  overrides: Partial<RequisitionEntity> = {},
): RequisitionEntity =>
  ({
    id: 'req-uuid-1',
    requestNumber: 'REQ-2026-0001',
    requestedById: 'emp-uuid-1',
    requisitionType: RequisitionType.NEW,
    status: RequisitionStatus.PENDING_SUPERVISOR,
    justification: 'Need a laptop for fieldwork',
    requiredDate: new Date('2026-07-01'),
    supervisorId: 'sup-uuid-1',
    supervisorDecision: null,
    supervisorComments: '',
    supervisorDecidedAt: null,
    itPersonnelId: null,
    fulfilledAt: null,
    fulfillmentNotes: '',
    submittedAt: new Date(),
    slaDeadline: new Date(Date.now() + 24 * 60 * 60 * 1_000),
    slaBreachNotifiedAt: null,
    pendingNudgeNotifiedAt: null,
    alternateRoutedAt: null,
    items: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as unknown as RequisitionEntity;

const makeAsset = (overrides: Partial<AssetEntity> = {}): AssetEntity =>
  ({
    id: 'asset-uuid-1',
    custodianId: 'emp-uuid-1',
    status: AssetStatus.ISSUED,
    assetType: AssetType.ICT,
    condition: AssetCondition.SERVICEABLE,
    acquisitionDate: new Date(), // brand new → within useful life
    assetClass: AssetClass.PPE,
    itemDescription: 'Dell Latitude 5540',
    ...overrides,
  }) as unknown as AssetEntity;

describe('RequisitionsService', () => {
  let service: RequisitionsService;

  // ── Mock repositories ─────────────────────────────────────────────────────
  const mockItemRepo = {
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
  };

  const mockAssetRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(),
  };

  const mockAssetsService = {
    notifyLowStockIfBelowThreshold: jest.fn().mockResolvedValue(false),
    findOne: jest.fn(),
    isInCatalogue: jest.fn().mockResolvedValue(true),
    updateLifecycle: jest.fn().mockResolvedValue(undefined),
    recentRepairCounts: jest.fn().mockResolvedValue(new Map()),
    replacementCandidates: jest.fn().mockResolvedValue([]),
    // The real rules over the config mock — AssetsService.replacementEligibilityFor
    // has its own spec for the repair-count input.
    replacementEligibilityFor: jest.fn((assets: AssetEntity[]) =>
      Promise.resolve(
        new Map(
          assets.map((a) => [
            a.id,
            replacementEligibility(a, mockSystemConfig.getUsefulLifeYears()),
          ]),
        ),
      ),
    ),
  };

  const mockReportsService = {
    generateFormRecord: jest.fn().mockResolvedValue({}),
    formsForRequisition: jest.fn().mockResolvedValue([]),
    requisitionFormPdf: jest.fn(),
  };

  const mockReqRepo = {
    findAndCount: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    // fulfill() wraps its item-linking + stock decrement + status flip in
    // reqRepo.manager.transaction(); the runner is attached just below (an
    // in-initializer self-reference would trip TS7022).
    manager: { transaction: jest.fn() },
    createQueryBuilder: jest.fn().mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getRawMany: jest.fn().mockResolvedValue([]),
      getMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
    }),
  };

  // em.query() inside a transaction — the advisory lock that serialises numbering.
  const mockEmQuery = jest.fn().mockResolvedValue([]);

  // Run the transaction callback inline against a real per-entity getRepository
  // switch so decrement/link assertions land on the right repo (the AssetEntity
  // repo must NOT be the same object as the RequisitionItemEntity repo).
  mockReqRepo.manager.transaction.mockImplementation(
    (
      cb: (em: {
        getRepository: (e: unknown) => unknown;
        query: jest.Mock;
      }) => unknown,
    ) =>
      cb({
        query: mockEmQuery,
        getRepository: (entity: unknown) => {
          if (entity === AssetEntity) return mockAssetRepo;
          if (entity === RequisitionItemEntity) return mockItemRepo;
          if (entity === RequisitionEntity) return mockReqRepo;
          throw new Error(
            'transaction mock: unexpected getRepository() entity',
          );
        },
      }),
  );

  const mockApprovalRepo = {
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    save: jest.fn(),
  };

  const mockAuditService = {
    log: jest.fn().mockResolvedValue(undefined),
    findByRecordsAndAction: jest.fn().mockResolvedValue([]),
  };

  const mockNotifService = {
    notify: jest.fn().mockResolvedValue(undefined),
  };

  const mockUsersService = {
    findByRole: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    findSupervisorForSection: jest.fn(),
    // Real method on UsersService (Task 2). create() now calls it on every
    // submit — keep it defined through jest.clearAllMocks() so the pre-existing
    // create() tests don't hit "isUnavailable is not a function".
    isUnavailable: jest.fn().mockReturnValue(false),
  };

  // SystemConfig getters — default to the shared-constant values so every
  // existing test behaves exactly as before; individual tests override a
  // return value to prove the service now READS from config.
  const mockSystemConfig = {
    getSlaApprovalHours: jest.fn(() => 24),
    getUsefulLifeYears: jest.fn(() => ({ PPE: 5, SEP: 3, IES: 1 })),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionsService,
        {
          provide: getRepositoryToken(RequisitionEntity),
          useValue: mockReqRepo,
        },
        {
          provide: getRepositoryToken(RequisitionItemEntity),
          useValue: mockItemRepo,
        },
        {
          provide: getRepositoryToken(RequisitionApprovalEntity),
          useValue: mockApprovalRepo,
        },
        { provide: AssetsService, useValue: mockAssetsService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: NotificationsService, useValue: mockNotifService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: SystemConfigService, useValue: mockSystemConfig },
        { provide: ReportsService, useValue: mockReportsService },
      ],
    }).compile();

    service = module.get<RequisitionsService>(RequisitionsService);
    jest.clearAllMocks();

    // clearAllMocks() wipes call history but not implementations; re-assert the
    // config defaults so a per-test mockReturnValue override never leaks.
    mockSystemConfig.getSlaApprovalHours.mockReturnValue(24);
    mockSystemConfig.getUsefulLifeYears.mockReturnValue({
      PPE: 5,
      SEP: 3,
      IES: 1,
    });

    // Primary approver is available by default — the alternate-routing describe
    // overrides this per-test; re-assert here so that override never leaks into
    // the next test's create() call.
    mockUsersService.isUnavailable.mockReturnValue(false);

    // Reset the chainable QB mock for each test
    mockReqRepo.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(),
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getRawMany: jest.fn().mockResolvedValue([]),
      getMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
    });
  });

  // ── Replacement review ──────────────────────────────────────────────────
  describe('replacementReview()', () => {
    it('attaches the submission-time basis and recent repairs, and scopes Property roles away from ICT', async () => {
      const qb = mockReqRepo.createQueryBuilder() as unknown as Record<
        'where' | 'getMany',
        jest.Mock
      >;
      qb.getMany.mockResolvedValue([
        {
          id: 'req-1',
          requestNumber: 'REQ-2026-0009',
          replacedAssetId: 'asset-uuid-1',
          replacedAsset: makeAsset({ assetType: AssetType.FIXED }),
          items: [],
        },
      ]);
      mockAuditService.findByRecordsAndAction.mockResolvedValueOnce([
        {
          affectedRecordId: 'req-1',
          metadata: { replacementBasis: 'repeat_repair' },
        },
      ]);
      mockAssetsService.recentRepairCounts.mockResolvedValueOnce(
        new Map([['asset-uuid-1', 4]]),
      );
      mockAssetsService.replacementCandidates.mockResolvedValueOnce([
        { id: 'asset-uuid-2' },
      ]);

      const result = await service.replacementReview(
        UserRole.PROPERTY_CUSTODIAN,
      );

      expect(qb.where).toHaveBeenCalledWith(
        'replacedAsset.assetType IN (:...scope)',
        { scope: expect.not.arrayContaining([AssetType.ICT]) },
      );
      expect(mockAuditService.findByRecordsAndAction).toHaveBeenCalledWith(
        ['req-1'],
        AuditAction.REQUISITION_SUBMITTED,
      );
      expect(result.requests[0]).toMatchObject({
        requestNumber: 'REQ-2026-0009',
        replacementBasis: 'repeat_repair',
        repairsInWindow: 4,
      });
      expect(result.candidates).toEqual([{ id: 'asset-uuid-2' }]);
    });

    it('leaves System Administrator unscoped', async () => {
      const qb = mockReqRepo.createQueryBuilder() as unknown as Record<
        'where' | 'getMany',
        jest.Mock
      >;
      await service.replacementReview(UserRole.SYSTEM_ADMIN);
      expect(qb.where).not.toHaveBeenCalled();
      expect(mockAssetsService.replacementCandidates).toHaveBeenCalledWith(
        undefined,
      );
    });
  });

  // ── Section 12.4 — Submit → Approve → Fulfill flow ──────────────────────

  describe('create() — submit new requisition', () => {
    const requester = {
      id: 'emp-uuid-1',
      officeOrSection: 'Digital Forensics',
      division: 'Operations',
    };
    const resolvedSupervisor = {
      id: 'sup-uuid-1',
      firstName: 'Maria',
      lastName: 'Santos',
      employeeId: 'CICC-SUP-001',
    };

    beforeEach(() => {
      mockUsersService.findOne.mockResolvedValue(requester);
      mockUsersService.findSupervisorForSection.mockResolvedValue(
        resolvedSupervisor,
      );
    });

    it('sets status to PENDING_SUPERVISOR and audits submission', async () => {
      mockReqRepo.count.mockResolvedValue(0);

      const saved = makeReq({ status: RequisitionStatus.PENDING_SUPERVISOR });
      mockReqRepo.create.mockReturnValue(saved);
      mockReqRepo.save.mockResolvedValue(saved);
      mockItemRepo.create.mockReturnValue({});
      mockItemRepo.save.mockResolvedValue([{}]);

      const dto = {
        requisitionType: RequisitionType.NEW,
        justification: 'Need a laptop',
        requiredDate: '2026-07-01',
        items: [
          {
            assetType: 'ICT',
            assetClass: 'PPE',
            itemDescription: 'Laptop',
            quantity: 1,
          },
        ],
      } as any;

      const result = await service.create(
        dto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.PENDING_SUPERVISOR);

      // The response is rendered directly by the frontend with no refetch
      // (EmployeeWorkspace's handleCreate prepends it to the list), so it must
      // carry the resolved approver's name — not the raw `supervisor` relation,
      // which create() never hydrates. Regression: this used to come back
      // undefined, showing "Not yet assigned" for a requisition that was
      // already correctly routed in the database.
      expect(result.approver).toEqual({
        id: 'sup-uuid-1',
        name: 'Maria Santos',
        employeeId: 'CICC-SUP-001',
      });

      // Audit log for submission
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_SUBMITTED }),
      );

      // Supervisor notification sent
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'sup-uuid-1',
        NotificationAlertType.PENDING_APPROVAL,
        expect.any(String),
        expect.any(String),
        expect.any(String),
        'requisition',
      );
    });

    // The custodian needs to know which lines were picked from live inventory
    // and which were typed in for something CICC may not hold. The server
    // decides this at submission (not the client) so the flag can't be forged.
    it('flags each line item inInventory from the live catalogue match', async () => {
      mockReqRepo.count.mockResolvedValue(0);
      const saved = makeReq();
      mockReqRepo.create.mockReturnValue(saved);
      mockReqRepo.save.mockResolvedValue(saved);
      mockItemRepo.create.mockImplementation((x: unknown) => x);
      mockItemRepo.save.mockImplementation((x: unknown) => Promise.resolve(x));
      mockAssetsService.isInCatalogue
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);

      await service.create(
        {
          requisitionType: RequisitionType.NEW,
          justification: 'Need equipment',
          requiredDate: '2026-07-01',
          items: [
            {
              assetType: AssetType.ICT,
              assetClass: AssetClass.SEP,
              itemDescription: 'Dell Latitude 5420',
              quantity: 1,
            },
            {
              assetType: AssetType.ICT,
              assetClass: AssetClass.SEP,
              itemDescription: 'Quantum laptop',
              quantity: 1,
            },
          ],
        },
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      expect(mockAssetsService.isInCatalogue).toHaveBeenCalledWith(
        'Dell Latitude 5420',
        AssetType.ICT,
        AssetClass.SEP,
        undefined,
      );
      expect(mockItemRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          itemDescription: 'Dell Latitude 5420',
          inInventory: true,
        }),
      );
      expect(mockItemRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          itemDescription: 'Quantum laptop',
          inInventory: false,
        }),
      );
    });

    // Requesters no longer pick from the stock catalogue (2026-12-01). A
    // `catalogueBrand` they send by hand would make fulfilment demand that exact
    // item, so it is ignored for a role that cannot see stock.
    describe('a catalogueBrand sent with the request', () => {
      const brandedDto = {
        requisitionType: RequisitionType.NEW,
        justification: 'Need a laptop for field work',
        requiredDate: '2026-07-01',
        items: [
          {
            assetType: AssetType.ICT,
            assetClass: AssetClass.SEP,
            itemDescription: 'Latitude 5420',
            catalogueBrand: 'Dell',
            quantity: 1,
          },
        ],
      };

      beforeEach(() => {
        mockReqRepo.count.mockResolvedValue(0);
        const saved = makeReq();
        mockReqRepo.create.mockReturnValue(saved);
        mockReqRepo.save.mockResolvedValue(saved);
        mockItemRepo.create.mockImplementation((x: unknown) => x);
        mockItemRepo.save.mockImplementation((x: unknown) =>
          Promise.resolve(x),
        );
      });

      it('drops catalogueBrand sent by a requester who cannot see stock', async () => {
        await service.create(
          brandedDto,
          'emp-uuid-1',
          UserRole.EMPLOYEE,
          '127.0.0.1',
        );

        expect(mockAssetsService.isInCatalogue).toHaveBeenCalledWith(
          'Latitude 5420',
          AssetType.ICT,
          AssetClass.SEP,
          undefined,
        );
        expect(mockItemRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({
            itemDescription: 'Latitude 5420',
            catalogueBrand: null,
          }),
        );
      });

      it('keeps catalogueBrand for an asset custodian', async () => {
        await service.create(
          brandedDto,
          'emp-uuid-1',
          UserRole.ASSET_CUSTODIAN,
          '127.0.0.1',
        );

        expect(mockAssetsService.isInCatalogue).toHaveBeenCalledWith(
          'Latitude 5420',
          AssetType.ICT,
          AssetClass.SEP,
          'Dell',
        );
        expect(mockItemRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ catalogueBrand: 'Dell' }),
        );
      });
    });

    // Numbering used to be `count()+1` over ALL years with no lock or
    // transaction: simultaneous submissions drew the same number, the UNIQUE
    // constraint rejected the loser, and the user got a 500 (6 of 8 simultaneous
    // submissions failed live). It also never restarted for a new year.
    describe('request numbering', () => {
      const dto = {
        requisitionType: RequisitionType.NEW,
        justification: 'test',
        requiredDate: '2026-07-01',
        items: [{}],
      } as any;
      const year = new Date().getFullYear();
      let qb: Record<string, jest.Mock>;

      beforeEach(() => {
        qb = mockReqRepo.createQueryBuilder();
        // Hand back whatever the service builds, so the number it computed is visible.
        mockReqRepo.create.mockImplementation((x: object) => ({
          ...makeReq(),
          ...x,
        }));
        mockReqRepo.save.mockImplementation((x: object) => Promise.resolve(x));
        mockItemRepo.create.mockReturnValue({});
        mockItemRepo.save.mockResolvedValue([]);
      });

      const num = (n: number) => `REQ-${year}-${String(n).padStart(4, '0')}`;

      it("is one past THIS year's highest existing number (REQ-YYYY-NNNN, restarts each year)", async () => {
        qb.getRawMany.mockResolvedValue(
          Array.from({ length: 41 }, (_, i) => ({
            requestNumber: num(i + 1),
          })),
        );

        const result = await service.create(
          dto,
          'emp-1',
          UserRole.EMPLOYEE,
          '127.0.0.1',
        );

        expect(result.requestNumber).toBe(num(42));
        expect(qb.where).toHaveBeenCalledWith('r.requestNumber LIKE :p', {
          p: `REQ-${year}-%`,
        });
        expect(mockReqRepo.count).not.toHaveBeenCalled(); // no all-years count
      });

      it('continues from the highest number, not the row count, when old rows were deleted and left a gap', async () => {
        // Exactly what broke live on Railway (2026-11-28): rows 1-7 and 31-58
        // exist (35 rows total), 8-30 were deleted. count()+1 would compute 36,
        // which already exists — a 409 on every submission, forever.
        const existing = [
          ...Array.from({ length: 7 }, (_, i) => num(i + 1)),
          ...Array.from({ length: 28 }, (_, i) => num(i + 31)),
        ];
        qb.getRawMany.mockResolvedValue(
          existing.map((requestNumber) => ({ requestNumber })),
        );

        const result = await service.create(
          dto,
          'emp-1',
          UserRole.EMPLOYEE,
          '127.0.0.1',
        );

        expect(existing).not.toContain(result.requestNumber);
        expect(result.requestNumber).toBe(num(59));
      });

      it('takes the numbering lock and saves the request and items before notifying the approver', async () => {
        qb.getRawMany.mockResolvedValue([]);
        const transaction =
          mockReqRepo.manager.transaction.getMockImplementation()!;
        mockReqRepo.manager.transaction.mockImplementationOnce(
          async (write) => {
            const requisition = (await transaction(write)) as unknown;
            expect(mockReqRepo.save).toHaveBeenCalledTimes(1);
            expect(mockItemRepo.save).toHaveBeenCalledTimes(1);
            expect(mockNotifService.notify).not.toHaveBeenCalled();
            return requisition;
          },
        );

        await service.create(dto, 'emp-1', UserRole.EMPLOYEE, '127.0.0.1');

        expect(mockReqRepo.manager.transaction).toHaveBeenCalledTimes(1);
        expect(mockEmQuery).toHaveBeenCalledWith(
          expect.stringContaining('pg_advisory_xact_lock'),
        );
        const lockAt = mockEmQuery.mock.invocationCallOrder[0];
        const readAt = qb.getRawMany.mock.invocationCallOrder[0];
        const saveAt = mockReqRepo.save.mock.invocationCallOrder[0];
        expect(lockAt).toBeLessThan(readAt);
        expect(readAt).toBeLessThan(saveAt);
      });
    });

    // ── Server-side supervisor resolution (Fix 1) ────────────────────────────
    it('resolves supervisorId server-side from the requester officeOrSection/division', async () => {
      mockReqRepo.count.mockResolvedValue(0);
      const saved = makeReq({ status: RequisitionStatus.PENDING_SUPERVISOR });
      mockReqRepo.create.mockReturnValue(saved);
      mockReqRepo.save.mockResolvedValue(saved);
      mockItemRepo.create.mockReturnValue({});
      mockItemRepo.save.mockResolvedValue([]);

      await service.create(
        {
          requisitionType: RequisitionType.NEW,
          justification: 'Need a laptop',
          requiredDate: '2026-07-01',
          items: [{}],
        } as any,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      expect(mockUsersService.findOne).toHaveBeenCalledWith('emp-uuid-1');
      expect(mockUsersService.findSupervisorForSection).toHaveBeenCalledWith(
        requester.officeOrSection,
        requester.division,
        'emp-uuid-1', // the requester is excluded from the lookup
      );
      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ supervisorId: resolvedSupervisor.id }),
      );
    });

    it('throws BadRequestException when no supervisor is configured for the section', async () => {
      mockUsersService.findSupervisorForSection.mockResolvedValue(null);

      await expect(
        service.create(
          {
            requisitionType: RequisitionType.NEW,
            justification: 'Need a laptop',
            requiredDate: '2026-07-01',
            items: [{}],
          } as any,
          'emp-uuid-1',
          UserRole.EMPLOYEE,
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockReqRepo.create).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
  });

  // ── CLAUDE.md §17 — replacement requisitions must be justified ───────────
  describe('create() — replacement validation', () => {
    const requester = {
      id: 'emp-uuid-1',
      officeOrSection: 'Digital Forensics',
      division: 'Operations',
    };

    const replacementDto = (overrides: Record<string, unknown> = {}) => ({
      requisitionType: RequisitionType.REPLACEMENT,
      justification: 'Old unit failing',
      requiredDate: '2026-09-01',
      items: [
        {
          assetType: 'ICT',
          assetClass: 'PPE',
          itemDescription: 'Laptop',
          quantity: 1,
        },
      ],
      replacedAssetId: 'asset-uuid-1',
      ...overrides,
    });

    const submit = (dto: unknown) =>
      service.create(
        dto as never,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

    beforeEach(() => {
      mockUsersService.findOne.mockResolvedValue(requester);
      mockUsersService.findSupervisorForSection.mockResolvedValue({
        id: 'sup-uuid-1',
      });
      mockReqRepo.count.mockResolvedValue(0);
      const saved = makeReq({ requisitionType: RequisitionType.REPLACEMENT });
      mockReqRepo.create.mockReturnValue(saved);
      mockReqRepo.save.mockResolvedValue(saved);
      mockItemRepo.create.mockReturnValue({});
      mockItemRepo.save.mockResolvedValue([]);
      mockReqRepo.findOne.mockResolvedValue(null); // no open replacement
    });

    it('rejects a replacement requisition with no replacedAssetId', async () => {
      await expect(
        submit(replacementDto({ replacedAssetId: undefined })),
      ).rejects.toThrow(BadRequestException);
      expect(mockAssetsService.findOne).not.toHaveBeenCalled();
    });

    it('propagates NotFound when the replaced asset does not exist', async () => {
      mockAssetsService.findOne.mockRejectedValue(
        new NotFoundException('gone'),
      );
      await expect(submit(replacementDto())).rejects.toThrow(NotFoundException);
    });

    it('rejects when the requester is not the current custodian of the replaced asset', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ custodianId: 'someone-else' }),
      );
      await expect(submit(replacementDto())).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects when the replaced asset is serviceable and within its useful life', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({
          condition: AssetCondition.SERVICEABLE,
          acquisitionDate: new Date(),
          assetClass: AssetClass.PPE,
        }),
      );
      await expect(submit(replacementDto())).rejects.toThrow(
        /serviceable and within its useful life/i,
      );
    });

    it('allows the replacement when the asset condition is not serviceable, recording basis "condition"', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({
          condition: AssetCondition.UNSERVICEABLE,
          acquisitionDate: new Date(),
        }),
      );

      await submit(replacementDto());

      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ replacedAssetId: 'asset-uuid-1' }),
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            replacedAssetId: 'asset-uuid-1',
            replacementBasis: 'condition',
          }),
        }),
      );
    });

    it('allows the replacement when a serviceable asset is past its useful-life age, reading the threshold from SystemConfig', async () => {
      // Config-sourced proof: the asset is only 3 years old — well within the
      // shared-constant PPE threshold of 5y — but the config now says 2y, so
      // the replacement must be allowed on basis "useful_life". If the service
      // still read the hardcoded USEFUL_LIFE_YEARS this would throw instead.
      mockSystemConfig.getUsefulLifeYears.mockReturnValue({
        PPE: 2,
        SEP: 2,
        IES: 2,
      });
      const threeYearsAgo = new Date();
      threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({
          condition: AssetCondition.SERVICEABLE,
          acquisitionDate: threeYearsAgo,
          assetClass: AssetClass.PPE,
        }),
      );

      await submit(replacementDto());

      expect(mockSystemConfig.getUsefulLifeYears).toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            replacementBasis: 'useful_life',
          }),
        }),
      );
    });

    it('allows a replacement for a held asset reported lost/stolen/damaged, on basis "loss_or_damage"', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ status: AssetStatus.FLAGGED_FOR_DISPOSAL }),
      );

      await submit(replacementDto());

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            replacementBasis: 'loss_or_damage',
          }),
        }),
      );
    });

    it('rejects a replacement while the asset is under repair', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({
          status: AssetStatus.UNDER_REPAIR,
          condition: AssetCondition.FOR_REPAIR,
        }),
      );
      await expect(submit(replacementDto())).rejects.toThrow(/under repair/i);
      expect(mockReqRepo.create).not.toHaveBeenCalled();
    });

    it('rejects a replacement for more than one unit', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );
      const dto = replacementDto();
      dto.items[0].quantity = 2;
      await expect(submit(dto)).rejects.toThrow(/exactly one unit/i);
    });

    it('rejects a replacement item of a different asset type than the old unit', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );
      const dto = replacementDto();
      dto.items[0].assetType = 'Fixed';
      await expect(submit(dto)).rejects.toThrow(/must be an ICT item/i);
    });

    it('rejects a second replacement while one is still open for the same asset', async () => {
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );
      mockReqRepo.findOne.mockResolvedValue(
        makeReq({ requestNumber: 'REQ-2026-0009' }),
      );
      await expect(submit(replacementDto())).rejects.toThrow(ConflictException);
      expect(mockReqRepo.create).not.toHaveBeenCalled();
    });

    it('rejects a REPAIR requisition, since repairs go through Returns & Incidents', async () => {
      await expect(
        submit(replacementDto({ requisitionType: RequisitionType.REPAIR })),
      ).rejects.toThrow(/My Assigned Assets/);
      expect(mockReqRepo.create).not.toHaveBeenCalled();
    });

    it('does not run replacement validation for a NEW requisition carrying a stray replacedAssetId', async () => {
      await submit(replacementDto({ requisitionType: RequisitionType.NEW }));
      expect(mockAssetsService.findOne).not.toHaveBeenCalled();
    });
  });

  describe('create() — alternate approver routing', () => {
    const requester = {
      id: 'emp-uuid-1',
      officeOrSection: 'IT',
      division: 'CISD',
      role: UserRole.EMPLOYEE,
    };
    const primary = {
      id: 'sup-uuid-1',
      role: UserRole.SUPERVISOR,
      isActive: true,
      firstName: 'Pat',
      lastName: 'Cruz',
      alternateApproverId: 'sup-uuid-2',
      unavailable: true,
      unavailableUntil: null,
    };
    const alternate = {
      id: 'sup-uuid-2',
      role: UserRole.SUPERVISOR,
      isActive: true,
      firstName: 'Alex',
      lastName: 'Reyes',
      alternateApproverId: null,
      unavailable: false,
      unavailableUntil: null,
    };
    const baseDto = {
      requisitionType: RequisitionType.NEW,
      justification: 'Need a laptop',
      requiredDate: '2026-09-01',
      items: [
        {
          assetType: AssetType.ICT,
          assetClass: AssetClass.SEP,
          itemDescription: 'Keyboard',
          quantity: 1,
        },
      ],
    };

    beforeEach(() => {
      mockUsersService.findSupervisorForSection.mockResolvedValue(primary);
      mockItemRepo.create.mockImplementation((x: unknown) => x);
      mockItemRepo.save.mockImplementation((x: unknown) => Promise.resolve(x));
      mockReqRepo.create.mockImplementation((x: unknown) => x);
      mockReqRepo.save.mockImplementation((x: Record<string, unknown>) =>
        Promise.resolve({
          ...x,
          id: 'req-new-1',
          requestNumber: 'REQ-2026-0009',
        }),
      );
      mockReqRepo.count.mockResolvedValue(8);
      // isUnavailable is a real method on the mocked UsersService — stub it:
      mockUsersService.isUnavailable = jest.fn((u: { id: string }) =>
        u.id === 'sup-uuid-1' ? true : false,
      );
    });

    it('routes to the alternate and stamps alternateRoutedAt when the primary is unavailable', async () => {
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'emp-uuid-1'
            ? requester
            : id === 'sup-uuid-2'
              ? alternate
              : primary,
        ),
      );

      await service.create(
        baseDto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      const saved = mockReqRepo.create.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(saved.supervisorId).toBe('sup-uuid-2');
      expect(saved.alternateRoutedAt).toBeInstanceOf(Date);
    });

    it('notifies the alternate with ALTERNATE_APPROVER, not PENDING_APPROVAL', async () => {
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'emp-uuid-1'
            ? requester
            : id === 'sup-uuid-2'
              ? alternate
              : primary,
        ),
      );

      await service.create(
        baseDto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      const alertTypes = mockNotifService.notify.mock.calls.map(
        (c) => c[1] as NotificationAlertType,
      );
      expect(alertTypes).toContain(NotificationAlertType.ALTERNATE_APPROVER);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'sup-uuid-2',
        NotificationAlertType.ALTERNATE_APPROVER,
        expect.any(String),
        expect.stringContaining('Pat Cruz is unavailable'),
        'req-new-1',
        'requisition',
      );
      // the alternate did NOT also get the ordinary pending-approval notice
      const pendingToAlt = mockNotifService.notify.mock.calls.filter(
        (c) =>
          c[0] === 'sup-uuid-2' &&
          c[1] === NotificationAlertType.PENDING_APPROVAL,
      );
      expect(pendingToAlt).toHaveLength(0);
    });

    it('writes a REQUISITION_REASSIGNED audit entry with reason primary_unavailable', async () => {
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'emp-uuid-1'
            ? requester
            : id === 'sup-uuid-2'
              ? alternate
              : primary,
        ),
      );

      await service.create(
        baseDto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.REQUISITION_REASSIGNED,
          affectedRecordId: 'req-new-1',
          metadata: expect.objectContaining({
            reason: 'primary_unavailable',
            primaryApproverId: 'sup-uuid-1',
            alternateApproverId: 'sup-uuid-2',
          }),
        }),
      );
    });

    it('keeps the primary when the alternate is not usable (inactive)', async () => {
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'emp-uuid-1'
            ? requester
            : id === 'sup-uuid-2'
              ? { ...alternate, isActive: false }
              : primary,
        ),
      );

      await service.create(
        baseDto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      const saved = mockReqRepo.create.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(saved.supervisorId).toBe('sup-uuid-1');
      expect(saved.alternateRoutedAt).toBeUndefined();
      expect(mockAuditService.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_REASSIGNED }),
      );
    });

    it('keeps the primary when the primary has no alternate designated', async () => {
      // The primary IS away (isUnavailable → true for sup-uuid-1) but has no
      // alternate on file. Every other attribute is that of a usable supervisor,
      // so the ONLY reason routing is skipped is the missing alternateApproverId
      // — this isolates the `&& supervisor.alternateApproverId` short-circuit.
      const awayNoAlternate = {
        ...primary,
        isActive: true,
        role: UserRole.SUPERVISOR,
        unavailable: true,
        unavailableUntil: null,
        alternateApproverId: null,
      };
      mockUsersService.findSupervisorForSection.mockResolvedValue(
        awayNoAlternate,
      );
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(id === 'emp-uuid-1' ? requester : awayNoAlternate),
      );

      await service.create(
        baseDto,
        'emp-uuid-1',
        UserRole.EMPLOYEE,
        '127.0.0.1',
      );

      const saved = mockReqRepo.create.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(saved.supervisorId).toBe('sup-uuid-1');
      expect(saved.alternateRoutedAt).toBeUndefined();
      expect(mockAuditService.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_REASSIGNED }),
      );
    });
  });

  // ── Segregation of duties: a requester never approves their own request ──
  describe('segregation of duties — supervisor requesters', () => {
    const supA = {
      id: 'sup-A',
      role: UserRole.SUPERVISOR,
      isActive: true,
      officeOrSection: 'Cybercrime Operations',
      division: 'Operations Division',
      alternateApproverId: null as string | null,
    };
    const supB = { ...supA, id: 'sup-B', alternateApproverId: null };
    const dto = {
      requisitionType: RequisitionType.NEW,
      justification: 'Need a monitor',
      requiredDate: '2026-11-01',
      items: [{}],
    } as any;
    const users =
      (...list: Array<typeof supA>) =>
      (id: string) =>
        Promise.resolve(list.find((u) => u.id === id) ?? null);

    beforeEach(() => {
      const saved = makeReq({ requestedById: 'sup-A' });
      mockReqRepo.count.mockResolvedValue(0);
      mockReqRepo.create.mockImplementation((x: object) => x);
      mockReqRepo.save.mockResolvedValue(saved);
      mockItemRepo.create.mockReturnValue({});
      mockItemRepo.save.mockResolvedValue([]);
      mockUsersService.isUnavailable.mockReturnValue(false);
    });

    it("routes a supervisor's request to their own designated alternate first", async () => {
      const requester = { ...supA, alternateApproverId: 'sup-B' };
      mockUsersService.findOne.mockImplementation(users(requester, supB));

      await service.create(dto, 'sup-A', UserRole.SUPERVISOR, 'ip');

      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ supervisorId: 'sup-B' }),
      );
      expect(mockUsersService.findSupervisorForSection).not.toHaveBeenCalled();
    });

    it('otherwise picks another supervisor in the section/division, excluding the requester', async () => {
      mockUsersService.findOne.mockImplementation(users(supA, supB));
      mockUsersService.findSupervisorForSection.mockResolvedValue(supB);

      await service.create(dto, 'sup-A', UserRole.SUPERVISOR, 'ip');

      expect(mockUsersService.findSupervisorForSection).toHaveBeenCalledWith(
        supA.officeOrSection,
        supA.division,
        'sup-A',
      );
      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ supervisorId: 'sup-B' }),
      );
    });

    it('skips an unavailable own-alternate and falls back to the section lookup', async () => {
      const requester = { ...supA, alternateApproverId: 'sup-B' };
      const supC = { ...supA, id: 'sup-C' };
      mockUsersService.findOne.mockImplementation(users(requester, supB, supC));
      mockUsersService.isUnavailable.mockImplementation(
        (u: { id: string }) => u.id === 'sup-B',
      );
      mockUsersService.findSupervisorForSection.mockResolvedValue(supC);

      await service.create(dto, 'sup-A', UserRole.SUPERVISOR, 'ip');

      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ supervisorId: 'sup-C' }),
      );
    });

    it('refuses when nobody but the requester could approve it', async () => {
      mockUsersService.findOne.mockImplementation(users(supA));
      mockUsersService.findSupervisorForSection.mockResolvedValue(null);

      await expect(
        service.create(dto, 'sup-A', UserRole.SUPERVISOR, 'ip'),
      ).rejects.toThrow('No other approver is available');
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });

    it('never routes to an unavailable primary whose alternate is the requester', async () => {
      const primary = { ...supB, alternateApproverId: 'sup-A' };
      mockUsersService.findOne.mockImplementation(users(supA, primary));
      mockUsersService.findSupervisorForSection.mockResolvedValue(primary);
      mockUsersService.isUnavailable.mockImplementation(
        (u: { id: string }) => u.id === 'sup-B',
      );

      await service.create(dto, 'sup-A', UserRole.SUPERVISOR, 'ip');

      expect(mockReqRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ supervisorId: 'sup-B' }), // stays with B, not back to A
      );
    });

    it.each([UserRole.SUPERVISOR, UserRole.SYSTEM_ADMIN])(
      '%s cannot approve or reject their own requisition',
      async (role) => {
        const own = makeReq({
          status: RequisitionStatus.PENDING_SUPERVISOR,
          requestedById: 'sup-A',
          supervisorId: 'sup-A',
        });
        mockReqRepo.findOne.mockResolvedValue(own);
        mockApprovalRepo.find.mockResolvedValue([]);

        await expect(
          service.approve(own.id, 'sup-A', role, {}, 'ip'),
        ).rejects.toThrow('your own requisition');
        await expect(
          service.reject(own.id, 'sup-A', role, { comments: 'no' }, 'ip'),
        ).rejects.toThrow('your own requisition');
        expect(mockApprovalRepo.save).not.toHaveBeenCalled();
      },
    );
  });

  describe('approve() — supervisor approval flow', () => {
    it('transitions status to PENDING_FULFILLMENT and notifies IT + requester', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        items: [{ assetType: AssetType.ICT } as RequisitionItemEntity],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockApprovalRepo.create.mockReturnValue({});
      mockApprovalRepo.save.mockResolvedValue({});
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.PENDING_FULFILLMENT,
      });

      const itUser = { id: 'it-user-1' };
      mockUsersService.findByRole.mockResolvedValue([itUser]);

      const result = await service.approve(
        req.id,
        'sup-uuid-1',
        UserRole.SUPERVISOR,
        { comments: 'Approved — valid request' },
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.PENDING_FULFILLMENT);

      // Audit log
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_APPROVED }),
      );

      // Requester notification
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        req.requestedById,
        NotificationAlertType.REQUISITION_APPROVED,
        expect.any(String),
        expect.any(String),
        req.id,
        'requisition',
      );

      // IT Personnel notification
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'it-user-1',
        NotificationAlertType.PENDING_APPROVAL,
        expect.any(String),
        expect.any(String),
        req.id,
        'requisition',
      );
    });

    // The fulfillment notice must reach whoever can actually fulfil the items:
    // findAll()/assertItemsInScope() route Fixed/Supplies to the Property
    // Custodian, so notifying IT Personnel instead leaves the real fulfiller
    // with no alert and IT with one they cannot act on.
    it('notifies Property Custodians (not IT) when the items are Fixed/Supplies', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        items: [{ assetType: AssetType.SUPPLIES } as RequisitionItemEntity],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockApprovalRepo.create.mockReturnValue({});
      mockApprovalRepo.save.mockResolvedValue({});
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.PENDING_FULFILLMENT,
      });
      mockUsersService.findByRole.mockImplementation((r: UserRole) =>
        Promise.resolve(
          r === UserRole.PROPERTY_CUSTODIAN
            ? [{ id: 'pc-user-1' }]
            : r === UserRole.IT_PERSONNEL
              ? [{ id: 'it-user-1' }]
              : [],
        ),
      );

      await service.approve(
        req.id,
        'sup-uuid-1',
        UserRole.SUPERVISOR,
        {},
        '127.0.0.1',
      );

      const notified = mockNotifService.notify.mock.calls.map(
        (c: unknown[]) => c[0],
      );
      expect(notified).toContain('pc-user-1');
      expect(notified).not.toContain('it-user-1');
    });

    it('throws 400 if requisition is not in PENDING_SUPERVISOR state', async () => {
      const req = makeReq({ status: RequisitionStatus.FULFILLED });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.approve(
          req.id,
          'sup-uuid-1',
          UserRole.SUPERVISOR,
          {},
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockAuditService.log).not.toHaveBeenCalled();
    });

    it('throws 403 if a different supervisor tries to approve', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        supervisorId: 'sup-uuid-1',
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.approve(
          req.id,
          'different-sup',
          UserRole.SUPERVISOR,
          {},
          '127.0.0.1',
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    // ── SYSTEM_ADMIN ownership bypass (Fix 4) ────────────────────────────────
    it('allows SYSTEM_ADMIN to approve on behalf of a different nominated supervisor', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        supervisorId: 'sup-uuid-1',
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockApprovalRepo.create.mockReturnValue({});
      mockApprovalRepo.save.mockResolvedValue({});
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.PENDING_FULFILLMENT,
      });

      await expect(
        service.approve(
          req.id,
          'admin-uuid-1',
          UserRole.SYSTEM_ADMIN,
          {},
          '127.0.0.1',
        ),
      ).resolves.toMatchObject({
        status: RequisitionStatus.PENDING_FULFILLMENT,
      });
    });
  });

  describe('reject() — supervisor rejection flow', () => {
    it('transitions status to REJECTED and notifies requester', async () => {
      const req = makeReq({ status: RequisitionStatus.PENDING_SUPERVISOR });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockApprovalRepo.create.mockReturnValue({});
      mockApprovalRepo.save.mockResolvedValue({});
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.REJECTED,
      });

      const result = await service.reject(
        req.id,
        'sup-uuid-1',
        UserRole.SUPERVISOR,
        { comments: 'Budget exceeded' },
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.REJECTED);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_REJECTED }),
      );
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        req.requestedById,
        NotificationAlertType.REQUISITION_REJECTED,
        expect.any(String),
        expect.any(String),
        req.id,
        'requisition',
      );
    });

    it('throws 400 if not in PENDING_SUPERVISOR state', async () => {
      const req = makeReq({ status: RequisitionStatus.FULFILLED });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.reject(
          req.id,
          'sup-1',
          UserRole.SUPERVISOR,
          { comments: 'No' },
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    // ── Ownership guard, closing the authorization gap (Fix 4) ──────────────
    it('throws 403 if a different supervisor tries to reject', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        supervisorId: 'sup-uuid-1',
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.reject(
          req.id,
          'different-sup',
          UserRole.SUPERVISOR,
          { comments: 'No' },
          '127.0.0.1',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });

    it('allows SYSTEM_ADMIN to reject on behalf of a different nominated supervisor', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_SUPERVISOR,
        supervisorId: 'sup-uuid-1',
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockApprovalRepo.create.mockReturnValue({});
      mockApprovalRepo.save.mockResolvedValue({});
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.REJECTED,
      });

      await expect(
        service.reject(
          req.id,
          'admin-uuid-1',
          UserRole.SYSTEM_ADMIN,
          { comments: 'Not justified' },
          '127.0.0.1',
        ),
      ).resolves.toMatchObject({ status: RequisitionStatus.REJECTED });
    });
  });

  describe('fulfill() — replacement surrenders the old unit', () => {
    const armReplacement = () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        requisitionType: RequisitionType.REPLACEMENT,
        replacedAssetId: 'asset-uuid-1',
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.FULFILLED,
      });
      return req;
    };
    const fulfill = (id: string) =>
      service.fulfill(id, 'it-uuid-1', UserRole.IT_PERSONNEL, {}, '127.0.0.1');

    it('returns the issued old unit, generates its receipt and records it in the audit', async () => {
      const req = armReplacement();
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );

      await fulfill(req.id);

      expect(mockAssetsService.updateLifecycle).toHaveBeenCalledWith(
        'asset-uuid-1',
        expect.objectContaining({ status: AssetStatus.RETURNED }),
        'it-uuid-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
        [AssetType.ICT],
      );
      expect(mockReportsService.generateFormRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
          assetId: 'asset-uuid-1',
          requisitionId: req.id,
          returneeId: req.requestedById,
        }),
        'it-uuid-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.REQUISITION_FULFILLED,
          metadata: expect.objectContaining({
            replacedAsset: expect.objectContaining({ outcome: 'returned' }),
          }),
        }),
      );
    });

    it('still fulfills when the receipt fails to generate', async () => {
      const req = armReplacement();
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );
      mockReportsService.generateFormRecord.mockRejectedValueOnce(
        new Error('pdf down'),
      );

      const result = await fulfill(req.id);

      expect(result.status).toBe(RequisitionStatus.FULFILLED);
    });

    it('leaves a lost or stolen old unit on the holder, since there is nothing to hand back', async () => {
      const req = armReplacement();
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ status: AssetStatus.FLAGGED_FOR_DISPOSAL }),
      );

      await fulfill(req.id);

      expect(mockAssetsService.updateLifecycle).not.toHaveBeenCalled();
      expect(mockReportsService.generateFormRecord).not.toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            replacedAsset: expect.objectContaining({ outcome: 'kept' }),
          }),
        }),
      );
    });

    it('does not fulfill when the old unit cannot be returned', async () => {
      const req = armReplacement();
      mockAssetsService.findOne.mockResolvedValue(
        makeAsset({ condition: AssetCondition.UNSERVICEABLE }),
      );
      mockAssetsService.updateLifecycle.mockRejectedValueOnce(
        new BadRequestException('Invalid lifecycle transition'),
      );

      await expect(fulfill(req.id)).rejects.toThrow(BadRequestException);
      expect(mockReqRepo.manager.transaction).not.toHaveBeenCalled();
    });

    describe('with a replacement unit picked', () => {
      const item = {
        id: 'item-1',
        assetType: AssetType.ICT,
        assetClass: AssetClass.PPE,
        quantity: 1,
        fulfilledAssetId: null,
      };
      const armWithItem = () => {
        const req = armReplacement();
        req.items = [item] as unknown as RequisitionEntity['items'];
        return req;
      };
      const fulfillWith = (id: string, assetId: string) =>
        service.fulfill(
          id,
          'it-uuid-1',
          UserRole.IT_PERSONNEL,
          { fulfilledItems: [{ requisitionItemId: 'item-1', assetId }] },
          '127.0.0.1',
        );
      const old = makeAsset({ condition: AssetCondition.UNSERVICEABLE });
      const fresh = makeAsset({
        id: 'asset-new',
        status: AssetStatus.AVAILABLE,
        custodianId: null,
        itemDescription: 'Dell Latitude 7450',
      });

      it('takes the old unit back and issues the new one to the requester', async () => {
        const req = armWithItem();
        mockAssetsService.findOne.mockImplementation((id: string) =>
          Promise.resolve(id === 'asset-new' ? fresh : old),
        );

        await fulfillWith(req.id, 'asset-new');

        expect(mockAssetsService.updateLifecycle).toHaveBeenCalledWith(
          'asset-uuid-1',
          expect.objectContaining({ status: AssetStatus.RETURNED }),
          'it-uuid-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
          [AssetType.ICT],
        );
        expect(mockAssetsService.updateLifecycle).toHaveBeenCalledWith(
          'asset-new',
          expect.objectContaining({
            status: AssetStatus.ISSUED,
            custodianId: req.requestedById,
          }),
          'it-uuid-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
          [AssetType.ICT],
        );
        expect(mockNotifService.notify).toHaveBeenCalledWith(
          req.requestedById,
          NotificationAlertType.REQUISITION_FULFILLED,
          expect.any(String),
          expect.stringContaining('"Dell Latitude 7450" is now issued to you'),
          req.id,
          'requisition',
        );
        expect(mockAuditService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            action: AuditAction.REQUISITION_FULFILLED,
            metadata: expect.objectContaining({
              issuedAssetId: 'asset-new',
              issued: true,
            }),
          }),
        );
      });

      it('refuses a unit that is not available, before touching the old one', async () => {
        const req = armWithItem();
        mockAssetsService.findOne.mockImplementation((id: string) =>
          Promise.resolve(
            id === 'asset-new' ? { ...fresh, status: AssetStatus.ISSUED } : old,
          ),
        );

        await expect(fulfillWith(req.id, 'asset-new')).rejects.toThrow(
          /not available/,
        );
        expect(mockAssetsService.updateLifecycle).not.toHaveBeenCalled();
        expect(mockReqRepo.manager.transaction).not.toHaveBeenCalled();
      });

      it('refuses a unit of another asset type', async () => {
        const req = armWithItem();
        mockAssetsService.findOne.mockResolvedValue({
          ...fresh,
          assetType: AssetType.FIXED,
        });

        await expect(fulfillWith(req.id, 'asset-new')).rejects.toThrow(
          BadRequestException,
        );
        expect(mockAssetsService.updateLifecycle).not.toHaveBeenCalled();
      });

      it('refuses the old unit as its own replacement', async () => {
        const req = armWithItem();
        await expect(fulfillWith(req.id, 'asset-uuid-1')).rejects.toThrow(
          /different unit/,
        );
      });

      it('still fulfills, and says so in the audit, when issuing the new unit fails', async () => {
        const req = armWithItem();
        mockAssetsService.findOne.mockImplementation((id: string) =>
          Promise.resolve(id === 'asset-new' ? fresh : old),
        );
        mockAssetsService.updateLifecycle
          .mockResolvedValueOnce(undefined) // old unit returned
          .mockRejectedValueOnce(new Error('db hiccup')); // new unit issue

        const result = await fulfillWith(req.id, 'asset-new');

        expect(result.status).toBe(RequisitionStatus.FULFILLED);
        expect(mockAuditService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            metadata: expect.objectContaining({ issued: false }),
          }),
        );
      });
    });
  });

  describe('requisition documents', () => {
    it('findOneForView() lists the documents generated for the request', async () => {
      mockReqRepo.findOne.mockResolvedValue(makeReq());
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReportsService.formsForRequisition.mockResolvedValueOnce([
        {
          id: 'form-1',
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
          generatedAt: new Date('2026-10-01'),
        },
      ]);

      const view = await service.findOneForView(
        'req-uuid-1',
        'emp-uuid-1',
        UserRole.EMPLOYEE,
      );

      expect(view.documents).toEqual([
        expect.objectContaining({
          id: 'form-1',
          formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
        }),
      ]);
    });

    it('getDocument() lets the requester download a form of their own request', async () => {
      mockReqRepo.findOne.mockResolvedValue(makeReq());
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReportsService.requisitionFormPdf.mockResolvedValueOnce({
        formType: OfficialFormType.RECEIPT_RETURNED_PROPERTY,
        buffer: Buffer.from('%PDF'),
      });

      const doc = await service.getDocument(
        'req-uuid-1',
        'form-1',
        'emp-uuid-1',
        UserRole.EMPLOYEE,
      );

      expect(mockReportsService.requisitionFormPdf).toHaveBeenCalledWith(
        'req-uuid-1',
        'form-1',
      );
      expect(doc.requestNumber).toBe('REQ-2026-0001');
    });

    it('getDocument() keeps the IDOR guard for another employee', async () => {
      mockReqRepo.findOne.mockResolvedValue(makeReq());
      await expect(
        service.getDocument(
          'req-uuid-1',
          'form-1',
          'someone-else',
          UserRole.EMPLOYEE,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReportsService.requisitionFormPdf).not.toHaveBeenCalled();
    });
  });

  describe('fulfill() — IT Personnel fulfillment flow', () => {
    it('transitions PENDING_FULFILLMENT → FULFILLED and notifies requester', async () => {
      const req = makeReq({ status: RequisitionStatus.PENDING_FULFILLMENT });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.FULFILLED,
      });

      const result = await service.fulfill(
        req.id,
        'it-uuid-1',
        UserRole.IT_PERSONNEL,
        { notes: 'Issued Dell Laptop SN-1234' },
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.FULFILLED);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_FULFILLED }),
      );
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        req.requestedById,
        NotificationAlertType.REQUISITION_FULFILLED,
        'Requisition fulfillment recorded',
        expect.stringContaining(req.requestNumber),
        req.id,
        'requisition',
      );
    });

    it.each([
      { asset: true, supply: false, title: 'Asset issued to you' },
      { asset: false, supply: true, title: 'Supplies released' },
      {
        asset: true,
        supply: true,
        title: 'Assets issued and supplies released',
      },
    ])('reports the handover as $title', async ({ asset, supply, title }) => {
      const unit = {
        id: 'unit-1',
        assetType: AssetType.ICT,
        assetClass: AssetClass.SEP,
        itemDescription: 'Monitor',
      };
      const stock = {
        id: 'stock-1',
        assetType: AssetType.SUPPLIES,
        assetClass: AssetClass.IES,
        itemDescription: 'Bond paper',
        quantity: 10,
      };
      const entries = [
        ...(asset ? [{ record: unit, quantity: 1 }] : []),
        ...(supply ? [{ record: stock, quantity: 4 }] : []),
      ];
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: entries.map(({ record, quantity }) => ({
          id: record.id + '-line',
          assetType: record.assetType,
          assetClass: record.assetClass,
          itemDescription: record.itemDescription,
          quantity,
        })) as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockReqRepo.save.mockImplementation((value) => Promise.resolve(value));
      mockReqRepo.createQueryBuilder.mockReturnValueOnce({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(req),
      });
      mockAssetRepo.findOne.mockImplementation(({ where }) => {
        const record = entries.find(
          (entry) => entry.record.id === where.id,
        )?.record;
        return Promise.resolve({
          ...record,
          status: AssetStatus.AVAILABLE,
          condition: AssetCondition.SERVICEABLE,
          custodianId: null,
        });
      });

      await service.fulfill(
        req.id,
        'custodian-1',
        UserRole.ASSET_CUSTODIAN,
        {
          recordHandover: true,
          fulfilledItems: entries.map(({ record }) => ({
            requisitionItemId: record.id + '-line',
            assetId: record.id,
          })),
        },
        '127.0.0.1',
      );

      const expected = [
        `Fulfillment was recorded for requisition ${req.requestNumber}.`,
        ...(asset
          ? ['One asset was issued to you. See My Assigned Assets for details.']
          : []),
        ...(supply ? ['4 supply units were released to you.'] : []),
      ].join(' ');
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        req.requestedById,
        NotificationAlertType.REQUISITION_FULFILLED,
        title,
        expected,
        req.id,
        'requisition',
      );
    });

    // A described line (typed by a requester who never saw stock) is matched by
    // the custodian, who may issue any available unit of its type even when
    // the description happens to equal a stock item (2026-12-01). A line picked
    // from the old catalogue (catalogueBrand set) still needs the exact item.
    describe('matching a line to the unit issued', () => {
      const unit = {
        id: 'unit-lenovo',
        assetType: AssetType.ICT,
        assetClass: AssetClass.SEP,
        itemDescription: 'Lenovo ThinkPad T14',
        brand: 'Lenovo',
        status: AssetStatus.AVAILABLE,
        condition: AssetCondition.SERVICEABLE,
        custodianId: null,
      };
      const arm = (
        line: Partial<RequisitionItemEntity>,
        recordHandover = true,
      ) => {
        const req = makeReq({
          status: RequisitionStatus.PENDING_FULFILLMENT,
          items: [
            {
              id: 'line-1',
              assetType: AssetType.ICT,
              assetClass: null,
              itemDescription: 'Dell Latitude 5440',
              quantity: 1,
              fulfilledAssetId: null,
              ...line,
            },
          ] as unknown as RequisitionItemEntity[],
        });
        mockReqRepo.findOne.mockResolvedValue(req);
        mockApprovalRepo.find.mockResolvedValue([]);
        mockReqRepo.save.mockImplementation((value) => Promise.resolve(value));
        // Only the handover path re-reads the requisition under a lock; a
        // queued value left unused would leak into the next test.
        if (recordHandover) {
          mockReqRepo.createQueryBuilder.mockReturnValueOnce({
            setLock: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(req),
          });
        }
        mockAssetRepo.findOne.mockResolvedValue({ ...unit });
        mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
          Promise.resolve(a),
        );
        return req;
      };
      const fulfil = (reqId: string, recordHandover: boolean) =>
        service.fulfill(
          reqId,
          'custodian-1',
          UserRole.ASSET_CUSTODIAN,
          {
            recordHandover,
            fulfilledItems: [
              { requisitionItemId: 'line-1', assetId: 'unit-lenovo' },
            ],
          },
          '127.0.0.1',
        );

      it.each([true, false])(
        'fulfils a described line with a non-matching unit (handover %s)',
        async (recordHandover) => {
          const req = arm(
            { catalogueBrand: null, inInventory: true },
            recordHandover,
          );
          await expect(fulfil(req.id, recordHandover)).resolves.toMatchObject({
            status: RequisitionStatus.FULFILLED,
          });
        },
      );

      it('still refuses a non-matching unit for a line picked from the catalogue', async () => {
        const req = arm({ catalogueBrand: 'Dell', inInventory: true });
        await expect(fulfil(req.id, true)).rejects.toThrow(
          'Select a matching inventory record for Dell Latitude 5440.',
        );
      });
    });

    it('also fulfills ON_HOLD requisitions', async () => {
      const req = makeReq({ status: RequisitionStatus.ON_HOLD });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.FULFILLED,
      });

      const result = await service.fulfill(
        req.id,
        'it-1',
        UserRole.IT_PERSONNEL,
        {},
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.FULFILLED);
    });

    it('throws 400 if requisition is not fulfillable', async () => {
      const req = makeReq({ status: RequisitionStatus.REJECTED });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.fulfill(req.id, 'it-1', UserRole.IT_PERSONNEL, {}, '127.0.0.1'),
      ).rejects.toThrow(BadRequestException);
    });

    // ── Whole-requisition scope enforcement (Fix 2) ──────────────────────────
    it('allows IT_PERSONNEL to fulfill a requisition whose items are all ICT', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: [
          { itemDescription: 'Laptop', assetType: AssetType.ICT },
        ] as unknown as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.FULFILLED,
      });

      await expect(
        service.fulfill(req.id, 'it-1', UserRole.IT_PERSONNEL, {}, '127.0.0.1'),
      ).resolves.toMatchObject({ status: RequisitionStatus.FULFILLED });
    });

    it('throws ForbiddenException when IT_PERSONNEL tries to fulfill a requisition containing a Fixed item', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: [
          { itemDescription: 'Office Chair', assetType: AssetType.FIXED },
        ] as unknown as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.fulfill(req.id, 'it-1', UserRole.IT_PERSONNEL, {}, '127.0.0.1'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when PROPERTY_CUSTODIAN tries to fulfill a requisition with a mixed ICT + Fixed item set', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: [
          { itemDescription: 'Office Chair', assetType: AssetType.FIXED },
          { itemDescription: 'Laptop', assetType: AssetType.ICT },
        ] as unknown as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.fulfill(
          req.id,
          'pc-1',
          UserRole.PROPERTY_CUSTODIAN,
          {},
          '127.0.0.1',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('fulfill() — supply stock decrement', () => {
    // A line item that clears the IT_PERSONNEL asset-type scope guard
    // (assetType ICT) so the test reaches the decrement path. assetClass
    // decides whether the supply is decremented — IES yes, PPE/SEP no.
    const mkItem = (
      over: Partial<RequisitionItemEntity> = {},
    ): RequisitionItemEntity =>
      ({
        id: 'ri-ies-1',
        assetType: AssetType.ICT,
        assetClass: AssetClass.IES,
        quantity: 4,
        itemDescription: 'USB drives (box)',
        fulfilledAssetId: null,
        ...over,
      }) as unknown as RequisitionItemEntity;

    const armFulfillable = (items: RequisitionItemEntity[]) => {
      const req = makeReq({
        id: 'req-supply-1',
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items,
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockImplementation((r: RequisitionEntity) =>
        Promise.resolve(r),
      );
      return req;
    };

    it('decrements the linked IES supply by the line quantity and records stockDecrements in the audit metadata', async () => {
      const req = armFulfillable([mkItem({ quantity: 4 })]);
      mockAssetRepo.findOne.mockResolvedValue({
        id: 'sup-1',
        assetClass: AssetClass.IES,
        quantity: 10,
      });
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );

      await service.fulfill(
        'req-supply-1',
        'it-1',
        UserRole.IT_PERSONNEL,
        {
          fulfilledItems: [{ requisitionItemId: 'ri-ies-1', assetId: 'sup-1' }],
        },
        '127.0.0.1',
      );

      // The in-txn supply row is read SELECT … FOR UPDATE so concurrent
      // fulfillments can't both slip past the insufficient-stock guard.
      expect(mockAssetRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'sup-1' },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sup-1', quantity: 6 }),
      );
      // The eager-loaded row is mutated in memory so the cascade save persists
      // the link rather than clobbering it back to null.
      expect(req.items[0].fulfilledAssetId).toBe('sup-1');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.REQUISITION_FULFILLED,
          metadata: expect.objectContaining({
            stockDecrements: [{ assetId: 'sup-1', from: 10, to: 6 }],
          }),
        }),
      );
      expect(
        mockAssetsService.notifyLowStockIfBelowThreshold,
      ).toHaveBeenCalledWith('sup-1');
    });

    it('rolls back with a 400 and saves nothing when the line quantity exceeds available stock', async () => {
      armFulfillable([mkItem({ quantity: 50 })]);
      mockAssetRepo.findOne.mockResolvedValue({
        id: 'sup-1',
        assetClass: AssetClass.IES,
        quantity: 10,
      });

      await expect(
        service.fulfill(
          'req-supply-1',
          'it-1',
          UserRole.IT_PERSONNEL,
          {
            fulfilledItems: [
              { requisitionItemId: 'ri-ies-1', assetId: 'sup-1' },
            ],
          },
          '127.0.0.1',
        ),
      ).rejects.toThrow('Insufficient stock: requested 50, available 10');

      expect(mockAssetRepo.save).not.toHaveBeenCalled();
      expect(mockReqRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
      expect(
        mockAssetsService.notifyLowStockIfBelowThreshold,
      ).not.toHaveBeenCalled();
    });

    it('checks the linked PPE asset without decrementing it as supply stock', async () => {
      armFulfillable([
        mkItem({
          id: 'ri-ppe-1',
          assetClass: AssetClass.PPE,
          quantity: 1,
          itemDescription: 'Laptop',
        }),
      ]);

      await service.fulfill(
        'req-supply-1',
        'it-1',
        UserRole.IT_PERSONNEL,
        {
          fulfilledItems: [{ requisitionItemId: 'ri-ppe-1', assetId: 'ppe-1' }],
        },
        '127.0.0.1',
      );

      expect(mockAssetRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'ppe-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.REQUISITION_FULFILLED,
          metadata: expect.objectContaining({ stockDecrements: [] }),
        }),
      );
    });

    // The Fulfil screen sends no stock record for an ordinary supply
    // requisition, so the server has to find the stock itself. Before this, such
    // a fulfilment closed the request and deducted nothing: stock never moved
    // and low-stock alerts never fired.
    describe('when the custodian does not name a stock record', () => {
      const stockRecord = (
        over: Record<string, unknown> = {},
      ): Record<string, unknown> => ({
        id: 'sup-1',
        assetClass: AssetClass.IES,
        assetType: AssetType.ICT,
        status: AssetStatus.AVAILABLE,
        itemDescription: 'USB drives (box)',
        quantity: 10,
        dateOfDelivery: new Date('2026-01-01'),
        createdAt: new Date('2026-01-01'),
        ...over,
      });

      /**
       * The rows the stock lookup can see. `find` applies its `where` the way
       * the database does, and the locked re-read serves the same rows.
       */
      const armStock = (records: Array<Record<string, unknown>>) => {
        mockAssetRepo.find.mockImplementation(
          ({ where }: { where: Record<string, unknown> }) =>
            Promise.resolve(
              records.filter((r) =>
                Object.entries(where).every(([k, v]) => r[k] === v),
              ),
            ),
        );
        mockAssetRepo.findOne.mockImplementation(
          ({ where }: { where: { id: string } }) =>
            Promise.resolve(records.find((r) => r.id === where.id) ?? null),
        );
        mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
          Promise.resolve(a),
        );
      };

      const fulfilWithoutPick = () =>
        service.fulfill(
          'req-supply-1',
          'it-1',
          UserRole.IT_PERSONNEL,
          {},
          '127.0.0.1',
        );

      it('draws the line from the one matching stock record, links it and audits the draw-down', async () => {
        const req = armFulfillable([mkItem({ quantity: 4 })]);
        armStock([stockRecord({ quantity: 10 })]);

        const result = await fulfilWithoutPick();

        expect(result.status).toBe(RequisitionStatus.FULFILLED);
        expect(mockAssetRepo.save).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'sup-1', quantity: 6 }),
        );
        expect(req.items[0].fulfilledAssetId).toBe('sup-1');
        expect(mockItemRepo.update).toHaveBeenCalledWith('ri-ies-1', {
          fulfilledAssetId: 'sup-1',
        });
        expect(mockAuditService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            action: AuditAction.REQUISITION_FULFILLED,
            metadata: expect.objectContaining({
              stockDecrements: [{ assetId: 'sup-1', from: 10, to: 6 }],
            }),
          }),
        );
        expect(
          mockAssetsService.notifyLowStockIfBelowThreshold,
        ).toHaveBeenCalledWith('sup-1');
      });

      it('matches the description ignoring case and surrounding spaces', async () => {
        armFulfillable([mkItem({ itemDescription: '  usb DRIVES (box) ' })]);
        armStock([stockRecord({ quantity: 10 })]);

        await fulfilWithoutPick();

        expect(mockAssetRepo.save).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'sup-1', quantity: 6 }),
        );
      });

      it('ignores stock of another item, another asset type or one that is not available', async () => {
        armFulfillable([mkItem({ quantity: 2 })]);
        armStock([
          stockRecord({ id: 'other-item', itemDescription: 'HDMI cables' }),
          stockRecord({ id: 'other-type', assetType: AssetType.FIXED }),
          stockRecord({ id: 'on-hold', status: AssetStatus.UNDER_REPAIR }),
          stockRecord({ id: 'the-one', quantity: 5 }),
        ]);

        await fulfilWithoutPick();

        expect(mockAssetRepo.save).toHaveBeenCalledTimes(1);
        expect(mockAssetRepo.save).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'the-one', quantity: 3 }),
        );
      });

      it('takes the oldest delivery first (FIFO) when several records hold enough', async () => {
        armFulfillable([mkItem({ quantity: 2 })]);
        armStock([
          stockRecord({ id: 'newer', dateOfDelivery: new Date('2026-06-01') }),
          stockRecord({ id: 'older', dateOfDelivery: new Date('2026-02-01') }),
        ]);

        await fulfilWithoutPick();

        expect(mockAssetRepo.save).toHaveBeenCalledTimes(1);
        expect(mockAssetRepo.save).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'older', quantity: 8 }),
        );
      });

      it('skips a record that is too small and uses the next one that holds enough', async () => {
        armFulfillable([mkItem({ quantity: 6 })]);
        armStock([
          stockRecord({
            id: 'small',
            quantity: 3,
            dateOfDelivery: new Date('2026-01-01'),
          }),
          stockRecord({
            id: 'big',
            quantity: 20,
            dateOfDelivery: new Date('2026-03-01'),
          }),
        ]);

        await fulfilWithoutPick();

        expect(mockAssetRepo.save).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'big', quantity: 14 }),
        );
      });

      it('refuses with a clear 400 and writes nothing when no stock is on record for the item', async () => {
        armFulfillable([mkItem()]);
        armStock([stockRecord({ itemDescription: 'HDMI cables' })]);

        await expect(fulfilWithoutPick()).rejects.toThrow(
          /No stock on record for "USB drives \(box\)"/,
        );

        expect(mockAssetRepo.save).not.toHaveBeenCalled();
        expect(mockReqRepo.save).not.toHaveBeenCalled();
        expect(mockAuditService.log).not.toHaveBeenCalled();
      });

      it('refuses with Insufficient stock when no single record holds enough', async () => {
        armFulfillable([mkItem({ quantity: 50 })]);
        armStock([
          stockRecord({ id: 'a', quantity: 10 }),
          stockRecord({ id: 'b', quantity: 20 }),
        ]);

        await expect(fulfilWithoutPick()).rejects.toThrow(
          'Insufficient stock: requested 50, available 20',
        );

        expect(mockAssetRepo.save).not.toHaveBeenCalled();
        expect(mockReqRepo.save).not.toHaveBeenCalled();
      });

      it('never looks up stock for a unit (PPE/SEP) line, so unit fulfilments are unchanged', async () => {
        armFulfillable([
          mkItem({ id: 'ri-sep', assetClass: AssetClass.SEP, quantity: 1 }),
        ]);

        const result = await fulfilWithoutPick();

        expect(result.status).toBe(RequisitionStatus.FULFILLED);
        expect(mockAssetRepo.find).not.toHaveBeenCalled();
        expect(mockAssetRepo.findOne).not.toHaveBeenCalled();
        expect(
          mockAssetsService.notifyLowStockIfBelowThreshold,
        ).not.toHaveBeenCalled();
      });

      it('keeps an explicit pick for one line and resolves the others', async () => {
        armFulfillable([
          mkItem({
            id: 'ri-a',
            quantity: 1,
            itemDescription: 'USB drives (box)',
          }),
          mkItem({ id: 'ri-b', quantity: 2, itemDescription: 'HDMI cables' }),
        ]);
        armStock([
          stockRecord({ id: 'usb-picked', quantity: 9 }),
          stockRecord({
            id: 'usb-other',
            quantity: 9,
            dateOfDelivery: new Date('2025-01-01'),
          }),
          stockRecord({
            id: 'hdmi',
            itemDescription: 'HDMI cables',
            quantity: 7,
          }),
        ]);

        await service.fulfill(
          'req-supply-1',
          'it-1',
          UserRole.IT_PERSONNEL,
          {
            fulfilledItems: [
              { requisitionItemId: 'ri-a', assetId: 'usb-picked' },
            ],
          },
          '127.0.0.1',
        );

        const saved = mockAssetRepo.save.mock.calls.map(
          ([a]: [{ id: string; quantity: number }]) => [a.id, a.quantity],
        );
        expect(saved).toEqual([
          ['usb-picked', 8],
          ['hdmi', 5],
        ]);
      });
    });

    it('rejects a fulfilledItems entry that matches no requisition item — rolls back, writes nothing', async () => {
      armFulfillable([mkItem()]);

      await expect(
        service.fulfill(
          'req-supply-1',
          'it-1',
          UserRole.IT_PERSONNEL,
          {
            fulfilledItems: [
              { requisitionItemId: 'not-on-this-req', assetId: 'sup-x' },
            ],
          },
          '127.0.0.1',
        ),
      ).rejects.toThrow(/does not belong to this requisition/);

      // Guard fires before any write inside the transaction — nothing persists.
      expect(mockItemRepo.update).not.toHaveBeenCalled();
      expect(mockAssetRepo.findOne).not.toHaveBeenCalled();
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
      expect(mockReqRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
  });

  describe('putOnHold() — IT Personnel / Property Custodian hold flow', () => {
    it('transitions PENDING_FULFILLMENT → ON_HOLD when all items are in scope', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: [
          { itemDescription: 'Laptop', assetType: AssetType.ICT },
        ] as unknown as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockResolvedValue({
        ...req,
        status: RequisitionStatus.ON_HOLD,
      });

      const result = await service.putOnHold(
        req.id,
        'it-1',
        UserRole.IT_PERSONNEL,
        'Awaiting new stock',
        '127.0.0.1',
      );

      expect(result.status).toBe(RequisitionStatus.ON_HOLD);
    });

    it('throws ForbiddenException when PROPERTY_CUSTODIAN tries to hold a requisition with an ICT item outside their scope', async () => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        items: [
          { itemDescription: 'Laptop', assetType: AssetType.ICT },
        ] as unknown as RequisitionItemEntity[],
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.putOnHold(
          req.id,
          'pc-1',
          UserRole.PROPERTY_CUSTODIAN,
          'Unavailable',
          '127.0.0.1',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });
  });

  // A custodian can now file requisitions (the IT custodian always could), and
  // fulfilling is the custodian's job - so without a rule they would approve-then-
  // issue to themselves. Returns and incidents already bar this; requisitions now do
  // too, with the System Administrator as the fallback for exactly those requests.
  describe('isCustodianOwnRequisition()', () => {
    const ict = [{ assetType: AssetType.ICT }];
    const fixed = [{ assetType: AssetType.FIXED }];
    const supplies = [{ assetType: AssetType.SUPPLIES }];

    it.each([
      [UserRole.IT_PERSONNEL, ict, true],
      [UserRole.PROPERTY_CUSTODIAN, fixed, true],
      [UserRole.PROPERTY_CUSTODIAN, supplies, true],
      // Someone else's kind of item: another custodian fulfils it.
      [UserRole.IT_PERSONNEL, fixed, false],
      [UserRole.PROPERTY_CUSTODIAN, ict, false],
      // Not a custodian at all.
      [UserRole.EMPLOYEE, ict, false],
      [UserRole.SUPERVISOR, fixed, false],
    ])('requester %s asking for %j -> %s', (role, items, expected) => {
      expect(isCustodianOwnRequisition(role, items as never)).toBe(expected);
    });
  });

  describe('fulfil / hold - a custodian does not fulfil their own requisition', () => {
    const ictItem = [
      { itemDescription: 'Laptop', assetType: AssetType.ICT },
    ] as unknown as RequisitionItemEntity[];
    const fixedItem = [
      { itemDescription: 'Chair', assetType: AssetType.FIXED },
    ] as unknown as RequisitionItemEntity[];

    const arm = (over: Partial<RequisitionEntity>) => {
      const req = makeReq({
        status: RequisitionStatus.PENDING_FULFILLMENT,
        ...over,
      });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);
      mockReqRepo.save.mockImplementation((r: object) => Promise.resolve(r));
      return req;
    };
    const requesterIs = (role: UserRole) =>
      mockUsersService.findOne.mockResolvedValue({
        id: 'requester-1',
        role,
        firstName: 'Re',
        lastName: 'Quester',
      });

    it('refuses the IT custodian fulfilling a requisition they filed', async () => {
      const req = arm({ requestedById: 'it-1', items: ictItem });

      await expect(
        service.fulfill(req.id, 'it-1', UserRole.IT_PERSONNEL, {}, 'ip'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });

    it('refuses the Property Custodian holding a requisition they filed', async () => {
      const req = arm({ requestedById: 'pc-1', items: fixedItem });

      await expect(
        service.putOnHold(
          req.id,
          'pc-1',
          UserRole.PROPERTY_CUSTODIAN,
          'No stock',
          'ip',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockReqRepo.save).not.toHaveBeenCalled();
    });

    it("lets the System Administrator fulfil a custodian's own requisition", async () => {
      const req = arm({ requestedById: 'requester-1', items: ictItem });
      requesterIs(UserRole.IT_PERSONNEL);

      const done = await service.fulfill(
        req.id,
        'admin-1',
        UserRole.SYSTEM_ADMIN,
        {},
        'ip',
      );

      expect(done.status).toBe(RequisitionStatus.FULFILLED);
    });

    it("lets the System Administrator hold a custodian's own requisition", async () => {
      const req = arm({ requestedById: 'requester-1', items: fixedItem });
      requesterIs(UserRole.PROPERTY_CUSTODIAN);

      const held = await service.putOnHold(
        req.id,
        'admin-1',
        UserRole.SYSTEM_ADMIN,
        'Awaiting delivery',
        'ip',
      );

      expect(held.status).toBe(RequisitionStatus.ON_HOLD);
    });

    it.each([
      ['an employee', UserRole.EMPLOYEE, ictItem],
      [
        'an IT custodian asking for a Fixed item',
        UserRole.IT_PERSONNEL,
        fixedItem,
      ],
    ])(
      'refuses the System Administrator on the requisition of %s - another custodian handles it',
      async (_who, role, items) => {
        const req = arm({ requestedById: 'requester-1', items });
        requesterIs(role);

        await expect(
          service.fulfill(req.id, 'admin-1', UserRole.SYSTEM_ADMIN, {}, 'ip'),
        ).rejects.toThrow(ForbiddenException);
        expect(mockReqRepo.save).not.toHaveBeenCalled();
      },
    );

    it('still lets another custodian fulfil it', async () => {
      const req = arm({ requestedById: 'it-1', items: ictItem });

      const done = await service.fulfill(
        req.id,
        'it-2',
        UserRole.IT_PERSONNEL,
        {},
        'ip',
      );

      expect(done.status).toBe(RequisitionStatus.FULFILLED);
    });
  });

  describe("the custodians' fulfilment queue", () => {
    const makeQb = () => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    });

    it.each([
      [UserRole.IT_PERSONNEL, 'it-1'],
      [UserRole.PROPERTY_CUSTODIAN, 'pc-1'],
    ])('leaves out what %s filed themselves', async (role, id) => {
      const qb = makeQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(id, role);

      expect(qb.andWhere).toHaveBeenCalledWith('r.requestedById != :me', {
        me: id,
      });
    });
  });

  describe('fulfilmentFallback() - what only the System Administrator can fulfil', () => {
    const entry = (
      id: string,
      requesterRole: UserRole,
      type: AssetType,
      status = RequisitionStatus.PENDING_FULFILLMENT,
    ) =>
      makeReq({
        id,
        status,
        items: [{ assetType: type }] as unknown as RequisitionItemEntity[],
        requestedBy: { id: `u-${id}`, role: requesterRole } as never,
      });

    it("lists a custodian's own open requisitions and nothing else", async () => {
      mockReqRepo.find.mockResolvedValue([
        entry('it-own', UserRole.IT_PERSONNEL, AssetType.ICT),
        entry(
          'pc-own',
          UserRole.PROPERTY_CUSTODIAN,
          AssetType.SUPPLIES,
          RequisitionStatus.ON_HOLD,
        ),
        entry('employee', UserRole.EMPLOYEE, AssetType.ICT),
        entry('it-for-fixed', UserRole.IT_PERSONNEL, AssetType.FIXED),
      ]);

      const { data } = await service.fulfilmentFallback();

      expect(data.map((r) => r.id)).toEqual(['it-own', 'pc-own']);
    });
  });

  describe('findOne()', () => {
    it('throws NotFoundException for unknown requisition ID', async () => {
      mockReqRepo.findOne.mockResolvedValue(null);
      await expect(
        service.findOne('no-such-id', 'user-1', UserRole.SYSTEM_ADMIN),
      ).rejects.toThrow(NotFoundException);
    });

    it('attaches approval history to the result', async () => {
      const req = makeReq({
        items: [{ assetType: AssetType.ICT } as RequisitionItemEntity],
      });
      const approvals = [{ id: 'ap-1', action: 'approved' }];
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue(approvals);

      const result = await service.findOne(
        req.id,
        'user-1',
        UserRole.IT_PERSONNEL,
      );
      expect((result as any).approvals).toEqual(approvals);
    });

    it('allows an Employee to view their own requisition', async () => {
      const req = makeReq({ requestedById: 'emp-1' });
      mockReqRepo.findOne.mockResolvedValue(req);
      mockApprovalRepo.find.mockResolvedValue([]);

      await expect(
        service.findOne(req.id, 'emp-1', UserRole.EMPLOYEE),
      ).resolves.toBeDefined();
    });

    it('throws ForbiddenException when Employee tries to view another user requisition', async () => {
      const req = makeReq({ requestedById: 'emp-owner' });
      mockReqRepo.findOne.mockResolvedValue(req);

      await expect(
        service.findOne(req.id, 'emp-different', UserRole.EMPLOYEE),
      ).rejects.toThrow(ForbiddenException);
    });

    describe('custodial asset-type scope', () => {
      const ictReq = () =>
        makeReq({
          requestedById: 'emp-owner',
          items: [{ assetType: AssetType.ICT } as RequisitionItemEntity],
        });
      const supplyReq = () =>
        makeReq({
          requestedById: 'emp-owner',
          items: [{ assetType: AssetType.SUPPLIES } as RequisitionItemEntity],
        });

      beforeEach(() => mockApprovalRepo.find.mockResolvedValue([]));

      it.each([UserRole.PROPERTY_CUSTODIAN])(
        'forbids %s from reading an ICT requisition by id',
        async (role) => {
          mockReqRepo.findOne.mockResolvedValue(ictReq());
          await expect(
            service.findOne('req-uuid-1', 'pc-1', role),
          ).rejects.toThrow(ForbiddenException);
        },
      );

      it('forbids IT Personnel from reading a supply requisition by id', async () => {
        mockReqRepo.findOne.mockResolvedValue(supplyReq());
        await expect(
          service.findOne('req-uuid-1', 'it-1', UserRole.IT_PERSONNEL),
        ).rejects.toThrow(ForbiddenException);
      });

      it('lets the Property Custodian read supply requisitions', async () => {
        mockReqRepo.findOne.mockResolvedValue(supplyReq());
        await expect(
          service.findOne('req-uuid-1', 'pc-1', UserRole.PROPERTY_CUSTODIAN),
        ).resolves.toBeDefined();
      });

      it('always lets the requester read their own requisition', async () => {
        mockReqRepo.findOne.mockResolvedValue(
          makeReq({
            requestedById: 'it-1',
            items: [{ assetType: AssetType.SUPPLIES } as RequisitionItemEntity],
          }),
        );
        await expect(
          service.findOne('req-uuid-1', 'it-1', UserRole.IT_PERSONNEL),
        ).resolves.toBeDefined();
      });

      it('leaves unscoped roles (Supervisor, Admin, Management) alone', async () => {
        mockReqRepo.findOne.mockResolvedValue(ictReq());
        for (const role of [
          UserRole.SUPERVISOR,
          UserRole.SYSTEM_ADMIN,
          UserRole.MANAGEMENT,
        ]) {
          await expect(
            service.findOne('req-uuid-1', 'x', role),
          ).resolves.toBeDefined();
        }
      });
    });
  });

  // ── getStats() ────────────────────────────────────────────────────────────
  describe('getStats()', () => {
    const makeStatsQb = (rawRows: { status: string; count: string }[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rawRows),
    });

    it('returns stats scoped to employee (own requests only)', async () => {
      const qb = makeStatsQb([
        { status: RequisitionStatus.PENDING_SUPERVISOR, count: '2' },
        { status: RequisitionStatus.FULFILLED, count: '3' },
      ]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStats('emp-1', UserRole.EMPLOYEE);

      expect(qb.where).toHaveBeenCalledWith('r.requestedById = :userId', {
        userId: 'emp-1',
      });
      expect(result.total).toBe(5);
      expect(result.pending).toBe(2);
      expect(result.fulfilled).toBe(3);
      expect(result.rejected).toBe(0);
      expect(result.onHold).toBe(0);
    });

    it('scopes supervisor stats to their own requests', async () => {
      const qb = makeStatsQb([
        { status: RequisitionStatus.PENDING_SUPERVISOR, count: '1' },
        { status: RequisitionStatus.REJECTED, count: '1' },
      ]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStats('sup-1', UserRole.SUPERVISOR);

      expect(qb.where).toHaveBeenCalledWith('r.requestedById = :userId', {
        userId: 'sup-1',
      });
      expect(result.total).toBe(2);
      expect(result.rejected).toBe(1);
    });

    it('returns asset-type-scoped stats for IT Personnel (ICT only, no requestedById filter)', async () => {
      const qb = makeStatsQb([
        { status: RequisitionStatus.PENDING_FULFILLMENT, count: '4' },
        { status: RequisitionStatus.ON_HOLD, count: '2' },
        { status: RequisitionStatus.REJECTED, count: '1' },
      ]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStats('it-1', UserRole.IT_PERSONNEL);

      expect(qb.where).not.toHaveBeenCalled();
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('ri.asset_type IN (:...statsScope)'),
        { statsScope: [AssetType.ICT] },
      );
      expect(result.total).toBe(7);
      expect(result.approved).toBe(4);
      expect(result.onHold).toBe(2);
      expect(result.rejected).toBe(1);
    });

    it('scopes PROPERTY_CUSTODIAN stats to Fixed/Supplies asset types', async () => {
      const qb = makeStatsQb([
        { status: RequisitionStatus.PENDING_FULFILLMENT, count: '1' },
      ]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getStats('pc-1', UserRole.PROPERTY_CUSTODIAN);

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('ri.asset_type IN (:...statsScope)'),
        { statsScope: [AssetType.FIXED, AssetType.SUPPLIES] },
      );
    });

    it('returns all-zero stats when no requisitions exist (SYSTEM_ADMIN — unscoped)', async () => {
      const qb = makeStatsQb([]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStats('admin-1', UserRole.SYSTEM_ADMIN);

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(result).toEqual({
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
        fulfilled: 0,
        onHold: 0,
      });
    });
  });

  // ── findAll() ─────────────────────────────────────────────────────────────
  // ── Requester summary — approvers/custodians identify WHO asked ──────────
  // Supervisors can't call GET /users, so the requisition payload itself must
  // carry the requester summary: the full allowed profile (CLAUDE.md §8.4 —
  // name, employee ID, division, section, role, email), so the employee
  // preview popover can show it — never credential hashes.
  describe('requester summary', () => {
    const requester = {
      id: 'emp-uuid-1',
      firstName: 'Juan',
      lastName: 'Dela Cruz',
      employeeId: 'CICC-EMP-001',
      officeOrSection: 'Cybercrime Operations',
      division: 'Cybercrime Division',
      email: 'juan@cicc.gov.ph',
      passwordHash: '$2b$12$secret',
      refreshTokenHash: 'rt-secret',
      role: UserRole.EMPLOYEE,
    };
    const expectedSummary = {
      id: 'emp-uuid-1',
      name: 'Juan Dela Cruz',
      employeeId: 'CICC-EMP-001',
      officeOrSection: 'Cybercrime Operations',
      division: 'Cybercrime Division',
      role: UserRole.EMPLOYEE,
      email: 'juan@cicc.gov.ph',
    };
    // The requester sees who is approving, not a raw supervisorId UUID.
    const approver = {
      id: 'sup-uuid-1',
      firstName: 'Maria',
      lastName: 'Santos',
      employeeId: 'CICC-SUP-001',
      officeOrSection: 'Cybercrime Operations',
      email: 'maria@cicc.gov.ph',
      passwordHash: '$2b$12$other',
    };
    const expectedApprover = {
      id: 'sup-uuid-1',
      name: 'Maria Santos',
      employeeId: 'CICC-SUP-001',
    };
    // The approver summary stays minimal (name, employee ID) — the preview
    // feature only expands the requester/holder, never the decider.
    const expectMinimal = (row: object) => {
      expect(row).not.toHaveProperty('requestedBy');
      expect(row).not.toHaveProperty('supervisor');
      const json = JSON.stringify(row);
      expect(json).not.toMatch(/maria@cicc/);
      expect(json).not.toMatch(/passwordHash|refreshTokenHash|\$2b\$/);
    };

    it('findAll() joins the requester and returns only the summary', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest
          .fn()
          .mockResolvedValue([
            [makeReq({ requestedBy: requester, supervisor: approver } as any)],
            1,
          ]),
      };
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll('sup-1', UserRole.SUPERVISOR);

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'r.requestedBy',
        'requestedBy',
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'r.supervisor',
        'supervisor',
      );
      expect(result.data[0].requester).toEqual(expectedSummary);
      expect(result.data[0].approver).toEqual(expectedApprover);
      expectMinimal(result.data[0]);
    });

    it('findMine() returns the requester summary too', async () => {
      mockReqRepo.findAndCount.mockResolvedValue([
        [makeReq({ requestedBy: requester, supervisor: approver } as any)],
        1,
      ]);

      const result = await service.findMine('emp-uuid-1');

      expect(mockReqRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          relations: expect.objectContaining({
            requestedBy: true,
            supervisor: true,
          }),
        }),
      );
      expect(result.data[0].requester).toEqual(expectedSummary);
      expect(result.data[0].approver).toEqual(expectedApprover);
      expectMinimal(result.data[0]);
    });

    // findAll() gives a supervisor only the PENDING queue, so a requisition
    // vanished from every list they could read the moment they decided it, and
    // the Approval History page had nothing real to show.
    it('findDecidedBy() lists what this approver decided, newest decision first, with the requester summary', async () => {
      mockReqRepo.findAndCount.mockResolvedValue([
        [makeReq({ requestedBy: requester, supervisor: approver } as any)],
        1,
      ]);

      const result = await service.findDecidedBy('sup-1', 2, 10);

      expect(mockReqRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { supervisorId: 'sup-1', supervisorDecidedAt: Not(IsNull()) },
          order: { supervisorDecidedAt: 'DESC' },
          skip: 10,
          take: 10,
        }),
      );
      expect(result).toMatchObject({
        total: 1,
        page: 2,
        limit: 10,
        totalPages: 1,
      });
      expect(result.data[0].requester).toEqual(expectedSummary);
      expect(result.data[0].approver).toEqual(expectedApprover);
      expectMinimal(result.data[0]);
    });

    it('findOneForView() adds the summary and keeps the employee IDOR guard', async () => {
      mockReqRepo.findOne.mockResolvedValue(makeReq());
      mockApprovalRepo.find.mockResolvedValue([]);
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(id === 'sup-uuid-1' ? approver : requester),
      );

      const view = await service.findOneForView(
        'req-uuid-1',
        'sup-1',
        UserRole.SUPERVISOR,
      );
      expect(view.requester).toEqual(expectedSummary);
      expect(view.approver).toEqual(expectedApprover);
      expectMinimal(view);

      await expect(
        service.findOneForView('req-uuid-1', 'someone-else', UserRole.EMPLOYEE),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('findAll()', () => {
    const makeListQb = () => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    });

    it('scopes to own requisitions for EMPLOYEE role', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('emp-1', UserRole.EMPLOYEE);

      expect(qb.where).toHaveBeenCalledWith('r.requestedById = :id', {
        id: 'emp-1',
      });
    });

    it('scopes to pending-approval queue for SUPERVISOR role', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('sup-1', UserRole.SUPERVISOR);

      expect(qb.where).toHaveBeenCalledWith(
        'r.supervisorId = :id AND r.status = :status',
        { id: 'sup-1', status: RequisitionStatus.PENDING_SUPERVISOR },
      );
    });

    it('scopes to fulfillment queue with ICT-only items for IT_PERSONNEL role', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('it-1', UserRole.IT_PERSONNEL);

      expect(qb.where).toHaveBeenCalledWith('r.status IN (:...statuses)', {
        statuses: [
          RequisitionStatus.PENDING_FULFILLMENT,
          RequisitionStatus.ON_HOLD,
        ],
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        'EXISTS (SELECT 1 FROM requisition_items ri WHERE ri.requisition_id = r.id AND ri.asset_type = :itScope)',
        { itScope: AssetType.ICT },
      );
    });

    it('scopes to fulfillment queue with Fixed/Supplies items for PROPERTY_CUSTODIAN role', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('pc-1', UserRole.PROPERTY_CUSTODIAN);

      expect(qb.where).toHaveBeenCalledWith('r.status IN (:...statuses)', {
        statuses: [
          RequisitionStatus.PENDING_FULFILLMENT,
          RequisitionStatus.ON_HOLD,
        ],
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        'EXISTS (SELECT 1 FROM requisition_items ri WHERE ri.requisition_id = r.id AND ri.asset_type IN (:...pcScope))',
        { pcScope: [AssetType.FIXED, AssetType.SUPPLIES] },
      );
    });

    it('returns all requisitions for SYSTEM_ADMIN without role filter', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('admin-1', UserRole.SYSTEM_ADMIN);

      expect(qb.where).not.toHaveBeenCalled();
    });

    it('applies statusFilter via andWhere when provided', async () => {
      const qb = makeListQb();
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll('emp-1', UserRole.EMPLOYEE, 1, 20, 'fulfilled');

      expect(qb.andWhere).toHaveBeenCalledWith('r.status = :sf', {
        sf: 'fulfilled',
      });
    });

    it('returns pagination metadata', async () => {
      const reqs = [makeReq(), makeReq({ id: 'req-2' })];
      const qb = makeListQb();
      qb.getManyAndCount.mockResolvedValue([reqs, 2]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll(
        'admin-1',
        UserRole.SYSTEM_ADMIN,
        1,
        20,
      );

      expect(result.total).toBe(2);
      expect(result.data).toHaveLength(2);
      expect(result.page).toBe(1);
      expect(result.limit).toBe(20);
      expect(result.totalPages).toBe(1);
    });
  });

  // ── checkSlaBreaches() — SLA breach watcher (dedup stamp + oversight roles) ──
  describe('checkSlaBreaches()', () => {
    // Inspectable QueryBuilder mock — chain calls are real jest.fn()s so a test
    // can assert the dedup filter clause was actually applied to the query.
    const makeBreachQb = (rows: RequisitionEntity[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    });

    // Default: the breached requisition's supervisor has no alternate on file,
    // so the reassignment resolution yields "no hand-off" and only the
    // slaBreachNotifiedAt stamp is written. Tests that exercise reassignment
    // override findOne with their own implementation.
    beforeEach(() => {
      mockUsersService.findOne.mockResolvedValue({ alternateApproverId: null });
    });

    it('notifies supervisor, requester, every system_admin and every management user once, then stamps the requisition', async () => {
      const breached = makeReq({
        id: 'r1',
        requestNumber: 'REQ-1',
        supervisorId: 'sup1',
        requestedById: 'emp1',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
      });
      const qb = makeBreachQb([breached]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);
      const usersByRole: Partial<Record<UserRole, { id: string }[]>> = {
        [UserRole.SYSTEM_ADMIN]: [{ id: 'admin1' }],
        [UserRole.MANAGEMENT]: [{ id: 'mgmt1' }],
      };
      mockUsersService.findByRole.mockImplementation((r: UserRole) =>
        Promise.resolve(usersByRole[r] ?? []),
      );
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkSlaBreaches();

      expect(count).toBe(1);

      // Dedup query-filter must be present — without this clause the watcher
      // would re-alert an already-stamped requisition on every sweep, which is
      // the whole point of the task.
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('slaBreachNotifiedAt IS NULL'),
      );

      const recipients = mockNotifService.notify.mock.calls.map((c) =>
        String(c[0]),
      );
      expect(recipients.sort()).toEqual(['admin1', 'emp1', 'mgmt1', 'sup1']);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        expect.any(String),
        NotificationAlertType.SLA_BREACH,
        expect.any(String),
        expect.any(String),
        'r1',
        'requisition',
      );
      expect(mockReqRepo.update).toHaveBeenCalledWith('r1', {
        slaBreachNotifiedAt: expect.any(Date),
      });
    });

    it('collapses a recipient who is both requester and system_admin into a single notify', async () => {
      const breached = makeReq({
        id: 'r2',
        requestNumber: 'REQ-2',
        supervisorId: 'sup2',
        requestedById: 'dual-user',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
      });
      mockReqRepo.createQueryBuilder.mockReturnValue(makeBreachQb([breached]));
      const usersByRole: Partial<Record<UserRole, { id: string }[]>> = {
        [UserRole.SYSTEM_ADMIN]: [{ id: 'dual-user' }],
        [UserRole.MANAGEMENT]: [],
      };
      mockUsersService.findByRole.mockImplementation((r: UserRole) =>
        Promise.resolve(usersByRole[r] ?? []),
      );
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkSlaBreaches();

      const dualUserCalls = mockNotifService.notify.mock.calls.filter(
        (c) => String(c[0]) === 'dual-user',
      );
      expect(dualUserCalls).toHaveLength(1);
      // Distinct recipients left: the supervisor + the merged requester/admin.
      expect(mockNotifService.notify).toHaveBeenCalledTimes(2);
    });

    it('skips requisitions already stamped (query filters them out) and returns 0', async () => {
      mockReqRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      });

      await expect(service.checkSlaBreaches()).resolves.toBe(0);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockReqRepo.update).not.toHaveBeenCalled();
    });

    it("reassigns a breached requisition to the current supervisor's alternate and notifies + audits once", async () => {
      const breached = makeReq({
        id: 'r9',
        requestNumber: 'REQ-9',
        supervisorId: 'sup-a',
        requestedById: 'emp-9',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
        alternateRoutedAt: null,
      });
      mockReqRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([breached]),
      });
      mockUsersService.findByRole.mockResolvedValue([]);
      mockUsersService.isUnavailable = jest.fn().mockReturnValue(false);
      mockUsersService.findOne.mockImplementation((id: string) => {
        if (id === 'sup-a')
          return Promise.resolve({
            id: 'sup-a',
            firstName: 'Sam',
            lastName: 'Ang',
            alternateApproverId: 'sup-b',
          });
        if (id === 'sup-b')
          return Promise.resolve({
            id: 'sup-b',
            role: UserRole.SUPERVISOR,
            isActive: true,
            alternateApproverId: null,
          });
        if (id === 'emp-9')
          return Promise.resolve({ id: 'emp-9', role: UserRole.EMPLOYEE });
        return Promise.resolve(null);
      });
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkSlaBreaches();

      // I5 — the stamp and the reassignment land in ONE write, so a crash
      // between two writes can't leave the row stamped-but-unrouted.
      expect(mockReqRepo.update).toHaveBeenCalledTimes(1);
      expect(mockReqRepo.update).toHaveBeenCalledWith('r9', {
        slaBreachNotifiedAt: expect.any(Date),
        supervisorId: 'sup-b',
        alternateRoutedAt: expect.any(Date),
      });
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'sup-b',
        NotificationAlertType.ALTERNATE_APPROVER,
        expect.any(String),
        expect.any(String),
        'r9',
        'requisition',
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.REQUISITION_REASSIGNED,
          affectedRecordId: 'r9',
          metadata: expect.objectContaining({
            reason: 'sla_breach',
            systemInitiated: true,
            alternateApproverId: 'sup-b',
          }),
        }),
      );
    });

    it('does not reassign a requisition already routed to an alternate', async () => {
      const breached = makeReq({
        id: 'r10',
        requestNumber: 'REQ-10',
        supervisorId: 'sup-b',
        requestedById: 'emp-10',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
        alternateRoutedAt: new Date(Date.now() - 30_000),
      });
      mockReqRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([breached]),
      });
      mockUsersService.findByRole.mockResolvedValue([]);
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkSlaBreaches();

      // only the slaBreachNotifiedAt stamp update — no supervisor reassignment
      expect(mockReqRepo.update).toHaveBeenCalledTimes(1);
      expect(mockReqRepo.update).toHaveBeenCalledWith('r10', {
        slaBreachNotifiedAt: expect.any(Date),
      });
      expect(mockReqRepo.update).not.toHaveBeenCalledWith(
        'r10',
        expect.objectContaining({ supervisorId: expect.anything() }),
      );
      expect(mockAuditService.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.REQUISITION_REASSIGNED }),
      );
    });

    it('sends the breach notice but does not reassign when there is no usable alternate', async () => {
      const breached = makeReq({
        id: 'r11',
        requestNumber: 'REQ-11',
        supervisorId: 'sup-a',
        requestedById: 'emp-11',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
        alternateRoutedAt: null,
      });
      mockReqRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([breached]),
      });
      mockUsersService.findByRole.mockResolvedValue([]);
      mockUsersService.findOne.mockResolvedValue({
        id: 'sup-a',
        alternateApproverId: null,
      });
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkSlaBreaches();

      const breachNotify = mockNotifService.notify.mock.calls.filter(
        (c) => c[1] === NotificationAlertType.SLA_BREACH,
      );
      expect(breachNotify.length).toBeGreaterThan(0);
      expect(mockReqRepo.update).toHaveBeenCalledTimes(1);
      expect(mockReqRepo.update).toHaveBeenCalledWith('r11', {
        slaBreachNotifiedAt: expect.any(Date),
      });
      expect(mockReqRepo.update).not.toHaveBeenCalledWith(
        'r11',
        expect.objectContaining({ supervisorId: expect.anything() }),
      );
    });

    it("never reassigns a breached request to its own requester (the approver's alternate)", async () => {
      // Supervisor A filed it; it sits with B; B's designated alternate is A.
      const breached = makeReq({
        id: 'r12',
        requestNumber: 'REQ-12',
        supervisorId: 'sup-b',
        requestedById: 'sup-a',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        slaDeadline: new Date(Date.now() - 60_000),
        slaBreachNotifiedAt: null,
        alternateRoutedAt: null,
      });
      mockReqRepo.createQueryBuilder.mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([breached]),
      });
      mockUsersService.findByRole.mockResolvedValue([]);
      mockUsersService.isUnavailable.mockReturnValue(false);
      mockUsersService.findOne.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'sup-b'
            ? { id: 'sup-b', alternateApproverId: 'sup-a' }
            : { id: 'sup-a', isActive: true, role: UserRole.SUPERVISOR },
        ),
      );
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkSlaBreaches();

      expect(mockReqRepo.update).toHaveBeenCalledWith('r12', {
        slaBreachNotifiedAt: expect.any(Date),
      });
      expect(mockReqRepo.update).not.toHaveBeenCalledWith(
        'r12',
        expect.objectContaining({ supervisorId: 'sup-a' }),
      );
    });
  });

  // ── checkPendingApprovalNudges() — half-SLA pending-approval nudge watcher ──
  describe('checkPendingApprovalNudges()', () => {
    const halfSlaMs = (SLA_APPROVAL_HOURS / 2) * 60 * 60 * 1_000;

    // Inspectable QueryBuilder mock — chain calls are real jest.fn()s so a test
    // can assert the dedup + window filter clauses were actually applied.
    const makeNudgeQb = (rows: RequisitionEntity[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    });

    it('nudges the supervisor once for a requisition pending past half the SLA but not yet breached, then stamps it', async () => {
      const req = makeReq({
        id: 'r1',
        requestNumber: 'REQ-1',
        supervisorId: 'sup1',
        status: RequisitionStatus.PENDING_SUPERVISOR,
        submittedAt: new Date(Date.now() - halfSlaMs - 60_000),
        slaDeadline: new Date(Date.now() + 60_000),
        pendingNudgeNotifiedAt: null,
      });
      const qb = makeNudgeQb([req]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkPendingApprovalNudges();

      expect(count).toBe(1);

      // Dedup query-filter must be present — without this clause the watcher
      // would re-nudge an already-stamped requisition on every hourly sweep.
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('pendingNudgeNotifiedAt IS NULL'),
      );

      expect(mockNotifService.notify).toHaveBeenCalledTimes(1);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'sup1',
        NotificationAlertType.PENDING_APPROVAL,
        expect.stringContaining('Approaching'),
        expect.stringContaining('REQ-1'),
        'r1',
        'requisition',
      );
      expect(mockReqRepo.update).toHaveBeenCalledWith('r1', {
        pendingNudgeNotifiedAt: expect.any(Date),
      });
    });

    it('bounds the query to submissions older than half the SLA and deadlines not yet passed', async () => {
      const qb = makeNudgeQb([]);
      mockReqRepo.createQueryBuilder.mockReturnValue(qb);

      const before = Date.now();
      await service.checkPendingApprovalNudges();
      const after = Date.now();

      // Lower bound: only submissions older than SLA_APPROVAL_HOURS/2 — an
      // 11h59m-pending requisition is still inside the window and must NOT be
      // selected. Widening/removing this clause would fail here.
      const thresholdCall = qb.andWhere.mock.calls.find(
        (c) =>
          typeof c[0] === 'string' &&
          c[0].includes('submittedAt < :nudgeThreshold'),
      );
      expect(thresholdCall).toBeDefined();
      const nudgeThreshold = (
        thresholdCall![1] as { nudgeThreshold: Date }
      ).nudgeThreshold.getTime();
      expect(nudgeThreshold).toBeGreaterThanOrEqual(before - halfSlaMs - 50);
      expect(nudgeThreshold).toBeLessThanOrEqual(after - halfSlaMs + 50);

      // Upper bound: already-breached requisitions belong to checkSlaBreaches.
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('slaDeadline >= :now'),
        expect.objectContaining({ now: expect.any(Date) }),
      );
    });

    it('returns 0 and notifies nobody when the query yields nothing', async () => {
      mockReqRepo.createQueryBuilder.mockReturnValue(makeNudgeQb([]));

      await expect(service.checkPendingApprovalNudges()).resolves.toBe(0);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockReqRepo.update).not.toHaveBeenCalled();
    });

    it('stamps but does not notify when the pending requisition has no nominated supervisor', async () => {
      const req = makeReq({
        id: 'r3',
        requestNumber: 'REQ-3',
        supervisorId: null,
        status: RequisitionStatus.PENDING_SUPERVISOR,
        submittedAt: new Date(Date.now() - halfSlaMs - 60_000),
        slaDeadline: new Date(Date.now() + 60_000),
        pendingNudgeNotifiedAt: null,
      });
      mockReqRepo.createQueryBuilder.mockReturnValue(makeNudgeQb([req]));
      mockReqRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkPendingApprovalNudges();

      expect(count).toBe(1);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockReqRepo.update).toHaveBeenCalledWith('r3', {
        pendingNudgeNotifiedAt: expect.any(Date),
      });
    });
  });

  describe('Alternate approver — enum + type foundation', () => {
    it('defines a REQUISITION_REASSIGNED audit action', () => {
      expect(AuditAction.REQUISITION_REASSIGNED).toBe('requisition_reassigned');
    });
  });
});
