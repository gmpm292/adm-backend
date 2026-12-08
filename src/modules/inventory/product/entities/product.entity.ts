import { Entity, Column, Index, ManyToOne, OneToMany } from 'typeorm';
import { SecurityBaseEntity } from '../../../../core/entities/security-base.entity';
import { Category } from '../../category/entities/category.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { SaleDetail } from '../../../sales/sale-detail/entities/sale-detail.entity';
import { PaymentRule } from '../../../payroll/payment-rule/entities/payment-rule.entity';
import { MaterialCost } from '../../../payroll/material-cost/entities/material-cost.entity';
import { UnitOfMeasure } from '../../unit-of-measure/entities/unit-of-measure.entity';

/**
 * Description: Items sold or managed in the system.
 */
@Entity('in_products')
// Codes are never reused within a business, not even by deleted products.
@Index('UQ_in_products_business_code', ['business', 'code'], { unique: true })
// A barcode identifies one active product of the business.
@Index('UQ_in_products_business_barcode', ['business', 'barcode'], {
  unique: true,
  where: '"barcode" IS NOT NULL AND "deletedAt" IS NULL',
})
export class Product extends SecurityBaseEntity {
  @ManyToOne(() => Category, (category) => category.products)
  category: Category;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  // Internal product code, unique per business. Generated on create
  // (P00001, P00002...) when none is given; it can be changed later.
  @Column({ type: 'varchar', length: 30 })
  code: string;

  // Barcode or QR content printed on the product, for hand scanners.
  @Column({ type: 'varchar', length: 255, nullable: true })
  barcode?: string | null;

  @ManyToOne(() => UnitOfMeasure, (unitOfMeasure) => unitOfMeasure.products)
  unitOfMeasure: UnitOfMeasure;

  @ManyToOne(() => MaterialCost, (materialCost) => materialCost.products)
  materialCost?: MaterialCost;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  costPrice: number;

  @Column({ type: 'varchar', length: 3 })
  costCurrency: string; // Moneda principal (ej: 'CUP')

  @Column({ type: 'jsonb', nullable: true })
  attributes?: Record<string, unknown>; // e.g., { size: 'XL', color: 'Red' }

  @Column({ type: 'varchar', length: 100, nullable: true })
  warranty?: string; // Product warranty (e.g., "2 years")

  @OneToMany(() => Inventory, (inventory) => inventory.product)
  inventories: Inventory[];

  @OneToMany(() => SaleDetail, (saleDetail) => saleDetail.product)
  saleDetails: SaleDetail[];

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  basePrice: number; // Precio base en la moneda principal

  @Column({ type: 'varchar', length: 3 })
  baseCurrency: string; // Moneda principal (ej: 'CUP')

  @Column({ type: 'jsonb' })
  pricingConfig: {
    acceptedCurrencies: string[]; // Monedas aceptadas para pago (ej: ['CUP', 'USD', 'MLC'])
    fixedPrices?: Array<{
      // Precios fijos en otras monedas (opcional)
      currency: string;
      amount: number;
    }>;
    exchangeRateMargin?: number; // % margen para conversión (default 0)
    decimalPlaces?: number; // Decimales a redondear (default 2)
  };

  @Column({ type: 'jsonb', nullable: true })
  saleRules?: {
    minQuantity?: number;
    maxQuantity?: number;
    bulkDiscounts?: Array<{
      minQty: number;
      discount: number; // % descuento
      applicableCurrencies: string[]; // Monedas donde aplica
    }>;
  };

  @OneToMany(() => PaymentRule, (paymentRule) => paymentRule.product)
  paymentRules: PaymentRule[];
}
