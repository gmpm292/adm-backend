import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { CreateSecurityBaseInput } from '../../../../core/dtos/create-security-base.input';

/**
 * DTO for creating a new inventory record
 * Example: {
 *   productId: 1,
 *   currentStock: 100,
 *   minStock: 10,
 *   location: "Warehouse A, Shelf 3",
 *   isSaleInventory: true
 * }
 */
export class CreateInventoryInput extends CreateSecurityBaseInput {
  @IsInt()
  productId: number;

  @IsInt()
  @Min(0)
  currentStock: number;

  @IsInt()
  @Min(0)
  @IsOptional()
  minStock?: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  location?: string;

  /** Sales take stock only from this inventory. */
  @IsBoolean()
  @IsOptional()
  isSaleInventory?: boolean;
}
