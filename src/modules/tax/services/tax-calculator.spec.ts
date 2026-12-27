import {
  TaxBase,
  TaxExpenseKind,
  TaxPeriodKind,
  TaxPeriodicity,
  TaxScope,
} from '../enums/tax.enums';
import {
  bracketTax,
  calculateTaxes,
  OfficeTaxInput,
  periodKindOf,
  rateOn,
  TaxCalculationInput,
  TaxTypeInput,
} from './tax-calculator';

const FROM = '2026-01-01';

const type = (
  id: number,
  base: TaxBase,
  rate: number,
  extra: Partial<TaxTypeInput> = {},
): TaxTypeInput => ({
  id,
  name: `Impuesto ${id}`,
  base,
  periodicity: TaxPeriodicity.MONTHLY,
  deductible: base !== TaxBase.PROFIT && base !== TaxBase.PERSONAL_INCOME,
  enabled: true,
  sortOrder: id,
  rates: [{ validFrom: '2024-01-01', rate }],
  ...extra,
});

const SALES = type(1, TaxBase.SALES, 10);
const LOCAL = type(2, TaxBase.SALES, 1);
const WORKFORCE = type(3, TaxBase.SALARIES, 5);
const SOCIAL = type(4, TaxBase.SALARIES, 14, {
  rates: [
    {
      validFrom: '2024-01-01',
      rate: 14,
      parts: [
        { name: 'Presupuesto', rate: 12.5 },
        { name: 'Corto plazo', rate: 1.5 },
      ],
    },
  ],
});
const PROFIT = type(5, TaxBase.PROFIT, 35, {
  periodicity: TaxPeriodicity.QUARTERLY,
});
const INCOME = type(6, TaxBase.PERSONAL_INCOME, 0, {
  rates: [
    {
      validFrom: '2024-01-01',
      rate: 0,
      brackets: [
        { upTo: 3260, rate: 0 },
        { upTo: 9510, rate: 3 },
        { upTo: null, rate: 5 },
      ],
    },
  ],
});
const ALL = [SALES, LOCAL, WORKFORCE, SOCIAL, PROFIT, INCOME];

const office = (
  id: number,
  extra: Partial<OfficeTaxInput> = {},
): OfficeTaxInput => ({
  office: { id, name: `Tienda ${id}` },
  hasDeclarationSettings: true,
  declarations: [],
  missingDays: [],
  cost: 0,
  costFallbackLines: 0,
  costMissingLines: 0,
  salaries: [],
  expenses: [],
  exemptions: [],
  ...extra,
});

const input = (extra: Partial<TaxCalculationInput>): TaxCalculationInput => ({
  scope: TaxScope.OFFICE,
  business: { id: 1, name: 'Negocio' },
  office: { id: 1, name: 'Tienda 1' },
  fromDate: FROM,
  toDate: '2026-01-31',
  today: '2026-12-27',
  taxTypes: ALL,
  offices: [office(1)],
  paymentsOnAccount: 0,
  ...extra,
});

const line = (result: ReturnType<typeof calculateTaxes>, id: number) =>
  result.taxes.find((tax) => tax.taxTypeId === id)!;

