# SECURITY.md — AIMRS Security Implementation Guide

> **Read this before implementing any backend module, endpoint, or middleware.**
> This document is the security contract for AIMRS. Every item here is mandatory.
> If CLAUDE.md and this file conflict, this file wins on security matters.

---

## 1. Security Stack — Required Packages

Install these in `Backend/` before writing any feature code:

```bash
npm install helmet cookie-parser joi
npm install @nestjs/throttler
```

> **Note:** `csurf` is deprecated and NOT installed. CSRF protection is handled by `sameSite: 'strict'` on the refresh token cookie, which provides equivalent protection for cookie-based endpoints.

Also install the ESLint security plugin (dev):
```bash
npm install --save-dev eslint-plugin-security
```

And secretlint at the root level:
```bash
npm install --save-dev secretlint @secretlint/secretlint-rule-preset-recommend
```

These are not optional. Every backend module depends on them being globally configured.

---

## 2. Global Bootstrap Configuration (`Backend/src/main.ts`)

This is the exact `main.ts` configuration. Do not deviate from it.

```typescript
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import helmet from 'helmet';           // default import — NOT import * as helmet
import cookieParser from 'cookie-parser'; // default import — NOT import * as cookieParser

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 1. Security headers — must be first
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameSrc: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // 2. Cookie parser — required for httpOnly refresh tokens
  app.use(cookieParser());

  // 3. CORS — only allow the Next.js frontend, never wildcard
  app.enableCors({
    origin: process.env.ALLOWED_ORIGIN ?? 'http://localhost:3000',
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
  });

  // 4. Global validation pipe — strips unknown fields, enforces DTOs
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // 5. Global response envelope — { statusCode, message, data }
  app.useGlobalInterceptors(new ResponseInterceptor());

  // 6. Global exception filter — catches ALL errors, never leaks internals
  app.useGlobalFilters(new GlobalExceptionFilter());

  // 7. Global prefix — controllers add their own /v1/<resource> path
  app.setGlobalPrefix('api');

  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap(); // void prevents no-floating-promises lint error
```

---

## 3. Rate Limiting (`Backend/src/app.module.ts`)

Apply rate limiting globally. The login endpoint gets a stricter limit.
The global window/limit are env-driven (`THROTTLE_TTL` / `THROTTLE_LIMIT`,
default 60000 ms / 60) so an environment can tune them — e.g. a single-IP
load test lifts the limit, since real users each get their own per-IP budget.

```typescript
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: parseInt(config.get('THROTTLE_TTL') ?? '60000', 10),
          limit: parseInt(config.get('THROTTLE_LIMIT') ?? '60', 10),
        },
      ],
    }),
    // ...other modules
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard, // applies globally to every route
    },
  ],
})
export class AppModule {}
```

Override on the login endpoint specifically:

```typescript
import { Throttle } from '@nestjs/throttler';

@Controller('auth')
export class AuthController {
  @Post('login')
  @Throttle({ default: { ttl: 60000, limit: 10 } }) // 10 attempts per minute per IP
  async login(@Body() loginDto: LoginDto) {
    // ...
  }
}
```

---

## 4. Authentication Security (`Backend/src/auth/`)

### 4.1 Password Rules

Enforced at the DTO level (rejected before reaching the service):

```typescript
// Backend/src/users/dto/user.dto.ts
@IsString()
@MinLength(12)
@MaxLength(128)
@Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()\-_=+])/, {
  message: 'Password must be at least 12 characters and contain uppercase, lowercase, number, and special character',
})
password!: string;
```

Hashing in AuthService (12 rounds minimum):

```typescript
import * as bcrypt from 'bcrypt';
const BCRYPT_ROUNDS = 12;

async hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, BCRYPT_ROUNDS);
}
```

### 4.2 Account Lockout

Track failed attempts in the `users` table. Lock after N failures (default 5; the limit is the `max_login_attempts` System Setting, read live by `auth.service`). Unlock after 30 minutes automatically, or an administrator unlocks it (`PATCH /api/v1/users/:id/unlock`). The code below is illustrative.

