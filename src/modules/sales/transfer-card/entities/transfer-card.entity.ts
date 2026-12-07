import { Column, Entity } from 'typeorm';
import { SecurityBaseEntity } from '../../../../core/entities/security-base.entity';

/**
 * Card or account that customers can transfer money to when paying a sale.
 *
 * Its business, office, department and team say where it can be seen and
 * used: with only a business, every office of that business; with an office,
 * only that office; and so on down the hierarchy.
 */
@Entity('sl_transfer_cards')
export class TransferCard extends SecurityBaseEntity {
  /** Card or account number, digits only. Unique within the business. */
  @Column({ type: 'varchar', length: 30 })
  number: string;

  /** Name of the card holder. */
  @Column({ type: 'varchar', length: 150 })
  holder: string;

  @Column({ type: 'varchar', length: 100 })
  bank: string;

  /** Whether it is the business's fiscal account. */
  @Column({ type: 'boolean', default: false })
  isFiscalAccount: boolean;

  /** Only active cards can be chosen when charging a sale. */
  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