describe('tax-calculator', () => {
  it('reconoce mes, trimestre, año y periodos personalizados', () => {
    expect(periodKindOf('2026-02-01', '2026-02-28')).toBe(TaxPeriodKind.MONTH);
    expect(periodKindOf('2026-04-01', '2026-06-30')).toBe(
      TaxPeriodKind.QUARTER,
    );
    expect(periodKindOf('2026-01-01', '2026-12-31')).toBe(TaxPeriodKind.YEAR);
    expect(periodKindOf('2026-02-01', '2026-04-30')).toBe(TaxPeriodKind.CUSTOM);
    expect(periodKindOf('2026-01-05', '2026-01-31')).toBe(TaxPeriodKind.CUSTOM);
  });

  it('aplica la escala progresiva por tramos', () => {
    const brackets = INCOME.rates[0].brackets!;
    expect(bracketTax(3000, brackets)).toBe(0);
    expect(bracketTax(5000, brackets)).toBeCloseTo(52.2); // 1740 × 3 %
    expect(bracketTax(12000, brackets)).toBeCloseTo(187.5 + 124.5); // 6250×3% + 2490×5%
  });

  it('usa el tipo vigente de cada día', () => {
    const rates = [
      { validFrom: '2024-01-01', rate: 35 },
      { validFrom: '2027-01-01', rate: 30 },
    ];
    expect(rateOn(rates, '2026-12-31')?.rate).toBe(35);
    expect(rateOn(rates, '2027-01-01')?.rate).toBe(30);
    expect(rateOn(rates, '2023-12-31')).toBeNull();
  });

  it('calcula ventas, salarios, retenciones y utilidades de un mes', () => {
    const result = calculateTaxes(
      input({
        offices: [
          office(1, {
            declarations: [
              { date: '2026-01-10', declaredAmount: 60000 },
              { date: '2026-01-20', declaredAmount: 40000 },
            ],
            cost: 30000,
            salaries: [
              {
                workerId: 7,
                worker: 'Ana',
                monthlyAmount: 5000,
                fromDate: null,
                toDate: null,
              },
              {
                workerId: 8,
                worker: 'Luis',
                monthlyAmount: 12000,
                fromDate: null,
                toDate: null,
              },
            ],
            expenses: [
              {
                concept: 'Alquiler',
                amount: 10000,
                kind: TaxExpenseKind.MONTHLY,
                fromDate: '2025-01-01',
                toDate: null,
                deductible: true,
              },
              {
                concept: 'Multa',
                amount: 500,
                kind: TaxExpenseKind.ONE_TIME,
                fromDate: '2026-01-15',
                toDate: null,
                deductible: false,
              },
            ],
          }),
        ],
      }),
    );

    expect(result.summary).toMatchObject({
      declaredSales: 100000,
      declaredDays: 2,
      cost: 30000,
      salaries: 17000,
      expenses: 10500,
      deductibleExpenses: 10000,
    });
    expect(line(result, 1).amount).toBe(10000);
    expect(line(result, 2).amount).toBe(1000);
    expect(line(result, 3).amount).toBe(850);
    expect(line(result, 4).amount).toBe(2380);
    expect(line(result, 4).parts).toEqual([
      { name: 'Presupuesto', rate: 12.5, amount: 2125 },
      { name: 'Corto plazo', rate: 1.5, amount: 255 },
    ]);
    // Retenciones: Ana 52,20; Luis 312
    expect(result.withholdings.map((w) => [w.worker, w.amount])).toEqual([
      ['Ana', 52.2],
      ['Luis', 312],
    ]);
    expect(line(result, 6)).toMatchObject({ withheld: true, amount: 364.2 });

    // Utilidad: 100000 − 30000 − 17000 − (10000+1000+850+2380) − 10000
    expect(result.profit).toMatchObject({
      taxes: 14230,
      taxable: 28770,
      rate: 35,
      tax: 10069.5,
      toPay: 10069.5,
    });
    expect(result.totalCompany).toBe(10000 + 1000 + 850 + 2380 + 10069.5);
    expect(result.totalWithheld).toBe(364.2);
    expect(result.warnings).toEqual([]);
  });

  it('reparte por días los salarios que empiezan a mitad de mes', () => {
    const result = calculateTaxes(
      input({
        offices: [
          office(1, {
            salaries: [
              {
                workerId: 7,
                worker: 'Ana',
                monthlyAmount: 3100,
                fromDate: '2026-01-17',
                toDate: null,
              },
            ],
          }),
        ],
      }),
    );
    // 15 de 31 días
    expect(result.summary.salaries).toBe(1500);
  });

  it('no cobra los días exentos y avisa de los tipos sin vigencia', () => {
    const result = calculateTaxes(
      input({
        taxTypes: [
          LOCAL,
          { ...SALES, rates: [{ validFrom: '2026-01-16', rate: 10 }] },
        ],
        offices: [
          office(1, {
            declarations: [
              { date: '2026-01-10', declaredAmount: 1000 },
              { date: '2026-01-20', declaredAmount: 1000 },
            ],
            exemptions: [
              {
                taxTypeId: LOCAL.id,
                fromDate: '2025-06-01',
                toDate: '2026-01-15',
              },
            ],
          }),
        ],
      }),
    );
    expect(line(result, LOCAL.id)).toMatchObject({
      amount: 10,
      exemptBase: 1000,
    });
    expect(line(result, SALES.id).amount).toBe(100);
    expect(line(result, SALES.id).rates).toEqual([
      { fromDate: '2026-01-01', toDate: '2026-01-15', rate: null },
      { fromDate: '2026-01-16', toDate: '2026-01-31', rate: 10 },
    ]);
    expect(result.warnings[0]).toContain(
      'no tiene tipo vigente del 01/01/2026 al 15/01/2026',
    );
  });

  it('suma el negocio: las pérdidas compensan y la tienda exenta no tributa', () => {
    const result = calculateTaxes(
      input({
        scope: TaxScope.BUSINESS,
        office: null,
        taxTypes: [PROFIT],
        offices: [
          office(1, {
            declarations: [{ date: '2026-01-05', declaredAmount: 10000 }],
          }),
          office(2, {
            declarations: [{ date: '2026-01-05', declaredAmount: 1000 }],
            cost: 4000,
          }),
          office(3, {
            declarations: [{ date: '2026-01-05', declaredAmount: 5000 }],
            exemptions: [
              { taxTypeId: PROFIT.id, fromDate: '2025-01-01', toDate: null },
            ],
          }),
        ],
      }),
    );
    // 10000 − 3000 = 7000 gravable; 5000 exentos
    expect(result.profit).toMatchObject({
      taxable: 12000,
      exemptTaxable: 5000,
      tax: 2450,
    });
    expect(result.offices.map((o) => o.profit.exempt)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('resta los pagos a cuenta en la liquidación anual', () => {
    const result = calculateTaxes(
      input({
        toDate: '2026-12-31',
        taxTypes: [PROFIT],
        offices: [
          office(1, {
            declarations: [{ date: '2026-03-01', declaredAmount: 10000 }],
          }),
        ],
        paymentsOnAccount: 4000,
      }),
    );
    expect(result.periodKind).toBe(TaxPeriodKind.YEAR);
    expect(result.profit).toMatchObject({
      tax: 3500,
      paymentsOnAccount: 4000,
      toPay: -500,
    });
    expect(result.warnings).toContain(
      'El periodo aún no ha terminado: las cifras pueden cambiar.',
    );
  });
});
