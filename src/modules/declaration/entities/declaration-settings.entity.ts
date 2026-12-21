import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import { User } from '../../users/entities/user.entity';

/**
 * Configuración de la declaración de una tienda: qué porcentaje de las
 * ventas del día se declara, desde cuándo, con qué tarjetas fiscales y qué
 * inventarios de venta quedan fuera o no se pueden reponer.
 */
@Entity('dc_declaration_settings')
@Index('UQ_dc_declaration_settings_office', ['office'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class DeclarationSettings extends SecurityBaseEntity {
  /** Sin activar no se declara, ni a mano ni de forma automática. */
  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** Porcentaje del total de ventas del día que se declara (0–100). */
  @Column({
    type: 'decimal',
    precision: 5,
    scale: 2,
    transformer: decimalTransformer,
  })
  percentage: number;

  /**
   * Primer día que se declara. Lo anterior no cuenta para la reposición ni
   * para compensar entre días.
   */
  @Column({ type: 'date' })
  startDate: string;

  /** Tarjetas de transferencia que cuentan como fiscales en esta tienda. */
  @Column({ type: 'int', array: true, default: [] })
  fiscalCardIds: number[];

  /** Inventarios de venta que no participan en la declaración. */
  @Column({ type: 'int', array: true, default: [] })
  excludedInventoryIds: number[];

  /** Inventarios de venta que no se pueden reponer: se declaran completos. */
  @Column({ type: 'int', array: true, default: [] })
  nonReplenishableInventoryIds: number[];

  /**
   * Las declaraciones hasta este día (incluido) están bloqueadas: no se
   * guardan, eliminan ni rehacen. Null: sin bloqueo.
   */
  @Column({ type: 'date', nullable: true })
  lockedUntil: string | null;

  /** Cuándo se puso el bloqueo actual. */
  @Column({ type: 'timestamptz', nullable: true })
  lockedAt: Date | null;

  /** Quién puso el bloqueo actual. */
  @ManyToOne(() => User, { nullable: true })
  lockedBy?: User | null;
}
