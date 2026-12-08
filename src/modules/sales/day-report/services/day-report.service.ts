/* eslint-disable @typescript-eslint/no-unsafe-assignment -- rows of raw SQL queries */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { BaseService } from '../../../../core/services/base.service';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { Role } from '../../../../core/enums/role.enum';
import {
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ConflictError } from '../../../../core/errors/appErrors/ConflictError.error';
import { NotFoundError } from '../../../../core/errors/appErrors/NotFoundError.error';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { Office } from '../../../company/office/entities/co_office.entity';
import { User } from '../../../users/entities/user.entity';
import { Product } from '../../../inventory/product/entities/product.entity';
import { ProductService } from '../../../inventory/product/services/product.service';
import { SaleStatus } from '../../sale/enums/sale-status.enum';
import { DayReport } from '../entities/day-report.entity';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../enums/day-report.enums';
import { CreateDayReportInput, DayReportInput } from '../dto/day-report.input';
import {
  DayReportCardTotal,
  DayReportLine,
  DayReportMethodTotal,
  DayReportSummary,
} from '../types/day-report.types';

/** Reports belong to a store: its business sees them all, an office its own. */
const DAY_REPORT_SCOPES = [ScopedAccessEnum.BUSINESS, ScopedAccessEnum.OFFICE];

/** Sales that count as revenue, as in the statistics. */
const REVENUE_STATUSES = [SaleStatus.CONFIRMED, SaleStatus.PARTIALLY_REFUNDED];

const DAY_IN_MS = 24 * 60 * 60 * 1000;

type Row = Record<string, any>;

/** Values of a query under construction ($1, $2...). */
class QueryParams {
  public readonly values: unknown[] = [];

  public add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** The day being reported, in the user's calendar. */
type Day = {
  date: string;
  nextDate: string;
  /** Minutes added to stored times to read them in the user's time. */
  shiftMinutes: number;
};

export type DayReportPreview = {
  office: { id: number; name: string };
  date: string;
  moment: DayReportMoment;
  inventoryKind: DayReportInventoryKind;
  currency: string | null;
  currencies: string[];
  summary: DayReportSummary | null;
  lines: DayReportLine[];
  savedReportId: number | null;
};

const emptyTotal = (): DayReportMethodTotal => ({ amount: 0, salesCount: 0 });

/**
 * Opening and closing reports of a store. The report is computed from the
 * stored data for any day: stock at a moment is the current stock minus the
 * inventory movements made since then. Draft sales already took their units
 * out (their reservations are movements too).
 *
 * Saving keeps a copy of the report with the units counted by hand; there is
 * one opening and one closing per store, day and kind of inventory.
 */
@Injectable()
export class DayReportService extends BaseService<DayReport> {
  constructor(
    @InjectRepository(DayReport)
    private dayReportRepository: Repository<DayReport>,
    private productService: ProductService,
    protected scopedAccessService: ScopedAccessService,
  ) {
    super(dayReportRepository);
  }

  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return (
      scopes ?? this.scopedAccessService.scopesOrDefault(cu, DAY_REPORT_SCOPES)
    );
  }

  // ---------------------------------------------------------------------------
  // Report
  // ---------------------------------------------------------------------------

