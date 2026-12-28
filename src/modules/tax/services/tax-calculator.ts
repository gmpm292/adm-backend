import {
  TaxBase,
  TaxExpenseKind,
  TaxPeriodKind,
  TaxPeriodicity,
  TaxScope,
} from '../enums/tax.enums';
import { TaxBracket, TaxRateVersion } from '../types/tax.types';

/*
 * Cálculo de los impuestos de un periodo, sin base de datos.
 *
 * Todo va en CUP y por días: las ventas, con lo declarado cada día; los
 * salarios y gastos mensuales, repartidos entre los días de su mes. Así un
 * cambio de tipo, una exención o un salario que empieza a mitad de mes
 * cuentan justo desde su día.
 */

// ---------------------------------------------------------------------------
// Fechas (AAAA-MM-DD, sin zona horaria)
// ---------------------------------------------------------------------------

const toUtc = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  return Date.UTC(year, month - 1, date);
};
const fromUtc = (time: number) => new Date(time).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

export const addDays = (day: string, days: number) =>
  fromUtc(toUtc(day) + days * DAY_MS);

/** Días de `from` a `to`, ambos incluidos. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let time = toUtc(from); time <= toUtc(to); time += DAY_MS) {
    days.push(fromUtc(time));
  }
  return days;
}

export const daysInMonth = (day: string) => {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const monthOf = (day: string) => day.slice(0, 7);
const lastDayOfMonth = (day: string) =>
  `${monthOf(day)}-${String(daysInMonth(day)).padStart(2, '0')}`;

/** Mes, trimestre o año natural completos; si no, personalizado. */
export function periodKindOf(from: string, to: string): TaxPeriodKind {
  if (from > to || !from.endsWith('-01')) return TaxPeriodKind.CUSTOM;
  const [year, month] = from.split('-').map(Number);
  if (to === lastDayOfMonth(from)) return TaxPeriodKind.MONTH;
  if (month === 1 && to === `${year}-12-31`) return TaxPeriodKind.YEAR;
  if ((month - 1) % 3 === 0) {
    const end = `${year}-${String(month + 2).padStart(2, '0')}-01`;
    if (to === lastDayOfMonth(end)) return TaxPeriodKind.QUARTER;
  }
  return TaxPeriodKind.CUSTOM;
}

const inRange = (day: string, from: string | null, to: string | null) =>
  (!from || day >= from) && (!to || day <= to);

// ---------------------------------------------------------------------------
// Importes
// ---------------------------------------------------------------------------

export const round2 = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

/** Tipo vigente el día `day`: el último que empieza ese día o antes. */
export function rateOn(
  rates: TaxRateVersion[],
  day: string,
): TaxRateVersion | null {
  let found: TaxRateVersion | null = null;
  for (const version of rates) {
    if (
      version.validFrom <= day &&
      (!found || version.validFrom >= found.validFrom)
    ) {
      found = version;
    }
  }
  return found;
}

/** Impuesto de `amount` con una escala progresiva (cada tramo, su parte). */
export function bracketTax(amount: number, brackets: TaxBracket[]): number {
  const sorted = [...brackets].sort(
    (a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity),
  );
  let tax = 0;
  let lower = 0;
  for (const bracket of sorted) {
    const upper = bracket.upTo ?? Infinity;
    if (amount > lower) {
      tax += ((Math.min(amount, upper) - lower) * bracket.rate) / 100;
    }
    lower = upper;
  }
  return tax;
}

// ---------------------------------------------------------------------------
// Tipos de entrada y salida
// ---------------------------------------------------------------------------

export type TaxTypeInput = {
  id: number;
  name: string;
  base: TaxBase;
  periodicity: TaxPeriodicity;
  deductible: boolean;
  enabled: boolean;
  sortOrder: number;
  rates: TaxRateVersion[];
};

export type SalaryInput = {
  workerId: number;
  worker: string;
  monthlyAmount: number;
  fromDate: string | null;
  toDate: string | null;
};