```typescript
// Required columns on the users table
// failed_login_attempts: integer DEFAULT 0
// locked_until: timestamp nullable

async validateLogin(employeeId: string, password: string) {
  const user = await this.usersService.findByEmployeeId(employeeId);

  if (!user) {
    // Always run bcrypt even on missing user — prevents timing attacks
    await bcrypt.compare(password, '$2b$12$placeholder.hash.to.prevent.timing');
    throw new UnauthorizedException('Invalid credentials');
  }

  // Check lockout
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new UnauthorizedException('Account temporarily locked. Try again later.');
    // Do NOT reveal the exact unlock time — information leakage
  }

  const isValid = await this.validatePassword(password, user.passwordHash);

  if (!isValid) {
    const attempts = (user.failedLoginAttempts ?? 0) + 1;
    const updates: Partial<User> = { failedLoginAttempts: attempts };

    if (attempts >= 5) {
      updates.lockedUntil = new Date(Date.now() + 30 * 60 * 1000); // 30 min
      updates.failedLoginAttempts = 0; // reset counter after lockout
    }

    await this.usersService.update(user.id, updates);
    throw new UnauthorizedException('Invalid credentials');
  }

  // Successful login — reset lockout state
  await this.usersService.update(user.id, {
    failedLoginAttempts: 0,
    lockedUntil: null,
  });

  return user;
}
```

### 4.3 Concurrent Session Prevention (tokenVersion)

Every successful login increments `tokenVersion` in the `users` table and embeds the new value in the JWT. `JwtStrategy.validate()` rejects any token whose `tokenVersion` doesn't match the DB — killing all previously issued JWTs instantly.

```typescript
// UserEntity column (default 0, increments on each login)
@Column({ default: 0 })
tokenVersion!: number;

// JwtPayload — tokenVersion is required
export interface JwtPayload {
  sub: string;
  employeeId: string;
  role: string;
  tokenVersion: number; // mismatch = session was killed by a newer login
}

// AuthService.login() — bump version on every successful login
const newTokenVersion = user.tokenVersion + 1;
await this.userRepo.update(user.id, {
  failedLoginAttempts: 0,
  lockedUntil: null,
  tokenVersion: newTokenVersion,
});
const payload: JwtPayload = { sub: user.id, employeeId: user.employeeId, role: user.role, tokenVersion: newTokenVersion };

// JwtStrategy.validate() — reject stale tokens
if (user.tokenVersion !== payload.tokenVersion) {
  throw new UnauthorizedException('Session expired. Please log in again.');
}
```

**Effect:** A user logging in on Device B immediately invalidates Device A's access token. Device A's next request gets a 401.

**Admin force sign-out.** `PATCH /api/v1/users/:id/revoke-sessions` (System Admin
only, audited as `USER_UPDATED` / `metadata.action = 'sessions_revoked'`) pulls the
same lever deliberately: it increments the target's `tokenVersion` and nothing
else — password, lock state, and `isActive` are untouched — so every JWT ever
issued for that account fails `JwtStrategy.validate()` on its next request. Use it
when a session may be compromised or a device was lost; it is fully recoverable
(the user just signs in again), unlike `deactivate`.

---

### 4.4 JWT Access Token

```typescript
// Access token: short-lived, signed, never stored in localStorage
// Store in memory (React state) on the frontend — NOT localStorage

// In AuthService
generateAccessToken(user: User): string {
  return this.jwtService.sign(
    {
      sub: user.id,
      employeeId: user.employeeId,
      role: user.role,
      // SVC: Engage — identity assertion for all downstream operations
    },
    {
      expiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
      secret: process.env.JWT_SECRET,
    },
  );
}
```

### 4.4 Refresh Token (httpOnly Cookie)

```typescript
// Refresh tokens: long-lived, stored as bcrypt hash in DB, single-use
// Transmitted via httpOnly cookie ONLY — never in response body

import { randomUUID } from 'crypto'; // Node built-in — do NOT use the 'uuid' npm package (ESM incompatible with Jest)

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async generateRefreshToken(userId: string, res: Response): Promise<void> {
  const rawToken = randomUUID(); // random, not JWT
  const hashedToken = await bcrypt.hash(rawToken, 10);

  // Store hashed version in DB
  await this.userRepo.update(userId, {
    refreshTokenHash: hashedToken,
    refreshTokenExpiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
  });

  // Cookie value carries userId prefix so /auth/refresh can look up user
  // without needing a valid (potentially expired) access token
  res.cookie('refresh_token', `${userId}:${rawToken}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: REFRESH_TOKEN_TTL_MS,
    path: '/api/v1/auth/refresh', // cookie only sent to this URL path
  });
}

