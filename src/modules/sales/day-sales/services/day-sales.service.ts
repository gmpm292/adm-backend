/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- rows of raw SQL queries */
import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { SaleStatus } from '../../sale/enums/sale-status.enum';
import {
  DayReportCardTotal,
  DayReportMethodTotal,
  DayReportSummary,
  DaySale,
  DaySalePayment,
} from '../types/day-sales.types';

/** Sales that count as revenue, as in the statistics. */
export const REVENUE_STATUSES = [
  SaleStatus.CONFIRMED,
  SaleStatus.PARTIALLY_REFUNDED,
];

const DAY_IN_MS = 24 * 60 * 60 * 1000;

type Row = Record<string, any>;

/** Values of a query under construction ($1, $2...). */
export class QueryParams {
  public readonly values: unknown[] = [];

  public add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** A day in the user's calendar. */
export type Day = {
  date: string;
  nextDate: string;
  /** Minutes added to stored times to read them in the user's time. */
  shiftMinutes: number;
};

const emptyTotal = (): DayReportMethodTotal => ({ amount: 0, salesCount: 0 });

/**
 * Amount charged for a sale line in the currency given by the SQL expression
 * `currency`: the total of its payment option in that currency or, for old
 * lines that only kept the base price, base price × quantity.
 */
function lineAmountSql(currency: string): string {
  return `COALESCE(
            (SELECT (option->>'total')::numeric
               FROM jsonb_array_elements(
                      CASE WHEN jsonb_typeof(d."productPaymentOptions"->'paymentOptions') = 'array'
                           THEN d."productPaymentOptions"->'paymentOptions' ELSE '[]'::jsonb END
                    ) AS option
              WHERE option->>'currency' = ${currency}
              LIMIT 1),
            -- Old lines only kept the base price.
            CASE WHEN d."productPaymentOptions"->>'baseCurrency' = ${currency}
                 THEN (d."productPaymentOptions"->>'basePrice')::numeric * d.quantity
            END
          )`;
}

/**
 * The sales of a store in one day, shared by the opening and closing
 * reports and the tax declaration so that both give the same figures. A
 * sale belongs to the day of its effective date (or its creation) in the
 * user's calendar, and counts while it is confirmed or partially refunded.
 */
@Injectable()
export class DaySalesService {
  /**
   * The requested day; never a future one. `utcOffsetMinutes` is the user's
   * offset from UTC (the server's if not given).
   */
  resolveDay(date: string, utcOffsetMinutes?: number): Day {
    const time = Date.parse(`${date}T00:00:00Z`);
    if (Number.isNaN(time)) {
      throw new BadRequestError(`Fecha no válida: ${date}`);
    }

    // Stored times are in the server's time zone: shifting them by the
    // difference with the user's makes the day start when theirs does.
    const serverOffset = -new Date().getTimezoneOffset();
    const userOffset = utcOffsetMinutes ?? serverOffset;
    const userToday = new Date(Date.now() + userOffset * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    if (date > userToday) {
      throw new BadRequestError(
        'No se puede hacer el reporte de un día futuro',
      );
    }

    return {
      date,
      nextDate: new Date(time + DAY_IN_MS).toISOString().slice(0, 10),
      shiftMinutes: userOffset - serverOffset,
    };
  }

  /** Conditions of the store's revenue sales of the day (alias `s`). */
  daySalesSql(officeId: number, day: Day, params: QueryParams): string {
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
  async soldProducts(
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
                  ${lineAmountSql(amountCurrency)}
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
  async salesSummary(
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
   * Every revenue sale of the day, in any currency, with its confirmed lines
   * (and the inventory each one took its units from) and its payments.
   */
  async salesOfDay(
    officeId: number,
    day: Day,
    manager: EntityManager,
  ): Promise<DaySale[]> {
    const params = new QueryParams();
    const conditions = this.daySalesSql(officeId, day, params);

    const sales: Row[] = await manager.query(
      `SELECT s.id, s."invoiceNumber",
              COALESCE(s."effectiveDate", s."createdAt") AS "soldAt",
              s."totalAmountCurrency" AS currency,
              COALESCE(s."totalAmount", 0) - COALESCE(s."refundedAmount", 0) AS revenue,
              COALESCE(s."changeAmount", 0) AS change,
              s.payments
         FROM sl_sales s
        WHERE ${conditions}
        ORDER BY 3, 1`,
      params.values,
    );

    const lines: Row[] = await manager.query(
      `SELECT d.id AS "detailId", d."saleId", d."productId", p.name AS product,
              p.code, d.quantity,
              COALESCE(${lineAmountSql('s."totalAmountCurrency"')}, 0) AS amount,
              COALESCE(
                -- The movements that reserved the units name the inventory.
                (SELECT m."inventoryId" FROM in_inventory_movements m
                  WHERE m."reservationId" = d."reservationId"
                    AND m.type = 'OUT' AND m."deletedAt" IS NULL
                  ORDER BY m.id LIMIT 1),
                (SELECT i.id FROM in_inventories i
                  WHERE i."productId" = d."productId"
                    AND i."officeId" = s."officeId"
                    AND i."isSaleInventory" AND i."deletedAt" IS NULL
                  LIMIT 1)
              ) AS "inventoryId"
         FROM sl_sale_details d
         JOIN sl_sales s ON s.id = d."saleId"
         JOIN in_products p ON p.id = d."productId"
        WHERE d."deletedAt" IS NULL
          AND d."saleDetailStatus" = 'CONFIRMED'
          AND ${conditions}
        ORDER BY d.id`,
      params.values,
    );

    const bySale = new Map<number, DaySale>();
    for (const row of sales) {
      const payments: DaySalePayment[] = (
        Array.isArray(row.payments) ? row.payments : []
      ).map((payment: Row) => {
        const card = payment?.paymentDetails?.transferCard;
        return {
          amount: Number(payment?.amount ?? 0),
          currency: String(
            payment?.currency ?? row.currency ?? '',
          ).toUpperCase(),
          paymentMethod: String(payment?.paymentMethod ?? 'OTHER'),
          transferCard:
            payment?.paymentMethod === 'TRANSFER' && card
              ? {
                  id: card.id ?? null,
                  number: card.number ?? null,
                  holder: card.holder ?? null,
                  bank: card.bank ?? null,
                  isFiscalAccount: card.isFiscalAccount ?? null,
                }
              : null,
        };
      });
      bySale.set(Number(row.id), {
        id: Number(row.id),
        invoiceNumber: row.invoiceNumber ?? null,
        soldAt: row.soldAt,
        currency: String(row.currency ?? '').toUpperCase(),
        revenue: Number(row.revenue),
        changeAmount: Number(row.change),
        payments,
        lines: [],
      });
    }
    for (const row of lines) {
      bySale.get(Number(row.saleId))?.lines.push({
        detailId: Number(row.detailId),
        productId: Number(row.productId),
        product: row.product,
        code: row.code ?? null,
        inventoryId: row.inventoryId === null ? null : Number(row.inventoryId),
        quantity: Number(row.quantity),
        amount: Number(row.amount),
      });
    }
    return [...bySale.values()];
  }
}
