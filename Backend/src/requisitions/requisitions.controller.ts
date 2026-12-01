import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { RequisitionsService } from './requisitions.service';
import { CreateRequisitionDto } from './dto/create-requisition.dto';
import {
  ApproveRequisitionDto,
  RejectRequisitionDto,
  FulfillRequisitionDto,
} from './dto/approval.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../../../packages/shared/src/enums';
import { UserEntity } from '../users/entities/user.entity';
import { withoutStockHints } from './stock-visibility';

interface AuthReq {
  user: UserEntity;
  ip: string;
}

// SVC: Engage & Design and Transition — requisition lifecycle

@Controller('v1/requisitions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RequisitionsController {
  constructor(private readonly svc: RequisitionsService) {}

  /**
   * GET /api/v1/requisitions
   * Role-filtered:
   *   EMPLOYEE       → own requisitions
   *   SUPERVISOR     → pending_supervisor assigned to them
   *   IT_PERSONNEL   → pending_fulfillment + on_hold
   *   ADMIN/MGMT     → all
   */
  @Get()
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findAll(
    @Req() req: AuthReq,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('status') status?: string,
    @Query('view') view?: string,
  ) {
    const result = await this.svc.findAll(
      req.user.id,
      req.user.role,
      +page,
      +limit,
      status,
      view === 'fulfillment',
    );
    return {
      message: 'Requisitions retrieved',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * GET /api/v1/requisitions/mine
   * All of the authenticated user's own requisitions (any role).
   */
  @Get('issued-supplies')
  @Roles(UserRole.ASSET_CUSTODIAN)
  async issuedSupplies(
    @Query('page') page = '1',
    @Query('search') search = '',
    @Query('sort') sort = 'newest',
  ) {
    const pageNumber = Math.max(1, Number.parseInt(page, 10) || 1);
    return {
      message: 'Issued supplies retrieved',
      data: await this.svc.findIssuedSupplies(
        pageNumber,
        search.trim(),
        sort === 'oldest' ? 'ASC' : 'DESC',
      ),
    };
  }

  @Get('mine')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findMine(
    @Req() req: AuthReq,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    const result = await this.svc.findMine(req.user.id, +page, +limit);
    return {
      message: 'My requisitions retrieved',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * GET /api/v1/requisitions/decided
   * The requisitions this approver has approved or rejected, newest decision
   * first — the history that GET / (pending only) does not return.
   * Declared before `:id` so the literal path is not parsed as a UUID.
   */
  @Get('decided')
  @Roles(UserRole.SUPERVISOR, UserRole.SYSTEM_ADMIN)
  async findDecided(
    @Req() req: AuthReq,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    const result = await this.svc.findDecidedBy(req.user.id, +page, +limit);
    return {
      message: 'Decided requisitions retrieved',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * GET /api/v1/requisitions/fulfilment-fallback
   * Open requisitions filed by the custodian who would fulfil them - kept out of
   * that custodian's own queue (segregation of duties), so the System
   * Administrator is the fallback, for exactly these. Declared before `:id`.
   */
  @Get('fulfilment-fallback')
  @Roles(UserRole.SYSTEM_ADMIN)
  async findFulfilmentFallback() {
    const result = await this.svc.fulfilmentFallback();
    return {
      message: 'Requisitions awaiting the fallback fulfiller',
      data: result,
    };
  }

  /**
   * GET /api/v1/requisitions/stats
   * Per-user counts by status + role-specific extras.
   * Employee → own counts. Supervisor → + pending queue. IT → + fulfillment queue.
   */
  @Get('stats')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async getStats(@Req() req: AuthReq) {
    const result = await this.svc.getStats(req.user.id, req.user.role);
    return { message: 'Requisition statistics retrieved', data: result };
  }

  /**
   * GET /api/v1/requisitions/replacement-review
   * Replacement requisitions with their justification, plus held assets that
   * already qualify for one. Read-only oversight, scoped by asset type.
   * Declared before `:id` so the literal path is not parsed as a UUID.
   */
  @Get('replacement-review')
  @Roles(
    UserRole.PROPERTY_CUSTODIAN,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
  )
  async replacementReview(@Req() req: AuthReq) {
    const result = await this.svc.replacementReview(req.user.role);
    return { message: 'Replacement review retrieved', data: result };
  }

  /**
   * GET /api/v1/requisitions/:id
   * Full detail including approval timeline.
   */
  @Get(':id')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthReq) {
    const result = await this.svc.findOneForView(
      id,
      req.user.id,
      req.user.role,
    );
    return {
      message: 'Requisition retrieved',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * GET /api/v1/requisitions/:id/documents/:formId
   * A COA document generated for this requisition (the replacement's return
   * receipt). Same read access as GET /:id, so the requester can download it.
   */
  @Get(':id/documents/:formId')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async document(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('formId', ParseUUIDPipe) formId: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const doc = await this.svc.getDocument(
      id,
      formId,
      req.user.id,
      req.user.role,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(doc.buffer.length),
      'Content-Disposition': `attachment; filename="${doc.formType}-${doc.requestNumber}.pdf"`,
      'Cache-Control': 'private, no-store',
    });
    res.end(doc.buffer);
  }

  /**
   * POST /api/v1/requisitions/:id/print
   * A numbered paper copy of this requisition (what it is, every step so far, signature lines). Anyone who
   * may see the requisition may print it; each print is stored, numbered and audited, and a later one is
   * marked REPRINT.
   */
  @Post(':id/print')
  @HttpCode(HttpStatus.OK)
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async print(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const doc = await this.svc.printRecord(
      id,
      req.user.id,
      req.user.role,
      req.ip,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(doc.buffer.length),
      'Content-Disposition': `inline; filename="${doc.documentNumber}.pdf"`,
      'X-Document-Number': doc.documentNumber ?? '',
      'Cache-Control': 'private, no-store',
    });
    res.end(doc.buffer);
  }

  /** GET /api/v1/requisitions/:id/prints - the prints made of this requisition (same read access). */
  @Get(':id/prints')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async prints(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthReq) {
    const data = await this.svc.listPrints(id, req.user.id, req.user.role);
    return { message: 'Printouts retrieved', data };
  }

  /**
   * POST /api/v1/requisitions
   * Submit a new requisition - Employee, Supervisor, IT Personnel, Property
   * Custodian. Management (read-only oversight) and the System Administrator
   * (who can approve any requisition) do not file.
   * Status on creation: pending_supervisor
   */
  @Post()
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async create(@Body() dto: CreateRequisitionDto, @Req() req: AuthReq) {
    const result = await this.svc.create(
      dto,
      req.user.id,
      req.user.role,
      req.ip,
    );
    return {
      message: `Requisition ${result.requestNumber} submitted successfully`,
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * POST /api/v1/requisitions/:id/approve
   * Supervisor approves → status: pending_fulfillment
   * Notifies requester + all IT Personnel
   */
  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPERVISOR, UserRole.SYSTEM_ADMIN)
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveRequisitionDto,
    @Req() req: AuthReq,
  ) {
    const result = await this.svc.approve(
      id,
      req.user.id,
      req.user.role,
      dto,
      req.ip,
    );
    return {
      message: 'Requisition approved',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * POST /api/v1/requisitions/:id/reject
   * Supervisor rejects → status: rejected
   * Comments required. Notifies requester.
   */
  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPERVISOR, UserRole.SYSTEM_ADMIN)
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRequisitionDto,
    @Req() req: AuthReq,
  ) {
    const result = await this.svc.reject(
      id,
      req.user.id,
      req.user.role,
      dto,
      req.ip,
    );
    return {
      message: 'Requisition rejected',
      data: withoutStockHints(result, req.user.role),
    };
  }

  /**
   * POST /api/v1/requisitions/:id/hold
   * IT Personnel flags asset unavailable → status: on_hold
   * Notifies requester.
   */
  @Post(':id/hold')
  @HttpCode(HttpStatus.OK)
  // The System Administrator only for a custodian's own requisition (the service
  // refuses any other).
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
    UserRole.SYSTEM_ADMIN,
  )
  async putOnHold(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('reason') reason: string,
    @Req() req: AuthReq,
  ) {
    const result = await this.svc.putOnHold(
      id,
      req.user.id,
      req.user.role,
      reason,
      req.ip,
    );
    return { message: 'Requisition placed on hold', data: result };
  }

  /**
   * POST /api/v1/requisitions/:id/fulfill
   * IT Personnel fulfills → status: fulfilled
   * Links asset IDs to line items. Notifies requester.
   */
  @Post(':id/fulfill')
  @HttpCode(HttpStatus.OK)
  // The System Administrator only for a custodian's own requisition (the service
  // refuses any other).
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
    UserRole.SYSTEM_ADMIN,
  )
  async fulfill(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FulfillRequisitionDto,
    @Req() req: AuthReq,
  ) {
    const result = await this.svc.fulfill(
      id,
      req.user.id,
      req.user.role,
      dto,
      req.ip,
    );
    return { message: 'Requisition fulfilled successfully', data: result };
  }
}
