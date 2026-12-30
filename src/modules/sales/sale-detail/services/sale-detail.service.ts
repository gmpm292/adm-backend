import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { EntityManager, Repository, In } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { CreateSaleDetailInput } from '../dto/create-sale-detail.input';
import { UpdateSaleDetailInput } from '../dto/update-sale-detail.input';
import { BaseService } from '../../../../core/services/base.service';
import { SaleDetail } from '../entities/sale-detail.entity';
import {
  ListFilter,
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { ConditionalOperator } from '../../../../core/graphql/remote-operations/enums/conditional-operation.enum';
import { NotFoundError } from '../../../../core/errors/appErrors/NotFoundError.error';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { SaleService } from '../../sale/services/sale.service';
import { ProductService } from '../../../inventory/product/services/product.service';
import { Sale } from '../../sale/entities/sale.entity';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ReserveReleaseReason } from '../../../inventory/product/enums/reserve-release-reason';
import { Worker } from '../../../payroll/worker/entities/worker.entity';
import { SaleDetailStatus } from '../enums/sale-detail-status.enum';
import { SaleStatus } from '../../sale/enums/sale-status.enum';
import {
  SALE_SCOPES,
  STOCK_SCOPES,
  isSellerOnly,
} from '../../sale/helpers/sale-scopes';
import { lineAmounts } from '../../sale/helpers/sale-payments.helper';
import { SortDirection } from '../../../../core/graphql/remote-operations/enums/sort-direction.enum';

/**
 * Líneas de venta: cada una reserva stock mientras la venta es borrador y lo
 * convierte en salida al cobrarla, lo suelta al cancelarla o lo repone al
 * devolverla.
 */
@Injectable()
export class SaleDetailService extends BaseService<SaleDetail> {
  constructor(
    @InjectRepository(SaleDetail)
    private saleDetailRepository: Repository<SaleDetail>,
    @InjectRepository(Worker)
    private workerRepository: Repository<Worker>,
    @Inject(forwardRef(() => SaleService))
    private saleService: SaleService,
    private productService: ProductService,

    protected scopedAccessService: ScopedAccessService,
  ) {
    super(saleDetailRepository);
  }

