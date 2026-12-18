import { IsEnum, IsInt, IsOptional, Matches } from 'class-validator';
import { WealthGranularity } from '../enums/wealth-granularity.enum';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class WealthFilterInput {
  @IsOptional()
  @IsInt()
  businessId?: number;

  @IsOptional()
  @IsInt()
  officeId?: number;
}

export class WealthHistoryInput extends WealthFilterInput {
  @Matches(CALENDAR_DATE)
  dateFrom: string;

  @Matches(CALENDAR_DATE)
  dateTo: string;

  @IsOptional()
  @IsEnum(WealthGranularity)
  granularity?: WealthGranularity;
}
