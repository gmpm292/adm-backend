import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/entities/base.entity';
import { TaxBase, TaxPeriodicity } from '../enums/tax.enums';
import { TaxRateVersion } from '../types/tax.types';

/**
 * Tipo de impuesto. Una sola tabla para todos los negocios: la ley es la
 * misma. Cada tipo guarda su historial de tipos impositivos (`rates`), así
 * los periodos pasados se calculan con el que valía entonces.
 */
@Entity('tx_tax_types')
@Index('UQ_tx_tax_types_name', ['name'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class TaxType extends BaseEntity {
  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ type: 'varchar', length: 20 })
  base: TaxBase;

  @Column({ type: 'varchar', length: 20, default: TaxPeriodicity.MONTHLY })
  periodicity: TaxPeriodicity;

  /** Se resta como gasto al calcular la utilidad. */
  @Column({ type: 'boolean', default: false })
  deductible: boolean;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  /** Tipos por fecha, del más antiguo al más reciente. */
  @Column({ type: 'jsonb', default: [] })
  rates: TaxRateVersion[];
}