  /** Alcance recibido o, si no llega, el mismo que el de las ventas. */
  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return scopes ?? this.scopedAccessService.scopesOrDefault(cu, SALE_SCOPES);
  }

  /**
   * Añade un producto a una venta en borrador: calcula su precio en cada
   * moneda, reserva el stock y guarda una foto del producto. Un producto no
   * se repite en la misma venta. Abre transacción si no recibe `manager`.
   */
  async create(
    createSaleDetailInput: CreateSaleDetailInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<SaleDetail> {
    if (!manager) {
      return this.saleDetailRepository.manager.transaction((txManager) =>
        this.create(createSaleDetailInput, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const { saleId, productId, quantity, publicistIds } = createSaleDetailInput;

    // La venta valida que el usuario puede verla; el producto y su stock son
    // de la misma empresa.
    const sale = await this.saleService.findOne(saleId, cu, scopes, manager);
    this.validateSaleForModification(sale);

    if (sale.details?.some((detail) => detail.product?.id === productId)) {
      throw new BadRequestError(
        'El producto ya está en la venta: cambia su cantidad',
      );
    }

    const product = await this.productService.findOne(
      productId,
      cu,
      STOCK_SCOPES,
      manager,
    );

    // Primero el precio: valida las reglas de cantidad antes de reservar.
    const productPaymentOptions =
      await this.productService.calculatePaymentOptions(
        productId,
        quantity,
        undefined,
        undefined,
        undefined,
        manager,
      );
    if (productPaymentOptions.paymentOptions.length === 0) {
      throw new BadRequestError(
        `"${product.name}" no tiene precio en ninguna moneda activa`,
      );
    }

    // El stock sale de los inventarios de la tienda de la venta.
    const reservationId = await this.productService.validateAndReserveStock(
      productId,
      quantity,
      ReserveReleaseReason.SALE_RESERVATION,
      String(saleId),
      cu,
      STOCK_SCOPES,
      manager,
      undefined,
      sale.office?.id,
    );

    const publicists = publicistIds?.length
      ? await this.findPublicistsByIds(publicistIds, cu, manager)
      : [];

    const saleDetail: SaleDetail = {
      sale: { id: sale.id } as Sale,
      product,
      quantity,
      productSnapshot: this.snapshotOf(product),
      productPaymentOptions,
      reservationId,
      publicists,
      saleDetailStatus: SaleDetailStatus.DRAFT,
      business: sale.business,
      office: sale.office,
      department: sale.department,
      team: sale.team,
    };

    return super.baseCreate({
      data: saleDetail,
      cu,
      scopes,
      manager,
    });
  }

  /** Listado paginado de líneas (Detalles de venta) con sus importes. */
  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    // Sin orden pedido, las más recientes primero: la paginación necesita uno.
    const sorts = options?.sorts?.length
      ? options.sorts
      : [{ property: 'id', direction: SortDirection.DESC }];

    // Un vendedor sin mando solo ve las líneas de sus ventas (como en Ventas)
    const filters = [
      ...(options?.filters ?? []),
      ...(await this.ownSalesFilter(cu, manager)),
    ];

    const summary = await super.baseFind({
      options: { ...(options ?? { skip: 0, take: 10 }), filters, sorts },
      relationsToLoad: ['sale', 'product', 'publicists'],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    const details = summary.data as SaleDetail[];
    await this.loadPublicistUsers(details, manager);
    details.forEach((d) => this.withAmounts(d));
    return summary;
  }

  /** Filtro de las ventas propias de un vendedor sin mando; vacío para el resto */
  private async ownSalesFilter(
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<ListFilter[]> {
    if (!isSellerOnly(cu)) return [];
    const ownWorker = await this.saleService.findOwnWorker(cu, manager);
    return [
      ownWorker
        ? {
            property: 'sale.salesWorkerId',
            operator: ConditionalOperator.EQUAL,
            value: String(ownWorker.id),
          }
        : {
            property: 'sale.createdById',
            operator: ConditionalOperator.EQUAL,
            value: String(cu?.sub),
          },
    ];
  }

  /** Completa los publicistas con su usuario, en una sola consulta. */
  private async loadPublicistUsers(
    details: SaleDetail[],
    manager?: EntityManager,
  ): Promise<void> {
    const ids = [
      ...new Set(
        details.flatMap((d) => (d.publicists ?? []).map((p) => p.id as number)),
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
    for (const detail of details) {
      detail.publicists = detail.publicists?.map((p) => byId.get(p.id) ?? p);
    }
  }

  /** Precio de la línea en la moneda de su venta (no se guarda). */
  private withAmounts(detail: SaleDetail): SaleDetail {
    return Object.assign(
      detail,
      lineAmounts(
        detail.productPaymentOptions,
        detail.sale?.totalAmountCurrency,
      ),
    );
  }

  /** Línea con su venta, producto y publicistas, e importes calculados. */
  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<SaleDetail> {
    const detail = await super.baseFindOne({
      id,
      relationsToLoad: {
        sale: true,
        product: true,
        publicists: true,
      },
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    // La venta comprueba que un vendedor sin mando solo vea las suyas
    if (isSellerOnly(cu) && detail.sale?.id) {
      await this.saleService.findOne(detail.sale.id, cu, scopes, manager);
    }
    return this.withAmounts(detail);
  }

  /** Líneas de una venta en orden; antes comprueba que el usuario la ve. */
  async findBySale(
    saleId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<SaleDetail[]> {
    await this.saleService.findOne(saleId, cu, scopes, manager);
    const repository =
      manager?.getRepository(SaleDetail) ?? this.saleDetailRepository;
    const details = await repository.find({
      where: { sale: { id: saleId } },
      relations: ['sale', 'product', 'publicists', 'publicists.user'],
      order: { id: 'ASC' },
    });
    return details.map((detail) => this.withAmounts(detail));
  }

  /**
   * Cambia producto, cantidad o publicistas de una línea en borrador.
   * Recalcula el precio y ajusta la reserva: con otro producto suelta la
   * anterior y abre una nueva; con otra cantidad reserva o suelta solo la
   * diferencia. Abre transacción si no recibe `manager`.
   */
  async update(
    id: number,
    updateSaleDetailInput: UpdateSaleDetailInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<SaleDetail> {
    if (!manager) {
      return this.saleDetailRepository.manager.transaction((txManager) =>
        this.update(id, updateSaleDetailInput, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const saleDetail = await super.baseFindOne({
      id,
      relationsToLoad: { sale: true, product: true, publicists: true },
      cu,
      scopes,
      manager,
    });

    // Comprueba además que el usuario puede trabajar con esa venta.
    const sale = await this.saleService.findOne(
      saleDetail.sale.id as number,
      cu,
      scopes,
      manager,
    );
    this.validateSaleForModification(sale);

    const { saleId, productId, publicistIds } = updateSaleDetailInput;
    if (saleId && saleId !== sale.id) {
      throw new BadRequestError('Una línea no puede moverse a otra venta');
    }

    const quantity = updateSaleDetailInput.quantity ?? saleDetail.quantity;
    const currentProductId = saleDetail.product.id as number;
    const productChanged = !!productId && productId !== currentProductId;
    const quantityChanged = quantity !== saleDetail.quantity;
    const updateData: Partial<SaleDetail> = {};

    if (productChanged || quantityChanged) {
      const finalProductId = productChanged ? productId : currentProductId;

      updateData.productPaymentOptions =
        await this.productService.calculatePaymentOptions(
          finalProductId,
          quantity,
          undefined,
          undefined,
          undefined,
          manager,
        );
      updateData.quantity = quantity;

      if (productChanged) {
        const product = await this.productService.findOne(
          finalProductId,
          cu,
          STOCK_SCOPES,
          manager,
        );

        // Se suelta toda la reserva anterior y se abre una nueva.
        await this.productService.releaseStock(
          currentProductId,
          saleDetail.quantity,
          ReserveReleaseReason.SALE_CANCELLATION,
          saleDetail.reservationId,
          cu,
          STOCK_SCOPES,
          manager,
        );
        updateData.reservationId =
          await this.productService.validateAndReserveStock(
            finalProductId,
            quantity,
            ReserveReleaseReason.SALE_RESERVATION,
            String(sale.id),
            cu,
            STOCK_SCOPES,
            manager,
            undefined,
            sale.office?.id,
          );
        updateData.product = product;
        updateData.productSnapshot = this.snapshotOf(product);
      } else if (quantity > saleDetail.quantity) {
        await this.productService.validateAndReserveStock(
          currentProductId,
          quantity - saleDetail.quantity,
          ReserveReleaseReason.SALE_RESERVATION,
          String(sale.id),
          cu,
          STOCK_SCOPES,
          manager,
          saleDetail.reservationId,
          sale.office?.id,
        );
      } else {
        await this.productService.releaseStock(
          currentProductId,
          saleDetail.quantity - quantity,
          ReserveReleaseReason.SALE_CANCELLATION,
          saleDetail.reservationId,
          cu,
          STOCK_SCOPES,
          manager,
        );
      }
    }

    // Un arreglo vacío quita todos los publicistas.
    if (publicistIds !== undefined) {
      updateData.publicists = publicistIds.length
        ? await this.findPublicistsByIds(publicistIds, cu, manager)
        : [];
    }

    return super.baseUpdate({
      id,
      data: { ...saleDetail, ...updateData },
      cu,
      scopes,
      manager,
    });
  }

  /**
   * Borrado lógico por lote, en una transacción. Una línea en borrador
   * suelta su reserva; una vendida no se elimina (se devuelve) salvo que su
   * venta esté cancelada.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<SaleDetail[]> {
    if (!manager) {
      return this.saleDetailRepository.manager.transaction((txManager) =>
        this.remove(ids, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const details = await super.baseFindByIds({
      ids,
      relationsToLoad: { sale: true, product: true },
      cu,
      scopes,
      manager,
    });

    for (const saleId of new Set(details.map((d) => d.sale.id as number))) {
      await this.saleService.findOne(saleId, cu, scopes, manager);
    }

    for (const detail of details) {
      // Solo una línea en borrador tiene stock reservado que soltar.
      if (detail.saleDetailStatus === SaleDetailStatus.DRAFT) {
        await this.productService.releaseStock(
          detail.product.id as number,
          detail.quantity,
          ReserveReleaseReason.SALE_CANCELLATION,
          detail.reservationId,
          cu,
          STOCK_SCOPES,
          manager,
        );
      } else if (
        detail.saleDetailStatus === SaleDetailStatus.CONFIRMED &&
        detail.sale.saleStatus !== SaleStatus.CANCELLED
      ) {
        throw new BadRequestError(
          'No se puede eliminar una línea ya vendida: hay que devolverla',
        );
      }
    }

    return super.baseDeleteMany({
      ids: details.map((d) => d.id as number),
      cu,
      scopes,
      manager,
      softRemove: true,
    });
  }

  /** Restaura líneas eliminadas; no vuelve a reservar stock. */
  async restore(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<number> {
    return super.baseRestoreDeletedMany({
      ids,
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
  }

  /**
   * Las reservas de las líneas pasan a ser salidas por venta. En una venta
   * atrasada (`effectiveDate`) las salidas se fechan en ese día para que el
   * reporte de apertura y cierre de ese día cuadre.
   */
  public async confirmSaleDetails(
    saleDetails: SaleDetail[],
    cu?: JWTPayload,
    manager?: EntityManager,
    effectiveDate?: Date,
  ): Promise<void> {
    const repository =
      manager?.getRepository(SaleDetail) ?? this.saleDetailRepository;

    for (const saleDetail of saleDetails) {
      if (saleDetail.saleDetailStatus !== SaleDetailStatus.DRAFT) continue;

      await this.productService.confirmSale(
        saleDetail.reservationId,
        String(saleDetail.sale?.id ?? ''),
        cu,
        STOCK_SCOPES,
        manager,
        effectiveDate,
      );
      await repository.update(saleDetail.id as number, {
        isConfirmed: true,
        saleDetailStatus: SaleDetailStatus.CONFIRMED,
        ...(cu && { updatedBy: { id: cu.sub } }),
      });
    }
  }

  /** Suelta el stock reservado de las líneas en borrador y las cancela. */
  public async cancelSaleDetails(
    saleDetails: SaleDetail[],
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<void> {
    const repository =
      manager?.getRepository(SaleDetail) ?? this.saleDetailRepository;

    for (const saleDetail of saleDetails) {
      if (saleDetail.saleDetailStatus !== SaleDetailStatus.DRAFT) continue;

      await this.productService.releaseStock(
        saleDetail.product.id as number,
        saleDetail.quantity,
        ReserveReleaseReason.SALE_CANCELLATION,
        saleDetail.reservationId,
        cu,
        STOCK_SCOPES,
        manager,
      );
      await repository.update(saleDetail.id as number, {
        isConfirmed: false,
        saleDetailStatus: SaleDetailStatus.CANCELLED,
        ...(cu && { updatedBy: { id: cu.sub } }),
      });
    }
  }

  /**
   * Devuelve líneas vendidas de una misma venta cobrada: repone su stock y
   * las marca REFUNDED. El importe devuelto se calcula en la moneda de la
   * venta (CUP si no tiene); el estado de la venta lo pone SaleService.
   */
  async refundSaleDetails(
    saleDetailIds: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<{
    saleId: number;
    refundedDetails: SaleDetail[];
    totalRefundAmount: number;
    currency: string;
  }> {
    scopes = this.scopesFor(cu, scopes);

    // Obtener los detalles con sus relaciones
    const details = await super.baseFindByIds({
      ids: saleDetailIds,
      relationsToLoad: {
        sale: true,
        product: true,
      },
      cu,
      scopes,
      manager,
    });

    if (details.length !== new Set(saleDetailIds).size) {
      throw new NotFoundError('Alguna de las líneas a devolver no existe');
    }

    // Validar que todos pertenezcan a la misma venta
    const saleId = details[0].sale.id;
    const allSameSale = details.every((d) => d.sale.id === saleId);
    if (!allSameSale) {
      throw new BadRequestError(
        'Las líneas a devolver deben ser de la misma venta',
      );
    }

    const sale = details[0].sale;

    // Validar que la venta esté confirmada
    if (
      sale.saleStatus !== SaleStatus.CONFIRMED &&
      sale.saleStatus !== SaleStatus.PARTIALLY_REFUNDED
    ) {
      throw new BadRequestError('Solo se puede devolver una venta cobrada');
    }

    if (
      details.some((d) => d.saleDetailStatus !== SaleDetailStatus.CONFIRMED)
    ) {
      throw new BadRequestError(
        'Alguna de las líneas ya fue devuelta o no llegó a venderse',
      );
    }

    const refundCurrency = sale.totalAmountCurrency || 'CUP';
    const repository =
      manager?.getRepository(SaleDetail) ?? this.saleDetailRepository;
    const refundAmountOf = await this.refundAmountCalculator(
      sale,
      refundCurrency,
      repository,
    );
    let totalRefundAmount = 0;

    for (const detail of details) {
      totalRefundAmount += refundAmountOf(detail);

      // Devolver stock al inventario
      await this.productService.releaseStock(
        detail.product.id as number,
        detail.quantity,
        ReserveReleaseReason.SALE_REFUND,
        detail.reservationId,
        cu,
        STOCK_SCOPES,
        manager,
      );

      await repository.update(detail.id as number, {
        saleDetailStatus: SaleDetailStatus.REFUNDED,
        ...(cu && { updatedBy: { id: cu.sub } }),
      });
      detail.saleDetailStatus = SaleDetailStatus.REFUNDED;
    }

    return {
      saleId: sale.id as number,
      refundedDetails: details,
      totalRefundAmount: Math.round(totalRefundAmount * 100) / 100,
      currency: refundCurrency,
    };
  }

  /**
   * Importe que se devuelve de una línea, en la moneda de la venta: su precio
   * en esa moneda o, en las líneas antiguas que no lo guardaron, su parte del
   * total cobrado en proporción a su precio base. Si sus líneas no comparten
   * moneda base no hay proporción posible y lanza.
   */
  private async refundAmountCalculator(
    sale: Sale,
    refundCurrency: string,
    repository: Repository<SaleDetail>,
  ): Promise<(detail: SaleDetail) => number> {
    const soldLines = await repository.find({
      where: {
        sale: { id: sale.id },
        saleDetailStatus: In([
          SaleDetailStatus.CONFIRMED,
          SaleDetailStatus.REFUNDED,
        ]),
      },
    });
    const bases = soldLines.map((line) =>
      lineAmounts(line.productPaymentOptions),
    );
    const baseCurrency = bases[0]?.currency;
    const baseTotal = bases.reduce((sum, b) => sum + (b.subtotal ?? 0), 0);
    const proportional =
      !!baseCurrency &&
      baseTotal > 0 &&
      bases.every((b) => b.currency === baseCurrency && b.subtotal != null);

    return (detail) => {
      const option = detail.productPaymentOptions?.paymentOptions?.find(
        (opt) => opt.currency === refundCurrency,
      );
      if (option) return Number(option.total) || 0;

      const base = lineAmounts(detail.productPaymentOptions);
      if (!proportional || base.currency !== baseCurrency) {
        throw new BadRequestError(
          `No se puede calcular cuánto se devuelve de "${detail.product?.name}" en ${refundCurrency}`,
        );
      }
      return (Number(sale.totalAmount) * (base.subtotal as number)) / baseTotal;
    };
  }

  /** Las líneas solo se añaden o cambian mientras la venta es borrador. */
  private validateSaleForModification(sale: Sale): void {
    if (sale.saleStatus !== SaleStatus.DRAFT) {
      throw new BadRequestError(
        'La venta ya no está en borrador y sus productos no pueden cambiarse',
      );
    }
  }

  /** Datos del producto tal como estaban al venderlo. */
  private snapshotOf(product: SaleDetail['product']): Record<string, unknown> {
    return {
      id: product.id,
      name: product.name,
      basePrice: product.basePrice,
      baseCurrency: product.baseCurrency,
      costPrice: product.costPrice,
      costCurrency: product.costCurrency,
      pricingConfig: product.pricingConfig,
      saleRules: product.saleRules,
      warranty: product.warranty,
      attributes: product.attributes,
      category: product.category
        ? { id: product.category.id, name: product.category.name }
        : undefined,
      unitOfMeasure: product.unitOfMeasure
        ? {
            id: product.unitOfMeasure.id,
            name: product.unitOfMeasure.name,
            symbol: product.unitOfMeasure.symbol,
          }
        : undefined,
    };
  }

  /**
   * Trabajadores publicistas por id; si falta alguno o es de otra empresa,
   * NotFoundError con los que no se encuentran.
   */
  private async findPublicistsByIds(
    publicistIds: number[],
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<Worker[]> {
    const ids = [...new Set(publicistIds)];
    const repository = manager?.getRepository(Worker) ?? this.workerRepository;
    // Nunca un trabajador de otra empresa (como el vendedor y el mensajero).
    const publicists = await repository.find({
      where: {
        id: In(ids),
        ...(cu?.businessId && { business: { id: cu.businessId } }),
      },
    });

    if (publicists.length !== ids.length) {
      const foundIds = publicists.map((p) => p.id);
      const missingIds = ids.filter((id) => !foundIds.includes(id));
      throw new NotFoundError(
        `Publicistas no encontrados: ${missingIds.join(', ')}`,
      );
    }

    return publicists;
  }
}
