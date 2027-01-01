import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class SaveDeclarationSettingsInput {
  /** Se ignora si la sesión del usuario tiene tienda: se usa la suya. */
  @IsOptional()
  @IsInt()
  officeId?: number;

  @IsBoolean()
  enabled: boolean;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  percentage: number;

  @Matches(CALENDAR_DATE)
  startDate: string;

  @IsArray()
  @IsInt({ each: true })
  fiscalCardIds: number[];

  @IsArray()
  @IsInt({ each: true })
  excludedInventoryIds: number[];

  @IsArray()
  @IsInt({ each: true })
  nonReplenishableInventoryIds: number[];
}

export class LockDeclarationsInput {
  @IsOptional()
  @IsInt()
  officeId?: number;

  /** Último día bloqueado (incluido); null quita el bloqueo. */
  @IsOptional()
  @Matches(CALENDAR_DATE)
  lockedUntil?: string | null;
}

export class RedoDeclarationsInput {
  @IsOptional()
  @IsInt()
  officeId?: number;

  /** Se rehacen las declaraciones guardadas desde este día (incluido). */
  @Matches(CALENDAR_DATE)
  fromDate: string;
}

/** Qué declaración: tienda, día y ajustes a mano. */
export class DeclarationInput {
  @IsOptional()
  @IsInt()
  officeId?: number;

  @Matches(CALENDAR_DATE)
  date: string;

  /** Si es falso, el día no recibe ni transfiere compensación. */
  @IsOptional()
  @IsBoolean()
  participatesInCompensation?: boolean;

  /** Ventas que se declaran sí o sí (como efectivo). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  includedSaleIds?: number[];

  /** Ventas que no se usan para llegar al objetivo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  excludedSaleIds?: number[];
}

export class CreateDeclarationInput extends DeclarationInput {
  @IsOptional()
  @IsString()
  @Length(0, 2000)
  notes?: string;
}

export class ReplenishmentStatusInput {
  @IsOptional()
  @IsInt()
  officeId?: number;
}

export class CreateReplenishmentInput {
  /** Inventario de venta al que corresponde. */
  @IsInt()
  inventoryId: number;

  /** Almacén de la misma tienda y producto donde entra. */
  @IsInt()
  warehouseInventoryId: number;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  notes?: string;
}