export type ExpenseInput = {
  concept: string;
  amount: number;
  kind: TaxExpenseKind;
  fromDate: string;
  toDate: string | null;
  deductible: boolean;
};

export type ExemptionInput = {
  taxTypeId: number;
  fromDate: string;
  toDate: string | null;
};

export type OfficeTaxInput = {
  office: { id: number; name: string };
  /** Sin configuración de la declaración no hay ventas declaradas. */
  hasDeclarationSettings: boolean;
  /** Lo declarado cada día guardado del periodo. */
  declarations: Array<{ date: string; declaredAmount: number }>;
  /** Días del periodo que deberían estar declarados y no lo están. */
  missingDays: string[];
  /** Coste de lo declarado, en CUP. */
  cost: number;
  /** Líneas de declaraciones antiguas sin coste guardado: coste actual. */
  costFallbackLines: number;
  /** Líneas de productos sin precio de coste: cuentan 0. */
  costMissingLines: number;
  salaries: SalaryInput[];
  expenses: ExpenseInput[];
  exemptions: ExemptionInput[];
};

export type TaxCalculationInput = {
  scope: TaxScope;
  business: { id: number; name: string };
  office: { id: number; name: string } | null;
  fromDate: string;
  toDate: string;
  /** Hoy, en la zona del negocio: para avisar si el periodo no terminó. */
  today: string;
  taxTypes: TaxTypeInput[];
  offices: OfficeTaxInput[];
  /** Impuesto sobre utilidades de los trimestres guardados del año. */
  paymentsOnAccount: number;
};

export type TaxRateSegment = {
  fromDate: string;
  toDate: string;
  /** Null: no hay tipo vigente esos días. */
  rate: number | null;
};

export type TaxLinePart = { name: string; rate: number; amount: number };

export type TaxLine = {
  taxTypeId: number;
  name: string;
  base: TaxBase;
  periodicity: TaxPeriodicity;
  deductible: boolean;
  /** Lo paga el trabajador: la empresa lo retiene. */
  withheld: boolean;
  baseAmount: number;
  /** Parte de la base en días exentos. */
  exemptBase: number;
  rates: TaxRateSegment[];
  amount: number;
  parts: TaxLinePart[];
};

export type WithholdingMonth = {
  month: string;
  salary: number;
  amount: number;
};

export type WithholdingLine = {
  taxTypeId: number;
  office: { id: number; name: string };
  workerId: number;
  worker: string;
  salary: number;
  amount: number;
  months: WithholdingMonth[];
};

export type ProfitResult = {
  /** Null si no hay impuesto sobre utilidades activo. */
  taxTypeId: number | null;
  name: string | null;
  income: number;
  cost: number;
  salaries: number;
  /** Tributos deducibles. */
  taxes: number;
  /** Gastos fijos deducibles. */
  expenses: number;
  taxable: number;
  /** Utilidad de las tiendas exentas: no se grava. */
  exemptTaxable: number;
  rate: number | null;
  tax: number;
  paymentsOnAccount: number;
  /** Impuesto menos pagos a cuenta (negativo: a favor). */
  toPay: number;
};

export type OfficeTaxResult = {
  office: { id: number; name: string };
  declaredSales: number;
  declaredDays: number;
  missingDays: string[];
  cost: number;
  salaries: number;
  expenses: number;
  deductibleExpenses: number;
  taxes: Array<{
    taxTypeId: number;
    name: string;
    baseAmount: number;
    amount: number;
  }>;
  withheld: number;
  profit: { taxable: number; exempt: boolean; tax: number };
};

