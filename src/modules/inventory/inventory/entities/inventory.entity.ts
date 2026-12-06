import { Entity, Column, Index, ManyToOne, OneToMany } from 'typeorm';
import { Product } from '../../product/entities/product.entity';
import { SecurityBaseEntity } from '../../../../core/entities/security-base.entity';
import { InventoryMovement } from '../../inventory-movement/entities/inventory-movement.entity';

/**
 * Description: Stock records per office/location.
 */
@Entity('in_inventories')
// A product has at most one active sale inventory per office.
@Index('UQ_in_inventories_sale_product_office', ['product', 'office'], {
  unique: true,
  where: '"isSaleInventory" AND "deletedAt" IS NULL',
})
export class Inventory extends SecurityBaseEntity {
  @ManyToOne(() => Product, (product) => product.id)
  product: Product;

  @Column({ type: 'integer' })
  currentStock: number;

  @Column({ type: 'integer', nullable: true })
  minStock?: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  location?: string;

  /**
   * Sales take stock only from this inventory. At most one per product and
   * office.
   */
  @Column({ type: 'boolean', default: false })
  isSaleInventory?: boolean;

  @OneToMany(() => InventoryMovement, (movement) => movement.inventory)
  inventoryMovements?: InventoryMovement[];
}
