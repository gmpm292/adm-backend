import { Column, Entity, ManyToOne } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { TaxType } from './tax-type.entity';

/** Una tienda no paga un impuesto entre dos fechas (incluidas). */
@Entity('tx_exemptions')
export class TaxExemption extends SecurityBaseEntity {
  @ManyToOne(() => TaxType, { nullable: false })
  taxType: TaxType;

  @Column({ type: 'date' })
  fromDate: string;

  /** Null: sin fecha de fin. */
  @Column({ type: 'date', nullable: true })
  toDate: string | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
