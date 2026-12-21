/** Collected with a payment method: amount and number of sales. */
export type DayReportMethodTotal = {
  amount: number;
  salesCount: number;
};

/** Collected by transfer to one card (null card: old sales without one). */
export type DayReportCardTotal = DayReportMethodTotal & {
  cardId: number | null;
  number: string | null;
  holder: string | null;
  bank: string | null;
  isFiscalAccount: boolean | null;
};

/**
 * The day's sales of the store in the report currency. Payment methods are
 * net of the change handed back; minus `refundedAmount` they add up to
 * `revenue`. A sale paid with two methods counts in both.
 */
export type DayReportSummary = {
  revenue: number;
  salesCount: number;
  refundedAmount: number;
  cash: DayReportMethodTotal;
  transfer: DayReportMethodTotal;
  transferCards: DayReportCardTotal[];
  /** Card payments and any other method. */
  other: DayReportMethodTotal;
};

/** A payment of a sale as stored (`Sale.payments`). */
export type DaySalePayment = {
  amount: number;
  currency: string;
  paymentMethod: string;
  /** Card a TRANSFER went to, as it was when the sale was charged. */
  transferCard: {
    id: number | null;
    number: string | null;
    holder: string | null;
    bank: string | null;
    isFiscalAccount: boolean | null;
  } | null;
};

/** A confirmed line of a sale of the day (refunded lines are left out). */
export type DaySaleLine = {
  detailId: number;
  productId: number;
  product: string;
  code: string | null;
  /** Inventory the units were taken from. */
  inventoryId: number | null;
  quantity: number;
  /** Charged for the line, in the sale currency. */
  amount: number;
};

/** A revenue sale of the day with its lines and payments. */
export type DaySale = {
  id: number;
  invoiceNumber: string | null;
  /** When it counted as sold (server time). */
  soldAt: Date;
  /** Currency of `revenue`, `changeAmount` and the line amounts. */
  currency: string;
  /** Total minus what was refunded. */
  revenue: number;
  /** Change handed back, in `currency`. */
  changeAmount: number;
  payments: DaySalePayment[];
  lines: DaySaleLine[];
};
