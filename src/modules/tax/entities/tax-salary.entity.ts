import { Column, Entity, ManyToOne } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { decimalTransformer } from '../../../core/transformers/decimal.transformer';
import { Worker } from '../../payroll/worker/entities/worker.entity';

/**
 * Salario mensual que se declara de un trabajador de la tienda. Un mes
 * empezado o terminado a medias cuenta solo sus días.
 */
@Entity('tx_salaries')
export class TaxSalary extends SecurityBaseEntity {
  @ManyToOne(() => Worker, { nullable: false })
  worker: Worker;

  /** En CUP. */
  @Column({
    type: 'decimal',
    precision: 18,
    scale: 2,
    transformer: decimalTransformer,
  })
  monthlyAmount: number;

  /** Null: desde siempre. */
  @Column({ type: 'date', nullable: true })
  fromDate: string | null;

  /** Null: sin fecha de fin. */
  @Column({ type: 'date', nullable: true })
  toDate: string | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
