import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { AssetDisposalEntity } from './entities/asset-disposal.entity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AssetsService, conditionAfter } from './assets.service';
import { AssetRepairsService } from './asset-repairs.service';
import { AssetEntity } from './entities/asset.entity';
import { AssetTransactionEntity } from './entities/asset-transaction.entity';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  AssetStatus,
  AssetClass,
  AssetType,
  AssetCondition,
  UserRole,
  AuditAction,
  NotificationAlertType,
  RepairOutcome,
} from '../../../packages/shared/src/enums';

// ── Helpers ───────────────────────────────────────────────────────────────────
const makeAsset = (overrides: Partial<AssetEntity> = {}): AssetEntity =>
  ({
    id: 'asset-uuid-1',
    itemDescription: 'Laptop Dell XPS',
    assetClass: AssetClass.PPE,
    assetType: AssetType.ICT,
    condition: AssetCondition.SERVICEABLE,
    status: AssetStatus.AVAILABLE,
    custodianId: null,
    propertyNumber: 'PROP-001',
    serialNumber: 'SN-12345',
    locationHistory: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as AssetEntity;

describe('AssetsService', () => {
  let service: AssetsService;

  const mockAssetRepo = {
    findAndCount: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
    find: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: { createQueryBuilder: jest.fn(), transaction: jest.fn() },
  };

  const mockTxRepo = {
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
  };

  const mockDisposalRepo = { findOneBy: jest.fn(), save: jest.fn() };
  const disposalManager = {
    getRepository: (entity: unknown) => {
      if (entity === AssetEntity) return mockAssetRepo;
      if (entity === AssetDisposalEntity) return mockDisposalRepo;
      return mockTxRepo;
    },
  } as unknown as EntityManager;

  const mockAuditService = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  const mockUsersService = {
    findByEmployeeId: jest.fn(),
    findByRole: jest.fn(),
    findOne: jest.fn(),
    findHolderSummaries: jest.fn(),
  };

  const mockNotifService = {
    notify: jest.fn(),
    notifyMany: jest.fn(),
  };

  // Default to the shared-constant fallback (10) so every existing test is
  // unchanged; one test overrides it to prove the value is read from config.
  const mockSystemConfig = {
    getDefaultReorderLevel: jest.fn(() => 10),
    getUsefulLifeYears: jest.fn(() => ({ PPE: 5, SEP: 3, IES: 1 })),
    getRepeatRepairLimit: jest.fn(() => 3),
  };

  // Repair-record bookkeeping has its own spec; here we only check that
  // AssetsService calls it at the right transitions.
  const mockRepairs = {
    open: jest.fn().mockResolvedValue({}),
    close: jest.fn().mockResolvedValue(null),
    openForAssets: jest.fn().mockResolvedValue(new Map()),
    repairedCountsSince: jest.fn().mockResolvedValue(new Map()),
    load: jest.fn(),
    assertCanAct: jest.fn(),
    findOneForUser: jest.fn().mockResolvedValue({ id: 'rep-1' }),
    attachLoaner: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssetsService,
        { provide: getRepositoryToken(AssetEntity), useValue: mockAssetRepo },
        {
          provide: getRepositoryToken(AssetTransactionEntity),
          useValue: mockTxRepo,
        },
        { provide: AuditService, useValue: mockAuditService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: NotificationsService, useValue: mockNotifService },
        { provide: SystemConfigService, useValue: mockSystemConfig },
        { provide: AssetRepairsService, useValue: mockRepairs },
      ],
    }).compile();

    service = module.get<AssetsService>(AssetsService);
    jest.clearAllMocks();
    mockDisposalRepo.findOneBy.mockResolvedValue(null);
    mockUsersService.findByRole.mockResolvedValue([]);
    mockAssetRepo.manager.transaction.mockImplementation(
      (callback: (manager: EntityManager) => unknown) =>
        callback(disposalManager),
    );

    // clearAllMocks() clears call history but not implementations; re-assert
    // the default so a per-test mockReturnValue override never leaks.
    mockSystemConfig.getDefaultReorderLevel.mockReturnValue(10);
  });

  describe('findMine()', () => {
    const openQb = (rows: unknown[]) => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    });

    it('returns [] without querying requisitions when nothing is assigned', async () => {
      mockAssetRepo.find.mockResolvedValue([]);
      await expect(service.findMine('emp-1')).resolves.toEqual([]);
      expect(mockAssetRepo.manager.createQueryBuilder).not.toHaveBeenCalled();
    });

    it("attaches each asset's replacement eligibility and any open replacement requisition", async () => {
      mockAssetRepo.find.mockResolvedValue([
        makeAsset({
          id: 'a-broken',
          status: AssetStatus.ISSUED,
          condition: AssetCondition.UNSERVICEABLE,
        }),
        makeAsset({
          id: 'a-fine',
          status: AssetStatus.ISSUED,
          condition: AssetCondition.SERVICEABLE,
          acquisitionDate: new Date(),
        }),
      ]);
      mockAssetRepo.manager.createQueryBuilder.mockReturnValue(
        openQb([{ assetId: 'a-broken', requestNumber: 'REQ-2026-0007' }]),
      );

      const [broken, fine] = await service.findMine('emp-1');

      expect(broken.replacement).toMatchObject({
        eligible: true,
        basis: 'condition',
        openRequestNumber: 'REQ-2026-0007',
      });
      expect(fine.replacement).toMatchObject({
        eligible: false,
        openRequestNumber: null,
      });
    });

    it('makes a young, serviceable asset replaceable once it reaches the repeat-repair limit', async () => {
      mockAssetRepo.find.mockResolvedValue([
        makeAsset({
          id: 'a-lemon',
          status: AssetStatus.ISSUED,
          condition: AssetCondition.SERVICEABLE,
          acquisitionDate: new Date(),
        }),
      ]);
      mockAssetRepo.manager.createQueryBuilder.mockReturnValue(openQb([]));
      mockRepairs.repairedCountsSince.mockResolvedValueOnce(
        new Map([['a-lemon', 3]]),
      );

      const [lemon] = await service.findMine('emp-1');

      expect(lemon.replacement).toMatchObject({
        eligible: true,
        basis: 'repeat_repair',
      });
      // 12-month look-back from now.
      const since = mockRepairs.repairedCountsSince.mock.calls[0][1] as Date;
      const months =
        (Date.now() - since.getTime()) / (30.44 * 24 * 60 * 60 * 1_000);
      expect(Math.round(months)).toBe(12);
    });
  });

  describe('issueLoaner()', () => {
    const IT_USER = { id: 'it-1', role: UserRole.IT_PERSONNEL } as never;
    const openRepair = (over: Record<string, unknown> = {}) => ({
      id: 'rep-1',
      assetId: 'a-broken',
      asset: makeAsset({
        id: 'a-broken',
        assetType: AssetType.ICT,
        itemDescription: 'Dell Latitude',
      }),
      holderId: 'emp-1',
      loaner: null,
      expectedCompletionDate: '2099-03-01',
      openedAt: new Date(),
      ...over,
    });
    const spare = makeAsset({
      id: 'a-spare',
      assetType: AssetType.ICT,
      assetClass: AssetClass.PPE,
      status: AssetStatus.AVAILABLE,
      custodianId: null,
    });

    it("issues an available unit to the holder until the repair's due date and links it", async () => {
      const repair = openRepair();
      mockRepairs.load.mockResolvedValue(repair);
      jest.spyOn(service, 'findOne').mockResolvedValue(spare);
      const lifecycle = jest
        .spyOn(service, 'updateLifecycle')
        .mockResolvedValue(spare);

      await service.issueLoaner('rep-1', { assetId: 'a-spare' }, IT_USER, 'ip');

      expect(mockRepairs.assertCanAct).toHaveBeenCalledWith(repair, IT_USER);
      expect(lifecycle).toHaveBeenCalledWith(
        'a-spare',
        expect.objectContaining({
          status: AssetStatus.ISSUED,
          custodianId: 'emp-1',
          expectedReturnDate: '2099-03-01',
        }),
        'it-1',
        UserRole.IT_PERSONNEL,
        'ip',
        [AssetType.ICT],
      );
      expect(mockRepairs.attachLoaner).toHaveBeenCalledWith(
        repair,
        spare,
        '2099-03-01',
        IT_USER,
        'ip',
      );
    });

    it('refuses when a loaner is already out for this repair', async () => {
      mockRepairs.load.mockResolvedValue(
        openRepair({
          loaner: {
            ...spare,
            status: AssetStatus.ISSUED,
            custodianId: 'emp-1',
          },
        }),
      );
      await expect(
        service.issueLoaner('rep-1', { assetId: 'a-spare' }, IT_USER, 'ip'),
      ).rejects.toThrow(/already out on loan/);
    });

    it('refuses a stock item (no holder), an unavailable unit and a past date', async () => {
      const lifecycle = jest.spyOn(service, 'updateLifecycle');

      mockRepairs.load.mockResolvedValue(openRepair({ holderId: null }));
      await expect(
        service.issueLoaner('rep-1', { assetId: 'a-spare' }, IT_USER, 'ip'),
      ).rejects.toThrow(/no holder/);

      mockRepairs.load.mockResolvedValue(openRepair());
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ ...spare, status: AssetStatus.ISSUED });
      await expect(
        service.issueLoaner('rep-1', { assetId: 'a-spare' }, IT_USER, 'ip'),
      ).rejects.toThrow(/not available/);

      jest.spyOn(service, 'findOne').mockResolvedValue(spare);
      await expect(
        service.issueLoaner(
          'rep-1',
          { assetId: 'a-spare', expectedReturnDate: '2020-01-01' },
          IT_USER,
          'ip',
        ),
      ).rejects.toThrow(/past/);

      expect(lifecycle).not.toHaveBeenCalled();
    });
  });

  describe('replacementCandidates()', () => {
    it('lists held assets that qualify, skips ones already requested, and names the holder', async () => {
      const assetQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeAsset({
            id: 'a-broken',
            custodianId: 'emp-1',
            status: AssetStatus.ISSUED,
            condition: AssetCondition.UNSERVICEABLE,
          }),
          makeAsset({
            id: 'a-requested',
            custodianId: 'emp-1',
            status: AssetStatus.ISSUED,
            condition: AssetCondition.UNSERVICEABLE,
          }),
          makeAsset({
            id: 'a-fine',
            custodianId: 'emp-1',
            status: AssetStatus.ISSUED,
            condition: AssetCondition.SERVICEABLE,
            acquisitionDate: new Date(),
          }),
        ]),
      };
      mockAssetRepo.createQueryBuilder.mockReturnValue(assetQb);
      mockAssetRepo.manager.createQueryBuilder.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([{ assetId: 'a-requested' }]),
      });
      mockUsersService.findOne.mockResolvedValue({
        id: 'emp-1',
        firstName: 'Ana',
        lastName: 'Cruz',
        employeeId: 'CICC-0042',
      });

      const result = await service.replacementCandidates([AssetType.ICT]);

      expect(assetQb.andWhere).toHaveBeenCalledWith(
        'a.assetType IN (:...scope)',
        { scope: [AssetType.ICT] },
      );
      expect(result.map((r) => r.id)).toEqual(['a-broken']);
      expect(result[0]).toMatchObject({
        holder: { name: 'Ana Cruz', employeeId: 'CICC-0042' },
        eligibility: { eligible: true, basis: 'condition' },
        repairsInWindow: 0,
      });
    });
  });

  // ── Section 12.1 — Asset registration ────────────────────────────────────
  describe('create()', () => {
    it('creates asset with REGISTERED status and logs audit entry', async () => {
      const dto = {
        itemDescription: 'Laptop',
        assetClass: AssetClass.PPE,
        assetType: AssetType.ICT,
        acquisitionCost: 50000,
        condition: AssetCondition.SERVICEABLE,
      } as any;

      const created = makeAsset({ status: AssetStatus.REGISTERED });
      mockAssetRepo.create.mockReturnValue(created);
      mockAssetRepo.save.mockResolvedValue(created);

      const result = await service.create(
        dto,
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(result.status).toBe(AssetStatus.REGISTERED);

      // Section 12.3 — audit log must be created
      expect(mockAuditService.log).toHaveBeenCalledTimes(1);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ASSET_CREATED,
          userRole: UserRole.IT_PERSONNEL,
          affectedRecordType: 'asset',
        }),
      );
    });

    // ── Fix 1 — create-time scope enforcement ─────────────────────────────
    it('throws ForbiddenException when dto.assetType is outside the caller scope', async () => {
      const dto = {
        itemDescription: 'Laptop',
        assetClass: AssetClass.PPE,
        assetType: AssetType.ICT,
        condition: AssetCondition.SERVICEABLE,
      } as any;

      await expect(
        service.create(dto, 'pc-1', UserRole.PROPERTY_CUSTODIAN, '127.0.0.1', [
          AssetType.FIXED,
          AssetType.SUPPLIES,
        ]),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
    });

    it('allows creation when dto.assetType is within the caller scope', async () => {
      const dto = {
        itemDescription: 'Office Chair',
        assetClass: AssetClass.SEP,
        assetType: AssetType.FIXED,
        acquisitionCost: 10000,
        condition: AssetCondition.SERVICEABLE,
      } as any;

      const created = makeAsset({
        assetType: AssetType.FIXED,
        status: AssetStatus.REGISTERED,
      });
      mockAssetRepo.create.mockReturnValue(created);
      mockAssetRepo.save.mockResolvedValue(created);

      await expect(
        service.create(dto, 'pc-1', UserRole.PROPERTY_CUSTODIAN, '127.0.0.1', [
          AssetType.FIXED,
          AssetType.SUPPLIES,
        ]),
      ).resolves.toMatchObject({ status: AssetStatus.REGISTERED });
    });
  });

  // ── Section 12.1 — State machine valid transitions ────────────────────────
  describe('updateLifecycle() — valid transitions', () => {
    const validPairs: [AssetStatus, AssetStatus][] = [
      [AssetStatus.REGISTERED, AssetStatus.AVAILABLE],
      [AssetStatus.AVAILABLE, AssetStatus.ISSUED],
      [AssetStatus.AVAILABLE, AssetStatus.TRANSFERRED],
      [AssetStatus.AVAILABLE, AssetStatus.UNDER_REPAIR],
      [AssetStatus.AVAILABLE, AssetStatus.FLAGGED_FOR_DISPOSAL],
      [AssetStatus.ISSUED, AssetStatus.RETURNED],
      [AssetStatus.ISSUED, AssetStatus.UNDER_REPAIR],
      [AssetStatus.RETURNED, AssetStatus.AVAILABLE],
      [AssetStatus.TRANSFERRED, AssetStatus.AVAILABLE],
      [AssetStatus.UNDER_REPAIR, AssetStatus.AVAILABLE],
    ];
    // UNDER_REPAIR → ISSUED is valid only as a hand-back to the holder —
    // covered by its own describe below.

    test.each(validPairs)('%s → %s should succeed', async (from, to) => {
      const asset = makeAsset({
        status: from,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockResolvedValue({ ...asset, status: to });
      const tx = { id: 'tx-1' };
      mockTxRepo.create.mockReturnValue(tx);
      mockTxRepo.save.mockResolvedValue(tx);

      const result = await service.updateLifecycle(
        asset.id,
        // Disposal flags require a justification (CLAUDE.md §6 Module 1).
        to === AssetStatus.FLAGGED_FOR_DISPOSAL
          ? { status: to, notes: 'Beyond economical repair' }
          : { status: to },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(result.status).toBe(to);
      // Section 12.3 — audit log generated on every transition
      expect(mockAuditService.log).toHaveBeenCalledTimes(1);
    });

    it('resolves employeeId to UUID when status is ISSUED', async () => {
      const asset = {
        id: 'asset-1',
        status: AssetStatus.AVAILABLE,
        custodianId: null,
      } as AssetEntity;
      const recipient = { id: 'user-uuid-123', employeeId: 'CICC-0042' } as any;

      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockResolvedValue({
        ...asset,
        status: AssetStatus.ISSUED,
        custodianId: 'user-uuid-123',
      });
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
      mockUsersService.findByEmployeeId.mockResolvedValue(recipient);

      await service.updateLifecycle(
        'asset-1',
        { status: AssetStatus.ISSUED, employeeId: 'CICC-0042' },
        'performer-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockUsersService.findByEmployeeId).toHaveBeenCalledWith(
        'CICC-0042',
      );
      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ custodianId: 'user-uuid-123' }),
      );
    });

    it('records expectedReturnDate on the saved asset when ISSUED with a return date', async () => {
      const asset = makeAsset({ status: AssetStatus.AVAILABLE });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});

      await service.updateLifecycle(
        asset.id,
        { status: AssetStatus.ISSUED, expectedReturnDate: '2026-12-31' },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedReturnDate: new Date('2026-12-31'),
        }),
      );
    });

    it('leaves expectedReturnDate null when ISSUED without a return date', async () => {
      const asset = makeAsset({
        status: AssetStatus.AVAILABLE,
        expectedReturnDate: new Date('2020-01-01'),
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});

      await service.updateLifecycle(
        asset.id,
        { status: AssetStatus.ISSUED },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(asset.expectedReturnDate).toBeNull();
    });

    it('re-arms overdueNotifiedAt on every fresh ISSUED, not only after RETURNED', async () => {
      // Path that never passes through RETURNED: an overdue asset (stamp set)
      // goes ISSUED → UNDER_REPAIR → AVAILABLE, then is re-issued. Without the
      // re-arm it would stay excluded from checkOverdueReturns() forever.
      const asset = makeAsset({
        status: AssetStatus.AVAILABLE,
        overdueNotifiedAt: new Date('2020-06-01'),
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});

      await service.updateLifecycle(
        asset.id,
        { status: AssetStatus.ISSUED, expectedReturnDate: '2026-12-31' },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ overdueNotifiedAt: null }),
      );
      expect(asset.overdueNotifiedAt).toBeNull();
    });

    it('throws BadRequestException when employeeId is not found', async () => {
      const asset = {
        id: 'asset-1',
        status: AssetStatus.AVAILABLE,
      } as AssetEntity;
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockUsersService.findByEmployeeId.mockResolvedValue(null);

      await expect(
        service.updateLifecycle(
          'asset-1',
          { status: AssetStatus.ISSUED, employeeId: 'CICC-XXXX' },
          'performer-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ForbiddenException before any mutation when the asset is outside the caller scope', async () => {
      const asset = makeAsset({
        id: 'asset-1',
        assetType: AssetType.ICT,
        status: AssetStatus.AVAILABLE,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.updateLifecycle(
          'asset-1',
          { status: AssetStatus.ISSUED },
          'pc-1',
          UserRole.PROPERTY_CUSTODIAN,
          '127.0.0.1',
          [AssetType.FIXED, AssetType.SUPPLIES],
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
    });
  });

  // ── Section 12.1 — State machine invalid transitions ──────────────────────
  // A transfer used to keep its destination only in the transactions table, which
  // no screen reads: the audit entry said "available → transferred" and the
  // registry kept the old location, so nobody could tell where the asset went.
  describe('updateLifecycle() — transfers and arrival', () => {
    const arm = (asset: AssetEntity) => {
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
    };
    const move = (
      id: string,
      dto: Parameters<AssetsService['updateLifecycle']>[1],
    ) =>
      service.updateLifecycle(
        id,
        dto,
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    it('puts the destination in the audit entry when an asset is transferred', async () => {
      arm(makeAsset({ status: AssetStatus.AVAILABLE }));

      await move('asset-uuid-1', {
        status: AssetStatus.TRANSFERRED,
        toLocation: 'Cyber Intelligence Unit, 4th Floor',
      });

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ASSET_TRANSFERRED,
          metadata: expect.objectContaining({
            fromStatus: AssetStatus.AVAILABLE,
            toStatus: AssetStatus.TRANSFERRED,
            toLocation: 'Cyber Intelligence Unit, 4th Floor',
          }),
        }),
      );
    });

    it('moves the registry to the new office and location when a transferred asset arrives', async () => {
      arm(
        makeAsset({
          status: AssetStatus.TRANSFERRED,
          officeOrSection: 'Systems Administration',
          officeLocation: 'IT Storeroom, 3rd Floor',
        }),
      );

      const arrived = await move('asset-uuid-1', {
        status: AssetStatus.AVAILABLE,
        officeOrSection: 'Cyber Intelligence Unit',
        officeLocation: 'Intelligence Room, 4th Floor',
      });

      expect(arrived.officeOrSection).toBe('Cyber Intelligence Unit');
      expect(arrived.officeLocation).toBe('Intelligence Room, 4th Floor');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            officeOrSection: 'Cyber Intelligence Unit',
            officeLocation: 'Intelligence Room, 4th Floor',
          }),
        }),
      );
    });

    it('keeps the old office and location when the arrival gives none', async () => {
      arm(
        makeAsset({
          status: AssetStatus.TRANSFERRED,
          officeOrSection: 'Systems Administration',
          officeLocation: 'IT Storeroom, 3rd Floor',
        }),
      );

      const arrived = await move('asset-uuid-1', {
        status: AssetStatus.AVAILABLE,
      });

      expect(arrived.officeOrSection).toBe('Systems Administration');
      expect(arrived.officeLocation).toBe('IT Storeroom, 3rd Floor');
    });

    it('ignores a new office or location on any other transition', async () => {
      arm(
        makeAsset({
          status: AssetStatus.RETURNED,
          officeOrSection: 'Systems Administration',
          officeLocation: 'IT Storeroom, 3rd Floor',
        }),
      );

      const result = await move('asset-uuid-1', {
        status: AssetStatus.AVAILABLE,
        officeOrSection: 'Somewhere else',
        officeLocation: 'Another room',
      });

      expect(result.officeOrSection).toBe('Systems Administration');
      expect(result.officeLocation).toBe('IT Storeroom, 3rd Floor');
    });
  });

  describe('updateLifecycle() — invalid transitions', () => {
    const invalidPairs: [AssetStatus, AssetStatus][] = [
      [AssetStatus.ISSUED, AssetStatus.REGISTERED], // Can't go back to registered
      [AssetStatus.DISPOSED, AssetStatus.AVAILABLE], // Terminal state
      [AssetStatus.DISPOSED, AssetStatus.ISSUED], // Terminal state
      [AssetStatus.AVAILABLE, AssetStatus.RETURNED], // Must be issued first
      [AssetStatus.AVAILABLE, 'invalid_status' as AssetStatus], // Completely unknown status
      // A flagged asset can only be disposed or restored to stock — nothing else.
      [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.ISSUED],
      [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.UNDER_REPAIR],
      [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.RETURNED],
      [AssetStatus.FLAGGED_FOR_DISPOSAL, AssetStatus.TRANSFERRED],
    ];

    test.each(invalidPairs)('%s → %s should throw 400', async (from, to) => {
      const asset = makeAsset({ status: from });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.updateLifecycle(
          asset.id,
          { status: to },
          'user-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);

      // No audit log for invalid transitions
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
  });

  // ── Reversing a disposal flag ───────────────────────────────────────────────
  // FLAGGED_FOR_DISPOSAL used to lead only to DISPOSED, so a laptop reported
  // lost that turned up, or an asset flagged by mistake, could never come back.
  describe('updateLifecycle() — restoring a flagged asset to stock', () => {
    const flagged = (over: Partial<AssetEntity> = {}) => {
      const asset = makeAsset({
        status: AssetStatus.FLAGGED_FOR_DISPOSAL,
        condition: AssetCondition.UNSERVICEABLE, // written off as lost
        custodianId: 'holder-1', // lost items stay on the holder's record
        ...over,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
      return asset;
    };
    const restore = (notes?: string) =>
      service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.AVAILABLE, notes },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    it('puts it back in stock: available, serviceable, and no longer on the old holder', async () => {
      flagged();

      const saved = await restore('Found in the field office storeroom');

      expect(saved).toMatchObject({
        status: AssetStatus.AVAILABLE,
        condition: AssetCondition.SERVICEABLE,
        custodianId: null,
      });
    });

    it('is audited like any other transition, with the justification and both statuses', async () => {
      flagged();

      await restore('Found in the field office storeroom');

      expect(mockAuditService.log).toHaveBeenCalledTimes(1);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            fromStatus: AssetStatus.FLAGGED_FOR_DISPOSAL,
            toStatus: AssetStatus.AVAILABLE,
            notes: 'Found in the field office storeroom',
          }),
        }),
        disposalManager,
      );
    });

    it.each([undefined, '', '   '])(
      'needs a written justification (got %j), as flagging does — and changes nothing without one',
      async (notes) => {
        flagged();

        await expect(restore(notes)).rejects.toThrow(BadRequestException);

        expect(mockAssetRepo.save).not.toHaveBeenCalled();
        expect(mockAuditService.log).not.toHaveBeenCalled();
      },
    );

    const complete = () =>
      service.updateLifecycle(
        'asset-uuid-1',
        {
          status: AssetStatus.DISPOSED,
          disposalDate: '2026-01-01',
          disposalMethod: 'Sale',
          disposalReference: 'DOC-1',
          disposalConfirmed: true,
          disposalCaseId: 'case-1',
        },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    it('requires a matching approved case before completing disposal', async () => {
      flagged();
      mockDisposalRepo.findOneBy.mockResolvedValueOnce({
        id: 'old-case',
        status: 'approved',
        decision: { decisionDate: '2026-01-01' },
      });
      await expect(complete()).rejects.toThrow(ConflictException);
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
    });

    it('completes the approved case and audits the asset transition together', async () => {
      flagged();
      mockDisposalRepo.findOneBy.mockResolvedValueOnce({
        id: 'case-1',
        status: 'approved',
        decision: { decisionDate: '2026-01-01' },
      });

      await expect(complete()).resolves.toMatchObject({
        status: AssetStatus.DISPOSED,
      });
      expect(mockDisposalRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'completed',
          completion: expect.objectContaining({
            reference: 'DOC-1',
            recordedById: 'it-1',
          }),
        }),
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ASSET_DISPOSED,
          metadata: expect.objectContaining({ disposalCaseId: 'case-1' }),
        }),
        disposalManager,
      );
    });

    it('withdraws the active case when a flagged asset is restored', async () => {
      flagged();
      mockDisposalRepo.findOneBy.mockResolvedValueOnce({
        id: 'case-1',
        status: 'approved',
      });
      await restore('Found in the storeroom');
      expect(mockDisposalRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'case-1',
          status: 'withdrawn',
          closedAt: expect.any(Date),
        }),
      );
    });

    it('conditionAfter: a restored asset is serviceable; a disposed one keeps its condition', () => {
      const S = AssetStatus;
      const C = AssetCondition;
      expect(
        conditionAfter(S.FLAGGED_FOR_DISPOSAL, S.AVAILABLE, C.UNSERVICEABLE),
      ).toBe(C.SERVICEABLE);
      expect(
        conditionAfter(S.FLAGGED_FOR_DISPOSAL, S.DISPOSED, C.UNSERVICEABLE),
      ).toBe(C.UNSERVICEABLE);
    });
  });

  // ── A supply line is stock, not a unit ─────────────────────────────────────
  // Supplies (IES) leave stock through requisition fulfilment, which draws the
  // quantity down. Issuing the whole line through the lifecycle would flip its
  // status to "issued" with the stock untouched, and show 120 reams as held by
  // one person.
  describe('updateLifecycle() — supply (IES) lines', () => {
    const supply = () =>
      makeAsset({ assetClass: AssetClass.IES, assetType: AssetType.SUPPLIES });

    test.each([AssetStatus.ISSUED, AssetStatus.TRANSFERRED])(
      'cannot be moved to %s as a unit',
      async (target) => {
        mockAssetRepo.findOne.mockResolvedValue(supply());

        await expect(
          service.updateLifecycle(
            'asset-uuid-1',
            { status: target, employeeId: 'CICC-0042', toLocation: 'Ops' },
            'user-1',
            UserRole.PROPERTY_CUSTODIAN,
            '127.0.0.1',
          ),
        ).rejects.toThrow(/requisition/i);

        expect(mockAssetRepo.save).not.toHaveBeenCalled();
        expect(mockAuditService.log).not.toHaveBeenCalled();
      },
    );

    it('can still be made available when it is received', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        ...supply(),
        status: AssetStatus.REGISTERED,
      });
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});

      const result = await service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.AVAILABLE },
        'user-1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(result.status).toBe(AssetStatus.AVAILABLE);
    });
  });

  // ── Business rule: asset must be available before it can be issued ─────────
  it('throws 400 if issuing a non-available asset', async () => {
    const asset = makeAsset({ status: AssetStatus.UNDER_REPAIR });
    mockAssetRepo.findOne.mockResolvedValue(asset);

    await expect(
      service.updateLifecycle(
        asset.id,
        { status: AssetStatus.ISSUED },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  // ── Repaired item goes back to its holder ──────────────────────────────────
  describe('updateLifecycle() — UNDER_REPAIR hand-back', () => {
    const arm = (over: Partial<AssetEntity> = {}) => {
      const asset = makeAsset({
        status: AssetStatus.UNDER_REPAIR,
        custodianId: 'holder-1',
        expectedReturnDate: new Date('2026-12-01'),
        ...over,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
      return asset;
    };
    const issue = (dto: Record<string, unknown> = {}) =>
      service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.ISSUED, ...dto },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

    it('re-issues to the same holder, keeps the loan date and tells them', async () => {
      arm();
      const saved = await issue();
      expect(saved).toMatchObject({
        status: AssetStatus.ISSUED,
        custodianId: 'holder-1',
        expectedReturnDate: new Date('2026-12-01'),
        condition: AssetCondition.SERVICEABLE,
      });
      // Closing the repair record is what tells the holder.
      expect(mockRepairs.close).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'asset-uuid-1' }),
        AssetStatus.ISSUED,
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
        expect.any(Object),
      );
    });

    it('accepts the holder named by employee ID', async () => {
      arm();
      mockUsersService.findByEmployeeId.mockResolvedValue({ id: 'holder-1' });
      await expect(issue({ employeeId: 'CICC-0001' })).resolves.toMatchObject({
        custodianId: 'holder-1',
      });
    });

    it('refuses to hand a repaired item to someone other than its holder', async () => {
      arm();
      mockUsersService.findByEmployeeId.mockResolvedValue({ id: 'other-1' });
      await expect(issue({ employeeId: 'CICC-0002' })).rejects.toThrow(
        /goes back to its holder/,
      );
      expect(mockAssetRepo.save).not.toHaveBeenCalled();
    });

    it('refuses to "issue" a repaired item nobody holds', async () => {
      arm({ custodianId: null });
      await expect(issue()).rejects.toThrow(/make it "available" first/);
    });

    it('clears the holder when a repaired item goes back into stock', async () => {
      arm();
      const saved = await service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.AVAILABLE },
        'it-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );
      expect(saved.custodianId).toBeNull();
      expect(saved.expectedReturnDate).toBeNull();
    });
  });

  describe('repair records and condition', () => {
    const arm = (over: Partial<AssetEntity> = {}) => {
      const asset = makeAsset({
        status: AssetStatus.ISSUED,
        custodianId: 'holder-1',
        ...over,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
      return asset;
    };

    it('opens a repair record for the holder when an asset goes under repair', async () => {
      arm();
      const saved = await service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.UNDER_REPAIR },
        'it-1',
        UserRole.IT_PERSONNEL,
        'ip',
        undefined,
        { assetRequestId: 'ar-1', problem: 'Does not charge' },
      );
      expect(saved.condition).toBe(AssetCondition.FOR_REPAIR);
      expect(mockRepairs.open).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'asset-uuid-1' }),
        'holder-1',
        'it-1',
        expect.objectContaining({
          assetRequestId: 'ar-1',
          problem: 'Does not charge',
        }),
      );
      expect(mockRepairs.close).not.toHaveBeenCalled();
    });

    it('applies a condition override (a damaged item written off)', async () => {
      arm();
      const saved = await service.updateLifecycle(
        'asset-uuid-1',
        { status: AssetStatus.FLAGGED_FOR_DISPOSAL, notes: 'Shattered' },
        'it-1',
        UserRole.IT_PERSONNEL,
        'ip',
        undefined,
        { condition: AssetCondition.UNSERVICEABLE },
      );
      expect(saved.condition).toBe(AssetCondition.UNSERVICEABLE);
    });

    it('conditionAfter: for_repair going in, serviceable when fixed, unserviceable when written off', () => {
      const S = AssetStatus;
      const C = AssetCondition;
      expect(conditionAfter(S.ISSUED, S.UNDER_REPAIR, C.SERVICEABLE)).toBe(
        C.FOR_REPAIR,
      );
      expect(conditionAfter(S.ISSUED, S.UNDER_REPAIR, C.UNSERVICEABLE)).toBe(
        C.UNSERVICEABLE,
      );
      expect(conditionAfter(S.UNDER_REPAIR, S.ISSUED, C.FOR_REPAIR)).toBe(
        C.SERVICEABLE,
      );
      expect(conditionAfter(S.UNDER_REPAIR, S.AVAILABLE, C.FOR_REPAIR)).toBe(
        C.SERVICEABLE,
      );
      expect(
        conditionAfter(S.UNDER_REPAIR, S.FLAGGED_FOR_DISPOSAL, C.FOR_REPAIR),
      ).toBe(C.UNSERVICEABLE);
      expect(conditionAfter(S.ISSUED, S.RETURNED, C.FOR_REPAIR)).toBe(
        C.FOR_REPAIR,
      );
    });
  });

  describe('completeRepair()', () => {
    const IT = { id: 'it-1', role: UserRole.IT_PERSONNEL } as never;
    const armRepair = (asset: Partial<AssetEntity> = {}) => {
      const a = makeAsset({
        status: AssetStatus.UNDER_REPAIR,
        custodianId: 'holder-1',
        condition: AssetCondition.FOR_REPAIR,
        ...asset,
      });
      mockRepairs.load.mockResolvedValue({
        id: 'rep-1',
        assetId: a.id,
        asset: a,
      });
      mockAssetRepo.findOne.mockResolvedValue(a);
      mockAssetRepo.save.mockImplementation((x: AssetEntity) =>
        Promise.resolve(x),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});
      return a;
    };

    it('repaired: hands it back to the holder and records the work', async () => {
      armRepair();
      await service.completeRepair(
        'rep-1',
        { outcome: RepairOutcome.REPAIRED, actionTaken: 'Replaced DC jack' },
        IT,
        'ip',
      );
      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: AssetStatus.ISSUED,
          custodianId: 'holder-1',
          condition: AssetCondition.SERVICEABLE,
        }),
      );
      expect(mockRepairs.close).toHaveBeenCalledWith(
        expect.anything(),
        AssetStatus.ISSUED,
        'it-1',
        UserRole.IT_PERSONNEL,
        'ip',
        expect.objectContaining({ actionTaken: 'Replaced DC jack' }),
      );
    });

    it('repaired with returnToStock: makes it available and ends the holding', async () => {
      armRepair();
      await service.completeRepair(
        'rep-1',
        {
          outcome: RepairOutcome.REPAIRED,
          actionTaken: 'Reflashed BIOS',
          returnToStock: true,
        },
        IT,
        'ip',
      );
      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: AssetStatus.AVAILABLE,
          custodianId: null,
        }),
      );
    });

    it('unrepairable: needs findings, then flags for disposal and keeps the holder', async () => {
      armRepair();
      await expect(
        service.completeRepair(
          'rep-1',
          {
            outcome: RepairOutcome.UNREPAIRABLE,
            actionTaken: 'Tried a new board',
          },
          IT,
          'ip',
        ),
      ).rejects.toThrow(/findings/);

      await service.completeRepair(
        'rep-1',
        {
          outcome: RepairOutcome.UNREPAIRABLE,
          findings: 'Motherboard burnt',
          actionTaken: 'Tried a new board',
        },
        IT,
        'ip',
      );
      expect(mockAssetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: AssetStatus.FLAGGED_FOR_DISPOSAL,
          custodianId: 'holder-1',
          condition: AssetCondition.UNSERVICEABLE,
        }),
      );
    });

    it('refuses when the asset is no longer under repair', async () => {
      armRepair({ status: AssetStatus.ISSUED });
      await expect(
        service.completeRepair(
          'rep-1',
          { outcome: RepairOutcome.REPAIRED, actionTaken: 'Replaced DC jack' },
          IT,
          'ip',
        ),
      ).rejects.toThrow(/not under repair/);
    });
  });

  // ── Business rule: a disposal flag requires documented justification ───────
  // CLAUDE.md §6 Module 1. The UI enforces this, but the API must too — a
  // direct PATCH with no notes would otherwise flag an asset with no record of
  // why, which is exactly what the COA disposal trail needs.
  test.each([undefined, '', '   '])(
    'throws 400 when flagging for disposal with notes=%p',
    async (notes) => {
      const asset = makeAsset({ status: AssetStatus.AVAILABLE });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.updateLifecycle(
          asset.id,
          { status: AssetStatus.FLAGGED_FOR_DISPOSAL, notes },
          'user-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockAssetRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    },
  );

  // ── Section 12.3 — Audit log on every state change ───────────────────────
  it('always creates exactly one audit log entry per lifecycle change', async () => {
    const asset = makeAsset({ status: AssetStatus.AVAILABLE });
    mockAssetRepo.findOne.mockResolvedValue(asset);
    mockAssetRepo.save.mockResolvedValue({
      ...asset,
      status: AssetStatus.ISSUED,
    });
    mockTxRepo.create.mockReturnValue({});
    mockTxRepo.save.mockResolvedValue({});

    await service.updateLifecycle(
      asset.id,
      { status: AssetStatus.ISSUED },
      'user-1',
      UserRole.IT_PERSONNEL,
      '127.0.0.1',
    );

    expect(mockAuditService.log).toHaveBeenCalledTimes(1);
    expect(mockAuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.ASSET_ISSUED,
        affectedRecordId: asset.id,
        affectedRecordType: 'asset',
        metadata: expect.objectContaining({
          fromStatus: AssetStatus.AVAILABLE,
          toStatus: AssetStatus.ISSUED,
        }),
      }),
    );
  });

  // ── findOne throws NotFoundException for unknown ID ───────────────────────
  it('throws NotFoundException for unknown asset ID', async () => {
    mockAssetRepo.findOne.mockResolvedValue(null);

    await expect(service.findOne('non-existent-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  // ── findOne() — scope enforcement (Fix 1) ─────────────────────────────────
  describe('findOne() — scope enforcement', () => {
    it('throws ForbiddenException when the asset type is outside the caller scope', async () => {
      const asset = makeAsset({ assetType: AssetType.ICT });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.findOne(asset.id, [AssetType.FIXED, AssetType.SUPPLIES]),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns the asset when its type is within the caller scope', async () => {
      const asset = makeAsset({ assetType: AssetType.ICT });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.findOne(asset.id, [AssetType.ICT]),
      ).resolves.toMatchObject({ id: asset.id });
    });

    it('does not restrict access when no scope is provided (Admin/Management)', async () => {
      const asset = makeAsset({ assetType: AssetType.ICT });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(service.findOne(asset.id)).resolves.toMatchObject({
        id: asset.id,
      });
    });
  });

  // ── QR code generation ────────────────────────────────────────────────────
  it('generateQr() returns qrCode and barcodeValue and logs audit', async () => {
    const asset = makeAsset();
    mockAssetRepo.findOne.mockResolvedValue(asset);
    mockAssetRepo.update.mockResolvedValue(undefined);

    const result = await service.generateQr(
      asset.id,
      'user-1',
      UserRole.IT_PERSONNEL,
      '127.0.0.1',
    );

    expect(result.qrCode).toMatch(/^AIMRS-QR-/);
    expect(result.barcodeValue).toMatch(/^AIMRS-BC-/);
    expect(result.assetId).toBe(asset.id);
    expect(mockAuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.QR_GENERATED }),
    );
  });

  it('generateQr() throws ForbiddenException when the asset is outside the caller scope', async () => {
    const asset = makeAsset({ assetType: AssetType.ICT });
    mockAssetRepo.findOne.mockResolvedValue(asset);

    await expect(
      service.generateQr(
        asset.id,
        'pc-1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
        [AssetType.FIXED, AssetType.SUPPLIES],
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(mockAssetRepo.update).not.toHaveBeenCalled();
  });

  // ── Section: update() ──────────────────────────────────────────────────────
  describe('update()', () => {
    it('updates editable fields and writes ASSET_UPDATED audit log', async () => {
      const asset = {
        id: 'asset-1',
        itemDescription: 'Old Laptop',
        brand: 'Dell',
        status: AssetStatus.AVAILABLE,
      } as AssetEntity;

      mockAssetRepo.findOne.mockResolvedValueOnce(asset).mockResolvedValueOnce({
        ...asset,
        itemDescription: 'New Laptop',
        brand: 'Lenovo',
      });
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      const dto = { itemDescription: 'New Laptop', brand: 'Lenovo' };
      const result = await service.update(
        'asset-1',
        dto,
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith('asset-1', dto);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ASSET_UPDATED,
          affectedRecordId: 'asset-1',
          userId: 'user-1',
        }),
      );
      expect(result.itemDescription).toBe('New Laptop');
    });

    // The edit form sends every field, so listing the keys it sent made each save
    // read as "changed everything" in the asset's history.
    it('audits only the fields that actually changed', async () => {
      const asset = makeAsset({
        brand: 'Dell',
        officeOrSection: 'Systems Administration',
        acquisitionDate: new Date('2025-08-12'),
        acquisitionCost: '46500.00' as unknown as number,
      });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        asset.id,
        {
          brand: 'Dell', // same
          officeOrSection: 'Cyber Intelligence Unit', // changed
          acquisitionDate: '2025-08-12T00:00:00.000Z', // same day, different format
          acquisitionCost: 46500, // same amount, number vs "46500.00"
        },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.ASSET_UPDATED,
          metadata: { updatedFields: ['officeOrSection'] },
        }),
      );
    });

    it('audits an edit that changed nothing with an empty list', async () => {
      const asset = makeAsset({ brand: 'Dell' });
      mockAssetRepo.findOne.mockResolvedValue(asset);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        asset.id,
        { brand: 'Dell' },
        'user-1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: { updatedFields: [] } }),
      );
    });

    it('throws NotFoundException when asset does not exist', async () => {
      mockAssetRepo.findOne.mockResolvedValue(null);

      await expect(
        service.update(
          'missing-id',
          { brand: 'X' },
          'user-1',
          UserRole.IT_PERSONNEL,
          '127.0.0.1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when the asset is outside the caller scope', async () => {
      const asset = makeAsset({ assetType: AssetType.ICT });
      mockAssetRepo.findOne.mockResolvedValue(asset);

      await expect(
        service.update(
          asset.id,
          { brand: 'X' },
          'pc-1',
          UserRole.PROPERTY_CUSTODIAN,
          '127.0.0.1',
          [AssetType.FIXED, AssetType.SUPPLIES],
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAssetRepo.update).not.toHaveBeenCalled();
    });
  });

  // ── findAll() — paginated list with optional filters ──────────────────────
  describe('findAll()', () => {
    const makeQb = () => ({
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    });

    it('returns paginated list with no filters applied', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      const result = await service.findAll();
      expect(qb.getManyAndCount).toHaveBeenCalled();
      expect(result).toMatchObject({ data: [], total: 0, page: 1, limit: 20 });
    });

    it('applies status filter when status param is provided', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(1, 20, undefined, 'available');
      expect(qb.andWhere).toHaveBeenCalledWith('a.status = :status', {
        status: 'available',
      });
    });

    it('applies search LIKE filter when search param is provided', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(1, 20, 'Dell');
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('LIKE'),
        expect.objectContaining({ q: '%Dell%' }),
      );
    });

    it('applies both status and search filters when both are provided', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(1, 20, 'Dell', 'issued');
      expect(qb.andWhere).toHaveBeenCalledTimes(2);
    });

    // The list has to say where a transferred asset went; its location column
    // still shows where it came from until it arrives.
    it('says where each transferred asset went, from its latest transfer', async () => {
      const qb = makeQb();
      qb.getManyAndCount.mockResolvedValue([
        [
          { id: 't-1', status: AssetStatus.TRANSFERRED, custodianId: null },
          { id: 'a-1', status: AssetStatus.AVAILABLE, custodianId: null },
        ],
        2,
      ]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findHolderSummaries.mockResolvedValue([]);
      // Newest first, as the query orders them.
      mockTxRepo.find.mockResolvedValue([
        { assetId: 't-1', toLocation: 'Cyber Intelligence Unit' },
        { assetId: 't-1', toLocation: 'Records Section (earlier move)' },
      ]);

      const result = await service.findAll();

      expect(result.data.map((a) => a.transferredTo)).toEqual([
        'Cyber Intelligence Unit',
        null,
      ]);
      const asked = mockTxRepo.find.mock.calls[0][0] as {
        where: { assetId: { _value: string[] } };
      };
      expect(asked.where.assetId._value).toEqual(['t-1']);
    });

    it('does not look up transfers when nothing in the list is transferred', async () => {
      const qb = makeQb();
      qb.getManyAndCount.mockResolvedValue([
        [{ id: 'a-1', status: AssetStatus.AVAILABLE, custodianId: null }],
        1,
      ]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findHolderSummaries.mockResolvedValue([]);

      const result = await service.findAll();

      expect(mockTxRepo.find).not.toHaveBeenCalled();
      expect(result.data[0].transferredTo).toBeNull();
    });

    // Custody & Issuance has to show WHO holds each asset. The list used to carry
    // only the holder's UUID, so the page could not say.
    it('attaches who holds each issued asset, and null for the rest', async () => {
      const qb = makeQb();
      qb.getManyAndCount.mockResolvedValue([
        [
          { id: 'a-1', custodianId: 'u-1' },
          { id: 'a-2', custodianId: null },
          { id: 'a-3', custodianId: 'u-1' },
        ],
        3,
      ]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findHolderSummaries.mockResolvedValue([
        { id: 'u-1', name: 'Juan dela Cruz', employeeId: 'CICC-EMP-001' },
      ]);

      const result = await service.findAll();

      // Only the holders' ids are asked for (the lookup de-duplicates itself).
      const asked = mockUsersService.findHolderSummaries.mock
        .calls[0][0] as string[];
      expect(new Set(asked)).toEqual(new Set(['u-1']));
      expect(result.data.map((a) => a.custodian)).toEqual([
        { id: 'u-1', name: 'Juan dela Cruz', employeeId: 'CICC-EMP-001' },
        null,
        { id: 'u-1', name: 'Juan dela Cruz', employeeId: 'CICC-EMP-001' },
      ]);
    });

    it('does not look anyone up when no listed asset is held', async () => {
      const qb = makeQb();
      qb.getManyAndCount.mockResolvedValue([
        [{ id: 'a-1', custodianId: null }],
        1,
      ]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findHolderSummaries.mockClear();

      const result = await service.findAll();

      expect(mockUsersService.findHolderSummaries).not.toHaveBeenCalled();
      expect(result.data[0].custodian).toBeNull();
    });

    it('applies assetType scope filter when assetTypeScope is provided', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(1, 20, undefined, undefined, [
        AssetType.FIXED,
        AssetType.SUPPLIES,
      ]);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'a.assetType IN (:...assetTypeScope)',
        {
          assetTypeScope: [AssetType.FIXED, AssetType.SUPPLIES],
        },
      );
    });

    it('does not add an assetType filter when assetTypeScope is undefined', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll();
      expect(qb.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('assetType IN'),
        expect.anything(),
      );
    });

    it('narrows to the requested type when it is within the authorized scope', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(
        1,
        20,
        undefined,
        undefined,
        [AssetType.FIXED, AssetType.SUPPLIES],
        AssetType.FIXED,
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'a.assetType IN (:...assetTypeScope)',
        { assetTypeScope: [AssetType.FIXED] },
      );
    });

    it('rejects a requested type outside the authorized scope', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await expect(
        service.findAll(
          1,
          20,
          undefined,
          undefined,
          [AssetType.FIXED, AssetType.SUPPLIES],
          AssetType.ICT,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects a requested type that is not a real AssetType value', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await expect(
        service.findAll(1, 20, undefined, undefined, undefined, 'not-a-type'),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows an unscoped role (e.g. System Admin) to request any single real type', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(
        1,
        20,
        undefined,
        undefined,
        undefined,
        AssetType.SUPPLIES,
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'a.assetType IN (:...assetTypeScope)',
        { assetTypeScope: [AssetType.SUPPLIES] },
      );
    });

    it('applies an asset class filter for the registry category selector', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(
        1,
        20,
        undefined,
        undefined,
        undefined,
        undefined,
        AssetClass.PPE,
      );
      expect(qb.andWhere).toHaveBeenCalledWith('a.assetClass = :assetClass', {
        assetClass: AssetClass.PPE,
      });
    });

    it('rejects an invalid asset class filter', async () => {
      const qb = makeQb();
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      await expect(
        service.findAll(
          1,
          20,
          undefined,
          undefined,
          undefined,
          undefined,
          'not-a-class',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── findCatalogue() — available-only list ─────────────────────────────────
  // ── Requisition item picker — grouped, requestable inventory ──────────────
  describe('findCatalogueItems()', () => {
    // Chainable QueryBuilder stub: every builder method returns the stub so
    // the service's call chain runs; the terminal getRawMany yields `rows`.
    const makeQb = (rows: unknown[]) => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of [
        'select',
        'addSelect',
        'where',
        'andWhere',
        'groupBy',
        'addGroupBy',
        'orderBy',
        'limit',
      ]) {
        qb[m] = jest.fn(() => qb);
      }
      qb.getRawMany = jest.fn().mockResolvedValue(rows);
      return qb;
    };

    it('counts units for PPE/SEP and sums quantity on hand for IES supplies', async () => {
      mockAssetRepo.createQueryBuilder.mockReturnValue(
        makeQb([
          {
            itemDescription: 'Dell Latitude 5420',
            brand: 'Dell',
            itemCode: 'ICT-LT-01',
            assetType: 'ICT',
            assetClass: 'SEP',
            units: '3',
            quantity: '3',
            conditions: 'serviceable',
            locations: 'IT Storage',
          },
          // Real locations contain commas ("CICC Main Building, 3rd Floor"), so the
          // aggregate is joined with an ASCII unit separator, not ", ".
          {
            itemDescription: 'Bond Paper A4',
            brand: null,
            itemCode: null,
            assetType: 'Supplies',
            assetClass: 'IES',
            units: '2',
            quantity: '450',
            conditions: 'serviceable',
            locations: 'CICC Main Building, 3rd Floor\u001fAnnex',
          },
        ]),
      );

      const items = await service.findCatalogueItems({});

      expect(items[0]).toMatchObject({
        itemDescription: 'Dell Latitude 5420',
        assetType: 'ICT',
        assetClass: 'SEP',
        available: 3,
        isSupply: false,
        locations: ['IT Storage'],
      });
      expect(items[1]).toMatchObject({
        itemDescription: 'Bond Paper A4',
        available: 450,
        isSupply: true,
        locations: ['CICC Main Building, 3rd Floor', 'Annex'],
      });
    });

    // Data minimisation (CLAUDE.md §8.4): requesters see what is available,
    // not per-unit identifiers or acquisition cost.
    it('never exposes cost, serial number, or property number', async () => {
      const qb = makeQb([]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findCatalogueItems({});

      const selected = [...qb.select.mock.calls, ...qb.addSelect.mock.calls]
        .map((c: unknown[]) => String(c[0]))
        .join(' ');
      expect(selected).not.toMatch(
        /acquisitionCost|serialNumber|propertyNumber/,
      );
    });

    it('only offers available stock (IES lines need quantity > 0)', async () => {
      const qb = makeQb([]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findCatalogueItems({});

      expect(qb.where).toHaveBeenCalledWith('a.status = :status', {
        status: AssetStatus.AVAILABLE,
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('a.quantity > 0'),
        expect.objectContaining({ ies: AssetClass.IES }),
      );
    });

    it('applies type, class and search filters server-side', async () => {
      const qb = makeQb([]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findCatalogueItems({
        assetType: 'Supplies',
        assetClass: 'IES',
        search: 'paper',
      });

      expect(qb.andWhere).toHaveBeenCalledWith('a.assetType = :assetType', {
        assetType: 'Supplies',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('a.assetClass = :assetClass', {
        assetClass: 'IES',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('LIKE'),
        { q: '%paper%' },
      );
    });

    it('rejects an unknown assetType or assetClass filter with 400', async () => {
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeQb([]));
      await expect(
        service.findCatalogueItems({ assetType: 'Weapons' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.findCatalogueItems({ assetClass: 'XYZ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('caps the result size at 100', async () => {
      const qb = makeQb([]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findCatalogueItems({ limit: 5000 });

      expect(qb.limit).toHaveBeenCalledWith(100);
    });
  });

  describe('isInCatalogue()', () => {
    const makeCountQb = (count: number) => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['where', 'andWhere']) qb[m] = jest.fn(() => qb);
      qb.getCount = jest.fn().mockResolvedValue(count);
      return qb;
    };

    it('is true when an available asset matches description, type and class', async () => {
      const qb = makeCountQb(2);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.isInCatalogue(
          '  Dell Latitude 5420 ',
          AssetType.ICT,
          AssetClass.SEP,
        ),
      ).resolves.toBe(true);
      // Case/whitespace-insensitive match on the description
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('LOWER'),
        expect.objectContaining({ desc: 'dell latitude 5420' }),
      );
    });

    it('is false when nothing available matches', async () => {
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeCountQb(0));
      await expect(
        service.isInCatalogue('Quantum laptop', AssetType.ICT, AssetClass.SEP),
      ).resolves.toBe(false);
    });
  });

  describe('findCatalogue()', () => {
    it('returns only available assets with pagination', async () => {
      mockAssetRepo.findAndCount.mockResolvedValue([[], 0]);
      const result = await service.findCatalogue();
      expect(mockAssetRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: AssetStatus.AVAILABLE } }),
      );
      expect(result).toMatchObject({ data: [], total: 0, page: 1, limit: 20 });
    });
  });

  // ── getStats() — inventory dashboard KPI counts ───────────────────────────
  describe('getStats()', () => {
    const makeStatsQb = (rawRows: Record<string, string>[]) => ({
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rawRows),
    });

    it('returns counts broken down by status, class, and type', async () => {
      mockAssetRepo.createQueryBuilder
        .mockReturnValueOnce(
          makeStatsQb([{ status: AssetStatus.AVAILABLE, count: '10' }]),
        )
        .mockReturnValueOnce(makeStatsQb([{ assetClass: 'PPE', count: '7' }]))
        .mockReturnValueOnce(
          makeStatsQb([{ assetType: 'ICT', count: '10', inventoryCount: '8' }]),
        );

      const result = await service.getStats();
      expect(result.total).toBe(10);
      expect(result.available).toBe(10);
      expect(result.issued).toBe(0); // ?? 0 fallback for missing keys
      expect(result.byClass).toEqual({ PPE: 7 });
      expect(result.byType).toEqual({ ICT: 10 });
      expect(result.inventoryByType).toEqual({ ICT: 8 });
    });

    it('returns all zeros and empty maps when no assets exist', async () => {
      mockAssetRepo.createQueryBuilder
        .mockReturnValueOnce(makeStatsQb([]))
        .mockReturnValueOnce(makeStatsQb([]))
        .mockReturnValueOnce(makeStatsQb([]));

      const result = await service.getStats();
      expect(result.total).toBe(0);
      expect(result.available).toBe(0);
      expect(result.byClass).toEqual({});
    });

    it('applies the assetType scope filter to all three grouped queries when provided', async () => {
      const statusQb = makeStatsQb([
        { status: AssetStatus.AVAILABLE, count: '3' },
      ]);
      const classQb = makeStatsQb([{ assetClass: 'SEP', count: '3' }]);
      const typeQb = makeStatsQb([
        { assetType: 'Fixed', count: '3', inventoryCount: '3' },
      ]);
      mockAssetRepo.createQueryBuilder
        .mockReturnValueOnce(statusQb)
        .mockReturnValueOnce(classQb)
        .mockReturnValueOnce(typeQb);

      const result = await service.getStats([
        AssetType.FIXED,
        AssetType.SUPPLIES,
      ]);

      const expectedCall = [
        'a.assetType IN (:...assetTypeScope)',
        { assetTypeScope: [AssetType.FIXED, AssetType.SUPPLIES] },
      ] as const;
      expect(statusQb.andWhere).toHaveBeenCalledWith(...expectedCall);
      expect(classQb.andWhere).toHaveBeenCalledWith(...expectedCall);
      expect(typeQb.andWhere).toHaveBeenCalledWith(...expectedCall);
      expect(result.total).toBe(3);
      expect(result.byType).toEqual({ Fixed: 3 });
    });
  });

  // ── updateLifecycle() — RETURNED re-arms the overdue-return watcher ────────
  describe('updateLifecycle() — RETURNED clears overdue tracking', () => {
    it('clears expectedReturnDate and overdueNotifiedAt on return', async () => {
      const asset = {
        id: 'a1',
        assetType: AssetType.ICT,
        status: AssetStatus.ISSUED,
        custodianId: 'h1',
        expectedReturnDate: new Date('2020-01-01'),
        overdueNotifiedAt: new Date(),
      } as AssetEntity;
      jest.spyOn(service, 'findOne').mockResolvedValue(asset);
      mockAssetRepo.save.mockImplementation((a: AssetEntity) =>
        Promise.resolve(a),
      );
      mockTxRepo.create.mockReturnValue({});
      mockTxRepo.save.mockResolvedValue({});

      await service.updateLifecycle(
        'a1',
        { status: AssetStatus.RETURNED },
        'u1',
        UserRole.IT_PERSONNEL,
        '127.0.0.1',
      );

      expect(asset.expectedReturnDate).toBeNull();
      expect(asset.overdueNotifiedAt).toBeNull();
      expect(asset.custodianId).toBeNull();
    });
  });

  // ── checkOverdueReturns() — overdue-return watcher ────────────────────────
  describe('checkOverdueReturns()', () => {
    // Inspectable QueryBuilder mock — chain calls are real jest.fn()s so a test
    // can assert the dedup filter clause was actually applied. Relying only on
    // getMany → [] would let a dropped `overdueNotifiedAt IS NULL` clause pass
    // unnoticed (Task 3/4 query-filter-coverage lesson).
    const makeOverdueQb = (rows: AssetEntity[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    });

    it('notifies the current holder + the owning custodian role, once each, then stamps', async () => {
      const overdue = {
        id: 'a1',
        itemDescription: 'Projector',
        propertyNumber: 'PROP-9',
        assetType: AssetType.ICT,
        status: AssetStatus.ISSUED,
        custodianId: 'holder1',
        expectedReturnDate: new Date('2020-01-01'),
        overdueNotifiedAt: null,
      } as AssetEntity;
      const qb = makeOverdueQb([overdue]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findByRole.mockResolvedValue([{ id: 'itp1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkOverdueReturns();

      expect(count).toBe(1);

      // ICT assets route to IT Personnel as the owning custodian role.
      expect(mockUsersService.findByRole).toHaveBeenCalledWith(
        UserRole.IT_PERSONNEL,
      );

      // Dedup query-filter must be present — without this clause the watcher
      // would re-notify an already-stamped asset on every sweep.
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('overdueNotifiedAt IS NULL'),
      );

      const recipients = mockNotifService.notify.mock.calls
        .map((c) => c[0] as string)
        .sort();
      expect(recipients).toEqual(['holder1', 'itp1']);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        expect.any(String),
        NotificationAlertType.OVERDUE_RETURN,
        expect.any(String),
        expect.any(String),
        'a1',
        'asset',
      );
      expect(mockAssetRepo.update).toHaveBeenCalledWith('a1', {
        overdueNotifiedAt: expect.any(Date),
      });
    });

    it('routes Fixed/Supplies assets to property_custodian', async () => {
      const overdue = {
        id: 'a2',
        itemDescription: 'Office Chair',
        assetType: AssetType.FIXED,
        status: AssetStatus.ISSUED,
        custodianId: 'h2',
        expectedReturnDate: new Date('2020-01-01'),
        overdueNotifiedAt: null,
      } as AssetEntity;
      mockAssetRepo.createQueryBuilder.mockReturnValue(
        makeOverdueQb([overdue]),
      );
      mockUsersService.findByRole.mockResolvedValue([{ id: 'pc1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkOverdueReturns();

      expect(mockUsersService.findByRole).toHaveBeenCalledWith(
        UserRole.PROPERTY_CUSTODIAN,
      );
      expect(mockUsersService.findByRole).not.toHaveBeenCalledWith(
        UserRole.IT_PERSONNEL,
      );
      const recipients = mockNotifService.notify.mock.calls
        .map((c) => c[0] as string)
        .sort();
      expect(recipients).toEqual(['h2', 'pc1']);
    });

    it('dedups a user who is both the holder and in the owning custodian role', async () => {
      const overdue = {
        id: 'a3',
        itemDescription: 'Laptop',
        assetType: AssetType.ICT,
        status: AssetStatus.ISSUED,
        custodianId: 'itp1',
        expectedReturnDate: new Date('2020-01-01'),
        overdueNotifiedAt: null,
      } as AssetEntity;
      mockAssetRepo.createQueryBuilder.mockReturnValue(
        makeOverdueQb([overdue]),
      );
      mockUsersService.findByRole.mockResolvedValue([{ id: 'itp1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.checkOverdueReturns();

      expect(mockNotifService.notify).toHaveBeenCalledTimes(1);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'itp1',
        NotificationAlertType.OVERDUE_RETURN,
        expect.any(String),
        expect.any(String),
        'a3',
        'asset',
      );
    });

    it('null-guards a missing custodian — notifies only the custodian role', async () => {
      const overdue = {
        id: 'a4',
        itemDescription: 'Monitor',
        assetType: AssetType.ICT,
        status: AssetStatus.ISSUED,
        custodianId: null,
        expectedReturnDate: new Date('2020-01-01'),
        overdueNotifiedAt: null,
      } as AssetEntity;
      mockAssetRepo.createQueryBuilder.mockReturnValue(
        makeOverdueQb([overdue]),
      );
      mockUsersService.findByRole.mockResolvedValue([{ id: 'itp1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkOverdueReturns();

      expect(count).toBe(1);
      const recipients = mockNotifService.notify.mock.calls.map(
        (c) => c[0] as string,
      );
      expect(recipients).toEqual(['itp1']);
    });

    it('returns 0 and notifies nobody when nothing is overdue', async () => {
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeOverdueQb([]));

      await expect(service.checkOverdueReturns()).resolves.toBe(0);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockAssetRepo.update).not.toHaveBeenCalled();
    });
  });

  // ── checkLowStock() — low-stock watcher + shared alert helper ─────────────
  describe('checkLowStock()', () => {
    // Inspectable QueryBuilder — same pattern as makeOverdueQb above. A test
    // that only stubs getMany → [] would let a dropped
    // `lowStockNotifiedAt IS NULL` clause pass unnoticed, so the row-returned
    // path asserts the dedup predicate was actually applied.
    const makeLowStockQb = (rows: AssetEntity[]) => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    });

    it('notifies property_custodian + system_admin once for an IES asset at/below its reorder level, then stamps', async () => {
      const low = {
        id: 's1',
        itemDescription: 'Toner',
        assetClass: AssetClass.IES,
        quantity: 3,
        reorderLevel: 5,
        lowStockNotifiedAt: null,
      } as AssetEntity;
      const qb = makeLowStockQb([low]);
      mockAssetRepo.createQueryBuilder.mockReturnValue(qb);
      mockUsersService.findByRole.mockImplementation((r: UserRole) =>
        Promise.resolve(
          r === UserRole.PROPERTY_CUSTODIAN
            ? [{ id: 'pc1' }]
            : r === UserRole.SYSTEM_ADMIN
              ? [{ id: 'ad1' }]
              : [],
        ),
      );
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkLowStock();

      expect(count).toBe(1);

      // Dedup query-filter must be present — mutation check: deleting the
      // `.andWhere('a.lowStockNotifiedAt IS NULL')` clause fails here.
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('lowStockNotifiedAt IS NULL'),
      );

      const recipients = mockNotifService.notify.mock.calls
        .map((c) => c[0] as string)
        .sort();
      expect(recipients).toEqual(['ad1', 'pc1']);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        expect.any(String),
        NotificationAlertType.LOW_STOCK,
        'Low Stock',
        expect.stringContaining('Toner'),
        's1',
        'asset',
      );
      expect(mockAssetRepo.update).toHaveBeenCalledWith('s1', {
        lowStockNotifiedAt: expect.any(Date),
      });
    });

    it('falls back to DEFAULT_REORDER_LEVEL in the message and dedups a dual-role recipient', async () => {
      const low = {
        id: 's5',
        itemDescription: 'A4 Paper',
        assetClass: AssetClass.IES,
        quantity: 1,
        reorderLevel: null,
        lowStockNotifiedAt: null,
      } as AssetEntity;
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeLowStockQb([low]));
      // Same user id returned for both roles → Set-dedup to a single notify.
      mockUsersService.findByRole.mockResolvedValue([{ id: 'dual1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      const count = await service.checkLowStock();

      expect(count).toBe(1);
      expect(mockNotifService.notify).toHaveBeenCalledTimes(1);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        'dual1',
        NotificationAlertType.LOW_STOCK,
        'Low Stock',
        expect.stringContaining('reorder level 10'),
        's5',
        'asset',
      );
    });

    it('returns 0 and notifies nobody when the query yields no rows (already-stamped assets are filtered out)', async () => {
      mockAssetRepo.createQueryBuilder.mockReturnValue(makeLowStockQb([]));

      await expect(service.checkLowStock()).resolves.toBe(0);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockAssetRepo.update).not.toHaveBeenCalled();
    });
  });

  // ── notifyLowStockIfBelowThreshold() — single-asset entry point ──────────
  describe('notifyLowStockIfBelowThreshold()', () => {
    it('returns false and alerts nobody when the asset is not found', async () => {
      mockAssetRepo.findOne.mockResolvedValue(null);

      await expect(
        service.notifyLowStockIfBelowThreshold('missing'),
      ).resolves.toBe(false);
      expect(mockNotifService.notify).not.toHaveBeenCalled();
    });

    it('returns false for a non-IES asset even when its quantity is low', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        id: 'p1',
        assetClass: AssetClass.PPE,
        quantity: 0,
        reorderLevel: 5,
        lowStockNotifiedAt: null,
      });

      await expect(service.notifyLowStockIfBelowThreshold('p1')).resolves.toBe(
        false,
      );
      expect(mockNotifService.notify).not.toHaveBeenCalled();
    });

    it('returns false when the asset was already stamped', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        id: 's2',
        assetClass: AssetClass.IES,
        quantity: 1,
        reorderLevel: 5,
        lowStockNotifiedAt: new Date('2026-01-01'),
      });

      await expect(service.notifyLowStockIfBelowThreshold('s2')).resolves.toBe(
        false,
      );
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockAssetRepo.update).not.toHaveBeenCalled();
    });

    it('returns false when quantity is still above the threshold', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        id: 's3',
        assetClass: AssetClass.IES,
        quantity: 50,
        reorderLevel: 5,
        lowStockNotifiedAt: null,
      });

      await expect(service.notifyLowStockIfBelowThreshold('s3')).resolves.toBe(
        false,
      );
      expect(mockNotifService.notify).not.toHaveBeenCalled();
    });

    it('takes the no-per-item-reorder-level fallback from SystemConfig, not the hardcoded constant', async () => {
      // reorderLevel is null, so the threshold is the system default. Config
      // now says 3; quantity 5 > 3 → NOT low. If the service still read the
      // hardcoded DEFAULT_REORDER_LEVEL (10), 5 <= 10 → it would alert.
      mockSystemConfig.getDefaultReorderLevel.mockReturnValue(3);
      mockAssetRepo.findOne.mockResolvedValue({
        id: 's7',
        assetClass: AssetClass.IES,
        quantity: 5,
        reorderLevel: null,
        lowStockNotifiedAt: null,
      });
      // Stub the alert fan-out so a wrong "still low" verdict yields a clean
      // `true` (alert sent) instead of an incidental crash.
      mockUsersService.findByRole.mockResolvedValue([{ id: 'pc1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await expect(service.notifyLowStockIfBelowThreshold('s7')).resolves.toBe(
        false,
      );
      expect(mockSystemConfig.getDefaultReorderLevel).toHaveBeenCalled();
      expect(mockNotifService.notify).not.toHaveBeenCalled();
      expect(mockAssetRepo.update).not.toHaveBeenCalled();
    });

    it('returns true, fans the alert out to custodians + admins, and stamps when below threshold', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        id: 's4',
        itemDescription: 'Ballpen',
        assetClass: AssetClass.IES,
        quantity: 2,
        reorderLevel: 5,
        lowStockNotifiedAt: null,
      });
      mockUsersService.findByRole.mockImplementation((r: UserRole) =>
        Promise.resolve(
          r === UserRole.PROPERTY_CUSTODIAN
            ? [{ id: 'pc1' }]
            : r === UserRole.SYSTEM_ADMIN
              ? [{ id: 'ad1' }]
              : [],
        ),
      );
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await expect(service.notifyLowStockIfBelowThreshold('s4')).resolves.toBe(
        true,
      );

      const recipients = mockNotifService.notify.mock.calls
        .map((c) => c[0] as string)
        .sort();
      expect(recipients).toEqual(['ad1', 'pc1']);
      expect(mockNotifService.notify).toHaveBeenCalledWith(
        expect.any(String),
        NotificationAlertType.LOW_STOCK,
        'Low Stock',
        expect.stringContaining('Ballpen'),
        's4',
        'asset',
      );
      expect(mockAssetRepo.update).toHaveBeenCalledWith('s4', {
        lowStockNotifiedAt: expect.any(Date),
      });
    });

    it('fires at exactly the threshold (quantity === reorderLevel)', async () => {
      mockAssetRepo.findOne.mockResolvedValue({
        id: 's6',
        itemDescription: 'Folder',
        assetClass: AssetClass.IES,
        quantity: 5,
        reorderLevel: 5,
        lowStockNotifiedAt: null,
      });
      mockUsersService.findByRole.mockResolvedValue([{ id: 'pc1' }]);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await expect(service.notifyLowStockIfBelowThreshold('s6')).resolves.toBe(
        true,
      );
      expect(mockNotifService.notify).toHaveBeenCalledTimes(1);
    });
  });

  // ── update() — low-stock dedup-stamp re-arm on PATCH restock ─────────────
  describe('update() — low-stock re-arm', () => {
    it('clears lowStockNotifiedAt when a PATCH raises quantity above the reorder level', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 20,
        reorderLevel: 5,
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { quantity: 20 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ quantity: 20, lowStockNotifiedAt: null }),
      );
    });

    it('clears lowStockNotifiedAt on a reorderLevel-only PATCH that drops the threshold below the current quantity', async () => {
      // qty 5 / reorder 10 → currently low and stamped. Lowering reorder to 3
      // (no quantity in the PATCH) makes 5 > 3 → the line is no longer low, so
      // the stamp MUST be re-armed. The old `patch.quantity !== undefined`
      // gate skipped this path and left the row stuck out of checkLowStock().
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 5,
        reorderLevel: 10,
        lowStockNotifiedAt: new Date(),
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { reorderLevel: 3 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ reorderLevel: 3, lowStockNotifiedAt: null }),
      );
    });

    it('does NOT re-arm on a reorderLevel-only PATCH that stays at/above the current quantity', async () => {
      // qty 5 / reorder 10 → still low after raising reorder to 12 (5 <= 12),
      // so the stamp stays put.
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 5,
        reorderLevel: 10,
        lowStockNotifiedAt: new Date(),
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { reorderLevel: 12 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith('s1', {
        reorderLevel: 12,
      });
      expect(mockAssetRepo.update).not.toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ lowStockNotifiedAt: null }),
      );
    });

    it('judges a raised-both PATCH against the new threshold (stamp stays — quantity still below it)', async () => {
      // Stored threshold is 5; the PATCH raises it to 10 while setting
      // quantity 8. 8 clears the OLD threshold but not the NEW one, so the
      // dedup stamp must NOT be re-armed — the combined patch is judged
      // against patch.reorderLevel, not existing.reorderLevel.
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 8,
        reorderLevel: 5,
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { quantity: 8, reorderLevel: 10 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith('s1', {
        quantity: 8,
        reorderLevel: 10,
      });
      expect(mockAssetRepo.update).not.toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ lowStockNotifiedAt: null }),
      );
    });

    it('clears the stamp on a raised-both PATCH when quantity clears the NEW threshold', async () => {
      // Stored threshold is 5; the PATCH raises it to 10 and sets quantity 15.
      // 15 > the NEW threshold 10, so the stamp IS re-armed — proves the check
      // uses patch.reorderLevel, not just existing.reorderLevel (existing.5
      // alone would also clear it, so the discriminating value is that 15 also
      // exceeds the raised 10).
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 15,
        reorderLevel: 5,
        lowStockNotifiedAt: new Date(),
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { quantity: 15, reorderLevel: 10 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({
          quantity: 15,
          reorderLevel: 10,
          lowStockNotifiedAt: null,
        }),
      );
    });

    it('does NOT clear lowStockNotifiedAt when quantity stays at/below the reorder level', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 5,
        reorderLevel: 5,
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { quantity: 5 },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith('s1', { quantity: 5 });
      expect(mockAssetRepo.update).not.toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ lowStockNotifiedAt: null }),
      );
    });

    it('leaves the persisted patch equal to the DTO when the PATCH does not touch quantity', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 's1',
        assetClass: AssetClass.IES,
        quantity: 2,
        reorderLevel: 5,
      } as AssetEntity);
      mockAssetRepo.update.mockResolvedValue({ affected: 1 });

      await service.update(
        's1',
        { brand: 'Acme' },
        'u1',
        UserRole.PROPERTY_CUSTODIAN,
        '127.0.0.1',
      );

      expect(mockAssetRepo.update).toHaveBeenCalledWith('s1', {
        brand: 'Acme',
      });
    });
  });
});
