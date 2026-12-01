import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { createTestApp } from './create-test-app';
import { UserEntity } from '../src/users/entities/user.entity';
import { AssetEntity } from '../src/assets/entities/asset.entity';
import { GeneratedFormEntity } from '../src/reports/entities/generated-form.entity';
import {
  UserRole,
  AssetClass,
  AssetType,
  AssetStatus,
  AssetCondition,
} from '../../packages/shared/src/enums';
import { BCRYPT_ROUNDS } from '../../packages/shared/src/constants';

// Full requisition lifecycle: submit -> approve -> fulfill -> issue.
// Per CLAUDE.md §12 ("Requisition workflow end-to-end (submit -> approve ->
// fulfill -> update asset)") — previously uncovered by any test in this repo.
describe('Requisition workflow (e2e)', () => {
  let app: INestApplication<App>;
  let userRepo: Repository<UserEntity>;
  let assetRepo: Repository<AssetEntity>;
  let formRepo: Repository<GeneratedFormEntity>;
  let jwtService: JwtService;

  let employeeId: string;
  let supervisorId: string;
  let assetId: string;

  const password = 'E2eTest@Password123!';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = await createTestApp(moduleFixture);

    userRepo = moduleFixture.get(getRepositoryToken(UserEntity));
    assetRepo = moduleFixture.get(getRepositoryToken(AssetEntity));
    formRepo = moduleFixture.get(getRepositoryToken(GeneratedFormEntity));
    jwtService = moduleFixture.get(JwtService);

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const employee = await userRepo.save(
      userRepo.create({
        employeeId: 'E2E-EMP-001',
        firstName: 'Test',
        lastName: 'Employee',
        email: 'e2e.employee@cicc.gov.ph',
        passwordHash,
        role: UserRole.EMPLOYEE,
        division: 'Test Division',
        officeOrSection: 'Test Section',
      }),
    );
    employeeId = employee.id;

    const supervisor = await userRepo.save(
      userRepo.create({
        employeeId: 'E2E-SUP-001',
        firstName: 'Test',
        lastName: 'Supervisor',
        email: 'e2e.supervisor@cicc.gov.ph',
        passwordHash,
        role: UserRole.SUPERVISOR,
        division: 'Test Division',
        officeOrSection: 'Test Section',
      }),
    );
    supervisorId = supervisor.id;

    await userRepo.save(
      userRepo.create({
        employeeId: 'E2E-IT-001',
        firstName: 'Test',
        lastName: 'ITPersonnel',
        email: 'e2e.itpersonnel@cicc.gov.ph',
        passwordHash,
        role: UserRole.IT_PERSONNEL,
        division: 'IT Division',
        officeOrSection: 'IT Operations',
      }),
    );

    const asset = await assetRepo.save(
      assetRepo.create({
        itemDescription: 'E2E Test Laptop',
        assetClass: AssetClass.PPE,
        acquisitionCost: 50000,
        assetType: AssetType.ICT,
        condition: AssetCondition.SERVICEABLE,
        status: AssetStatus.AVAILABLE,
        propertyNumber: 'E2E-PROP-001',
        serialNumber: 'E2E-SN-001',
      }),
    );
    assetId = asset.id;
  });

  afterAll(async () => {
    await app.close();
  });

  const loginAs = async (emailOrEmployeeId: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ emailOrEmployeeId, password })
      .expect(200);
    return res.body.data.accessToken as string;
  };

  it('walks a requisition through submit -> approve -> fulfill -> asset issuance', async () => {
    // 1. Employee submits a requisition, nominating the test supervisor
    const employeeToken = await loginAs('e2e.employee@cicc.gov.ph');

    // supervisorId is intentionally NOT sent — it's resolved server-side from
    // the requester's own division/officeOrSection (both employee and
    // supervisor fixtures share "Test Division" / "Test Section" above), not
    // requester-nominated. CreateRequisitionDto no longer accepts the field
    // at all (forbidNonWhitelisted would reject it if sent).
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/requisitions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        requisitionType: 'new',
        justification: 'E2E test requisition',
        requiredDate: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        items: [
          {
            assetType: AssetType.ICT,
            assetClass: AssetClass.PPE,
            itemDescription: 'Laptop for fieldwork',
            quantity: 1,
          },
        ],
      })
      .expect(201);

    const requisitionId: string = createRes.body.data.id;
    expect(createRes.body.data.status).toBe('pending_supervisor');
    expect(createRes.body.data.supervisorId).toBe(supervisorId);

    // 2. Supervisor approves it
    const supervisorToken = await loginAs('e2e.supervisor@cicc.gov.ph');

    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/requisitions/${requisitionId}/approve`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ comments: 'Approved for E2E test' })
      .expect(200);

    expect(approveRes.body.data.status).toBe('pending_fulfillment');

    // 3. IT Personnel fulfills it, linking the pre-created asset
    const itToken = await loginAs('e2e.itpersonnel@cicc.gov.ph');

    const itemId: string = approveRes.body.data.items[0].id;

    const fulfillRes = await request(app.getHttpServer())
      .post(`/api/v1/requisitions/${requisitionId}/fulfill`)
      .set('Authorization', `Bearer ${itToken}`)
      .send({
        notes: 'Fulfilled for E2E test',
        fulfilledItems: [{ requisitionItemId: itemId, assetId }],
      })
      .expect(200);

    expect(fulfillRes.body.data.status).toBe('fulfilled');

    // 4. IT Personnel issues the linked asset — a separate lifecycle transition
    // (fulfill() only links the asset ID; it does not change the asset's own
    // status, per CLAUDE.md §11.15's documented ISSUED lifecycle flow).
    const lifecycleRes = await request(app.getHttpServer())
      .patch(`/api/v1/assets/${assetId}/lifecycle`)
      .set('Authorization', `Bearer ${itToken}`)
      .send({ status: 'issued', employeeId: 'E2E-EMP-001' })
      .expect(200);

    expect(lifecycleRes.body.data.status).toBe('issued');
    expect(lifecycleRes.body.data.custodianId).toBe(employeeId);
  });

  it('issues inventory from a requisition and links custody to its paper record', async () => {
    const custodian = await userRepo.save(
      userRepo.create({
        employeeId: 'E2E-CUSTODY-001',
        firstName: 'Test',
        lastName: 'Custodian',
        email: 'e2e.custody@cicc.gov.ph',
        passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
        role: UserRole.ASSET_CUSTODIAN,
        division: 'Test Division',
        officeOrSection: 'Test Section',
      }),
    );
    const unit = await assetRepo.save(
      assetRepo.create({
        assetType: AssetType.ICT,
        assetClass: AssetClass.SEP,
        condition: AssetCondition.SERVICEABLE,
        status: AssetStatus.AVAILABLE,
        itemDescription: 'Custody test monitor',
        brand: 'Test brand',
        propertyNumber: 'E2E-CUSTODY-MONITOR',
      }),
    );
    const otherBrand = await assetRepo.save(
      assetRepo.create({
        assetType: unit.assetType,
        assetClass: unit.assetClass,
        condition: AssetCondition.SERVICEABLE,
        status: AssetStatus.AVAILABLE,
        itemDescription: unit.itemDescription,
        brand: 'Other brand',
        propertyNumber: 'E2E-CUSTODY-OTHER-BRAND',
      }),
    );
    const employeeToken = await loginAs('e2e.employee@cicc.gov.ph');
    const supervisorToken = await loginAs('e2e.supervisor@cicc.gov.ph');
    const custodianToken = await loginAs(custodian.email);
    const created = await request(app.getHttpServer())
      .post('/api/v1/requisitions')
      .set('Authorization', 'Bearer ' + employeeToken)
      .send({
        requisitionType: 'new',
        justification: 'Equipment handover test',
        requiredDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        items: [
          {
            assetType: AssetType.ICT,
            itemDescription: unit.itemDescription,
            assetClass: unit.assetClass,
            catalogueBrand: unit.brand,
            quantity: 1,
          },
        ],
      })
      .expect(201);
    const req = created.body.data as {
      id: string;
      requestNumber: string;
      items: Array<{ id: string; catalogueBrand: string | null }>;
    };
    // Requesters no longer pick from the stock catalogue (2026-12-01): the
    // brand an employee sends is ignored, so the line is a description the
    // custodian may match with any available unit of its type.
    expect(req.items[0].catalogueBrand).toBeNull();
    await request(app.getHttpServer())
      .post('/api/v1/requisitions/' + req.id + '/approve')
      .set('Authorization', 'Bearer ' + supervisorToken)
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/requisitions/' + req.id + '/fulfill')
      .set('Authorization', 'Bearer ' + custodianToken)
      .send({
        recordHandover: true,
        fulfilledItems: [
          { requisitionItemId: req.items[0].id, assetId: otherBrand.id },
        ],
      })
      .expect(200);
    expect((await assetRepo.findOneByOrFail({ id: unit.id })).status).toBe(
      AssetStatus.AVAILABLE,
    );
    const custody = await request(app.getHttpServer())
      .get('/api/v1/assets?view=custody')
      .set('Authorization', 'Bearer ' + custodianToken)
      .expect(200);
    expect(custody.body.data.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: otherBrand.id,
          status: AssetStatus.ISSUED,
          custodianId: employeeId,
          lastIssuedRequisitionId: req.id,
          lastIssuedFor: req.requestNumber,
        }),
      ]),
    );

    // CLAUDE.md §6 Module 2: issuing a unit asset generates its COA
    // acknowledgment — ICS here, since the unit is SEP (PAR is for PPE).
    const form = await formRepo.findOne({
      where: { relatedRequisitionId: req.id },
    });
    expect(form).toMatchObject({
      formType: 'ICS',
      relatedAssetId: otherBrand.id,
    });
    expect(form?.documentNumber).toMatch(/^ICS-\d{4}-\d{4}$/);
  });

  it('rejects an Employee attempting to approve their own requisition', async () => {
    const employeeToken = await loginAs('e2e.employee@cicc.gov.ph');

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/requisitions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        requisitionType: 'new',
        justification: 'Second E2E test requisition',
        requiredDate: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        items: [
          {
            assetType: AssetType.ICT,
            assetClass: AssetClass.PPE,
            itemDescription: 'Another laptop',
            quantity: 1,
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/requisitions/${createRes.body.data.id}/approve`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({})
      .expect(403);
  });

  // Request numbers were count()+1 over all years with no lock: simultaneous
  // submissions drew the same number and the UNIQUE constraint turned the losers
  // into 500s (6 of 8 failed against the dev database). The 362-user load test
  // submits requisitions concurrently, so this is a real path.
  it('gives simultaneous submissions distinct request numbers instead of failing the losers', async () => {
    // Signed directly rather than via /auth/login: the login throttle window
    // (10/min) is shared by every e2e spec file. tokenVersion is read fresh
    // because the earlier tests' logins bumped it.
    const employee = await userRepo.findOneByOrFail({ id: employeeId });
    const token = jwtService.sign(
      {
        sub: employee.id,
        employeeId: employee.employeeId,
        role: employee.role,
        tokenVersion: employee.tokenVersion,
      },
      { secret: process.env.JWT_SECRET, expiresIn: '5m' },
    );

    const submit = (n: number) =>
      request(app.getHttpServer())
        .post('/api/v1/requisitions')
        .set('Authorization', `Bearer ${token}`)
        .send({
          requisitionType: 'new',
          justification: `Concurrent submission ${n}`,
          requiredDate: new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000,
          ).toISOString(),
          items: [
            {
              assetType: AssetType.ICT,
              assetClass: AssetClass.PPE,
              itemDescription: `Concurrent laptop ${n}`,
              quantity: 1,
            },
          ],
        })
        .then((res) => res);

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => submit(i + 1)),
    );

    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    const numbers = results.map((r) => r.body.data.requestNumber as string);
    expect(new Set(numbers).size).toBe(8);
    const prefix = `REQ-${new Date().getFullYear()}-`;
    for (const n of numbers) {
      expect(n.startsWith(prefix)).toBe(true);
      expect(n.slice(prefix.length)).toMatch(/^\d{4}$/);
    }
  });
});