  /** The report computed now, with the saved one of the same day if any. */
  async preview(
    cu: JWTPayload,
    input: DayReportInput,
    manager: EntityManager = this.dayReportRepository.manager,
  ): Promise<DayReportPreview> {
    const office = await this.resolveOffice(cu, input.officeId, manager);
    const day = this.resolveDay(input);
    const isSale = input.inventoryKind === DayReportInventoryKind.SALE;
    const isClosing = input.moment === DayReportMoment.CLOSING;

    const stock = await this.stockLines(
      office.id as number,
      isSale,
      day,
      manager,
    );
    const currencies = await this.findCurrencies(
      office.id as number,
      stock,
      manager,
    );
    const currency = input.currency?.toUpperCase() ?? currencies[0] ?? null;

    // Sales only touch sale inventories.
    const sold =
      isSale && currency !== null
        ? await this.soldProducts(office.id as number, day, currency, manager)
        : new Map<number, { quantity: number; amount: number }>();
    const prices = await this.unitPrices(stock, currency, manager);

    const lines: DayReportLine[] = stock.map((row) => {
      const productId = Number(row.productId);
      const sale = isSale ? sold.get(productId) : undefined;
      const openingStock = Number(row.openingStock);
      const closingStock = Number(row.closingStock);
      return {
        inventoryId: Number(row.inventoryId),
        productId,
        code: row.code ?? null,
        category: row.category ?? null,
        location: row.location ?? null,
        product: row.product,
        unit: row.unit ?? null,
        unitPrice: prices.get(productId) ?? null,
        openingStock,
        soldQuantity: sale?.quantity ?? 0,
        amount: sale?.amount ?? 0,
        closingStock,
        expectedStock: isClosing ? closingStock : openingStock,
        counted: null,
        difference: null,
      };
    });

    // Closing sale inventories: best sellers first. Otherwise, and for what
    // was not sold, alphabetical (the order of the shelves count).
    const byName = (a: DayReportLine, b: DayReportLine) =>
      a.product.localeCompare(b.product, 'es') ||
      (a.location ?? '').localeCompare(b.location ?? '', 'es');
    lines.sort(
      isClosing && isSale
        ? (a, b) => b.soldQuantity - a.soldQuantity || byName(a, b)
        : byName,
    );

    const summary =
      isClosing && isSale && currency !== null
        ? await this.salesSummary(office.id as number, day, currency, manager)
        : null;

    const saved = await manager.getRepository(DayReport).findOne({
      where: {
        office: { id: office.id },
        reportDate: day.date,
        moment: input.moment,
        inventoryKind: input.inventoryKind,
      },
    });

    return {
      office: { id: office.id as number, name: office.name },
      date: day.date,
      moment: input.moment,
      inventoryKind: input.inventoryKind,
      currency,
      currencies,
      summary,
      lines,
      savedReportId: (saved?.id as number) ?? null,
    };
  }

  /**
   * Store of the report: the one of the session or, for users without one
   * (PRINCIPAL, SUPER), the requested one of their business.
   */
  private async resolveOffice(
    cu: JWTPayload,
    officeId: number | undefined,
    manager: EntityManager,
  ): Promise<Office> {
    const id = cu.officeId ?? officeId;
    if (!id) {
      throw new BadRequestError('Elige la tienda');
    }
    const office = await manager.getRepository(Office).findOne({
      where: { id },
      relations: { business: true },
    });
    const isSuper = !!cu.role?.includes(Role.SUPER);
    if (!office || (!isSuper && office.business?.id !== cu.businessId)) {
      throw new NotFoundError('Tienda no encontrada');
    }
    return office;
  }

