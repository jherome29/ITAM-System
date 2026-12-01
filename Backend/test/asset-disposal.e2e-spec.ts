import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { App } from 'supertest/types';
import { Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AssetEntity } from '../src/assets/entities/asset.entity';
import { AuditLogEntity } from '../src/audit/entities/audit-log.entity';
import { UserEntity } from '../src/users/entities/user.entity';
import {
  AssetClass,
  AssetCondition,
  AssetStatus,
  AssetType,
  AuditAction,
  UserRole,
} from '../../packages/shared/src/enums';
import { createTestApp } from './create-test-app';

describe('Asset disposal (e2e)', () => {
  let app: INestApplication<App>;
  let users: Repository<UserEntity>;
  let assets: Repository<AssetEntity>;
  let audit: Repository<AuditLogEntity>;
  let jwt: JwtService;

  const recommendation = {
    recommendation: 'proceed',
    proposedMethod: 'Sale',
    reviewDate: '2026-01-01',
    minutesReference: 'MIN-001',
  };
  const approval = {
    decision: 'approved',
    official: 'Authorized official',
    decisionDate: '2026-01-02',
    decisionReference: 'APP-001',
  };
  const completion = {
    status: 'disposed',
    disposalDate: '2026-01-03',
    disposalMethod: 'Sale',
    disposalReference: 'DOC-001',
    disposalConfirmed: true,
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = await createTestApp(module);
    users = module.get(getRepositoryToken(UserEntity));
    assets = module.get(getRepositoryToken(AssetEntity));
    audit = module.get(getRepositoryToken(AuditLogEntity));
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function actor(role: UserRole, label: string) {
    const user = await users.save(
      users.create({
        employeeId: `DIS-${label}`,
        firstName: 'Disposal',
        lastName: label,
        division: 'Disposal Test Division',
        officeOrSection: 'Disposal Test Section',
        email: `disposal.${label.toLowerCase()}@cicc.gov.ph`,
        passwordHash: 'unused-in-jwt-fixture',
        role,
      }),
    );
    const token = jwt.sign(
      {
        sub: user.id,
        employeeId: user.employeeId,
        role,
        tokenVersion: user.tokenVersion,
      },
      { secret: process.env.JWT_SECRET, expiresIn: '5m' },
    );
    return { id: user.id, token };
  }

  function flagged(
    propertyNumber: string,
    condition = AssetCondition.UNSERVICEABLE,
  ) {
    return assets.save(
      assets.create({
        itemDescription: 'Surplus test chair',
        propertyNumber,
        assetClass: AssetClass.SEP,
        assetType: AssetType.FIXED,
        condition,
        status: AssetStatus.FLAGGED_FOR_DISPOSAL,
      }),
    );
  }

  it('lets every Management user review and serializes competing recommendations', async () => {
    const [management, otherManager, custodian, employee, legacyIT] =
      await Promise.all([
        actor(UserRole.MANAGEMENT, 'M1'),
        actor(UserRole.MANAGEMENT, 'M2'),
        actor(UserRole.ASSET_CUSTODIAN, 'C1'),
        actor(UserRole.EMPLOYEE, 'EMP'),
        actor(UserRole.IT_PERSONNEL, 'IT'),
      ]);
    const asset = await flagged('DIS-E2E-001');
    const url = `/api/v1/assets/${asset.id}`;
    const listRequests = await Promise.all(
      [management, otherManager].map(({ token }) =>
        request(app.getHttpServer())
          .get('/api/v1/assets/disposal-cases')
          .query({ search: asset.propertyNumber })
          .auth(token, { type: 'bearer' })
          .expect(200),
      ),
    );
    for (const response of listRequests) {
      expect(response.body).toMatchObject({
        data: { data: [{ id: asset.id, disposalStatus: 'awaiting_review' }] },
      });
    }
    await request(app.getHttpServer())
      .get('/api/v1/assets/disposal-cases')
      .auth(employee.token, { type: 'bearer' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`${url}/disposal-case`)
      .auth(legacyIT.token, { type: 'bearer' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`${url}/disposal-case/recommendation`)
      .auth(custodian.token, { type: 'bearer' })
      .send(recommendation)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`${url}/lifecycle`)
      .auth(custodian.token, { type: 'bearer' })
      .send(completion)
      .expect(409);

    const responses = await Promise.all(
      [management, otherManager].map(({ token }) =>
        request(app.getHttpServer())
          .patch(`${url}/disposal-case/recommendation`)
          .auth(token, { type: 'bearer' })
          .send(recommendation),
      ),
    );
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = responses[0].status === 200 ? management : otherManager;
    const saved = await audit.findOneByOrFail({
      affectedRecordId: asset.id,
      action: AuditAction.ASSET_UPDATED,
    });
    expect(saved).toMatchObject({
      userId: winner.id,
      userRole: UserRole.MANAGEMENT,
      metadata: {
        operation: 'disposal_recommendation_recorded',
        status: 'pending_approval',
        recommendation,
      },
    });

    const detail = await request(app.getHttpServer())
      .get(`${url}/disposal-case`)
      .auth(custodian.token, { type: 'bearer' })
      .expect(200);
    const caseId = String(
      (detail.body as { data: { disposalCase: { id: string } } }).data
        .disposalCase.id,
    );
    const decide = (token: string) =>
      request(app.getHttpServer())
        .patch(`${url}/disposal-case/decision`)
        .auth(token, { type: 'bearer' })
        .send({ ...approval, caseId });
    await decide(management.token).expect(403);
    await decide(legacyIT.token).expect(403);
    await request(app.getHttpServer())
      .patch(`${url}/lifecycle`)
      .auth(custodian.token, { type: 'bearer' })
      .send({ ...completion, disposalCaseId: caseId })
      .expect(409);
    await decide(custodian.token).expect(200);
    await request(app.getHttpServer())
      .patch(`${url}/lifecycle`)
      .auth(management.token, { type: 'bearer' })
      .send({ ...completion, disposalCaseId: caseId })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`${url}/lifecycle`)
      .auth(custodian.token, { type: 'bearer' })
      .send({ ...completion, disposalCaseId: caseId })
      .expect(200);

    const archived = await request(app.getHttpServer())
      .get(`${url}/disposal-case`)
      .auth(otherManager.token, { type: 'bearer' })
      .expect(200);
    expect(archived.body).toMatchObject({
      data: {
        asset: { status: AssetStatus.DISPOSED },
        disposalCase: {
          status: 'completed',
          completion: { reference: 'DOC-001' },
        },
      },
    });
    const events = await audit.findBy({ affectedRecordId: asset.id });
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: custodian.id,
          action: AuditAction.ASSET_DISPOSED,
        }),
        expect.objectContaining({
          userId: custodian.id,
          metadata: expect.objectContaining({
            operation: 'disposal_decision_recorded',
          }),
        }),
      ]),
    );
  });

  it('keeps a recommendation against proceeding out of approval and clears it on restoration', async () => {
    const [manager, custodian] = await Promise.all([
      actor(UserRole.MANAGEMENT, 'M3'),
      actor(UserRole.ASSET_CUSTODIAN, 'C2'),
    ]);
    const asset = await flagged('DIS-E2E-002', AssetCondition.SERVICEABLE);
    const url = `/api/v1/assets/${asset.id}`;
    const review = await request(app.getHttpServer())
      .patch(`${url}/disposal-case/recommendation`)
      .auth(manager.token, { type: 'bearer' })
      .send({ ...recommendation, recommendation: 'do_not_proceed' })
      .expect(200);
    expect(review.body).toMatchObject({ data: { status: 'not_recommended' } });
    const caseId = (review.body as { data: { id: string } }).data.id;
    await request(app.getHttpServer())
      .patch(`${url}/disposal-case/decision`)
      .auth(custodian.token, { type: 'bearer' })
      .send({ ...approval, caseId })
      .expect(409);

    const transition = (status: AssetStatus, notes: string) =>
      request(app.getHttpServer())
        .patch(`${url}/lifecycle`)
        .auth(custodian.token, { type: 'bearer' })
        .send({ status, notes })
        .expect(200);
    await transition(AssetStatus.AVAILABLE, 'Previously flagged in error');
    await transition(
      AssetStatus.FLAGGED_FOR_DISPOSAL,
      'New condition assessment',
    );
    const detail = await request(app.getHttpServer())
      .get(`${url}/disposal-case`)
      .auth(manager.token, { type: 'bearer' })
      .expect(200);
    expect(detail.body).toMatchObject({ data: { disposalCase: null } });
  });
});
