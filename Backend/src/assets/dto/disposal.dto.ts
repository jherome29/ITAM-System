import {
  IsDateString,
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class DisposalRecommendationDto {
  @IsIn(['proceed', 'do_not_proceed'])
  recommendation!: 'proceed' | 'do_not_proceed';

  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  proposedMethod!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  reviewDate!: string;

  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  minutesReference!: string;
}

export class DisposalDecisionDto {
  @IsUUID()
  caseId!: string;

  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsString()
  @Matches(/\S/)
  @MaxLength(160)
  official!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  decisionDate!: string;

  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  decisionReference!: string;
}