async rotateRefreshToken(cookieValue: string, ipAddress: string, res: Response) {
  // Split on first colon: "userId:rawToken"
  const colonIdx = cookieValue.indexOf(':');
  if (colonIdx === -1) throw new UnauthorizedException();

  const userId = cookieValue.substring(0, colonIdx);
  const rawToken = cookieValue.substring(colonIdx + 1);

  const user = await this.userRepo
    .createQueryBuilder('user')
    .addSelect('user.refreshTokenHash')
    .where('user.id = :userId', { userId })
    .getOne();

  if (!user?.refreshTokenHash || !user.refreshTokenExpiresAt) {
    throw new UnauthorizedException();
  }

  if (user.refreshTokenExpiresAt < new Date()) throw new UnauthorizedException();

  const isValid = await bcrypt.compare(rawToken, user.refreshTokenHash);
  if (!isValid) {
    // Token reuse detected — invalidate session entirely
    await this.userRepo.update(userId, { refreshTokenHash: null, refreshTokenExpiresAt: null });
    throw new UnauthorizedException('Session invalidated. Please log in again.');
  }

  // Single-use: rotate immediately
  await this.generateRefreshToken(userId, res);
  return { accessToken: this.jwtService.sign({ sub: user.id, role: user.role }) };
}

async logout(userId: string, userRole: UserRole, ipAddress: string, res: Response): Promise<void> {
  await this.userRepo.update(userId, {
    refreshTokenHash: null,
    refreshTokenExpiresAt: null,
    // ASVS V3.3: the 8 h access token stops validating at logout, not at expiry (found by the Chapter 4 ASVS test)
    tokenVersion: () => 'token_version + 1',
  });
  res.clearCookie('refresh_token', { path: '/api/v1/auth/refresh' });
}
```

---

## 5. RBAC Guards (`Backend/src/auth/guards/`)

Every protected endpoint MUST have both `@UseGuards(JwtAuthGuard, RolesGuard)` and `@Roles(...)`. No exceptions.

```typescript
// roles.decorator.ts
import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';

export const Roles = (...roles: UserRole[]) => SetMetadata('roles', roles);

// roles.guard.ts
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>('roles', [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles) return false; // deny by default if no @Roles() decorator

    const { user } = context.switchToHttp().getRequest();
    if (!user) return false;

    return requiredRoles.includes(user.role);
  }
}

// Usage on every protected endpoint:
@Get('assets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.IT_PERSONNEL, UserRole.SYSTEM_ADMIN, UserRole.MANAGEMENT)
async findAll() {
  // ...
}
```

### Privilege Escalation Test (Required in Jest)

> **Implemented.** `Backend/test/security.e2e-spec.ts` covers all 8 scenarios from
> `docs/phases/PHASE-5-TESTING.md` Step 5.1 end-to-end (privilege escalation, no
> token, tampered JWT, account lockout, throttle config, audit-log immutability,
> input validation / SQLi, no credential fields in responses). Run it with
> `cd Backend && npm run test:e2e:local -- security.e2e-spec` (needs Docker); it
> also runs in CI's `backend-e2e` job. Add a per-endpoint 403 case here as each
> new guarded route lands — still owed for `PATCH /api/v1/users/:id/revoke-sessions`
> and `GET /api/v1/notifications/watcher-status` (both `SYSTEM_ADMIN`; covered at
> the controller-unit level, not yet in the e2e 403 sweep).

```typescript
it('should return 403 when Employee tries to access asset lifecycle endpoint', async () => {
  const employeeToken = generateTestToken(UserRole.EMPLOYEE);
  const res = await request(app.getHttpServer())
    .patch('/api/v1/assets/1/lifecycle')
    .set('Authorization', `Bearer ${employeeToken}`)
    .send({ status: 'issued' });

  expect(res.status).toBe(403);
});
```

---

## 6. Database Security

### 6.1 No Raw SQL — Zero Exceptions

```typescript
// WRONG — never do this
const assets = await this.dataSource.query(
  `SELECT * FROM assets WHERE division = '${division}'`
);

// CORRECT — always use TypeORM QueryBuilder or repository
const assets = await this.assetRepository
  .createQueryBuilder('asset')
  .where('asset.division = :division', { division })
  .getMany();

// ALSO CORRECT — repository method
const asset = await this.assetRepository.findOne({
  where: { propertyNumber }
});
```

### 6.2 Audit Log Table Constraints

The `audit_logs` table must have a PostgreSQL-level constraint blocking all modifications.
Add this to the schema migration:

```sql
-- Revoke UPDATE and DELETE on audit_logs at the database level
-- This is in addition to the application-level restriction
-- COA compliance: audit logs are permanent and immutable

REVOKE UPDATE, DELETE ON audit_logs FROM aimrs_app_user;

-- Also create a trigger to prevent any future UPDATE or DELETE
CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit log records cannot be modified or deleted. COA compliance requirement.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_immutability
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_modification();
```

### 6.3 Sensitive Fields in Logs

```typescript
// NEVER log these fields — add to NestJS logger config
const SENSITIVE_FIELDS = [
  'password',
  'passwordHash',
  'refreshTokenHash',
  'jwtSecret',
  'token',
  'authorization',
];

// When logging request/response objects, strip sensitive fields first
function sanitizeForLog(obj: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) =>
      !SENSITIVE_FIELDS.some(f => key.toLowerCase().includes(f.toLowerCase()))
    )
  );
}
```

---

## 7. Input Validation Rules

Every NestJS DTO must use `class-validator` decorators. No raw request body access.

```typescript
// Example: Create Asset DTO
import {
  IsString, IsNotEmpty, IsNumber, IsEnum,
  IsDateString, MaxLength, Min, IsOptional
} from 'class-validator';
import { AssetCondition, AssetClass, AssetType } from '../enums';

