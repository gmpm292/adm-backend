import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CreateSecurityBaseInput } from '../../../../core/dtos/create-security-base.input';

/**
 * Example: {
 *   number: "9204 0699 9123 4567",
 *   holder: "Ana Pérez",
 *   bank: "BANDEC",
 *   isFiscalAccount: false,
 *   officeId: 3
 * }
 */
export class CreateTransferCardInput extends CreateSecurityBaseInput {
  /** Spaces and dashes are removed before saving. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  number: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  holder: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  bank: string;

  @IsOptional()
  @IsBoolean()
  isFiscalAccount?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