export type TaxCalculation = {
  scope: TaxScope;
  business: { id: number; name: string };
  office: { id: number; name: string } | null;
  fromDate: string;
  toDate: string;
  periodKind: TaxPeriodKind;
  summary: {
    declaredSales: number;
    declaredDays: number;
    cost: number;
    salaries: number;
    expenses: number;
    deductibleExpenses: number;
  };
  /** Impuestos de la empresa (sin el de utilidades) y retenciones. */
  taxes: TaxLine[];
  profit: ProfitResult;
  withholdings: WithholdingLine[];
  offices: OfficeTaxResult[];
  /** Lo que paga la empresa: impuestos y utilidades menos pagos a cuenta. */
  totalCompany: number;
  totalWithheld: number;
  total: number;
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Cálculo
// ---------------------------------------------------------------------------

/** Importe diario de lo mensual (salarios, gastos) y de lo puntual. */
function dailyAmounts(
  days: string[],
  monthly: Array<{
    amount: number;
    fromDate: string | null;
    toDate: string | null;
  }>,
  oneTime: Array<{ amount: number; date: string }> = [],
): Map<string, number> {
  const result = new Map<string, number>();
  for (const day of days) {
    let total = 0;
    for (const item of monthly) {
      if (inRange(day, item.fromDate, item.toDate)) {
        total += item.amount / daysInMonth(day);
      }
    }
    for (const item of oneTime) {
      if (item.date === day) total += item.amount;
    }
    result.set(day, total);
  }
  return result;
}

const isExempt = (
  exemptions: ExemptionInput[],
  taxTypeId: number,
  day: string,
) =>
  exemptions.some(
    (exemption) =>
      exemption.taxTypeId === taxTypeId &&
      inRange(day, exemption.fromDate, exemption.toDate),
  );

const formatDay = (day: string) => day.split('-').reverse().join('/');

/** Tramos de días seguidos con el mismo tipo. */
function rateSegments(
  rates: TaxRateVersion[],
  days: string[],
): TaxRateSegment[] {
  const segments: TaxRateSegment[] = [];
  for (const day of days) {
    const rate = rateOn(rates, day)?.rate ?? null;
    const last = segments[segments.length - 1];
    if (last && last.rate === rate) {
      last.toDate = day;
    } else {
      segments.push({ fromDate: day, toDate: day, rate });
    }
  }
  return segments;
}

type OfficeTaxAccumulator = {
  baseAmount: number;
  exemptBase: number;
  amount: number;
  parts: Map<string, { rate: number; amount: number }>;
};

const emptyAccumulator = (): OfficeTaxAccumulator => ({
  baseAmount: 0,
  exemptBase: 0,
  amount: 0,
  parts: new Map(),
});

/** Impuesto de una base diaria (ventas o salarios) en una tienda. */
function dailyTax(
  type: TaxTypeInput,
  days: string[],
  base: Map<string, number>,
  exemptions: ExemptionInput[],
): OfficeTaxAccumulator {
  const result = emptyAccumulator();
  for (const day of days) {
    const amount = base.get(day) ?? 0;
    if (!amount) continue;
    result.baseAmount += amount;
    if (isExempt(exemptions, type.id, day)) {
      result.exemptBase += amount;
      continue;
    }
    const version = rateOn(type.rates, day);
    if (!version) continue;
    result.amount += (amount * version.rate) / 100;
    for (const part of version.parts ?? []) {
      const current = result.parts.get(part.name) ?? {
        rate: part.rate,
        amount: 0,
      };
      current.amount += (amount * part.rate) / 100;
      result.parts.set(part.name, current);
    }
  }
  return result;
}

/** Retención de cada trabajador, por meses, con la escala de cada mes. */
function withholdingsOf(
  type: TaxTypeInput,
  office: OfficeTaxInput,
  days: string[],
): WithholdingLine[] {
  const lines: WithholdingLine[] = [];
  const byWorker = new Map<number, SalaryInput[]>();
  for (const salary of office.salaries) {
    byWorker.set(salary.workerId, [
      ...(byWorker.get(salary.workerId) ?? []),
      salary,
    ]);
  }
  for (const [workerId, salaries] of byWorker) {
    const daily = dailyAmounts(
      days,
      salaries.map((salary) => ({
        amount: salary.monthlyAmount,
        fromDate: salary.fromDate,
        toDate: salary.toDate,
      })),
    );
    const months = new Map<string, { first: string; salary: number }>();
    for (const day of days) {
      const amount = daily.get(day) ?? 0;
      if (!amount) continue;
      const month = monthOf(day);
      const current = months.get(month) ?? { first: day, salary: 0 };
      current.salary += amount;
      months.set(month, current);
    }
    const monthLines: WithholdingMonth[] = [...months.entries()].map(
      ([month, { first, salary }]) => {
        const version = rateOn(type.rates, first);
        const brackets = version?.brackets?.length
          ? version.brackets
          : version
            ? [{ upTo: null, rate: version.rate }]
            : [];
        return {
          month,
          salary: round2(salary),
          amount: round2(bracketTax(round2(salary), brackets)),
        };
      },
    );
    if (!monthLines.length) continue;
    lines.push({
      taxTypeId: type.id,
      office: office.office,
      workerId,
      worker: salaries[0].worker,
      salary: round2(monthLines.reduce((sum, m) => sum + m.salary, 0)),
      amount: round2(monthLines.reduce((sum, m) => sum + m.amount, 0)),
      months: monthLines,
    });
  }
  return lines.sort((a, b) => a.worker.localeCompare(b.worker));
}

export function calculateTaxes(input: TaxCalculationInput): TaxCalculation {
  const { fromDate, toDate } = input;
  const days = daysBetween(fromDate, toDate);
  const warnings: string[] = [];
  const types = input.taxTypes
    .filter((type) => type.enabled)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const dailyTypes = types.filter(
    (type) => type.base === TaxBase.SALES || type.base === TaxBase.SALARIES,
  );
  const incomeTypes = types.filter(
    (type) => type.base === TaxBase.PERSONAL_INCOME,
  );
  const profitTypes = types.filter((type) => type.base === TaxBase.PROFIT);

  if (toDate >= input.today) {
    warnings.push('El periodo aún no ha terminado: las cifras pueden cambiar.');
  }
  for (const type of types) {
    const segments = rateSegments(type.rates, days);
    const missing = segments.filter((segment) => segment.rate === null);
    if (missing.length) {
      warnings.push(
        `«${type.name}» no tiene tipo vigente ${missing
          .map((s) =>
            s.fromDate === s.toDate
              ? `el ${formatDay(s.fromDate)}`
              : `del ${formatDay(s.fromDate)} al ${formatDay(s.toDate)}`,
          )
          .join(', ')}: esos días no se calcula.`,
      );
    }
    if (type.base === TaxBase.PERSONAL_INCOME) {
      const withoutBrackets = type.rates.some(
        (version) => !version.brackets?.length,
      );
      if (withoutBrackets) {
        warnings.push(
          `«${type.name}» tiene tipos sin escala: se aplica el porcentaje a todo el salario.`,
        );
      }
    }
  }

  // Totales del alcance por tipo de impuesto
  const totals = new Map<number, OfficeTaxAccumulator>();
  const withholdings: WithholdingLine[] = [];
  const offices: OfficeTaxResult[] = [];
  let exemptTaxable = 0;
  let subjectTaxable = 0;

  for (const office of input.offices) {
    const name = office.office.name;
    if (!office.hasDeclarationSettings) {
      warnings.push(
        `${name}: no tiene configurada la declaración, no hay ventas declaradas.`,
      );
    }
    if (office.missingDays.length) {
      const shown = office.missingDays.slice(0, 10).map(formatDay).join(', ');
      const rest = office.missingDays.length - 10;
      warnings.push(
        `${name}: ${office.missingDays.length} día(s) sin declaración guardada (${shown}${rest > 0 ? ` y ${rest} más` : ''}).`,
      );
    }
    if (office.costFallbackLines) {
      warnings.push(
        `${name}: ${office.costFallbackLines} línea(s) declaradas antes de guardar el coste usan el precio de coste actual del producto.`,
      );
    }
    if (office.costMissingLines) {
      warnings.push(
        `${name}: ${office.costMissingLines} línea(s) declaradas de productos sin precio de coste cuentan con coste 0.`,
      );
    }

    const sales = new Map<string, number>();
    for (const declaration of office.declarations) {
      if (declaration.date < fromDate || declaration.date > toDate) continue;
      sales.set(
        declaration.date,
        (sales.get(declaration.date) ?? 0) + declaration.declaredAmount,
      );
    }
    const salaries = dailyAmounts(
      days,
      office.salaries.map((salary) => ({
        amount: salary.monthlyAmount,
        fromDate: salary.fromDate,
        toDate: salary.toDate,
      })),
    );
    const monthlyExpenses = (deductible?: boolean) =>
      dailyAmounts(
        days,
        office.expenses
          .filter(
            (e) =>
              e.kind === TaxExpenseKind.MONTHLY &&
              (deductible === undefined || e.deductible === deductible),
          )
          .map((e) => ({
            amount: e.amount,
            fromDate: e.fromDate,
            toDate: e.toDate,
          })),
        office.expenses
          .filter(
            (e) =>
              e.kind === TaxExpenseKind.ONE_TIME &&
              (deductible === undefined || e.deductible === deductible),
          )
          .map((e) => ({ amount: e.amount, date: e.fromDate })),
      );
    const sum = (values: Map<string, number>) =>
      [...values.values()].reduce((total, value) => total + value, 0);

    const declaredSales = round2(sum(sales));
    const salaryTotal = round2(sum(salaries));
    const expenseTotal = round2(sum(monthlyExpenses()));
    const deductibleExpenses = round2(sum(monthlyExpenses(true)));
    const cost = round2(office.cost);

    const officeTaxes: OfficeTaxResult['taxes'] = [];
    let deductibleTaxes = 0;
    for (const type of dailyTypes) {
      const result = dailyTax(
        type,
        days,
        type.base === TaxBase.SALES ? sales : salaries,
        office.exemptions,
      );
      const amount = round2(result.amount);
      officeTaxes.push({
        taxTypeId: type.id,
        name: type.name,
        baseAmount: round2(result.baseAmount),
        amount,
      });
      if (type.deductible) deductibleTaxes += amount;
      const total = totals.get(type.id) ?? emptyAccumulator();
      total.baseAmount += round2(result.baseAmount);
      total.exemptBase += round2(result.exemptBase);
      total.amount += amount;
      for (const [partName, part] of result.parts) {
        const current = total.parts.get(partName) ?? {
          rate: part.rate,
          amount: 0,
        };
        current.amount += round2(part.amount);
        total.parts.set(partName, current);
      }
      totals.set(type.id, total);
    }

    let withheld = 0;
    for (const type of incomeTypes) {
      const lines = withholdingsOf(type, office, days);
      withholdings.push(...lines);
      const amount = round2(
        lines.reduce((total, line) => total + line.amount, 0),
      );
      withheld += amount;
      officeTaxes.push({
        taxTypeId: type.id,
        name: type.name,
        baseAmount: salaryTotal,
        amount,
      });
      const total = totals.get(type.id) ?? emptyAccumulator();
      total.baseAmount += salaryTotal;
      total.amount += amount;
      totals.set(type.id, total);
    }

    const taxable = round2(
      declaredSales - cost - salaryTotal - deductibleTaxes - deductibleExpenses,
    );
    const profitType = profitTypes[0];
    const exempt =
      !!profitType && isExempt(office.exemptions, profitType.id, toDate);
    const profitVersion = profitType ? rateOn(profitType.rates, toDate) : null;
    if (exempt) {
      exemptTaxable += taxable;
      if (profitType) {
        warnings.push(
          `${name}: exenta de «${profitType.name}»; su utilidad no se grava.`,
        );
      }
    } else {
      subjectTaxable += taxable;
    }

    offices.push({
      office: office.office,
      declaredSales,
      declaredDays: sales.size,
      missingDays: office.missingDays,
      cost,
      salaries: salaryTotal,
      expenses: expenseTotal,
      deductibleExpenses,
      taxes: officeTaxes,
      withheld: round2(withheld),
      profit: {
        taxable,
        exempt,
        tax:
          exempt || !profitVersion
            ? 0
            : round2((Math.max(taxable, 0) * profitVersion.rate) / 100),
      },
    });
  }

  const taxes: TaxLine[] = [...dailyTypes, ...incomeTypes].map((type) => {
    const total = totals.get(type.id);
    return {
      taxTypeId: type.id,
      name: type.name,
      base: type.base,
      periodicity: type.periodicity,
      deductible: type.deductible,
      withheld: type.base === TaxBase.PERSONAL_INCOME,
      baseAmount: round2(total?.baseAmount ?? 0),
      exemptBase: round2(total?.exemptBase ?? 0),
      rates: rateSegments(type.rates, days),
      amount: round2(total?.amount ?? 0),
      parts: [
        ...(total?.parts ??
          new Map<string, { rate: number; amount: number }>()),
      ].map(([name, part]) => ({
        name,
        rate: part.rate,
        amount: round2(part.amount),
      })),
    };
  });

  const summary = {
    declaredSales: round2(offices.reduce((s, o) => s + o.declaredSales, 0)),
    declaredDays: offices.reduce((s, o) => s + o.declaredDays, 0),
    cost: round2(offices.reduce((s, o) => s + o.cost, 0)),
    salaries: round2(offices.reduce((s, o) => s + o.salaries, 0)),
    expenses: round2(offices.reduce((s, o) => s + o.expenses, 0)),
    deductibleExpenses: round2(
      offices.reduce((s, o) => s + o.deductibleExpenses, 0),
    ),
  };
  const deductibleTaxTotal = round2(
    taxes
      .filter((line) => line.deductible && !line.withheld)
      .reduce((s, line) => s + line.amount, 0),
  );

  // Utilidades: sobre el total del alcance (las pérdidas de una tienda
  // compensan las ganancias de otra), sin las tiendas exentas.
  const profitType = profitTypes[0] ?? null;
  const profitVersion = profitType ? rateOn(profitType.rates, toDate) : null;
  const profitTax =
    profitVersion && subjectTaxable > 0
      ? round2((subjectTaxable * profitVersion.rate) / 100)
      : 0;
  const paymentsOnAccount = profitType ? round2(input.paymentsOnAccount) : 0;
  const profit: ProfitResult = {
    taxTypeId: profitType?.id ?? null,
    name: profitType?.name ?? null,
    income: summary.declaredSales,
    cost: summary.cost,
    salaries: summary.salaries,
    taxes: deductibleTaxTotal,
    expenses: summary.deductibleExpenses,
    taxable: round2(subjectTaxable + exemptTaxable),
    exemptTaxable: round2(exemptTaxable),
    rate: profitVersion?.rate ?? null,
    tax: profitTax,
    paymentsOnAccount,
    toPay: round2(profitTax - paymentsOnAccount),
  };
  if (profitTypes.length > 1) {
    warnings.push(
      `Hay ${profitTypes.length} impuestos sobre utilidades activos: solo se calcula «${profitType?.name}».`,
    );
  }

  const companyTaxes = round2(
    taxes
      .filter((line) => !line.withheld)
      .reduce((s, line) => s + line.amount, 0),
  );
  const totalCompany = round2(companyTaxes + profit.toPay);
  const totalWithheld = round2(
    taxes
      .filter((line) => line.withheld)
      .reduce((s, line) => s + line.amount, 0),
  );

  return {
    scope: input.scope,
    business: input.business,
    office: input.office,
    fromDate,
    toDate,
    periodKind: periodKindOf(fromDate, toDate),
    summary,
    taxes,
    profit,
    withholdings,
    offices,
    totalCompany,
    totalWithheld,
    total: round2(totalCompany + totalWithheld),
    warnings,
  };
}
