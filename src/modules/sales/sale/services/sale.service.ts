import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  DeepPartial,
  EntityManager,
  FindOptionsWhere,
  In,
  Repository,
} from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { InjectRepository } from '@nestjs/typeorm';
import { CreateSaleInput } from '../dto/create-sale.input';
import { UpdateSaleInput } from '../dto/update-sale.input';
import { QuoteSaleInput } from '../dto/quote-sale.input';
import { BaseService } from '../../../../core/services/base.service';
import { Sale, SalePaymentCorrection } from '../entities/sale.entity';
import { User } from '../../../users/entities/user.entity';
import { TransferCardSnapshot } from '../../transfer-card/services/transfer-card.service';
import {
  ListFilter,
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { NotFoundError } from '../../../../core/errors/appErrors/NotFoundError.error';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { CustomerService } from '../../customer/services/customer.service';
import { SaleDetailService } from '../../sale-detail/services/sale-detail.service';
import { PaymentMethod } from '../enums/payment-method.enum';
import { SaleDetail } from '../../sale-detail/entities/sale-detail.entity';
import { Worker } from '../../../payroll/worker/entities/worker.entity';
import { ConditionalOperator } from '../../../../core/graphql/remote-operations/enums/conditional-operation.enum';
import { SortDirection } from '../../../../core/graphql/remote-operations/enums/sort-direction.enum';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { SaleStatus } from '../enums/sale-status.enum';
import { SaleDetailStatus } from '../../sale-detail/enums/sale-detail-status.enum';
import { ProductService } from '../../../inventory/product/services/product.service';
import { PaymentRollbackService } from '../../../payroll/payment-processing/services/payment-rollback.service';
import { TransferCardService } from '../../transfer-card/services/transfer-card.service';
import {
  SALE_SCOPES,
  STOCK_SCOPES,
  isSellerOnly,
} from '../helpers/sale-scopes';
import { resolveSaleEffectiveDate } from '../helpers/sale-backdate';
import { SaleBackdateService } from './sale-backdate.service';
import {
  SalePaymentEvaluation,
  defaultSaleCurrency,
  errorText,
  evaluatePayments,
  lineAmounts,
  totalsByCurrency,
} from '../helpers/sale-payments.helper';

type SalePayment = {
  amount: number;
  currency: string;
  paymentMethod: PaymentMethod;
  /** Required for TRANSFER; replaced by `paymentDetails.transferCard`. */
  transferCardId?: number;
  /** Nº de la transferencia; se guarda en `paymentDetails.reference`. */
  reference?: string | null;
};

/** Sales whose payments can be corrected: the charged ones. */
const CORRECTABLE_STATUSES = [
  SaleStatus.CONFIRMED,
  SaleStatus.PARTIALLY_REFUNDED,
];

/** Cents charged in each currency. */
function centsByCurrency(
  payments: Array<{ amount: number | string; currency: string }>,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const payment of payments) {
    const currency = String(payment.currency).toUpperCase();
    sums.set(
      currency,
      (sums.get(currency) ?? 0) + Math.round(Number(payment.amount) * 100),
    );
  }
  return sums;
}

export type SaleQuote = SalePaymentEvaluation & {
  lines: Array<{
    productId: number;
    quantity: number;
    available: number;
    prices: Array<{ currency: string; unitPrice: number; total: number }>;
    error?: string;
  }>;
};

const WORKER_RELATIONS = {
  user: true,
  business: true,
  office: true,
  department: true,
  team: true,
};

/**
 * Ventas de una tienda (empresa + oficina): borrador con stock reservado,
 * cobro, cancelación y devolución. Las líneas van en SaleDetailService.
 */
@Injectable()
export class SaleService extends BaseService<Sale> {
  constructor(
    @InjectRepository(Sale)
    private saleRepository: Repository<Sale>,
    @InjectRepository(Worker)
    private workerRepository: Repository<Worker>,
    private customerService: CustomerService,
    @Inject(forwardRef(() => SaleDetailService))
    private saleDetailService: SaleDetailService,
    private productService: ProductService,
    private paymentRollbackService: PaymentRollbackService,
    private transferCardService: TransferCardService,
    private saleBackdateService: SaleBackdateService,

    protected scopedAccessService: ScopedAccessService,
  ) {
    super(saleRepository);
  }

