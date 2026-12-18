import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../core/entities/base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import { Business } from '../../company/business/entities/co_business.entity';
import { Office } from '../../company/office/entities/co_office.entity';

const money = {
  type: 'decimal' as const,
  precision: 18,
  scale: 2,
  transformer: decimalTransformer,
};

/**
 * Foto diaria del capital invertido en inventario de una oficina (o de lo
 * que su negocio tiene sin oficina): existencias al cierre del día valoradas
 * al costo y a precio de venta con los precios y tasas de cambio del momento
 * en que se tomó. No cambia después: así se mide el crecimiento.
 */
@Entity('wl_wealth_snapshots')
// Una foto por oficina y día; y una por día para lo que no tiene oficina.
@Index('UQ_wl_wealth_snapshots_office_day', ['office', 'snapshotDate'], {
  unique: true,
  where: '"officeId" IS NOT NULL AND "deletedAt" IS NULL',
})
@Index('UQ_wl_wealth_snapshots_business_day', ['business', 'snapshotDate'], {
  unique: true,
  where: '"officeId" IS NULL AND "deletedAt" IS NULL',
})
export class WealthSnapshot extends BaseEntity {
  /** Día (calendario del negocio) cuyo cierre se fotografía. */
  @Column({ type: 'date' })
  snapshotDate: string;

  @ManyToOne(() => Business, { nullable: false })
  business: Business;

  /** Nula para los inventarios del negocio que no tienen oficina. */
  @ManyToOne(() => Office, { nullable: true })
  office?: Office | null;

  /** Existencias × precio de costo, en CUP. */
  @Column(money)
  costValueCup: number;

  /** Existencias × precio de venta (precio base), en CUP. */
  @Column(money)
  saleValueCup: number;

  /** Lo mismo en USD, con la tasa del día (`usdRateToCup`). */
  @Column(money)
  costValueUsd: number;

  @Column(money)
  saleValueUsd: number;

  /** Cuántos CUP valía un USD ese día. */
  @Column({
    type: 'decimal',
    precision: 14,
    scale: 6,
    transformer: decimalTransformer,
  })
  usdRateToCup: number;

  /** Unidades en existencia (suma de inventarios con existencias). */
  @Column({
    type: 'decimal',
    precision: 18,
    scale: 3,
    transformer: decimalTransformer,
  })
  units: number;

  /** Productos distintos con existencias. */
  @Column({ type: 'integer' })
  products: number;

  /** Productos con existencias que no se pudieron valorar (moneda sin tasa). */
  @Column({ type: 'integer', default: 0 })
  unpricedProducts: number;

  /**
   * Foto reconstruida después (existencias de ese día con los precios del día
   * en que se generó), no tomada al cierre.
   */
  @Column({ type: 'boolean', default: false })
  estimated: boolean;
}