  /** The requested day; never a future one. */
  private resolveDay(input: DayReportInput): Day {
    const time = Date.parse(`${input.date}T00:00:00Z`);
    if (Number.isNaN(time)) {
      throw new BadRequestError(`Fecha no válida: ${input.date}`);
    }

    // Stored times are in the server's time zone: shifting them by the
    // difference with the user's makes the day start when theirs does.
    const serverOffset = -new Date().getTimezoneOffset();
    const userOffset = input.utcOffsetMinutes ?? serverOffset;
    const userToday = new Date(Date.now() + userOffset * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    if (input.date > userToday) {
      throw new BadRequestError(
        'No se puede hacer el reporte de un día futuro',
      );
    }

    return {
      date: input.date,
      nextDate: new Date(time + DAY_IN_MS).toISOString().slice(0, 10),
      shiftMinutes: userOffset - serverOffset,
    };
  }

  /**
   * Inventories of the store of the requested kind with their stock when the
   * day started and when it ended: current stock minus what moved since.
   */
  private stockLines(
    officeId: number,
    isSale: boolean,
    day: Day,
    manager: EntityManager,
  ): Promise<Row[]> {
    const params = new QueryParams();
    const movedAt = `(m."createdAt" + make_interval(mins => ${params.add(day.shiftMinutes)}::int))`;
    const signed = `CASE WHEN m.type = 'IN' THEN m.quantity ELSE -m.quantity END`;
    const start = params.add(day.date);
    const end = params.add(day.nextDate);

    return manager.query(
      `SELECT i.id AS "inventoryId", p.id AS "productId", p.code,
              c.name AS category, i.location, p.name AS product,
              u.symbol AS unit,
              i."currentStock" - COALESCE(mv.since_start, 0) AS "openingStock",
              i."currentStock" - COALESCE(mv.since_end, 0) AS "closingStock"
         FROM in_inventories i
         JOIN in_products p ON p.id = i."productId" AND p."deletedAt" IS NULL
         LEFT JOIN in_categories c ON c.id = p."categoryId"
         LEFT JOIN in_units_of_measure u ON u.id = p."unitOfMeasureId"
         LEFT JOIN LATERAL (
               SELECT sum(${signed}) FILTER (WHERE ${movedAt} >= ${start}::date) AS since_start,
                      sum(${signed}) FILTER (WHERE ${movedAt} >= ${end}::date) AS since_end
                 FROM in_inventory_movements m
                WHERE m."inventoryId" = i.id
              ) mv ON true
        WHERE i."deletedAt" IS NULL
          AND i."officeId" = ${params.add(officeId)}
          AND i."isSaleInventory" = ${params.add(isSale)}`,
      params.values,
    );
  }

  /** Conditions of the store's revenue sales of the day. */
  private daySalesSql(officeId: number, day: Day, params: QueryParams): string {
    const moment = `(COALESCE(s."effectiveDate", s."createdAt") + make_interval(mins => ${params.add(day.shiftMinutes)}::int))`;
    return [
      `s."deletedAt" IS NULL`,
      `s."officeId" = ${params.add(officeId)}`,
      `s."saleStatus" = ANY(${params.add(REVENUE_STATUSES)}::"sl_sales_salestatus_enum"[])`,
      `${moment} >= ${params.add(day.date)}::date`,
      `${moment} < ${params.add(day.nextDate)}::date`,
    ].join(' AND ');
  }

  /**
   * Units sold per product that day (refunded lines excluded) and what was
   * charged for them. The amount only counts sales in `currency`, at the
   * price of the line in that currency.
   */
  private async soldProducts(
    officeId: number,
    day: Day,
    currency: string,
    manager: EntityManager,
  ): Promise<Map<number, { quantity: number; amount: number }>> {
    const params = new QueryParams();
    const amountCurrency = params.add(currency);
    const rows: Row[] = await manager.query(
      `SELECT d."productId" AS "productId",
              sum(d.quantity) AS quantity,
              COALESCE(sum(
                CASE WHEN s."totalAmountCurrency" = ${amountCurrency} THEN
                  COALESCE(
                    (SELECT (option->>'total')::numeric
                       FROM jsonb_array_elements(
                              CASE WHEN jsonb_typeof(d."productPaymentOptions"->'paymentOptions') = 'array'
                                   THEN d."productPaymentOptions"->'paymentOptions' ELSE '[]'::jsonb END
                            ) AS option
                      WHERE option->>'currency' = ${amountCurrency}
                      LIMIT 1),
                    -- Old lines only kept the base price.
                    CASE WHEN d."productPaymentOptions"->>'baseCurrency' = ${amountCurrency}
                         THEN (d."productPaymentOptions"->>'basePrice')::numeric * d.quantity
                    END
                  )
                END), 0) AS amount
         FROM sl_sale_details d
         JOIN sl_sales s ON s.id = d."saleId"
        WHERE d."deletedAt" IS NULL
          AND d."saleDetailStatus" = 'CONFIRMED'
          AND ${this.daySalesSql(officeId, day, params)}
        GROUP BY 1`,
      params.values,
    );
    return new Map(
      rows.map((row) => [
        Number(row.productId),
        { quantity: Number(row.quantity), amount: Number(row.amount) },
      ]),
    );
  }

  /**
   * The day's sales by payment method in `currency`. The change handed back
   * comes off the sale's cash or, without cash, off its largest payment.
   */
  private async salesSummary(
    officeId: number,
    day: Day,
    currency: string,
    manager: EntityManager,
  ): Promise<DayReportSummary> {
    const params = new QueryParams();
    const paymentCurrency = params.add(currency);
    const sales = `SELECT s.* FROM sl_sales s
                    WHERE ${this.daySalesSql(officeId, day, params)}
                      AND s."totalAmountCurrency" = ${paymentCurrency}`;

    const [totals]: Row[] = await manager.query(
      `SELECT COALESCE(sum(s."totalAmount" - COALESCE(s."refundedAmount", 0)), 0) AS revenue,
              count(*) AS sales,
              COALESCE(sum(s."refundedAmount"), 0) AS refunded
         FROM (${sales}) s`,
      params.values,
    );

    const methods: Row[] = await manager.query(
      `WITH by_sale AS (
         SELECT s.id, COALESCE(s."changeAmount", 0) AS change,
                COALESCE(payment->>'paymentMethod', 'OTHER') AS method,
                CASE WHEN payment->>'paymentMethod' = 'TRANSFER'
                     THEN payment->'paymentDetails'->'transferCard' END AS card,
                sum((payment->>'amount')::numeric) AS amount
           FROM (${sales}) s
          CROSS JOIN LATERAL jsonb_array_elements(
                  CASE WHEN jsonb_typeof(s.payments) = 'array'
                       THEN s.payments ELSE '[]'::jsonb END
                ) AS payment
          WHERE payment->>'currency' = ${paymentCurrency}
          GROUP BY 1, 2, 3, 4
       ),
       net AS (
         SELECT id, method,
                (card->>'id')::int AS card_id,
                card->>'number' AS number,
                card->>'holder' AS holder,
                card->>'bank' AS bank,
                (card->>'isFiscalAccount')::boolean AS fiscal,
                CASE WHEN row_number() OVER (
                            PARTITION BY id
                            ORDER BY (method = 'CASH') DESC, amount DESC
                          ) = 1
                     THEN GREATEST(amount - change, 0)
                     ELSE amount
                END AS amount
           FROM by_sale
       )
       SELECT method, card_id AS "cardId", number, holder, bank, fiscal,
              GROUPING(card_id) = 1 AS "isMethodTotal",
              sum(amount) AS amount, count(DISTINCT id) AS sales
         FROM net
        GROUP BY GROUPING SETS ((method), (method, card_id, number, holder, bank, fiscal))
        ORDER BY amount DESC`,
      params.values,
    );

    const summary: DayReportSummary = {
      revenue: Number(totals.revenue),
      salesCount: Number(totals.sales),
      refundedAmount: Number(totals.refunded),
      cash: emptyTotal(),
      transfer: emptyTotal(),
      transferCards: [],
      other: emptyTotal(),
    };
    for (const row of methods) {
      const total = {
        amount: Number(row.amount),
        salesCount: Number(row.sales),
      };
      if (!row.isMethodTotal) {
        if (row.method === 'TRANSFER') {
          summary.transferCards.push({
            ...total,
            cardId: row.cardId ?? null,
            number: row.number ?? null,
            holder: row.holder ?? null,
            bank: row.bank ?? null,
            isFiscalAccount: row.fiscal ?? null,
          } as DayReportCardTotal);
        }
        continue;
      }
      if (row.method === 'CASH') summary.cash = total;
      else if (row.method === 'TRANSFER') summary.transfer = total;
      else {
        // A sale paid by card and with another method counts once per method.
        summary.other = {
          amount: summary.other.amount + total.amount,
          salesCount: summary.other.salesCount + total.salesCount,
        };
      }
    }
    return summary;
  }

  /**
   * Currencies of the store's sales, most used first; with no sales yet,
   * the base currencies of its products.
   */
  private async findCurrencies(
    officeId: number,
    stock: Row[],
    manager: EntityManager,
  ): Promise<string[]> {
    const rows: Row[] = await manager.query(
      `SELECT s."totalAmountCurrency" AS currency
         FROM sl_sales s
        WHERE s."deletedAt" IS NULL
          AND s."officeId" = $1
          AND s."saleStatus" = ANY($2::"sl_sales_salestatus_enum"[])
          AND s."totalAmountCurrency" IS NOT NULL
        GROUP BY 1
        ORDER BY count(*) DESC, 1`,
      [officeId, REVENUE_STATUSES],
    );
    if (rows.length > 0) return rows.map((row) => row.currency as string);

    const productIds = [...new Set(stock.map((row) => Number(row.productId)))];
    if (productIds.length === 0) return [];
    const products = await manager.getRepository(Product).find({
      where: { id: In(productIds) },
      select: { id: true, baseCurrency: true },
    });
    return [...new Set(products.map((product) => product.baseCurrency))].sort();
  }

  /** Current price of one unit of each product in `currency`. */
  private async unitPrices(
    stock: Row[],
    currency: string | null,
    manager: EntityManager,
  ): Promise<Map<number, number>> {
    const prices = new Map<number, number>();
    const productIds = [...new Set(stock.map((row) => Number(row.productId)))];
    if (!currency || productIds.length === 0) return prices;

    const products = await manager
      .getRepository(Product)
      .find({ where: { id: In(productIds) } });
    for (const product of products) {
      const { paymentOptions } = await this.productService.buildPaymentOptions(
        product,
        1,
      );
      const option = paymentOptions.find((o) => o.currency === currency);
      if (option) prices.set(product.id as number, option.unitPrice);
    }
    return prices;
  }

  // ---------------------------------------------------------------------------
  // Saved reports
  // ---------------------------------------------------------------------------

  /**
   * Saves the report as it is now, with the units counted by hand. There is
   * one per store, day, moment and kind of inventory: to repeat it, delete
   * the saved one first.
   */
  async create(
    input: CreateDayReportInput,
    cu: JWTPayload,
    manager?: EntityManager,
  ): Promise<DayReport> {
    if (!manager) {
      return this.dayReportRepository.manager.transaction((txManager) =>
        this.create(input, cu, txManager),
      );
    }

    const report = await this.preview(cu, input, manager);
    if (report.savedReportId) {
      throw new ConflictError(
        `Ya se guardó ${report.moment === DayReportMoment.OPENING ? 'la apertura' : 'el cierre'} de ${report.inventoryKind === DayReportInventoryKind.SALE ? 'inventarios de venta' : 'almacenes'} del ${report.date} en esta tienda: elimínalo para repetirlo`,
      );
    }

    const counts = new Map<number, number>();
    for (const count of input.counts ?? []) {
      if (counts.has(count.inventoryId)) {
        throw new BadRequestError('Hay un inventario contado dos veces');
      }
      counts.set(count.inventoryId, count.counted);
    }
    const known = new Set(report.lines.map((line) => line.inventoryId));
    if ([...counts.keys()].some((id) => !known.has(id))) {
      throw new BadRequestError(
        'Hay conteos de inventarios que no están en el reporte',
      );
    }

    const lines = report.lines.map((line) => {
      const counted = counts.get(line.inventoryId);
      return counted === undefined
        ? line
        : { ...line, counted, difference: counted - line.expectedStock };
    });

    const office = await manager.getRepository(Office).findOne({
      where: { id: report.office.id },
      relations: { business: true },
    });

    const created = await super.baseCreate({
      data: {
        reportDate: report.date,
        moment: report.moment,
        inventoryKind: report.inventoryKind,
        currency: report.currency,
        summary: report.summary,
        lines,
        notes: input.notes?.trim() || null,
        business: office?.business,
        office,
        createdBy: { id: cu.sub } as User,
        updatedBy: { id: cu.sub } as User,
      } as DayReport,
      cu,
      scopes: this.scopesFor(cu),
      manager,
      // The place is the report's store, not the user's.
      isSecurityBaseEntity: false,
    });
    return this.findOne(created.id as number, cu, undefined, manager);
  }

  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    return super.baseFind({
      options,
      relationsToLoad: ['business', 'office', 'createdBy'],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
  }

  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<DayReport> {
    return super.baseFindOne({
      id,
      relationsToLoad: {
        business: true,
        office: true,
        createdBy: true,
        updatedBy: true,
      },
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
  }

  /** Soft delete, so that the report of that day can be made again. */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<DayReport[]> {
    const reports = await super.baseFindByIds({
      ids,
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    if (reports.length === 0) {
      throw new NotFoundError('No se encontraron los reportes');
    }
    return super.baseDeleteMany({
      ids: reports.map((report) => report.id) as number[],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
      softRemove: true,
    });
  }
}
