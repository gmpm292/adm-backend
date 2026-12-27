/** Por qué una línea entra en la declaración. */
export enum DeclaredLineReason {
  /** Línea de una venta a tarjeta fiscal. */
  FISCAL = 'FISCAL',
  /** Unidades de otra venta en efectivo que sustituyen a una línea de un inventario que no participa. */
  SUBSTITUTE = 'SUBSTITUTE',
  /** Producto de un inventario que no se puede reponer: se declara siempre. */
  NON_REPLENISHABLE = 'NON_REPLENISHABLE',
  /** Venta en efectivo elegida para llegar al objetivo. */
  FILL = 'FILL',
  /** Venta añadida a mano. */
  MANUAL = 'MANUAL',
}

export enum DeclaredSaleKind {
  /** Cobrada (en todo o en parte) por transferencia a una tarjeta fiscal. */
  FISCAL = 'FISCAL',
  /** Declarada como venta en efectivo. */
  CASH = 'CASH',
}

export enum DeclarationAlertCode {
  /** Lo transferido a tarjetas fiscales pasa del porcentaje del día. */
  FISCAL_OVER_TARGET = 'FISCAL_OVER_TARGET',
  /** Lo que hay que declarar sí o sí pasa del objetivo del día. */
  OVER_TARGET = 'OVER_TARGET',
  /** No hay ventas en efectivo suficientes para llegar al objetivo. */
  TARGET_NOT_REACHED = 'TARGET_NOT_REACHED',
  /** Una venta fiscal con productos que no participan no se pudo completar. */
  NO_SUBSTITUTE = 'NO_SUBSTITUTE',
  /** Una venta en una moneda sin tasa de cambio. */
  MISSING_RATE = 'MISSING_RATE',
}

export type DeclarationAlert = {
  code: DeclarationAlertCode;
  message: string;
  saleId: number | null;
};

/** Línea declarada. Importes en CUP. */
export type DeclaredLine = {
  /** Venta de la que salen las unidades (otra, si es un sustituto). */
  saleId: number;
  detailId: number;
  productId: number;
  product: string;
  code: string | null;
  inventoryId: number | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  /**
   * Coste unitario en CUP al declarar: el precio de coste del producto a la
   * tasa del día. Null si el producto no tiene coste (o en declaraciones
   * guardadas antes de añadirlo). Lo usa el cálculo de utilidades.
   */
  unitCost?: number | null;
  reason: DeclaredLineReason;
};

/** Línea de una venta fiscal que se cambió por otros productos. */
export type ReplacedLine = {
  detailId: number;
  productId: number;
  product: string;
  code: string | null;
  inventoryId: number | null;
  quantity: number;
  amount: number;
};

export type DeclaredCardAmount = {
  cardId: number;
  number: string | null;
  holder: string | null;
  bank: string | null;
  amount: number;
};

/** Venta tal como se declara. Importes en CUP. */
export type DeclaredSale = {
  saleId: number;
  invoiceNumber: string | null;
  soldAt: Date | string;
  kind: DeclaredSaleKind;
  /** Moneda en que se cobró y su tasa a CUP ese día. */
  currency: string;
  rate: number;
  /** Lo que se cobró de verdad, en CUP. */
  saleAmount: number;
  /** Lo declarado: suma de las líneas. */
  amount: number;
  fiscalAmount: number;
  cashAmount: number;
  fiscalCards: DeclaredCardAmount[];
  /** Solo una parte de la venta. */
  partial: boolean;
  lines: DeclaredLine[];
  replacedLines: ReplacedLine[];
};

/** Unidades vendidas y declaradas de un inventario que participa. */
export type DeclarationInventoryLine = {
  inventoryId: number;
  productId: number;
  product: string;
  code: string | null;
  soldQuantity: number;
  declaredQuantity: number;
  replenishable: boolean;
};
