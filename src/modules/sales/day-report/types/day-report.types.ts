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

/** One inventory of the store, as counted in the report. */
export type DayReportLine = {
  inventoryId: number;
  productId: number;
  code: string | null;
  category: string | null;
  location: string | null;
  product: string;
  unit: string | null;
  /** Current price of one unit in the report currency, when it has one. */
  unitPrice: number | null;
  /** Stock when the day started. */
  openingStock: number;
  /** Sold that day (refunded lines excluded); 0 for warehouses. */
  soldQuantity: number;
  /** Charged that day for those units, in the report currency. */
  amount: number;
  /** Stock when the day ended (or now, for today). */
  closingStock: number;
  /** Stock the count is checked against: opening or closing one. */
  expectedStock: number;
  /** Units counted by hand, when entered before saving. */
  counted: number | null;
  /** counted − expectedStock. */
  difference: number | null;
};
