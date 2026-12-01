import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AssetType } from '../../../../packages/shared/src/enums';

export const EMPLOYEE_ITEM_NAME_TYPES = [
  AssetType.FIXED,
  AssetType.SUPPLIES,
] as const;

export class EmployeeItemNamesDto {
  @IsIn(EMPLOYEE_ITEM_NAME_TYPES)
  assetType!: (typeof EMPLOYEE_ITEM_NAME_TYPES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