export class CreateAssetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  itemDescription: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  brand: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serialNumber: string;

  @IsNumber()
  @Min(0)
  acquisitionCost: number;

  @IsDateString()
  acquisitionDate: string;

  @IsEnum(AssetCondition)
  condition: AssetCondition;

  @IsEnum(AssetClass)
  assetClass: AssetClass;

  @IsEnum(AssetType)
  assetType: AssetType;

  // Add @MaxLength to every string field
  // Add @Min(0) to every number field
  // Use @IsEnum() for every field with a fixed set of values
}
```

### QR Code Scan Input — Treat as Untrusted

```typescript
// QR scan endpoint — extra validation required
@Post('qr-scan')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.IT_PERSONNEL)
async scanQr(@Body() body: { qrValue: string }) {
  // Sanitize: QR values should only be UUIDs or a defined format
  const QR_PATTERN = /^[A-Z]{3}-[0-9]{4}-[A-Z0-9]{8}$/; // match your QR format

  if (!QR_PATTERN.test(body.qrValue)) {
    throw new BadRequestException('Invalid QR code format');
    // SVC: Deliver and Support — reject malformed scan inputs
  }

  return this.assetService.findByQrCode(body.qrValue);
}
```

---

## 8. Error Response Standard

Every error response must follow the envelope format. Never expose internal details.

```typescript
// Global exception filter — registered in main.ts via app.useGlobalFilters()
// Backend/src/common/filters/http-exception.filter.ts

