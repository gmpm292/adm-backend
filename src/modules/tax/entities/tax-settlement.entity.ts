import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import { User } from '../../users/entities/user.entity';
import { TaxPeriodKind } from '../enums/tax.enums';
import type { TaxCalculation } from '../services/tax-calculator';

const money = {
  type: 'decimal' as const,
  precision: 18,
  scale: 2,
  transformer: decimalTransformer,
};

/**
 * Liquidación guardada: copia del cálculo de un periodo, de una tienda
 * (`office`) o de todo el negocio (`office` null). Cambiar la configuración
 * después no la altera. Una por negocio, tienda y periodo (índice en la
 * migración, porque `office` puede ser null).
 */
@Entity('tx_settlements')
@Index('UQ_tx_settlements_period', { synchronize: false })
export class TaxSettlement extends SecurityBaseEntity {
  @Column({ type: 'varchar', length: 20 })
  periodKind: TaxPeriodKind;

  @Column({ type: 'date' })
  fromDate: string;

  @Column({ type: 'date' })
  toDate: string;

  /** Lo que paga la empresa en el periodo. */
  @Column(money)
  totalCompany: number;

  /** Lo retenido a los trabajadores, a entregar al fisco. */
  @Column(money)
  totalWithheld: number;

  @Column(money)
  total: number;

  /** Impuesto sobre utilidades del periodo (para los pagos a cuenta). */
  @Column(money)
  profitTax: number;

  @Column({ type: 'jsonb' })
  result: TaxCalculation;

  /** Bloqueada: no se elimina. Solo SUPER la desbloquea. */
  @Column({ type: 'boolean', default: false })
  locked: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  lockedAt: Date | null;

  @ManyToOne(() => User, { nullable: true })
  lockedBy?: User | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
