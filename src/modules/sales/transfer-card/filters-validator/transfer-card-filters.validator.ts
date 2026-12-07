import { IsBooleanString, IsNumberString, IsString } from 'class-validator';
import { BaseFiltersValidator } from '../../../../core/filters-validator/base-filters.validator';

export class TransferCardFiltersValidator extends BaseFiltersValidator {
  @IsString()
  number?: string;

  @IsString()
  holder?: string;

  @IsString()
  bank?: string;

  @IsBooleanString()
  isFiscalAccount?: string;

  @IsBooleanString()
  isActive?: string;

  @IsString()
  'business.name'?: string;

  @IsString()
  'office.name'?: string;

  @IsNumberString()
  'office.id'?: string;

  @IsString()
  'department.name'?: string;

  @IsString()
  'team.name'?: string;
}
