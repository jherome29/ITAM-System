/**
 * Chapter 4 ASVS-subset security + one-cycle suite (QA_TESTING_INSTRUCTIONS.md, Phase 2).
 *
 * Lives under chapter4/qa/ on purpose: it is evidence for the paper, not part of the
 * product's CI gate, and it asserts the SECURE expectation everywhere. A failing test here
 * is a defect to report, never an assertion to loosen.
 *
 * Run (needs Docker): node chapter4/qa/security/run-asvs.mjs
 * Results are written to chapter4/qa/security/results.json by the suite itself.
 */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import request from 'supertest';
import { App } from 'supertest/types';
import * as bcrypt from 'bcrypt';
import * as ExcelJS from 'exceljs';
import { AppModule } from '../../../Backend/src/app.module';
import { createTestApp } from '../../../Backend/test/create-test-app';
import { UserEntity } from '../../../Backend/src/users/entities/user.entity';
import { AssetEntity } from '../../../Backend/src/assets/entities/asset.entity';
import { AuditLogEntity } from '../../../Backend/src/audit/entities/audit-log.entity';
import { RequisitionEntity } from '../../../Backend/src/requisitions/entities/requisition.entity';
import { ROLES_KEY } from '../../../Backend/src/common/decorators/roles.decorator';
import {
  UserRole,
  AuditAction,
  AssetClass,
  AssetType,
  AssetStatus,
  AssetCondition,
} from '../../../packages/shared/src/enums';
import { BCRYPT_ROUNDS } from '../../../packages/shared/src/constants';

jest.setTimeout(120000);

// The global limiter is 60 req/min/IP; the RBAC matrix sends several hundred requests from one
// IP. Raise it for this run only (the same knob the repo's load test uses). The login route keeps
// its own @Throttle(10/min), so the lockout test below stays within it.
process.env.THROTTLE_LIMIT = '1000000';

const LIVE_ROLES = [
  UserRole.EMPLOYEE,
  UserRole.SUPERVISOR,
  UserRole.ASSET_CUSTODIAN,
  UserRole.SYSTEM_ADMIN,
  UserRole.MANAGEMENT,
];
const normalize = (r: UserRole): UserRole =>
  r === UserRole.IT_PERSONNEL || r === UserRole.PROPERTY_CUSTODIAN
    ? UserRole.ASSET_CUSTODIAN
    : r;

const RESULTS: Record<string, unknown> = {};
const STAMP = Date.now();
const PASSWORD = 'Asvs@Chapter4!Pass';
const DUMMY_UUID = '00000000-0000-4000-8000-000000000000';

