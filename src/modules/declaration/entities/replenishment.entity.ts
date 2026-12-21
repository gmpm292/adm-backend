import { Column, Entity, ManyToOne } from 'typeorm';
import { SecurityBaseEntity } from '../../../core/entities/security-base.entity';
import { Inventory } from '../../inventory/inventory/entities/inventory.entity';
import { InventoryMovement } from '../../inventory/inventory-movement/entities/inventory-movement.entity';

/**
 * Reposición registrada: unidades no declaradas de un inventario de venta
 * que entraron al almacén de la tienda (con su movimiento de entrada).
 */
@Entity('dc_replenishments')
export class Replenishment extends SecurityBaseEntity {
  /** Inventario de venta al que corresponde lo repuesto. */
  @ManyToOne(() => Inventory, { nullable: false })
  inventory: Inventory;

  /** Almacén donde entró. */
  @ManyToOne(() => Inventory, { nullable: false })
  warehouseInventory: Inventory;

  @ManyToOne(() => InventoryMovement, { nullable: true })
  movement?: InventoryMovement | null;

  @Column({ type: 'integer' })
  quantity: number;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
