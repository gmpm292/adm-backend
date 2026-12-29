import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MakeSalePaymentInput } from '../../sale/dto/make-sale.input';

export class CorrectSalePaymentsInput {
  @IsInt()
  saleId: number;

  /** Los pagos tal como debieron quedar; en cada moneda suman lo cobrado. */
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => MakeSalePaymentInput)
  payments: MakeSalePaymentInput[];

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}
