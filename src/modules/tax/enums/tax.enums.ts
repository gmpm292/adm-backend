/** Sobre qué valor se aplica un impuesto. */
export enum TaxBase {
  /** Suma de lo declarado en el módulo Declaración. */
  SALES = 'SALES',
  /** Salarios configurados de los trabajadores. */
  SALARIES = 'SALARIES',
  /** Utilidad: ventas menos coste, salarios, tributos y gastos deducibles. */
  PROFIT = 'PROFIT',
  /**
   * Ingresos personales de cada trabajador, por tramos mensuales. Lo paga el
   * trabajador: la empresa lo retiene y lo entrega al fisco.
   */
  PERSONAL_INCOME = 'PERSONAL_INCOME',
}

/** Cada cuánto se declara y paga. Solo informa. */
export enum TaxPeriodicity {
  MONTHLY = 'MONTHLY',
  QUARTERLY = 'QUARTERLY',
  ANNUAL = 'ANNUAL',
}

export enum TaxExpenseKind {
  /** Se repite cada mes entre sus fechas. */
  MONTHLY = 'MONTHLY',
  /** Una vez, en su fecha. */
  ONE_TIME = 'ONE_TIME',
}

/** Periodo de un cálculo, deducido de sus fechas. */
export enum TaxPeriodKind {
  MONTH = 'MONTH',
  QUARTER = 'QUARTER',
  YEAR = 'YEAR',
  CUSTOM = 'CUSTOM',
}

/** Una tienda o todas las del negocio. */
export enum TaxScope {
  OFFICE = 'OFFICE',
  BUSINESS = 'BUSINESS',
}
