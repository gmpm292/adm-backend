import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../enums/day-report.enums';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Which report: store, day, moment and kind of inventory. */
export class DayReportInput {
  /** Ignored for users whose session has an office: theirs is used. */
  @IsOptional()
  @IsInt()
  officeId?: number;

  @Matches(CALENDAR_DATE)
  date: string;

  @IsEnum(DayReportMoment)
  moment: DayReportMoment;

  @IsEnum(DayReportInventoryKind)
  inventoryKind: DayReportInventoryKind;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;

  /** The user's offset from UTC, so the day starts when theirs does. */
  @IsOptional()
  @IsInt()
  @Min(-840)
  @Max(840)
  utcOffsetMinutes?: number;
}

export class DayReportCountInput {
  @IsInt()
  inventoryId: number;

  @IsInt()
  @Min(0)
  counted: number;
}

export class CreateDayReportInput extends DayReportInput {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DayReportCountInput)
  counts?: DayReportCountInput[];

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  notes?: string;
}