import {
  ExceptionFilter, Catch, ArgumentsHost,
  HttpException, HttpStatus, Logger
} from '@nestjs/common';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Log the real error internally (never send to client)
    this.logger.error(
      `${request.method} ${request.url} — ${status}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    // Send only safe generic message to client
    const safeMessages: Record<number, string> = {
      400: 'Invalid request data.',
      401: 'Authentication required.',
      403: 'You do not have permission to perform this action.',
      404: 'The requested resource was not found.',
      429: 'Too many requests. Please wait before trying again.',
      500: 'An unexpected error occurred. Please contact your system administrator.',
    };

    response.status(status).json({
      data: null,
      message: safeMessages[status] ?? 'An error occurred.',
      statusCode: status,
      // Never include: stack trace, query text, table names, file paths
    });
  }
}
```

Already registered in `main.ts` via `app.useGlobalFilters(new GlobalExceptionFilter())`.

---

## 9. Audit Trail Logging (Every State Change)

Every action that modifies data must create an audit log entry. This is not optional.

```typescript
// Backend/src/audit/audit.service.ts

export interface AuditLogEntry {
  userId: string;
  userRole: UserRole;
  actionType: AuditAction;
  recordId: string;
  recordTable: string;
  ipAddress: string;
  metadata?: Record<string, unknown>; // before/after state, optional
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
  ) {}

  async log(entry: AuditLogEntry): Promise<void> {
    // INSERT only — never UPDATE or DELETE
    // SVC: Improve — every transaction creates an immutable record
    await this.auditLogRepository.insert({
      ...entry,
      createdAt: new Date(),
    });
  }
}

// Required audit events — log ALL of these. The enum below is copied from the source (34 values as of
// 2026-10-16); the file wins if they ever differ. A new value is also a Postgres enum change: it needs a
// schema file in Database/schemas/ (CLAUDE.md §11 #11).
// IMPORTANT: the real enum (packages/shared/src/enums/index.ts) is lowercase
// snake_case, not the illustrative UPPER_CASE shown in early drafts of this
// doc. audit_logs.action is a native Postgres enum column — an uppercase
// literal here doesn't just fail an equality check, it throws a DB-level
// enum-cast error. A 2026-08-21 sweep found and fixed several real, live
// instances of frontend code written against this now-corrected wrong
// casing (audit-trail filters, notification-type checks) — copy the real
// enum below, never retype these values by hand.
export enum AuditAction {
  // Asset actions
  ASSET_CREATED         = 'asset_created',
  ASSET_UPDATED         = 'asset_updated',
  ASSET_ISSUED          = 'asset_issued',
  ASSET_RETURNED        = 'asset_returned',
  ASSET_TRANSFERRED     = 'asset_transferred',
  ASSET_FLAGGED_REPAIR  = 'asset_flagged_repair',
  ASSET_FLAGGED_DISPOSAL= 'asset_flagged_disposal',
  ASSET_DISPOSED        = 'asset_disposed',
  QR_GENERATED          = 'qr_generated',
  // Requisition actions
  REQUISITION_SUBMITTED = 'requisition_submitted',
  REQUISITION_APPROVED  = 'requisition_approved',
  REQUISITION_REJECTED  = 'requisition_rejected',
  REQUISITION_ON_HOLD   = 'requisition_on_hold',
  REQUISITION_FULFILLED = 'requisition_fulfilled',
  REQUISITION_CANCELLED = 'requisition_cancelled',
  // Auth actions
  USER_LOGIN       = 'user_login',
  USER_LOGOUT      = 'user_logout',
  USER_LOGIN_FAILED= 'user_login_failed',
  USER_LOCKED      = 'user_locked',
  // Admin actions
  USER_CREATED     = 'user_created',
  USER_UPDATED     = 'user_updated',
  USER_DEACTIVATED = 'user_deactivated',
  ROLE_ASSIGNED    = 'role_assigned',
  // Report actions
  REPORT_GENERATED = 'report_generated',
  FORM_GENERATED   = 'form_generated',

  SYSTEM_CONFIG_UPDATED = 'system_config_updated',
  REQUISITION_REASSIGNED = 'requisition_reassigned',
  // Return / incident request actions
  ASSET_REQUEST_SUBMITTED = 'asset_request_submitted',
  ASSET_REQUEST_APPROVED  = 'asset_request_approved',
  ASSET_REQUEST_REJECTED  = 'asset_request_rejected',
  ASSET_REQUEST_COMPLETED = 'asset_request_completed',
  ASSET_REQUEST_CANCELLED = 'asset_request_cancelled',
  REPAIR_UPDATED = 'repair_updated',     // custodian logged progress on an open repair
  REPAIR_COMPLETED = 'repair_completed', // repaired or found unrepairable
}
```

### How to Extract IP from Request

Set `TRUST_PROXY` (Express `trust proxy` in `main.ts`) and read **`req.ip`** —
it then reflects `X-Forwarded-For` instead of the reverse-proxy's own address,
so audit entries record the real client. Without `trust proxy`, `req.ip` is the
proxy for every request (§8.3 requires the client IP on every audit entry).

```typescript
// main.ts — opt-in so a directly-exposed server can't be fed a spoofed header
const trustProxy = process.env.TRUST_PROXY;
if (trustProxy && trustProxy !== 'false' && trustProxy !== '0') {
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
}

// controllers — just pass req.ip
this.auditService.log({ /* ... */ ipAddress: req.ip });
```

Every endpoint, **including login, refresh and logout**, uses `req.ip` (fixed
2026-10-14: the auth endpoints used to take the first entry of the client-supplied
`X-Forwarded-For`, so anyone could write any address into the audit log). Never
read that header yourself.

---

## 10. Frontend Security (`Frontend/`)

### 10.1 Token Storage

```typescript
// CORRECT — access token in memory only (React state or context)
// Never in localStorage or sessionStorage

// In auth context:
const [accessToken, setAccessToken] = useState<string | null>(null);

// On login response:
setAccessToken(response.data.accessToken); // store in memory

// On page refresh — use the httpOnly cookie refresh token to silently re-issue
// Call /api/v1/auth/refresh on app load if no accessToken in state
```

### 10.2 Axios Instance with Token Injection

```typescript
// Frontend/lib/api-client.ts
import axios from 'axios';

export const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL,
  withCredentials: true, // sends httpOnly cookies automatically
});

// Attach access token from memory on every request
apiClient.interceptors.request.use((config) => {
  const token = getAccessTokenFromMemory(); // from auth context
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auto-refresh on 401
apiClient.interceptors.response.use(
  (res) => res,
  async (error) => {
    if (error.response?.status === 401 && !error.config._retry) {
      error.config._retry = true;
      const newToken = await refreshAccessToken(); // calls /auth/refresh
      error.config.headers.Authorization = `Bearer ${newToken}`;
      return apiClient(error.config);
    }
    return Promise.reject(error);
  },
);
```

### 10.3 Role-Based Route Protection (Next.js)

```typescript
// Frontend/middleware.ts — Next.js middleware
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const ROLE_ROUTES: Record<string, string[]> = {
  '/employee': ['EMPLOYEE', 'SUPERVISOR', 'IT_PERSONNEL', 'SYSTEM_ADMIN'],
  '/supervisor': ['SUPERVISOR', 'SYSTEM_ADMIN'],
  '/it-personnel': ['IT_PERSONNEL', 'SYSTEM_ADMIN'],
  '/admin': ['SYSTEM_ADMIN'],
  '/management': ['MANAGEMENT', 'SYSTEM_ADMIN'],
};

export function middleware(request: NextRequest) {
  // Note: frontend route protection is UX only
  // All real enforcement happens at the NestJS API level
  // This just prevents accidental navigation — not a security control
  const userRole = request.cookies.get('user_role')?.value;
  const path = request.nextUrl.pathname;

  for (const [route, allowedRoles] of Object.entries(ROLE_ROUTES)) {
    if (path.startsWith(route) && userRole && !allowedRoles.includes(userRole)) {
      return NextResponse.redirect(new URL('/unauthorized', request.url));
    }
  }

  return NextResponse.next();
}
```

---

## 11. Environment Variables Reference

All required environment variables. Never commit `.env` files.

Canonical template: **`Backend/.env.example`** (copy to `Backend/.env`).

```bash
# Backend/.env

# Database
DATABASE_URL=postgresql://user:password@host:5432/aimrs_db

# DB TLS. Unset = verified SSL (Supabase, managed prod Postgres — the secure
# default). 'disable' = no SSL (local docker-compose / CI Postgres). 'no-verify'
# = SSL but certificate NOT validated — only for a dev machine behind a
# TLS-intercepting proxy; set it here, NEVER in code. Replaced the old
# `rejectUnauthorized: false` hardcode in app.module.ts.
DATABASE_SSL=

# Connection pool ceiling (keep <= Postgres max_connections)
DB_POOL_MAX=20

# JWT — must be at least 32 random characters (Joi validation enforces this at startup)
# Generate with: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_SECRET=<minimum-64-character-random-string>
JWT_REFRESH_SECRET=<another-64-character-random-string>
JWT_EXPIRES_IN=8h

# CORS
ALLOWED_ORIGIN=http://localhost:3000  # Next.js URL

# Reverse-proxy trust — number of hops. Set to 1 in production (TLS terminates
# at CICC IT's proxy) so req.ip / audit-log IPs are the real client, not the
# proxy. Leave unset/0 when the app is directly exposed (X-Forwarded-For is
# spoofable otherwise).
TRUST_PROXY=

# Environment
NODE_ENV=development  # set to 'production' on CICC servers

# Supabase (dev/test only — remove before production deployment)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key

# Rate limiting — per IP. Now actually wired (ThrottlerModule.forRootAsync).
THROTTLE_TTL=60000
THROTTLE_LIMIT=60

# Frontend/.env.local
NEXT_PUBLIC_API_URL=http://localhost:3001/api
```

---

## 12. Security Acceptance Criteria (Every User Story)

Add these checkboxes to every sprint user story before marking it done.
Claude Code must verify all of these before considering a feature complete:

```
Security Checklist — required for every story:

[ ] @UseGuards(JwtAuthGuard, RolesGuard) + @Roles() on every new endpoint
[ ] Audit log entry created for every state-changing action
[ ] DTO with class-validator decorators on every request body
[ ] No raw SQL — TypeORM QueryBuilder or repository methods only
[ ] Error response uses GlobalExceptionFilter envelope format
[ ] Sensitive fields (password, tokens) never appear in logs or responses
[ ] Rate limiting applied (login endpoint gets stricter @Throttle override)
[ ] New DB table with sensitive data: REVOKE UPDATE, DELETE from app user
[ ] Jest test: wrong role returns 403 on new endpoint
[ ] Jest test: audit log entry is created for state-changing action
[ ] npm run lint — zero ESLint security plugin errors before merge
[ ] npm run secretlint — zero hardcoded credentials in committed files
[ ] npm run audit:check — zero HIGH/CRITICAL CVEs in dependencies before deploy
```

---

## 13. OWASP ASVS Mapping

These are the OWASP ASVS Level 1 controls and how AIMRS implements each.
Reference this in your capstone testing chapter.

| OWASP ASVS Control | AIMRS Implementation |
|---|---|
| V2.1 — Password security | bcrypt 12 rounds, enforced in AuthService |
| V2.2 — General authenticator security | Account lockout after 5 attempts, 30-min unlock |
| V2.3 — Authenticator lifecycle | JWT 8h expiry, refresh token rotation |
| V3.3 — Token-based session management | Access token in memory, refresh in httpOnly cookie |
| V3.5 — Token-based stateless sessions | JWT signed with strong secret, validated on every request |
| V4.1 — General access control | RBAC via RolesGuard on all endpoints, deny-by-default |
| V4.2 — Operation-level access control | @Roles() decorator on every protected endpoint |
| V5.1 — Input validation | class-validator DTOs, whitelist: true in ValidationPipe |
| V5.3 — Output encoding | GlobalExceptionFilter strips internal details |
| V7.1 — Log content | AuditService logs all state changes, sensitive fields stripped |
| V7.3 — Log protection | audit_logs: append-only, DB-level trigger prevents modification |
| V8.1 — General data protection | Data minimization: only required fields collected |
| V9.1 — Communications security | HTTPS enforced in production (CICC-managed TLS) |
| V13.1 — Generic web service security | Helmet headers, CORS restricted to frontend origin |
| V13.4 — GraphQL / REST | Global ValidationPipe, response envelope, no stack traces |
| V4.1 — Scope, not just role | Asset-type scope (`resolveAssetTypeScope`) on every asset read and write; `/audit/record/:id` answers only for assets inside the caller's scope (a user's login trail or an out-of-scope asset is 403) |
| V11.1 — Business logic: segregation of duties | A requisition is never routed to or decided by its requester; a custodian never fulfils or holds their own requisition or request (403), the System Administrator is the fallback for exactly those |
| V11.1 — Business logic: server-side rules | The server, not the form, enforces request date rules, one open case per asset, replacement eligibility, state-machine transitions and a real reason (10+ characters) to reject |
| V12.1 — File upload | Returns & Incidents attachments: at most 3 files of 5 MB, JPG / PNG / WEBP / PDF, **type checked by magic bytes** (a renamed file is refused), stored as `bytea` with `select: false` so a list query never loads them |
| V3.2 — Session binding | `tokenVersion` invalidates every older token on a new login, a password reset or a force sign-out; the client shares one refresh so parallel requests cannot invalidate each other |
| V7.2 — Log integrity of origin | The audit IP is `req.ip` with `TRUST_PROXY`, never a client-supplied header |

