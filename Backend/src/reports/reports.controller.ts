import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { Response } from 'express';
import { ReportsService, GenerateFormInput } from './reports.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { FIELD_MAX } from '../common/field-limits';
import {
  UserRole,
  OfficialFormType,
  ReportType,
} from '../../../packages/shared/src/enums';
import { UserEntity } from '../users/entities/user.entity';

interface AuthReq {
  user: UserEntity;
  ip: string;
}

export class GenerateReportDto {
  // Anything else is a 400: this used to be a free string, and an unknown type
  // came back as a 200 asset list under the requested name.
  @IsEnum(ReportType) reportType!: ReportType;

  // Period for the reports that take one (the audit trail); ignored by the rest.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateFrom must be YYYY-MM-DD' })
  dateFrom?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateTo must be YYYY-MM-DD' })
  dateTo?: string;

  // Accepted case-insensitively because the frontend sends 'pdf' / 'excel'
  // (Frontend/lib/api/reports.ts), while generated_reports.format carries a
  // CHECK (format IN ('PDF','Excel')). @IsIn keeps anything else a 400 instead
  // of letting it reach the INSERT and surface as a 500.
  @IsIn(['PDF', 'Excel', 'pdf', 'excel'], {
    message: 'format must be one of: PDF, Excel',
  })
  format!: string;
}

export class GenerateFormDto implements GenerateFormInput {
  @IsEnum(OfficialFormType) formType!: OfficialFormType;
  @IsOptional() @IsUUID() assetId?: string;
  @IsOptional() @IsUUID() requisitionId?: string;
  @IsOptional() @IsString() @MaxLength(FIELD_MAX.long) targetOffice?: string;
  @IsOptional() @IsString() @MaxLength(FIELD_MAX.text) circumstances?: string;
  @IsOptional() @IsString() lossType?:
    | 'Lost'
    | 'Stolen'
    | 'Damaged'
    | 'Destroyed';
  @IsOptional() @IsString() @MaxLength(FIELD_MAX.text) purpose?: string;
  @IsOptional()
  @IsString()
  @MaxLength(FIELD_MAX.long)
  requestingDivision?: string;
  @IsOptional() @IsUUID() returneeId?: string;
  @IsOptional()
  @IsString()
  @MaxLength(FIELD_MAX.employeeId)
  returneeEmployeeId?: string;
  @IsOptional() @IsUUID() receiverId?: string;
  @IsOptional() @IsString() dateFrom?: string;
  @IsOptional() @IsString() dateTo?: string;
}

// SVC: Improve — management reports and COA official form generation

@Controller('v1/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  /**
   * GET /api/v1/reports
   * Paginated list of generated management reports.
   */
  @Get()
  @Roles(
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findAll(@Query('page') page = 1, @Query('limit') limit = 50) {
    const result = await this.svc.findAll(+page, +limit);
    return { message: 'Reports retrieved', data: result };
  }

  /**
   * GET /api/v1/reports/forms
   * Paginated list of generated COA forms.
   */
  @Get('forms')
  @Roles(
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.IT_PERSONNEL,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async findAllForms(
    @Req() req: AuthReq,
    @Query('page') page = 1,
    @Query('limit') limit = 50,
    @Query('formType') formType?: string,
    @Query('search') search?: string,
    @Query('generatedFrom') generatedFrom?: string,
    @Query('generatedTo') generatedTo?: string,
  ) {
    if (
      formType &&
      !Object.values(OfficialFormType).includes(formType as OfficialFormType)
    )
      throw new BadRequestException(`Unknown form type: ${formType}`);
    for (const [name, value] of [
      ['generatedFrom', generatedFrom],
      ['generatedTo', generatedTo],
    ] as const) {
      if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestException(`${name} must be YYYY-MM-DD`);
      }
    }
    const result = await this.svc.findAllForms(+page, +limit, {
      formType: formType as OfficialFormType | undefined,
      search,
      viewerId: req.user.id,
      generatedFrom,
      generatedTo,
    });
    return { message: 'Forms retrieved', data: result };
  }

  /**
   * GET /api/v1/reports/kpi
   * Management dashboard KPIs (recordCompleteness, avgApprovalHours, slaComplianceRate, …).
   */
  @Get('kpi')
  @Roles(UserRole.MANAGEMENT, UserRole.SYSTEM_ADMIN)
  async getKpi() {
    const result = await this.svc.getKpi();
    return { message: 'KPI data retrieved', data: result };
  }

  /**
   * POST /api/v1/reports/generate
   * Generate a management report as a binary PDF or Excel file.
   * Streams the file directly to the browser as an attachment.
   */
  @Post('generate')
  @HttpCode(HttpStatus.OK)
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async generate(
    @Body() dto: GenerateReportDto,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    // Normalise to the exact casing the DB CHECK constraint accepts —
    // toUpperCase() alone yields 'EXCEL', which violates it.
    const format: 'PDF' | 'Excel' =
      dto.format.toLowerCase() === 'pdf' ? 'PDF' : 'Excel';
    const { buffer } = await this.svc.generate(
      dto.reportType,
      format,
      req.user.id,
      req.user.role,
      req.ip,
      { from: dto.dateFrom, to: dto.dateTo },
    );
    const isPdf = format === 'PDF';
    const ext = isPdf ? 'pdf' : 'xlsx';
    const mimeType = isPdf
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const filename = `${dto.reportType}-${new Date().toISOString().slice(0, 10)}.${ext}`;
    res.set({
      'Content-Type': mimeType,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  /**
   * GET /api/v1/reports/forms/:id/download
   * Stream a previously stored COA form PDF from the database.
   */
  @Get('forms/:id/download')
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.MANAGEMENT,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async downloadForm(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const { form, buffer } = await this.svc.downloadForm(id, req.user.id);
    const date = form.generatedAt.toISOString().slice(0, 10);
    const filename = `${form.documentNumber ?? `${form.formType}-${date}`}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  /**
   * POST /api/v1/reports/forms/generate
   * Generate a COA official form PDF and stream it directly to the browser.
   * Response: application/pdf (binary, not JSON).
   * Audit log entry is written inside the service.
   */
  @Post('forms/generate')
  @HttpCode(HttpStatus.OK)
  @Roles(
    UserRole.IT_PERSONNEL,
    UserRole.SYSTEM_ADMIN,
    UserRole.PROPERTY_CUSTODIAN,
  )
  async generateForm(
    @Body() dto: GenerateFormDto,
    @Req() req: AuthReq,
    @Res() res: Response,
  ) {
    const { form, buffer } = await this.svc.generateFormRecord(
      dto,
      req.user.id,
      req.user.role,
      req.ip,
    );
    // Filed and quoted by its number, so the file is named after it.
    const filename = `${form.documentNumber ?? `${dto.formType}-${new Date().toISOString().slice(0, 10)}`}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
      ...(form.documentNumber
        ? { 'X-Document-Number': form.documentNumber }
        : {}),
    });
    res.end(buffer);
  }
}
