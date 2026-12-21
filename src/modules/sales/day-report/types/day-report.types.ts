// The day's sales summary lives in the shared day-sales module.
export type {
  DayReportCardTotal,
  DayReportMethodTotal,
  DayReportSummary,
} from '../../day-sales/types/day-sales.types';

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
