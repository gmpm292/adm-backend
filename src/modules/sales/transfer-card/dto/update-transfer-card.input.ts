import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/**
 * Fields left out keep their value. For the place (business, office,
 * department, team), `null` removes that level: the card then applies to the
 * whole level above.
 */
export class UpdateTransferCardInput {
  @IsInt()
  id: number;

  @IsOptional()
  @IsInt()
  businessId?: number | null;

  @IsOptional()
  @IsInt()
  officeId?: number | null;

  @IsOptional()
  @IsInt()
  departmentId?: number | null;

  @IsOptional()
  @IsInt()
  teamId?: number | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  number?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  holder?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  bank?: string;

  @IsOptional()
  @IsBoolean()
  isFiscalAccount?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
