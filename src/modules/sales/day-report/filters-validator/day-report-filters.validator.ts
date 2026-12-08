import { IsIn, IsNumberString, IsString } from 'class-validator';
import { BaseFiltersValidator } from '../../../../core/filters-validator/base-filters.validator';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../enums/day-report.enums';

export class DayReportFiltersValidator extends BaseFiltersValidator {
  @IsString()
  reportDate?: string;

  @IsIn(Object.values(DayReportMoment))
  moment?: string;

  @IsIn(Object.values(DayReportInventoryKind))
  inventoryKind?: string;

  @IsNumberString()
  'office.id'?: string;

  @IsString()
  'office.name'?: string;
}
