import { Entity, Column, ManyToOne, OneToMany } from 'typeorm';
import { SecurityBaseEntity } from '../../../../core/entities/security-base.entity';
import { Customer } from '../../customer/entities/customer.entity';
import { SaleDetail } from '../../sale-detail/entities/sale-detail.entity';
import { PaymentMethod } from '../enums/payment-method.enum';

/** Una corrección del cobro: quién, cuándo, por qué y los pagos antes y después. */
export type SalePaymentCorrection = {
  at: string;
  by: { id: number; name: string | null };
  reason: string;
  before: unknown[];
  after: unknown[];
};
import { Worker } from '../../../payroll/worker/entities/worker.entity';
import { WorkerPayment } from '../../../payroll/worker-payment/entities/worker-payment.entity';
import { SaleStatus } from '../enums/sale-status.enum';

/**
 * Description: Sales transactions recording.
 */
@Entity('sl_sales')
export class Sale extends SecurityBaseEntity {
  @ManyToOne(() => Worker)
  salesWorker: Worker; // Salesperson

  @ManyToOne(() => Customer, (customer) => customer.sales, { nullable: true })
  customer?: Customer; // Nullable for anonymous sales

  @OneToMany(() => WorkerPayment, (payment) => payment.sale)
  generatedPayments?: WorkerPayment[]; // Relación a pagos generados

  @Column({ type: 'jsonb', nullable: true })
  payments?: Array<{
    amount: number;
    currency: string; // Código ISO 4217 (USD, EUR, CUP, etc.)
    paymentMethod: PaymentMethod;
    paymentDetails?: Record<string, unknown>; //Almacena datos flexibles del pago. Tarjetas (últimos 4 dígitos, banco), transferencias (referencia), etc.
    // TRANSFER payments store `paymentDetails.transferCard`: a copy of the
    // card the money went to (`TransferCardSnapshot`).
  }>;

  // Correcciones del cobro después de cobrar (forma de pago, tarjeta, nº de
  // transferencia), de la más antigua a la más reciente.
  @Column({ type: 'jsonb', nullable: true })
  paymentCorrections?: SalePaymentCorrection[] | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  totalAmount?: number; // Ahora es un campo calculado

  @Column({ type: 'varchar', length: 3, nullable: true })
  totalAmountCurrency?: string; // Moneda base para reportes

  // Suma, en totalAmountCurrency, de lo devuelto en refundSale. Las
  // estadísticas deben restarlo de totalAmount para no contar como ingreso
  // lo que ya se devolvió en una devolución parcial.
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  refundedAmount?: number;

  // Change handed back to the customer, in totalAmountCurrency: what the
  // payments exceed the sale price by. Payments keep what the customer
  // handed over; statistics subtract this from the cash collected.
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  changeAmount?: number;

  @Column({ type: 'timestamp', nullable: true })
  effectiveDate?: Date;

  @Column({ type: 'boolean', default: false })
  isConfirmed?: boolean;

  @Column({
    type: 'enum',
    nullable: false,
    enum: SaleStatus,
    default: SaleStatus.DRAFT,
  })
  saleStatus: SaleStatus;

  @Column({ type: 'varchar', length: 50, nullable: true })
  invoiceNumber?: string; //Identificador único de la factura. Ejemplo: "F2025-0001" (Formato común: [Tipo][Año]-[Secuencial]).

  @OneToMany(() => SaleDetail, (detail) => detail.sale)
  details?: SaleDetail[];

  /**
   * Delivery.
   */
  // Flag para indicar si la venta incluye servicio de mensajería
  @Column({ type: 'boolean', default: false })
  hasDelivery?: boolean;

  // Relación con el mensajero
  @ManyToOne(() => Worker, { nullable: true })
  deliveryWorker?: Worker; // Messenger/Delivery person

  // Notas o detalles de la mensajería
  @Column({ type: 'text', nullable: true })
  deliveryNotes?: string; // Detalles adicionales sobre la entrega (instrucciones, observaciones, etc.)
}
