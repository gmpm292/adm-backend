import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  TaxBase,
  TaxExpenseKind,
  TaxPeriodicity,
  TaxScope,
} from '../enums/tax.enums';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class TaxBracketInput {
  /** Null: sin límite (último tramo). */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  upTo?: number | null;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rate: number;
}

export class TaxRatePartInput {
  @IsString()
  @Length(1, 80)
  name: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rate: number;
}

export class TaxRateVersionInput {
  @Matches(CALENDAR_DATE)
  validFrom: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  rate: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TaxRatePartInput)
  parts?: TaxRatePartInput[] | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TaxBracketInput)
  brackets?: TaxBracketInput[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class SaveTaxTypeInput {
  /** Sin id se crea. */
  @IsOptional()
  @IsInt()
  id?: number;

  @IsString()
  @Length(1, 120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsEnum(TaxBase)
  base: TaxBase;

  @IsEnum(TaxPeriodicity)
  periodicity: TaxPeriodicity;

  @IsBoolean()
  deductible: boolean;

  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TaxRateVersionInput)
  rates: TaxRateVersionInput[];
}

export class SaveTaxSalaryInput {
  @IsOptional()
  @IsInt()
  id?: number;

  /** Al crear: la tienda (se ignora al editar). */
  @IsOptional()
  @IsInt()
  officeId?: number;

  @IsInt()
  workerId: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  monthlyAmount: number;

  @IsOptional()
  @Matches(CALENDAR_DATE)
  fromDate?: string | null;

  @IsOptional()
  @Matches(CALENDAR_DATE)
  toDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class SaveTaxExpenseInput {
  @IsOptional()
  @IsInt()
  id?: number;

  @IsOptional()
  @IsInt()
  officeId?: number;

  @IsString()
  @Length(1, 120)
  concept: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;

  @IsEnum(TaxExpenseKind)
  kind: TaxExpenseKind;

  @Matches(CALENDAR_DATE)
  fromDate: string;

  @IsOptional()
  @Matches(CALENDAR_DATE)
  toDate?: string | null;

  @IsBoolean()
  deductible: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class SaveTaxExemptionInput {
  @IsOptional()
  @IsInt()
  id?: number;

  @IsOptional()
  @IsInt()
  officeId?: number;

  @IsInt()
  taxTypeId: number;

  @Matches(CALENDAR_DATE)
  fromDate: string;

  @IsOptional()
  @Matches(CALENDAR_DATE)
  toDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class TaxCalculationInput {
  @IsEnum(TaxScope)
  scope: TaxScope;

  /** Alcance tienda. Se ignora si la sesión tiene tienda. */
  @IsOptional()
  @IsInt()
  officeId?: number;

  /** Alcance negocio, solo SUPER; los demás, el suyo. */
  @IsOptional()
  @IsInt()
  businessId?: number;

  @Matches(CALENDAR_DATE)
  fromDate: string;

  @Matches(CALENDAR_DATE)
  toDate: string;
}

export class SaveTaxSettlementInput extends TaxCalculationInput {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class TaxSettlementsInput {
  @IsEnum(TaxScope)
  scope: TaxScope;

  @IsOptional()
  @IsInt()
  officeId?: number;

  @IsOptional()
  @IsInt()
  businessId?: number;

  /** Solo las de ese año. */
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}
