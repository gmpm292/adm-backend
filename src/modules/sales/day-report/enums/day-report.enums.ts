/** When in the day the count is made. */
export enum DayReportMoment {
  /** Start of the day: stock before any movement of the day. */
  OPENING = 'OPENING',
  /** End of the day: the day's sales and the stock left. */
  CLOSING = 'CLOSING',
}

/** Which inventories the report counts (`Inventory.isSaleInventory`). */
export enum DayReportInventoryKind {
  /** Sale inventories: the ones sales take stock from. */
  SALE = 'SALE',
  /** Every other inventory (warehouses): stock count only. */
  WAREHOUSE = 'WAREHOUSE',
}