---

## 14. Controls Added Since This Contract Was First Written

The sections above are the original contract. These controls came from later verification passes (2026-10-14 → 2026-10-16) and are implemented and tested; keep them when refactoring.

| Control | Where | Verified by |
|---|---|---|
| The audit IP is `req.ip` everywhere, with `TRUST_PROXY` | `auth.controller.ts`, `main.ts` | `auth.controller.spec.ts` |
| `/audit/record/:recordId` is scoped to the caller's asset types; the admin-only `/audit/user/:id` cannot be reached through it | `audit.service.ts` `findRecordHistory` | `audit-record-scope.e2e-spec.ts` |
| `GET /users` and `GET /users/:id` are System Administrator only (the directory is not for the Asset Custodian) | `users.controller.ts` | `users.controller.spec.ts` (pins every route's roles) |
| The demo RBAC endpoints in the auth controller were removed | `auth.controller.ts` | removal; nothing calls them |
| Each role's workspace shell renders only for users of that role (an `AppShell` role guard), not just the menu | `Frontend/components/shell/AppShell.tsx` | code review; no dedicated test yet |
| One shared token refresh: parallel requests no longer invalidate each other and log the user out | `Frontend/lib/api/client.ts`, `single-flight.ts` | `single-flight.spec.ts` |
| A superseded session's rejected refresh carries its own audit reason and is not counted as a failed login | `audit-reasons.ts`, `admin.service.ts` | `admin.service.spec.ts` |
| The admin dashboard never shows "all clear" when its statistics failed to load | `AdminWorkspace`, `lib/admin-attention.ts` | `admin-attention.spec.ts` |
| Requisition numbers are allocated under a lock (six simultaneous submits no longer 500) | `requisitions.service.ts` | `requisitions.service.spec.ts`, `requisition-workflow.e2e-spec.ts` |
| Form numbers are allocated atomically with the stored form (no duplicates, no gaps) | `document-numbers.ts` | `document-numbers.e2e-spec.ts` |
| Attachment upload: count, size and **magic-byte** type checks; stored with `select: false` | `asset-requests`, `attachment-files.ts` | `asset-requests.service.spec.ts`, `asset-requests.controller.spec.ts` |
| Segregation of duties for requisitions and requests (see ASVS V11.1 above) | `requisitions.service.ts`, `asset-requests.service.ts` | `property-requisitions.e2e-spec.ts` (proven against both the current Asset Custodian role and the legacy Property Custodian / IT Personnel values), `requisition-workflow.e2e-spec.ts` |
| The server runs on CICC time (Asia/Manila), so day boundaries and the daily jobs are right in a UTC container | `common/app-time-zone.ts`, `main.ts` | `app-time-zone.spec.ts` |
| Database function `search_path` pinned (Supabase advisor lint 0011) | `015_function_search_path.sql` | applied to dev |
| Names, not ids, in the audit screens, and only for people (CLAUDE.md §8.4) | `audit.service.ts` `withNames` | `audit.service.spec.ts` |
| A retired role cannot come back: no controller route grants `property_officer`, the API refuses to assign it, and the scope helper never treats it as unscoped | `common/retired-roles.spec.ts` scans every controller; `ASSIGNABLE_USER_ROLES` in `packages/shared`; `017_retire_property_officer.sql` | `retired-roles.spec.ts`, `user.dto.spec.ts`, `property-requisitions.e2e-spec.ts` |
| A request body over the size limit, malformed JSON, a value too long for its column, a duplicate unique value (property number, employee ID, email) and a number outside its column are answered 413 / 400 / 400 / 409 / 400 with a message that names no column, constraint or table; before, all were a bare 500 | `common/filters/http-exception.filter.ts` | `http-exception.filter.spec.ts` |
| Text fields are bounded to the size of their column, so an over-long value is a 400 that names the field (and cost / counts to what `NUMERIC(12,2)` / `INT` hold); the form DTO's free text is bounded too | `common/field-limits.ts`, the asset, user and form DTOs | `asset-dto-limits.spec.ts`, `user.dto.spec.ts`, `generate-form.dto.spec.ts` |
| The audit log CSV export defuses cells that start with `=`, `+`, `-` or `@` (CSV / formula injection through a crafted account name or record label) and carries a UTF-8 byte-order mark | `Frontend/lib/csv.ts` | `csv.spec.ts` |
| A record printout (the paper copy of a requisition, request or repair) is readable only by someone who can already read that record, and never through the forms archive: the owning service checks access before `createRecordPrint` draws anything, a print of record A is a 404 under record B, the unscoped archive list and `GET /reports/forms/:id/download` exclude `RECORD_PRINT`, and the generic generator refuses it | `requisitions.service.ts`, `asset-requests.service.ts`, `asset-repairs.service.ts` (`assertCanPrint`), `reports.service.ts` | `record-printouts.e2e-spec.ts` (access matrix, cross-record 404, archive exclusion), `reports.service.spec.ts` |
| Each printout gets its own running number (`PR-YYYY-NNNN`, allocated in the same transaction as the stored PDF, so no gaps and no duplicates) and a verification code; every print is audited (`FORM_GENERATED`) with who printed it, and a later print says REPRINT. The repair routes list their roles by hand, because `Object.values(UserRole)` would grant the retired Property Officer | `document-numbers.ts`, `repairs.controller.ts` | `record-printouts.e2e-spec.ts`, `retired-roles.spec.ts` |

**Known gaps in this area:** the auth events *failed login, lockout, refresh-token reuse and logout* still use fire-and-forget audit calls (`void this.auditService.log(...)`), so a database blip at that exact moment loses the entry silently; the dev credentials in the docs are in a public repo and must be rotated before handover; no OWASP ZAP scan has been run yet (`docs/phases/PHASE-5-TESTING.md`).

---

*This file is the security implementation contract for AIMRS.
Always read it before implementing any backend feature.
If a feature cannot be implemented while satisfying all items in Section 12, stop and raise it with the team before proceeding.*
