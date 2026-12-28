/** Tramo de una escala: hasta `upTo` (null: sin límite) se aplica `rate` %. */
export type TaxBracket = {
  upTo: number | null;
  rate: number;
};

/** Parte de un tipo (p. ej. 12,5 % al presupuesto y 1,5 % a corto plazo). */
export type TaxRatePart = {
  name: string;
  rate: number;
};

/** Tipo de un impuesto desde una fecha. */
export type TaxRateVersion = {
  /** Primer día en que vale (AAAA-MM-DD). */
  validFrom: string;
  /** Porcentaje. En ingresos personales se usa la escala. */
  rate: number;
  parts?: TaxRatePart[] | null;
  brackets?: TaxBracket[] | null;
  notes?: string | null;
};