  /**
   * Alcance a aplicar: el recibido o, si no llega, SALE_SCOPES (empresa +
   * oficina), salvo que la empresa tenga configurado uno para la operación.
   */
  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return scopes ?? this.scopedAccessService.scopesOrDefault(cu, SALE_SCOPES);
  }

  /**
   * Crea la venta con sus líneas (reservando stock) y, si llegan pagos, la
   * cobra. Todo en una transacción: si algo falla no queda ni la venta ni la
   * reserva.
   */
  async create(
    createSaleInput: CreateSaleInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    if (!manager) {
      return this.saleRepository.manager.transaction((txManager) =>
        this.create(createSaleInput, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const {
      customerId,
      details,
      deliveryWorkerId,
      hasDelivery,
      deliveryNotes,
      salesWorkerId,
      payments,
      baseCurrency,
      customDate,
      businessId,
      officeId,
      departmentId,
      teamId,
      invoiceNumber,
    } = createSaleInput;

    if (!details?.length) {
      throw new BadRequestError('Agrega al menos un producto a la venta');
    }

    if (customDate && !payments?.length) {
      throw new BadRequestError(
        'La fecha anterior solo se puede indicar al cobrar la venta, no al guardar un borrador',
      );
    }

    const salesWorker = await this.resolveSalesWorker(
      salesWorkerId,
      cu,
      manager,
    );
    const customer = customerId
      ? await this.customerService.findOne(customerId, cu, scopes, manager)
      : undefined;
    const deliveryWorker = deliveryWorkerId
      ? await this.findWorker(deliveryWorkerId, cu, manager, 'Mensajero')
      : undefined;

    // Quien no tiene tienda en su sesión vende en la del vendedor.
    const sale = {
      businessId: businessId ?? salesWorker.business?.id,
      officeId: officeId ?? salesWorker.office?.id,
      departmentId: departmentId ?? undefined,
      teamId: teamId ?? undefined,
      invoiceNumber: invoiceNumber || undefined,
      salesWorker,
      customer,
      saleStatus: SaleStatus.DRAFT,
      hasDelivery: hasDelivery ?? !!deliveryWorker,
      deliveryWorker,
      deliveryNotes: deliveryNotes || undefined,
    } as unknown as DeepPartial<Sale>;

    const createdSale = await super.baseCreate({
      data: sale,
      cu,
      scopes,
      manager,
    });
    const saleId = createdSale.id as number;

    // Un producto repetido se vende en una sola línea. Una a una: comparten
    // stock y transacción.
    for (const detail of this.mergeDetails(details)) {
      await this.saleDetailService.create(
        { saleId, ...detail },
        cu,
        scopes,
        manager,
      );
    }

    if (payments?.length) {
      await this.finalize(
        saleId,
        payments,
        baseCurrency,
        customDate,
        cu,
        scopes,
        manager,
      );
    }

    return this.findOne(saleId, cu, scopes, manager);
  }

  /**
   * Listado paginado de ventas con importes calculados. Un vendedor sin mando
   * solo ve las suyas (como vendedor o, sin trabajador vinculado, creadas por
   * él).
   */
  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    const filters: ListFilter[] = [...(options?.filters ?? [])];

    if (isSellerOnly(cu)) {
      const ownWorker = await this.findOwnWorker(cu, manager);
      filters.push(
        ownWorker
          ? {
              property: 'salesWorker.id',
              operator: ConditionalOperator.EQUAL,
              value: String(ownWorker.id),
            }
          : {
              property: 'createdById',
              operator: ConditionalOperator.EQUAL,
              value: String(cu?.sub),
            },
      );
    }

    // Sin orden pedido, las más recientes primero: la paginación necesita uno.
    const sorts = options?.sorts?.length
      ? options.sorts
      : [{ property: 'id', direction: SortDirection.DESC }];

    const summary = await super.baseFind({
      options: { ...(options ?? { skip: 0, take: 10 }), filters, sorts },
      // Los usuarios de vendedor y mensajero se cargan aparte: dos uniones
      // a la misma tabla chocarían en el alias.
      relationsToLoad: [
        'salesWorker',
        'deliveryWorker',
        'customer',
        'details',
        'details.publicists',
        'details.product',
        'product.category',
        // The store: charging a draft offers its transfer cards.
        'office',
      ],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    const sales = summary.data as Sale[];
    await this.loadWorkerUsers(sales, manager);
    sales.forEach((sale) => this.withAmounts(sale));
    return summary;
  }

  /** Completa vendedor y mensajero con su usuario, en una sola consulta. */
  private async loadWorkerUsers(
    sales: Sale[],
    manager?: EntityManager,
  ): Promise<void> {
    const ids = [
      ...new Set(
        sales
          .flatMap((sale) => [sale.salesWorker?.id, sale.deliveryWorker?.id])
          .filter((id): id is number => !!id),
      ),
    ];
    if (ids.length === 0) return;

    const repository = manager?.getRepository(Worker) ?? this.workerRepository;
    const workers = await repository.find({
      where: { id: In(ids) },
      relations: { user: true },
      withDeleted: true,
    });
    const byId = new Map(workers.map((worker) => [worker.id, worker]));

    for (const sale of sales) {
      if (sale.salesWorker) {
        sale.salesWorker = byId.get(sale.salesWorker.id) ?? sale.salesWorker;
      }
      if (sale.deliveryWorker) {
        sale.deliveryWorker =
          byId.get(sale.deliveryWorker.id) ?? sale.deliveryWorker;
      }
    }
  }

  /**
   * Importes que no se guardan: el precio de cada línea en la moneda de la
   * venta y, en un borrador, el total que tendría si se cobrara ahora.
   */
  private withAmounts(sale: Sale): Sale {
    const details = sale.details ?? [];
    let currency = sale.totalAmountCurrency;

    if (sale.totalAmount == null && sale.saleStatus === SaleStatus.DRAFT) {
      const lines = details
        .filter((d) => d.saleDetailStatus === SaleDetailStatus.DRAFT)
        .map((d) => d.productPaymentOptions);
      const totals = totalsByCurrency(lines);
      currency = defaultSaleCurrency(lines, totals);
      const total = totals.find((t) => t.currency === currency)?.total;
      if (total !== undefined) {
        sale.totalAmount = total;
        sale.totalAmountCurrency = currency;
      }
    }

    for (const detail of details) {
      Object.assign(
        detail,
        lineAmounts(detail.productPaymentOptions, currency),
      );
    }
    return sale;
  }

  /**
   * Venta con todas sus relaciones y las líneas ordenadas. A un vendedor sin
   * mando una venta ajena le responde NotFoundError, como si no existiera.
   */
  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    const sale = await super.baseFindOne({
      id,
      relationsToLoad: {
        salesWorker: WORKER_RELATIONS,
        deliveryWorker: WORKER_RELATIONS,
        customer: true,
        details: { product: { category: true }, publicists: true },
        business: true,
        office: true,
        department: true,
        team: true,
        createdBy: true,
      },
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });

    if (
      isSellerOnly(cu) &&
      sale.salesWorker?.user?.id !== cu?.sub &&
      sale.createdBy?.id !== cu?.sub
    ) {
      throw new NotFoundError('Venta no encontrada');
    }

    sale.details?.sort((a, b) => (a.id as number) - (b.id as number));
    return this.withAmounts(sale);
  }

  /**
   * Ventas de un cliente, las más recientes primero. El alcance se comprueba
   * con el cliente; un vendedor sin mando solo ve las suyas (como en `find`).
   */
  async findByCustomer(
    customerId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale[]> {
    await this.customerService.findOne(customerId, cu, scopes, manager);
    const ownWorker = isSellerOnly(cu)
      ? await this.findOwnWorker(cu, manager)
      : null;
    const own: FindOptionsWhere<Sale> = !isSellerOnly(cu)
      ? {}
      : ownWorker
        ? { salesWorker: { id: ownWorker.id } }
        : { createdBy: { id: cu?.sub } };
    const repository = manager?.getRepository(Sale) ?? this.saleRepository;
    const sales = await repository.find({
      where: { customer: { id: customerId }, ...own },
      relations: {
        salesWorker: { user: true },
        customer: true,
        details: { product: true },
        deliveryWorker: { user: true },
      },
      order: { createdAt: 'DESC' },
    });
    return sales.map((sale) => this.withAmounts(sale));
  }

  /**
   * Cambia solo los campos que llegan. Vendedor y cliente solo en borrador;
   * mensajero, mensajería, notas y factura en cualquier estado.
   */
  async update(
    id: number,
    updateSaleInput: UpdateSaleInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    scopes = this.scopesFor(cu, scopes);
    const sale = await this.findOne(id, cu, scopes, manager);
    const isDraft = sale.saleStatus === SaleStatus.DRAFT;
    const data: DeepPartial<Sale> = {};

    const { salesWorkerId, customerId, deliveryWorkerId } = updateSaleInput;

    if (salesWorkerId && salesWorkerId !== sale.salesWorker?.id) {
      this.assertDraft(isDraft, 'el vendedor');
      data.salesWorker = await this.resolveSalesWorker(
        salesWorkerId,
        cu,
        manager,
      );
    }

    // `null` deja la venta sin cliente.
    if (
      customerId !== undefined &&
      customerId !== (sale.customer?.id ?? null)
    ) {
      this.assertDraft(isDraft, 'el cliente');
      data.customer = customerId
        ? await this.customerService.findOne(customerId, cu, scopes, manager)
        : (null as unknown as undefined);
    }

    // `null` desasigna al mensajero.
    if (deliveryWorkerId !== undefined) {
      data.deliveryWorker = deliveryWorkerId
        ? await this.findWorker(deliveryWorkerId, cu, manager, 'Mensajero')
        : (null as unknown as undefined);
    }

    if (updateSaleInput.hasDelivery !== undefined) {
      data.hasDelivery = updateSaleInput.hasDelivery;
    }
    if (updateSaleInput.deliveryNotes !== undefined) {
      data.deliveryNotes =
        updateSaleInput.deliveryNotes || (null as unknown as undefined);
    }
    if (updateSaleInput.invoiceNumber) {
      data.invoiceNumber = updateSaleInput.invoiceNumber;
    }

    // Con mensajero asignado la venta lleva mensajería.
    const deliveryWorker =
      data.deliveryWorker !== undefined
        ? data.deliveryWorker
        : sale.deliveryWorker;
    if (deliveryWorker) data.hasDelivery = true;

    if (Object.keys(data).length > 0) {
      await super.baseUpdate({ id, data, cu, scopes, manager });
    }

    return this.findOne(id, cu, scopes, manager);
  }

  /**
   * Borrado lógico por lote, en una transacción. Rechaza las ventas cobradas
   * (se devuelven); un borrador suelta su reserva y queda cancelado.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale[]> {
    if (!manager) {
      return this.saleRepository.manager.transaction((txManager) =>
        this.remove(ids, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const sales = await super.baseFindByIds({
      ids,
      relationsToLoad: { details: { product: true } },
      cu,
      scopes,
      manager,
    });

    for (const sale of sales) {
      if (
        sale.saleStatus === SaleStatus.CONFIRMED ||
        sale.saleStatus === SaleStatus.PARTIALLY_REFUNDED
      ) {
        throw new BadRequestError(
          `La venta #${sale.id} está cobrada: devuélvela antes de eliminarla`,
        );
      }

      // Un borrador todavía tiene stock reservado.
      await this.saleDetailService.cancelSaleDetails(
        sale.details ?? [],
        cu,
        manager,
      );
      if (sale.details?.length) {
        await this.saleDetailService.baseDeleteMany({
          ids: sale.details.map((d) => d.id) as number[],
          cu,
          scopes,
          manager,
          softRemove: true,
        });
      }

      // Sin reserva ya no es un borrador que pueda cobrarse.
      if (sale.saleStatus === SaleStatus.DRAFT) {
        await manager.getRepository(Sale).update(sale.id as number, {
          saleStatus: SaleStatus.CANCELLED,
        });
      }
    }

    return super.baseDeleteMany({
      ids: sales.map((s) => s.id) as Array<number>,
      cu,
      scopes,
      manager,
      softRemove: true,
    });
  }

  /**
   * Restaura ventas eliminadas junto con sus líneas. No vuelve a reservar
   * stock: un borrador eliminado se restaura cancelado. Devuelve cuántas.
   */
  async restore(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    scopes = this.scopesFor(cu, scopes);

    const sales = await super.baseFindByIds({
      ids,
      relationsToLoad: { details: true },
      cu,
      scopes,
      manager,
      withDeleted: true,
    });

    const deletedSales = sales.filter((s) => s.deletedAt);
    if (deletedSales.length === 0) return 0;

    for (const sale of deletedSales) {
      const detailIds = (sale.details ?? [])
        .filter((d) => d.deletedAt)
        .map((d) => d.id) as number[];
      if (detailIds.length) {
        await this.saleDetailService.restore(detailIds, cu, scopes, manager);
      }
    }

    return super.baseRestoreDeletedMany({
      ids: deletedSales.map((s) => s.id) as Array<number>,
      cu,
      scopes,
      manager,
    });
  }

  /** Cobra una venta en borrador, siempre con la fecha y hora actuales. */
  async makeSale(
    saleId: number,
    payments: SalePayment[],
    baseCurrency?: string,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    if (!manager) {
      return this.saleRepository.manager.transaction((txManager) =>
        this.makeSale(saleId, payments, baseCurrency, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    await this.finalize(
      saleId,
      payments,
      baseCurrency,
      undefined,
      cu,
      scopes,
      manager,
    );
    return this.findOne(saleId, cu, scopes, manager);
  }

  /**
   * Cobro común a createSale y makeSale (dentro de su transacción): valida
   * estado, mensajero y pagos, convierte las reservas en salidas y guarda
   * total, fecha efectiva y número de factura.
   *
   * Con `customDate` (solo createSale) la venta queda en ese día anterior a
   * las 12:00 del calendario del negocio, y los movimientos de inventario se
   * fechan igual para que el reporte de ese día cuadre.
   */
  private async finalize(
    saleId: number,
    payments: SalePayment[],
    baseCurrency: string | undefined,
    customDate: string | undefined,
    cu: JWTPayload | undefined,
    scopes: ScopedAccessEnum[] | undefined,
    manager: EntityManager,
  ): Promise<void> {
    const sale = await this.findOne(saleId, cu, scopes, manager);

    if (sale.saleStatus !== SaleStatus.DRAFT) {
      throw new BadRequestError('La venta ya fue cobrada o cancelada');
    }

    const details = (sale.details ?? []).filter(
      (d) => d.saleDetailStatus === SaleDetailStatus.DRAFT,
    );
    if (details.length === 0) {
      throw new BadRequestError('La venta no tiene productos');
    }

    if (!payments || payments.length === 0) {
      throw new BadRequestError('Indica al menos un pago');
    }

    if (sale.hasDelivery && !sale.deliveryWorker) {
      throw new BadRequestError(
        'La venta lleva mensajería: asigna un mensajero antes de cobrarla',
      );
    }

    const evaluation = this.validateSalePayments(
      details,
      payments,
      baseCurrency,
    );
    if (!evaluation.valid) {
      throw new BadRequestError(evaluation.message);
    }

    // Fecha de la venta: la actual o, solo para SUPER/PRINCIPAL/ADMIN, un día
    // anterior cuyo período de nómina esté abierto y sus declaraciones sin
    // bloquear. Se comprueba antes de tocar stock ni pagos.
    const timeZone = await this.saleBackdateService.timeZone();
    const { effectiveDate, backdatedDay } = resolveSaleEffectiveDate(
      customDate,
      cu,
      timeZone,
    );
    if (backdatedDay) {
      await this.saleBackdateService.assertBackdateAllowed(
        backdatedDay,
        sale.business?.id ?? cu?.businessId,
        sale.office?.id ?? null,
        manager,
      );
    }

    // A TRANSFER payment needs a card usable at the sale's store (and, when
    // known, the cashier's department and team).
    const storedPayments = await this.transferCardService.attachToPayments(
      payments,
      {
        businessId: sale.business?.id,
        officeId: sale.office?.id,
        departmentId: sale.department?.id ?? cu?.departmentId,
        teamId: sale.team?.id ?? cu?.teamId,
      },
      manager,
    );

    await this.saleDetailService.confirmSaleDetails(
      details.map((detail) => ({ ...detail, sale })),
      cu,
      manager,
      backdatedDay ? effectiveDate : undefined,
    );

    await manager.getRepository(Sale).update(saleId, {
      payments: storedPayments,
      totalAmount: evaluation.totalInBaseCurrency,
      totalAmountCurrency: evaluation.currency,
      changeAmount: evaluation.changeInBaseCurrency,
      effectiveDate,
      saleStatus: SaleStatus.CONFIRMED,
      isConfirmed: true,
      invoiceNumber:
        sale.invoiceNumber ||
        (await this.nextInvoiceNumber(sale, effectiveDate, manager)),
      ...(cu && { updatedBy: { id: cu.sub } }),
    });
  }

  /**
   * Corrige cómo se cobró una venta ya cobrada: la forma de pago, la tarjeta
   * de cada transferencia y su número. Lo cobrado en cada moneda no cambia
   * (se puede repartir entre varios pagos), así que el total y el cambio
   * siguen igual. Queda en `paymentCorrections` con el motivo. Debe ir
   * dentro de una transacción; el bloqueo de la declaración lo comprueba
   * quien llama.
   */
  async correctPayments(
    saleId: number,
    payments: SalePayment[],
    reason: string,
    cu: JWTPayload,
    manager: EntityManager,
  ): Promise<Sale> {
    const scopes = this.scopesFor(cu);
    const sale = await this.findOne(saleId, cu, scopes, manager);
    if (!CORRECTABLE_STATUSES.includes(sale.saleStatus)) {
      throw new BadRequestError(
        'Solo se puede corregir el cobro de una venta cobrada',
      );
    }
    const why = reason?.trim();
    if (!why) {
      throw new BadRequestError('Escribe el motivo de la corrección');
    }
    if (!payments?.length) {
      throw new BadRequestError('Indica al menos un pago');
    }

    const before = (sale.payments ?? []) as Array<{
      amount: number;
      currency: string;
      paymentMethod: PaymentMethod;
      paymentDetails?: Record<string, unknown>;
    }>;
    const charged = centsByCurrency(before);
    const corrected = centsByCurrency(payments);
    const sameAmounts =
      charged.size === corrected.size &&
      [...charged].every(
        ([currency, cents]) => corrected.get(currency) === cents,
      );
    if (!sameAmounts) {
      const list = (sums: Map<string, number>) =>
        [...sums]
          .map(([currency, cents]) => `${(cents / 100).toFixed(2)} ${currency}`)
          .join(' + ');
      throw new BadRequestError(
        `Los pagos tienen que sumar lo mismo que se cobró en cada moneda (${list(charged)}), no ${list(corrected)}`,
      );
    }

    const keptCards = before
      .map((payment) => payment.paymentDetails?.transferCard)
      .filter(Boolean) as TransferCardSnapshot[];
    const after = await this.transferCardService.attachToPayments(
      payments.map((payment) => ({
        ...payment,
        currency: payment.currency.toUpperCase(),
      })),
      {
        businessId: sale.business?.id,
        officeId: sale.office?.id,
        departmentId: sale.department?.id,
        teamId: sale.team?.id,
      },
      manager,
      keptCards,
    );

    const comparable = (list: unknown[]) =>
      JSON.stringify(
        list.map((item) => {
          const payment = item as (typeof before)[number];
          const details = payment.paymentDetails ?? {};
          return [
            Math.round(Number(payment.amount) * 100),
            String(payment.currency).toUpperCase(),
            payment.paymentMethod,
            (details.transferCard as TransferCardSnapshot | undefined)?.id ??
              null,
            (details.reference as string | undefined) ?? null,
          ];
        }),
      );
    if (comparable(before) === comparable(after)) {
      throw new BadRequestError('No hay nada que corregir');
    }

    const user = await manager
      .getRepository(User)
      .findOne({ where: { id: cu.sub } });
    const correction: SalePaymentCorrection = {
      at: new Date().toISOString(),
      by: {
        id: cu.sub,
        name:
          user?.fullName ||
          [user?.name, user?.lastName].filter(Boolean).join(' ') ||
          null,
      },
      reason: why,
      before,
      after,
    };

    // jsonb: se guarda tal cual, sin el tipado parcial de TypeORM.
    await manager.getRepository(Sale).update(saleId, {
      payments: after,
      paymentCorrections: [
        ...(sale.paymentCorrections ?? []),
        correction,
      ] as unknown as QueryDeepPartialEntity<SalePaymentCorrection>[],
      updatedBy: { id: cu.sub },
    });
    return this.findOne(saleId, cu, scopes, manager);
  }

  /** Lo cobrado frente al precio de las líneas. */
  validateSalePayments(
    details: SaleDetail[],
    payments: Array<{ amount: number; currency: string }>,
    baseCurrency?: string,
  ): SalePaymentEvaluation {
    const lines = details.map((detail) => detail.productPaymentOptions);
    const totals = totalsByCurrency(lines);
    return evaluatePayments(
      totals,
      payments,
      baseCurrency ?? defaultSaleCurrency(lines, totals),
    );
  }

  /**
   * Precio y disponibilidad de un carrito sin guardarlo, con el mismo
   * cálculo que usará el cobro.
   */
  async quote(input: QuoteSaleInput, cu?: JWTPayload): Promise<SaleQuote> {
    const lines: SaleQuote['lines'] = [];
    const options: Array<SaleDetail['productPaymentOptions']> = [];

    for (const detail of this.mergeDetails(input.details ?? [])) {
      const line: SaleQuote['lines'][number] = {
        productId: detail.productId,
        quantity: detail.quantity,
        available: 0,
        prices: [],
      };
      lines.push(line);

      try {
        const product = await this.productService.findOne(
          detail.productId,
          cu,
          STOCK_SCOPES,
        );
        // Con tienda en la sesión, solo su stock (el que reservará la venta).
        // Only sale inventories count: a sale takes stock from nowhere else.
        const saleInventories = (product.inventories ?? []).filter(
          (inventory) =>
            inventory.isSaleInventory &&
            (!cu?.officeId || inventory.office?.id === cu.officeId),
        );
        line.available = saleInventories.reduce(
          (sum, inventory) => sum + inventory.currentStock,
          0,
        );

        const paymentOptions =
          await this.productService.calculatePaymentOptions(
            detail.productId,
            detail.quantity,
          );
        options.push(paymentOptions);
        line.prices = paymentOptions.paymentOptions.map((option) => ({
          currency: option.currency,
          unitPrice: option.unitPrice,
          total: option.total,
        }));

        if (saleInventories.length === 0) {
          line.error = `"${product.name}" no tiene inventario de venta`;
        } else if (line.available < detail.quantity) {
          line.error =
            line.available > 0
              ? `Solo quedan ${line.available} de "${product.name}"`
              : `"${product.name}" está agotado`;
        }
      } catch (error) {
        line.error = errorText(error);
      }
    }

    const priced = options.length === lines.length;
    const totals = priced ? totalsByCurrency(options) : [];
    const evaluation = evaluatePayments(
      totals,
      input.payments ?? [],
      input.baseCurrency ?? defaultSaleCurrency(options, totals),
    );

    const lineError = lines.find((line) => line.error)?.error;
    return {
      ...evaluation,
      valid: evaluation.valid && !lineError,
      message: lineError ?? evaluation.message,
      lines,
    };
  }

  /** Anula un borrador y devuelve su stock reservado. */
  async cancelSale(
    saleId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    if (!manager) {
      return this.saleRepository.manager.transaction((txManager) =>
        this.cancelSale(saleId, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const sale = await this.findOne(saleId, cu, scopes, manager);
    if (sale.saleStatus === SaleStatus.CANCELLED) return sale;
    if (sale.saleStatus !== SaleStatus.DRAFT) {
      throw new BadRequestError(
        'Una venta cobrada no se cancela: hay que devolverla',
      );
    }

    await this.saleDetailService.cancelSaleDetails(
      sale.details ?? [],
      cu,
      manager,
    );
    await manager.getRepository(Sale).update(saleId, {
      saleStatus: SaleStatus.CANCELLED,
      isConfirmed: false,
      ...(cu && { updatedBy: { id: cu.sub } }),
    });

    return this.findOne(saleId, cu, scopes, manager);
  }

  /**
   * Devuelve la venta completa (`saleId`) o algunas de sus líneas
   * (`saleDetailIds`); el stock vuelve al inventario.
   */
  async refundSale(
    input: {
      saleId?: number;
      saleDetailIds?: number[];
    },
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Sale> {
    if (!manager) {
      return this.saleRepository.manager.transaction((txManager) =>
        this.refundSale(input, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const hasDetailIds = !!input.saleDetailIds?.length;
    if (!input.saleId && !hasDetailIds) {
      throw new BadRequestError(
        'Indica la venta o las líneas que se devuelven',
      );
    }
    if (input.saleId && hasDetailIds) {
      throw new BadRequestError(
        'Indica la venta o sus líneas, no las dos cosas',
      );
    }

    let detailIds = input.saleDetailIds as number[];
    if (input.saleId) {
      const sale = await this.findOne(input.saleId, cu, scopes, manager);

      if (sale.saleStatus === SaleStatus.FULLY_REFUNDED) {
        throw new BadRequestError('La venta ya está devuelta por completo');
      }

      detailIds = (sale.details ?? [])
        .filter((d) => d.saleDetailStatus === SaleDetailStatus.CONFIRMED)
        .map((d) => d.id as number);
      if (detailIds.length === 0) {
        throw new BadRequestError('Solo se puede devolver una venta cobrada');
      }
    }

    const { saleId, totalRefundAmount } =
      await this.saleDetailService.refundSaleDetails(
        detailIds,
        cu,
        scopes,
        manager,
      );

    // Queda devuelta por completo cuando no le queda ninguna línea vendida.
    const sale = await this.findOne(saleId, cu, scopes, manager);
    const hasSoldDetails = sale.details?.some(
      (d) => d.saleDetailStatus === SaleDetailStatus.CONFIRMED,
    );

    await manager.getRepository(Sale).update(saleId, {
      saleStatus: hasSoldDetails
        ? SaleStatus.PARTIALLY_REFUNDED
        : SaleStatus.FULLY_REFUNDED,
      // Se acumula: una venta puede devolverse en varias tandas (línea a
      // línea). Las estadísticas restan esto de totalAmount para no contar
      // como ingreso lo ya devuelto.
      refundedAmount: Number(sale.refundedAmount || 0) + totalRefundAmount,
      ...(cu && { updatedBy: { id: cu.sub } }),
    });

    // Las comisiones ya pagadas por las líneas devueltas no deben quedar
    // cobradas: se reversan (o se compensan en el próximo período si ya se
    // pagaron) en la misma transacción que la devolución.
    await this.paymentRollbackService.rollbackSalePayments(
      {
        saleId,
        reason: hasSoldDetails
          ? 'Devolución parcial de venta'
          : 'Devolución total de venta',
        compensateInNextPeriod: true,
      },
      cu,
      scopes,
      manager,
    );

    return this.findOne(saleId, cu, scopes, manager);
  }

  /** Trabajador vinculado al usuario de la sesión, si lo hay. */
  async findOwnWorker(
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<Worker | null> {
    if (!cu) return null;
    const repository = manager?.getRepository(Worker) ?? this.workerRepository;
    return repository.findOne({
      where: { user: { id: cu.sub } },
      relations: WORKER_RELATIONS,
    });
  }

  /** Trabajador por id; si no existe o es de otra empresa, NotFoundError. */
  private async findWorker(
    id: number,
    cu: JWTPayload | undefined,
    manager: EntityManager | undefined,
    label: string,
  ): Promise<Worker> {
    const repository = manager?.getRepository(Worker) ?? this.workerRepository;
    const worker = await repository.findOne({
      where: { id },
      relations: WORKER_RELATIONS,
    });

    // Nunca un trabajador de otra empresa.
    if (!worker || (cu?.businessId && worker.business?.id !== cu.businessId)) {
      throw new NotFoundError(`${label} no encontrado`);
    }
    return worker;
  }

  /**
   * Quien vende: un vendedor sin mando siempre vende a su nombre; el resto
   * puede indicar otro trabajador y, si no lo hace, es él mismo.
   */
  private async resolveSalesWorker(
    salesWorkerId: number | undefined | null,
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<Worker> {
    if (salesWorkerId && !isSellerOnly(cu)) {
      return this.findWorker(salesWorkerId, cu, manager, 'Vendedor');
    }

    const ownWorker = await this.findOwnWorker(cu, manager);
    if (ownWorker) return ownWorker;

    throw new BadRequestError(
      isSellerOnly(cu)
        ? 'Tu usuario no está vinculado a un trabajador: pide a un administrador que lo asocie'
        : 'Selecciona el vendedor de la venta',
    );
  }

  private assertDraft(isDraft: boolean, what: string): void {
    if (!isDraft) {
      throw new BadRequestError(
        `La venta ya no está en borrador: no se puede cambiar ${what}`,
      );
    }
  }

  /**
   * Junta las líneas del mismo producto: suma cantidades y une publicistas
   * sin repetirlos.
   */
  private mergeDetails(
    details: Array<{
      productId: number;
      quantity: number;
      publicistIds?: number[];
    }>,
  ) {
    const merged = new Map<
      number,
      { productId: number; quantity: number; publicistIds: number[] }
    >();
    for (const detail of details) {
      const current = merged.get(detail.productId) ?? {
        productId: detail.productId,
        quantity: 0,
        publicistIds: [],
      };
      current.quantity += detail.quantity;
      current.publicistIds = [
        ...new Set([...current.publicistIds, ...(detail.publicistIds ?? [])]),
      ];
      merged.set(detail.productId, current);
    }
    return [...merged.values()];
  }

  /**
   * Consecutivo por empresa y año: F2026-0001. Cuenta también las ventas
   * eliminadas para no repetir números.
   */
  private async nextInvoiceNumber(
    sale: Sale,
    date: Date,
    manager: EntityManager,
  ): Promise<string> {
    const prefix = `F${date.getFullYear()}-`;
    const query = manager
      .getRepository(Sale)
      .createQueryBuilder('sale')
      .withDeleted()
      .select(
        `MAX(CAST(SUBSTRING(sale.invoiceNumber FROM ${prefix.length + 1}) AS INTEGER))`,
        'last',
      )
      .where('sale.invoiceNumber ~ :pattern', { pattern: `^${prefix}[0-9]+$` });

    if (sale.business?.id) {
      query.andWhere('sale.businessId = :businessId', {
        businessId: sale.business.id,
      });
    } else {
      query.andWhere('sale.businessId IS NULL');
    }

    const row = await query.getRawOne<{ last: number | null }>();
    const next = (Number(row?.last) || 0) + 1;
    return `${prefix}${String(next).padStart(4, '0')}`;
  }
}
