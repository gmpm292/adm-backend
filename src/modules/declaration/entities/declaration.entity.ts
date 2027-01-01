import { Column, Entity, Index } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import {
  DeclarationAlert,
  DeclarationInventoryLine,
  DeclaredSale,
} from '../types/declaration.types';

const money = {
  type: 'decimal' as const,
  precision: 18,
  scale: 2,
  transformer: decimalTransformer,
};

/** Tasa de una moneda a CUP usada en la declaración. */
export type DeclarationRate = { currency: string; rate: number };

/**
 * Declaración guardada de una tienda y un día: copia de lo que se calculó al
 * guardarla, en CUP. Una por tienda y día; para repetirla hay que eliminarla.
 * Sus unidades vendidas y declaradas son la base de la reposición.
 */
@Entity('dc_declarations')
@Index('UQ_dc_declarations_office_day', ['office', 'declarationDate'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
export class Declaration extends SecurityBaseEntity {
  /** Día declarado (calendario del negocio). */
  @Column({ type: 'date' })
  declarationDate: string;

  @Column({
    type: 'decimal',
    precision: 5,
    scale: 2,
    transformer: decimalTransformer,
  })
  percentage: number;

  /** Total de ventas del día en CUP. */
  @Column(money)
  totalSales: number;

  /** Porcentaje del total. */
  @Column(money)
  dayTarget: number;

  /** Declarado de más (negativo: de menos) en días anteriores del mes. */
  @Column(money)
  carry: number;

  /** Objetivo del día después de compensar. */
  @Column(money)
  target: number;

  /** Si es falso, el día no recibe ni transfiere compensación. */
  @Column({ type: 'boolean', default: true })
  participatesInCompensation: boolean;

  @Column(money)
  declaredAmount: number;

  @Column(money)
  fiscalAmount: number;

  @Column(money)
  cashAmount: number;

  @Column({ type: 'jsonb', default: [] })
  rates: DeclarationRate[];

  @Column({ type: 'jsonb', default: [] })
  alerts: DeclarationAlert[];

  @Column({ type: 'jsonb', default: [] })
  sales: DeclaredSale[];

  @Column({ type: 'jsonb', default: [] })
  inventories: DeclarationInventoryLine[];

  /** Guardada por la tarea nocturna. */
  /** Ventas añadidas a mano al guardarla; se respetan al rehacerla. */
  @Column({ type: 'int', array: true, default: [] })
  includedSaleIds: number[];

  /** Ventas quitadas a mano al guardarla; se respetan al rehacerla. */
  @Column({ type: 'int', array: true, default: [] })
  excludedSaleIds: number[];

  @Column({ type: 'boolean', default: false })
  isAutomatic: boolean;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