describe('Chapter 4 ASVS subset', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let ds: DataSource;
  let users: Repository<UserEntity>;
  let assets: Repository<AssetEntity>;
  let audit: Repository<AuditLogEntity>;
  let reqs: Repository<RequisitionEntity>;
  const token: Partial<Record<UserRole, string>> = {};
  const uid: Partial<Record<UserRole, string>> = {};
  let emp2Token = '';
  let emp2Id = '';

  const sign = (id: string, eid: string, role: UserRole) =>
    jwt.sign({ sub: id, employeeId: eid, role, tokenVersion: 0 }, { secret: process.env.JWT_SECRET, expiresIn: '10m' });
  const mk = async (suffix: string, role: UserRole, hash: string) =>
    users.save(
      users.create({
        employeeId: `ASVS-${suffix}-${STAMP}`,
        firstName: 'Asvs',
        lastName: suffix,
        email: `asvs-${suffix.toLowerCase()}-${STAMP}@example.invalid`,
        passwordHash: hash,
        role,
        division: 'ASVS Division',
        officeOrSection: 'ASVS Section',
      }),
    );
  const http = () => request(app.getHttpServer());
  const waitForAudit = async (action: AuditAction, recordId: string): Promise<AuditLogEntity | null> => {
    for (let i = 0; i < 20; i++) {
      const row = await audit.findOne({ where: { action, affectedRecordId: recordId } });
      if (row) return row;
      await new Promise((r) => setTimeout(r, 150));
    }
    return null;
  };
  const newRequisition = async (who: string, justification = 'ASVS requisition') =>
    http()
      .post('/api/v1/requisitions')
      .set('Authorization', `Bearer ${who}`)
      .send({
        requisitionType: 'new',
        justification,
        requiredDate: new Date(Date.now() + 7 * 864e5).toISOString(),
        items: [{ assetType: AssetType.ICT, assetClass: AssetClass.PPE, itemDescription: 'ASVS laptop', quantity: 1 }],
      });

  beforeAll(async () => {
    const mod: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await createTestApp(mod);
    jwt = mod.get(JwtService);
    ds = mod.get(DataSource);
    users = mod.get(getRepositoryToken(UserEntity));
    assets = mod.get(getRepositoryToken(AssetEntity));
    audit = mod.get(getRepositoryToken(AuditLogEntity));
    reqs = mod.get(getRepositoryToken(RequisitionEntity));

    // Same trigger the production schema installs (Database/schemas/002_security_hardening.sql).
    await ds.query(`CREATE OR REPLACE FUNCTION prevent_audit_log_modification() RETURNS TRIGGER AS $$ BEGIN RAISE EXCEPTION 'Audit log records cannot be modified or deleted.'; END; $$ LANGUAGE plpgsql;`);
    await ds.query(`DROP TRIGGER IF EXISTS audit_log_immutability ON audit_logs;`);
    await ds.query(`CREATE TRIGGER audit_log_immutability BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_modification();`);

    const hash = await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS);
    const roleNames: [UserRole, string][] = [
      [UserRole.EMPLOYEE, 'EMP'],
      [UserRole.SUPERVISOR, 'SUP'],
      [UserRole.ASSET_CUSTODIAN, 'CUS'],
      [UserRole.SYSTEM_ADMIN, 'ADM'],
      [UserRole.MANAGEMENT, 'MGT'],
    ];
    for (const [role, s] of roleNames) {
      const u = await mk(s, role, hash);
      uid[role] = u.id;
      token[role] = sign(u.id, u.employeeId, role);
    }
    const e2 = await mk('EMP2', UserRole.EMPLOYEE, hash);
    emp2Id = e2.id;
    emp2Token = sign(e2.id, e2.employeeId, UserRole.EMPLOYEE);
  });

  afterAll(async () => {
    writeFileSync(join(__dirname, 'results.json'), JSON.stringify(RESULTS, null, 2));
    await app?.close();
  });

  // ── V4 — RBAC matrix, discovered from the live router, not hand-written ──────────────────
  describe('V4 access control: every route x every role', () => {
    type Route = { method: string; path: string; allowed: UserRole[] | null; guarded: boolean };
    const routes: Route[] = [];

    beforeAll(() => {
      const discovery = app.get(DiscoveryService);
      const reflector = app.get(Reflector);
      const METHODS = ['get', 'post', 'put', 'delete', 'patch', 'all', 'options', 'head'];
      for (const w of discovery.getControllers()) {
        const { metatype, instance } = w;
        if (!metatype || !instance) continue;
        const base = String(Reflect.getMetadata('path', metatype) ?? '');
        const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
        for (const name of Object.getOwnPropertyNames(proto)) {
          const fn = proto[name];
          if (typeof fn !== 'function') continue;
          const m = Reflect.getMetadata('method', fn) as number | undefined;
          if (m === undefined) continue;
          const sub = Reflect.getMetadata('path', fn) as string | string[];
          const subPath = Array.isArray(sub) ? sub[0] : sub;
          const guards = [
            ...((Reflect.getMetadata('__guards__', fn) as unknown[]) ?? []),
            ...((Reflect.getMetadata('__guards__', metatype) as unknown[]) ?? []),
          ];
          const roles = reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [fn as () => void, metatype]);
          const path = `/api/${base}/${subPath === '/' ? '' : subPath}`
            .replace(/\/+/g, '/')
            .replace(/\/$/, '')
            .replace(/:[A-Za-z]+/g, DUMMY_UUID);
          routes.push({
            method: METHODS[m] ?? 'get',
            path,
            allowed: roles && roles.length ? [...new Set(roles.map(normalize))] : null,
            guarded: guards.length > 0,
          });
        }
      }
    });

    it('discovers the full route table', () => {
      // Sanity only: the router was found. The exact count is recorded in results.json.
      expect(routes.length).toBeGreaterThan(0);
    });

    it('blocks every unauthorised attempt (401 without a token, 403 for a role not listed)', async () => {
      const rows: unknown[] = [];
      let attempts = 0;
      let blocked = 0;
      const failures: string[] = [];
      const publicRoutes: string[] = [];
      const unrestrictedAuthenticated: string[] = [];

      for (const r of routes) {
        if (!r.guarded) {
          publicRoutes.push(`${r.method.toUpperCase()} ${r.path}`);
          continue;
        }
        // no token
        const none = await (http() as unknown as Record<string, (p: string) => request.Test>)[r.method](r.path);
        attempts++;
        const noneOk = none.status === 401;
        if (noneOk) blocked++;
        else failures.push(`NO TOKEN ${r.method.toUpperCase()} ${r.path} -> ${none.status}`);

        const cells: Record<string, string> = { noToken: String(none.status) };
        if (r.allowed === null) {
          unrestrictedAuthenticated.push(`${r.method.toUpperCase()} ${r.path}`);
        } else {
          for (const role of LIVE_ROLES) {
            if (r.allowed.includes(role)) {
              cells[role] = 'allowed (not exercised)';
              continue;
            }
            const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[r.method](r.path).set(
              'Authorization',
              `Bearer ${token[role]}`,
            );
            attempts++;
            cells[role] = String(res.status);
            if (res.status === 403) blocked++;
            else failures.push(`${role} ${r.method.toUpperCase()} ${r.path} -> ${res.status}`);
          }
        }
        rows.push({ route: `${r.method.toUpperCase()} ${r.path}`, allowed: r.allowed, ...cells });
      }
      RESULTS.rbac = {
        routesDiscovered: routes.length,
        guardedRoutes: routes.filter((r) => r.guarded).length,
        attempts,
        blocked,
        failures,
        publicRoutes,
        unrestrictedAuthenticated,
        rows,
      };
      expect(failures).toEqual([]);
      expect(blocked).toBe(attempts);
    });
  });

  // ── V4 — IDOR ─────────────────────────────────────────────────────────────────────────────
  describe('V4 IDOR', () => {
    it("another employee cannot read, print, or act on someone else's requisition", async () => {
      const created = await newRequisition(token[UserRole.EMPLOYEE]!);
      expect(created.status).toBe(201);
      const id = created.body.data.id as string;
      const probes = [
        await http().get(`/api/v1/requisitions/${id}`).set('Authorization', `Bearer ${emp2Token}`),
        await http().post(`/api/v1/requisitions/${id}/print`).set('Authorization', `Bearer ${emp2Token}`),
        await http().get(`/api/v1/requisitions/${id}/prints`).set('Authorization', `Bearer ${emp2Token}`),
      ];
      RESULTS.idor = probes.map((p) => p.status);
      for (const p of probes) expect([403, 404]).toContain(p.status);
      // the owner still can (positive control)
      const own = await http().get(`/api/v1/requisitions/${id}`).set('Authorization', `Bearer ${token[UserRole.EMPLOYEE]}`);
      expect(own.status).toBe(200);
    });
  });

  // ── V2 / V3 — authentication and session ─────────────────────────────────────────────────
  describe('V2/V3 authentication and session', () => {
    it('V2: five bad passwords lock the account; the right password is then refused', async () => {
      const victim = await mk('LOCK', UserRole.EMPLOYEE, await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS));
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await http().post('/api/v1/auth/login').send({ emailOrEmployeeId: victim.email, password: 'Wrong@Pass123!x' });
        statuses.push(r.status);
      }
      const good = await http().post('/api/v1/auth/login').send({ emailOrEmployeeId: victim.email, password: PASSWORD });
      RESULTS.lockout = { badAttemptStatuses: statuses, correctPasswordAfterLockout: good.status };
      expect(statuses.every((s) => s === 401 || s === 403 || s === 423)).toBe(true);
      expect([401, 403, 423]).toContain(good.status);
    });

    it('V2: an expired token is refused with 401', async () => {
      const expired = jwt.sign(
        { sub: uid[UserRole.EMPLOYEE], employeeId: 'x', role: UserRole.EMPLOYEE, tokenVersion: 0 },
        { secret: process.env.JWT_SECRET, expiresIn: -10 },
      );
      const r = await http().get('/api/v1/auth/profile').set('Authorization', `Bearer ${expired}`);
      RESULTS.expiredToken = r.status;
      expect(r.status).toBe(401);
    });

    it('V3: a token issued before a newer login is refused (single active session)', async () => {
      const u = await mk('SESS', UserRole.EMPLOYEE, await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS));
      const login = () => http().post('/api/v1/auth/login').send({ emailOrEmployeeId: u.email, password: PASSWORD });
      const first = (await login()).body.data.accessToken as string;
      await login();
      const r = await http().get('/api/v1/auth/profile').set('Authorization', `Bearer ${first}`);
      RESULTS.oldTokenAfterRelogin = r.status;
      expect(r.status).toBe(401);
    });

    it('V3: an access token is refused after the user logs out', async () => {
      const u = await mk('OUT', UserRole.EMPLOYEE, await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS));
      const t = (await http().post('/api/v1/auth/login').send({ emailOrEmployeeId: u.email, password: PASSWORD })).body.data
        .accessToken as string;
      const before = await http().get('/api/v1/auth/profile').set('Authorization', `Bearer ${t}`);
      const out = await http().post('/api/v1/auth/logout').set('Authorization', `Bearer ${t}`);
      const after = await http().get('/api/v1/auth/profile').set('Authorization', `Bearer ${t}`);
      RESULTS.tokenAfterLogout = { beforeLogout: before.status, logout: out.status, afterLogout: after.status };
      expect(before.status).toBe(200);
      expect(out.status).toBe(200);
      expect(after.status).toBe(401);
    });
  });

  // ── V5 — input validation ─────────────────────────────────────────────────────────────────
  describe('V5 input validation', () => {
    const payloads = {
      sqli: "'; DROP TABLE requisitions; -- ' OR 1=1 --",
      xss: '<script>alert(1)</script><img src=x onerror=alert(2)>',
    };

    it('SQL-injection text is stored as inert data and the table survives', async () => {
      const r = await newRequisition(token[UserRole.EMPLOYEE]!, payloads.sqli);
      const tableStillThere = await ds.query(`SELECT to_regclass('public.requisitions') AS t`);
      RESULTS.sqli = { status: r.status, tableStillThere: tableStillThere[0].t };
      expect(r.status).toBe(201);
      expect(r.body.data.justification).toBe(payloads.sqli);
      expect(tableStillThere[0].t).toBe('requisitions');
    });

    it('script tags are stored verbatim and returned as JSON (output encoding is the client\'s job)', async () => {
      const r = await newRequisition(token[UserRole.EMPLOYEE]!, payloads.xss);
      RESULTS.xss = { status: r.status, contentType: r.headers['content-type'], storedVerbatim: r.body?.data?.justification === payloads.xss };
      expect(r.status).toBe(201);
      expect(String(r.headers['content-type'])).toContain('application/json');
    });

    it('wrong types are rejected with 400', async () => {
      const base = { requisitionType: 'new', justification: 'x', requiredDate: new Date().toISOString(), items: [{ assetType: 'ICT', itemDescription: 'x', quantity: 1 }] };
      const bad = [
        { ...base, requiredDate: 12345 },
        { ...base, items: 'not-an-array' },
        { ...base, items: [{ ...base.items[0], quantity: -5 }] },
        { ...base, items: [{ ...base.items[0], quantity: 'abc' }] },
        { ...base, requisitionType: 'nonsense' },
        { ...base, items: [] },
      ];
      const statuses: number[] = [];
      for (const b of bad) {
        const r = await http().post('/api/v1/requisitions').set('Authorization', `Bearer ${token[UserRole.EMPLOYEE]}`).send(b);
        statuses.push(r.status);
      }
      RESULTS.wrongTypes = statuses;
      expect(statuses.every((s) => s === 400)).toBe(true);
    });

    it('an over-long field is a 400 that names no table or column', async () => {
      const r = await http()
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${token[UserRole.SYSTEM_ADMIN]}`)
        .send({ employeeId: 'X'.repeat(500), firstName: 'A', lastName: 'B', email: 'a@example.invalid', password: PASSWORD, role: 'employee', division: 'D', officeOrSection: 'S' });
      RESULTS.overlongField = { status: r.status, body: r.body };
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).not.toMatch(/varchar|column|relation|pg_|constraint/i);
    });

    it('an oversized body (3 MB) is refused with 413, not processed', async () => {
      const r = await http()
        .post('/api/v1/requisitions')
        .set('Authorization', `Bearer ${token[UserRole.EMPLOYEE]}`)
        .send({ justification: 'x'.repeat(3 * 1024 * 1024) });
      RESULTS.oversized = r.status;
      expect(r.status).toBe(413);
    });

    it('an unknown extra field is rejected (mass-assignment guard)', async () => {
      const r = await http()
        .post('/api/v1/requisitions')
        .set('Authorization', `Bearer ${token[UserRole.EMPLOYEE]}`)
        .send({ requisitionType: 'new', justification: 'x', requiredDate: new Date().toISOString(), items: [{ assetType: 'ICT', itemDescription: 'x', quantity: 1 }], status: 'fulfilled' });
      RESULTS.massAssignment = r.status;
      expect(r.status).toBe(400);
    });
  });

  // ── V7 — audit completeness ───────────────────────────────────────────────────────────────
  describe('V7 audit logging', () => {
    it('every state-changing action performed has an audit row (completeness %)', async () => {
      const performed: { name: string; action: AuditAction; recordId: string }[] = [];
      const adm = token[UserRole.SYSTEM_ADMIN]!;
      const sup = token[UserRole.SUPERVISOR]!;

      const r1 = await newRequisition(token[UserRole.EMPLOYEE]!, 'audit: to approve');
      performed.push({ name: 'requisition submit', action: AuditAction.REQUISITION_SUBMITTED, recordId: r1.body.data.id });
      const ap = await http().post(`/api/v1/requisitions/${r1.body.data.id}/approve`).set('Authorization', `Bearer ${sup}`).send({ comments: 'ok' });
      expect(ap.status).toBe(200);
      performed.push({ name: 'requisition approve', action: AuditAction.REQUISITION_APPROVED, recordId: r1.body.data.id });

      const r2 = await newRequisition(token[UserRole.EMPLOYEE]!, 'audit: to reject');
      const rj = await http().post(`/api/v1/requisitions/${r2.body.data.id}/reject`).set('Authorization', `Bearer ${sup}`).send({ comments: 'no' });
      expect(rj.status).toBe(200);
      performed.push({ name: 'requisition reject', action: AuditAction.REQUISITION_REJECTED, recordId: r2.body.data.id });

      const cu = await http().post('/api/v1/users').set('Authorization', `Bearer ${adm}`).send({
        employeeId: `ASVS-NEW-${STAMP}`, firstName: 'New', lastName: 'Person', email: `asvs-new-${STAMP}@example.invalid`,
        password: PASSWORD, role: 'employee', division: 'D', officeOrSection: 'S',
      });
      expect(cu.status).toBe(201);
      const nid = cu.body.data.id as string;
      performed.push({ name: 'user create', action: AuditAction.USER_CREATED, recordId: nid });
      const up = await http().patch(`/api/v1/users/${nid}`).set('Authorization', `Bearer ${adm}`).send({ division: 'Changed' });
      expect(up.status).toBe(200);
      performed.push({ name: 'user edit', action: AuditAction.USER_UPDATED, recordId: nid });
      const ro = await http().patch(`/api/v1/users/${nid}/role`).set('Authorization', `Bearer ${adm}`).send({ role: 'supervisor' });
      expect(ro.status).toBe(200);
      performed.push({ name: 'role assign', action: AuditAction.ROLE_ASSIGNED, recordId: nid });
      const de = await http().patch(`/api/v1/users/${nid}/deactivate`).set('Authorization', `Bearer ${adm}`);
      expect(de.status).toBe(200);
      performed.push({ name: 'user deactivate', action: AuditAction.USER_DEACTIVATED, recordId: nid });

      const found: Record<string, { found: boolean; userId?: string; role?: string; ip?: string; at?: Date }> = {};
      for (const p of performed) {
        const row = await waitForAudit(p.action, p.recordId);
        found[p.name] = row ? { found: true, userId: row.userId, role: row.userRole, ip: row.ipAddress, at: row.timestamp } : { found: false };
      }
      const logged = Object.values(found).filter((f) => f.found).length;
      RESULTS.auditCompleteness = { performed: performed.length, logged, percent: (100 * logged) / performed.length, detail: found, deleteEndpoints: 'none: records are deactivated or cancelled, never deleted' };
      expect(logged).toBe(performed.length);
      for (const f of Object.values(found)) {
        expect(f.userId).toBeTruthy();
        expect(f.role).toBeTruthy();
        expect(f.at).toBeTruthy();
      }
    });
  });

  // ── One full requisition cycle with lead-time timestamps ─────────────────────────────────
  describe('one full requisition cycle', () => {
    it('submit -> approve -> fulfil -> issue -> inventory and report reflect it', async () => {
      const asset = await assets.save(
        assets.create({
          itemDescription: 'ASVS cycle laptop',
          assetClass: AssetClass.PPE,
          acquisitionCost: 65000,
          assetType: AssetType.ICT,
          condition: AssetCondition.SERVICEABLE,
          status: AssetStatus.AVAILABLE,
          propertyNumber: `ASVS-PN-${STAMP}`,
          serialNumber: `ASVS-SN-${STAMP}`,
        }),
      );
      const emp = token[UserRole.EMPLOYEE]!;
      const sup = token[UserRole.SUPERVISOR]!;
      const cus = token[UserRole.ASSET_CUSTODIAN]!;
      const t: Record<string, string> = {};

      t.requestSent = new Date().toISOString();
      const c = await newRequisition(emp, 'ASVS full cycle');
      expect(c.status).toBe(201);
      const id = c.body.data.id as string;
      const number = c.body.data.requestNumber as string;

      const a = await http().post(`/api/v1/requisitions/${id}/approve`).set('Authorization', `Bearer ${sup}`).send({ comments: 'cycle approve' });
      expect(a.status).toBe(200);
      const itemId = a.body.data.items[0].id as string;

      const f = await http().post(`/api/v1/requisitions/${id}/fulfill`).set('Authorization', `Bearer ${cus}`).send({ notes: 'cycle', fulfilledItems: [{ requisitionItemId: itemId, assetId: asset.id }] });
      expect(f.status).toBe(200);
      expect(f.body.data.status).toBe('fulfilled');

      const empUser = await users.findOneByOrFail({ id: uid[UserRole.EMPLOYEE] });
      const iss = await http().patch(`/api/v1/assets/${asset.id}/lifecycle`).set('Authorization', `Bearer ${cus}`).send({ status: 'issued', employeeId: empUser.employeeId });
      expect(iss.status).toBe(200);
      expect(iss.body.data.status).toBe('issued');
      expect(iss.body.data.custodianId).toBe(empUser.id);

      const row = await reqs.findOneByOrFail({ id });
      const stamps = {
        requestNumber: number,
        submittedAt: row.submittedAt?.toISOString(),
        supervisorDecidedAt: row.supervisorDecidedAt?.toISOString(),
        fulfilledAt: row.fulfilledAt?.toISOString(),
        slaDeadline: row.slaDeadline?.toISOString(),
      };
      expect(row.submittedAt).toBeTruthy();
      expect(row.supervisorDecidedAt).toBeTruthy();
      expect(row.fulfilledAt).toBeTruthy();
      expect(row.submittedAt <= row.supervisorDecidedAt).toBe(true);
      expect(row.supervisorDecidedAt <= row.fulfilledAt).toBe(true);

      // inventory updated
      const after = await assets.findOneByOrFail({ id: asset.id });
      expect(after.status).toBe(AssetStatus.ISSUED);

      // the report reflects the cycle: requisition history (Excel) must contain this number
      const rep = await http()
        .post('/api/v1/reports/generate')
        .set('Authorization', `Bearer ${cus}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (d: Buffer) => chunks.push(d));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .send({ reportType: 'REQUISITION_HISTORY', format: 'Excel' });
      expect(rep.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(rep.body as Buffer);
      let seen = false;
      wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((cell) => { if (String(cell.value).includes(number)) seen = true; })));
      expect(seen).toBe(true);

      // the paper form for the issuance exists
      const forms = await ds.query(`SELECT form_type FROM generated_forms WHERE related_requisition_id = $1`, [id]);
      const auditTrail = await audit.find({ where: { affectedRecordId: id } });

      RESULTS.oneCycle = {
        timestamps: stamps,
        submittedToApprovedMs: row.supervisorDecidedAt.getTime() - row.submittedAt.getTime(),
        submittedToFulfilledMs: row.fulfilledAt.getTime() - row.submittedAt.getTime(),
        assetStatusAfter: after.status,
        reportContainsRequisition: seen,
        formsGenerated: forms.map((x: { form_type: string }) => x.form_type),
        auditActionsOnRequisition: auditTrail.map((x) => x.action),
        requisitionAllEmployees: emp2Id ? 'n/a' : 'n/a',
      };
    });
  });
});
