import { IsBooleanString, IsNumberString, IsString } from 'class-validator';
import { BaseFiltersValidator } from '../../../core/filters-validator/base-filters.validator';

export class DeclarationFiltersValidator extends BaseFiltersValidator {
  @IsString()
  declarationDate?: string;

  @IsBooleanString()
  isAutomatic?: string;

  @IsNumberString()
  'office.id'?: string;

  @IsString()
  'office.name'?: string;
}

export class ReplenishmentFiltersValidator extends BaseFiltersValidator {
  @IsNumberString()
  'office.id'?: string;

  @IsNumberString()
  'inventory.id'?: string;

  @IsString()
  'inventory.product.name'?: string;
}
