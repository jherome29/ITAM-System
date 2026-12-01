import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  ParseUUIDPipe,
  ParseIntPipe,
  DefaultValuePipe,
  BadRequestException,
  HttpCode,
  HttpStatus,
  UploadedFile,
  UseInterceptors,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AssetsService, type UploadedAssetPhoto } from './assets.service';
import { CreateAssetDto } from './dto/create-asset.dto';
import { EmployeeItemNamesDto } from './dto/employee-item-names.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';
import { UpdateLifecycleDto } from './dto/update-lifecycle.dto';
import {
  DisposalDecisionDto,
  DisposalRecommendationDto,
} from './dto/disposal.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { resolveAssetTypeScope } from '../common/utils/asset-type-scope.util';
import { UserRole } from '../../../packages/shared/src/enums';
import { UserEntity } from '../users/entities/user.entity';
import { ReportsService } from '../reports/reports.service';

interface AuthenticatedRequest {
  user: UserEntity;
  ip: string;
}

// SVC: Obtain/Build & Deliver and Support — asset registry and lifecycle management
// Primary role: IT Personnel. Read access: Admin, Management.

@Controller('v1/assets')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AssetsController {
  constructor(
    private readonly assetsService: AssetsService,
    private readonly reportsService: ReportsService,
  ) {}

  /**
   * GET /api/v1/assets
   * Full inventory list — paginated.
   * Roles: IT Personnel, System Admin, Management, Property Custodian
   */
  @Get()
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findAll(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('assetType') assetType?: string,
    @Query('assetClass') assetClass?: string,
    @Query('view') view?: string,
    @Req() req?: AuthenticatedRequest,
  ) {
    const assetTypeScope = req
      ? resolveAssetTypeScope(req.user.role)
      : undefined;
    const result = await this.assetsService.findAll(
      +page,
      +limit,
      search,
      status,
      assetTypeScope,
      assetType,
      assetClass,
      view === 'custody',
      view === 'disposal',
      view === 'inventory',
    );
    return { message: 'Assets retrieved successfully', data: result };
  }

  @Get('disposal-cases')
  @Roles(UserRole.MANAGEMENT, UserRole.ASSET_CUSTODIAN)
  async listDisposalCases(
    @Req() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('search') search?: string,
  ) {
    if (page < 1 || limit < 1 || limit > 200) {
      throw new BadRequestException(
        'Provide a positive page and a limit from 1 to 200.',
      );
    }
    const data = await this.assetsService.listDisposalCases(
      page,
      limit,
      req.user.role,
      search,
    );
    return { message: 'Disposal cases retrieved', data };
  }

  /**
   * GET /api/v1/assets/catalogue
   * Available assets only.
   * Roles: Asset Custodian only (and the legacy custodian values, which
   * RolesGuard treats as the same role). Requesters describe what they need
   * instead of browsing stock (CICC, 2026-12-01).
   */
  @Get('catalogue')
  @Roles(UserRole.ASSET_CUSTODIAN)
  async findCatalogue(@Query('page') page = 1, @Query('limit') limit = 20) {
    const result = await this.assetsService.findCatalogue(+page, +limit);
    return { message: 'Available assets retrieved', data: result };
  }

  /**
   * GET /api/v1/assets/catalogue/items?search=&assetType=&assetClass=&limit=
   * Grouped requestable inventory — one row per item with an availability
   * count. No cost / serial / property numbers.
   * Roles: Asset Custodian only. Employees and Approving Officers no longer see
   * stock (403): they describe what they need and the custodian matches it.
   * SVC: Design & Transition — least privilege
   */
  @Get('catalogue/items')
  @Roles(UserRole.ASSET_CUSTODIAN)
  async findCatalogueItems(
    @Query('search') search?: string,
    @Query('assetType') assetType?: string,
    @Query('assetClass') assetClass?: string,
    @Query('limit') limit?: string,
  ) {
    const items = await this.assetsService.findCatalogueItems({
      search,
      assetType,
      assetClass,
      limit: limit ? +limit : undefined,
    });
    return { message: 'Catalogue items retrieved', data: items };
  }

  @Get('catalogue/item-names')
  @Roles(UserRole.EMPLOYEE)
  async findEmployeeItemNames(@Query() query: EmployeeItemNamesDto) {
    const data = await this.assetsService.findEmployeeItemNames(
      query.assetType,
      query.search,
    );
    return { message: 'Item names retrieved', data };
  }

  /**
   * GET /api/v1/assets/stats
   * Grouped asset counts by status, class, and type.
   * Powers the IT Personnel and Management dashboards.
   * Roles: IT Personnel, System Admin, Management, Property Custodian
   */
  @Get('stats')
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async getStats(@Req() req: AuthenticatedRequest) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const result = await this.assetsService.getStats(assetTypeScope);
    return { message: 'Asset statistics retrieved', data: result };
  }

  @Get(':id/photo')
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async getPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const photo = await this.assetsService.getPhoto(
      id,
      resolveAssetTypeScope(req.user.role),
    );
    res.set({
      'Content-Type': photo.mimeType,
      'Content-Length': String(photo.data.length),
      'Cache-Control': 'private, max-age=300',
    });
    res.send(photo.data);
  }

  @Post(':id/photo')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { files: 1, fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedAssetPhoto,
    @Req() req: AuthenticatedRequest,
  ) {
    const asset = await this.assetsService.savePhoto(
      id,
      file,
      req.user.id,
      req.user.role,
      req.ip,
      resolveAssetTypeScope(req.user.role),
    );
    return { message: 'Device photo saved successfully', data: asset };
  }

  @Delete(':id/photo')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async deletePhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const asset = await this.assetsService.deletePhoto(
      id,
      req.user.id,
      req.user.role,
      req.ip,
      resolveAssetTypeScope(req.user.role),
    );
    return { message: 'Device photo removed', data: asset };
  }

  /**
   * GET /api/v1/assets/mine
   * Assets currently assigned to the caller (custodianId = me) — backs the
   * employee "My Assigned Assets" view. Any role can hold an asset, and the
   * filter is the caller's own id, so no asset-type scope applies.
   */
  @Get('mine')
  @Roles(
    UserRole.EMPLOYEE,
    UserRole.SUPERVISOR,
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
  )
  async findMine(@Req() req: AuthenticatedRequest) {
    const data = await this.assetsService.findMine(req.user.id);
    return { message: 'Assigned assets retrieved', data };
  }

  /**
   * GET /api/v1/assets/:id
   * Single asset with full lifecycle history.
   * Roles: IT Personnel, System Admin, Management, Property Custodian
   */
  @Get('tag-lookup')
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findByInventoryTag(
    @Query('value') value: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const data = await this.assetsService.findByInventoryTag(
      value,
      resolveAssetTypeScope(req.user.role),
    );
    return { message: 'Asset retrieved successfully', data };
  }

  @Post(':id/print')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async printCustody(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const record = await this.assetsService.custodyPrintRecord(
      id,
      resolveAssetTypeScope(req.user.role),
    );
    const { form, buffer } = await this.reportsService.createRecordPrint(
      record,
      {
        id: req.user.id,
        name: `${req.user.firstName} ${req.user.lastName}`.trim(),
        role: req.user.role,
      },
      req.ip,
    );
    this.sendCustodyPdf(res, buffer, form.documentNumber);
  }

  @Get(':id/prints')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async custodyPrints(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.assetsService.findOne(id, resolveAssetTypeScope(req.user.role));
    return {
      message: 'Printouts retrieved',
      data: await this.reportsService.recordPrints('custody', id),
    };
  }

  @Get(':id/prints/:formId')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async custodyPrintFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('formId', ParseUUIDPipe) formId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    await this.assetsService.findOne(id, resolveAssetTypeScope(req.user.role));
    const { documentNumber, buffer } = await this.reportsService.recordPrintPdf(
      'custody',
      id,
      formId,
    );
    this.sendCustodyPdf(res, buffer, documentNumber);
  }

  private sendCustodyPdf(
    res: Response,
    buffer: Buffer,
    documentNumber: string | null,
  ) {
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(buffer.length),
      'Content-Disposition': `inline; filename="${documentNumber ?? 'custody-record'}.pdf"`,
      'X-Document-Number': documentNumber ?? '',
      'Cache-Control': 'private, no-store',
    });
    res.end(buffer);
  }

  @Get(':id')
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const asset = await this.assetsService.findOne(id, assetTypeScope);
    return { message: 'Asset retrieved successfully', data: asset };
  }

  /**
   * POST /api/v1/assets
   * Register a new asset with all required CICC fields (section 5.3).
   * Roles: IT Personnel, Property Custodian
   * SVC: Obtain/Build
   */
  @Post()
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async create(@Body() dto: CreateAssetDto, @Req() req: AuthenticatedRequest) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const asset = await this.assetsService.create(
      dto,
      req.user.id,
      req.user.role,
      req.ip,
      assetTypeScope,
    );
    return { message: 'Asset registered successfully', data: asset };
  }

  /**
   * PATCH /api/v1/assets/:id
   * Update editable asset fields. Does NOT change lifecycle status.
   * Roles: IT Personnel, Property Custodian
   */
  @Patch(':id')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAssetDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const asset = await this.assetsService.update(
      id,
      dto,
      req.user.id,
      req.user.role,
      req.ip,
      assetTypeScope,
    );
    return { message: 'Asset updated successfully', data: asset };
  }

  @Get(':id/disposal-case')
  @Roles(UserRole.MANAGEMENT, UserRole.ASSET_CUSTODIAN)
  async getDisposalCase(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const data = await this.assetsService.getDisposalCase(id, req.user.role);
    return { message: 'Disposal case retrieved', data };
  }

  @Patch(':id/disposal-case/recommendation')
  @Roles(UserRole.MANAGEMENT)
  async recordDisposalRecommendation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisposalRecommendationDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const data = await this.assetsService.recordDisposalRecommendation(
      id,
      dto,
      req.user,
      req.ip,
    );
    return { message: 'Committee recommendation recorded', data };
  }

  @Patch(':id/disposal-case/decision')
  @Roles(UserRole.ASSET_CUSTODIAN)
  async recordDisposalDecision(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisposalDecisionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const data = await this.assetsService.recordDisposalDecision(
      id,
      dto,
      req.user,
      req.ip,
    );
    return { message: 'Official decision recorded', data };
  }

  /**
   * PATCH /api/v1/assets/:id/lifecycle
   * Update asset lifecycle status.
   * State machine enforced — invalid transitions return 400.
   * Every change generates an audit log entry.
   * Roles: IT Personnel, Property Custodian
   * SVC: Deliver and Support
   *
   * Valid transitions (CLAUDE.md section 5.4):
   *   registered  → available
   *   available   → issued | transferred | under_repair | flagged_for_disposal
   *   issued      → returned | under_repair | flagged_for_disposal
   *   returned    → available | under_repair
   *   transferred → available
   *   under_repair→ available | flagged_for_disposal
   *   flagged_for_disposal → available | disposed (recorded approval required)
   *   disposed    → (terminal — no transitions)
   */
  @Patch(':id/lifecycle')
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async updateLifecycle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLifecycleDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const asset = await this.assetsService.updateLifecycle(
      id,
      dto,
      req.user.id,
      req.user.role,
      req.ip,
      assetTypeScope,
    );
    return {
      message: `Asset status updated to "${asset.status}"`,
      data: asset,
    };
  }

  /**
   * POST /api/v1/assets/:id/qr
   * Generate QR code and barcode identifiers for the asset.
   * Roles: IT Personnel, Property Custodian
   * SVC: Obtain/Build
   */
  @Post(':id/qr')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.IT_PERSONNEL, UserRole.PROPERTY_CUSTODIAN)
  async generateQr(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const assetTypeScope = resolveAssetTypeScope(req.user.role);
    const result = await this.assetsService.generateQr(
      id,
      req.user.id,
      req.user.role,
      req.ip,
      assetTypeScope,
    );
    return { message: 'QR code generated successfully', data: result };
  }
}
