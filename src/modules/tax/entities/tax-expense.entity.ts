import { Column, Entity } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import { TaxExpenseKind } from '../enums/tax.enums';

/**
 * Gasto fijo de la tienda (alquiler, electricidad…). Mensual, entre dos
 * fechas, o puntual, en una fecha. Si es deducible se resta en la utilidad.
 */
@Entity('tx_expenses')
export class TaxExpense extends SecurityBaseEntity {
  @Column({ type: 'varchar', length: 120 })
  concept: string;

  /** En CUP: al mes, o el importe del gasto puntual. */
  @Column({
    type: 'decimal',
    precision: 18,
    scale: 2,
    transformer: decimalTransformer,
  })
  amount: number;

  @Column({ type: 'varchar', length: 20 })
  kind: TaxExpenseKind;

  /** Mensual: desde cuándo. Puntual: su fecha. */
  @Column({ type: 'date' })
  fromDate: string;

  /** Solo mensual. Null: sin fecha de fin. */
  @Column({ type: 'date', nullable: true })
  toDate: string | null;

  @Column({ type: 'boolean', default: true })
  deductible: boolean;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
