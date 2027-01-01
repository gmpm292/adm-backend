import {
  DaySale,
  DaySalePayment,
} from '../../sales/day-sales/types/day-sales.types';
import {
  DeclarationAlertCode,
  DeclaredLineReason,
  DeclaredSaleKind,
} from '../types/declaration.types';
import {
  calculateDeclaration,
  closestUnits,
  DeclarationCalcInput,
} from './declaration-calculator';

// Inventarios de venta: 1 Aceite (1200), 11 Ron (800), 12 Cigarros (500),
// 13 Café (300), 10 Arroz (4 USD). Tarjeta 1 fiscal, 2 no fiscal.
const PRODUCTS: Record<number, [number, string]> = {
  1: [1, 'Aceite'],
  10: [3, 'Arroz'],
  11: [4, 'Ron'],
  12: [5, 'Cigarros'],
  13: [6, 'Café'],
};

let detailId = 0;
function sale(
  id: number,
  lines: Array<[inventoryId: number, quantity: number, amount: number]>,
  payments: Array<Partial<DaySalePayment> & { amount: number }>,
  options: { currency?: string; change?: number } = {},
): DaySale {
  const revenue = lines.reduce((s, [, , amount]) => s + amount, 0);
  return {
    id,
    invoiceNumber: `F-${id}`,
    soldAt: new Date(Date.UTC(2026, 11, 20, 15, id)),
    currency: options.currency ?? 'CUP',
    revenue,
    changeAmount: options.change ?? 0,
    payments: payments.map((p) => ({
      currency: options.currency ?? 'CUP',
      paymentMethod: 'CASH',
      transferCard: null,
      ...p,
    })),
    lines: lines.map(([inventoryId, quantity, amount]) => ({
      detailId: ++detailId,
      productId: PRODUCTS[inventoryId][0],
      product: PRODUCTS[inventoryId][1],
      code: null,
      inventoryId,
      quantity,
      amount,
    })),
  };
}

const card = (id: number) => ({
  id,
  number: `9200${id}`,
  holder: 'Titular',
  bank: 'BANDEC',
  isFiscalAccount: id === 1,
});
const transfer = (cardId: number, amount: number) => ({
  amount,
  paymentMethod: 'TRANSFER',
  transferCard: card(cardId),
});

function daySales(): DaySale[] {
  detailId = 0;
  return [
    sale(
      1,
      [
        [1, 1, 1200],
        [12, 1, 500],
      ],
      [transfer(1, 1700)],
    ),
    sale(2, [[11, 2, 1600]], [{ amount: 2000 }], { change: 400 }),
    sale(3, [[1, 2, 2400]], [{ amount: 2400 }]),
    sale(
      4,
      [
        [13, 1, 300],
        [11, 1, 800],
      ],
      [transfer(2, 1100)],
    ),
    sale(5, [[10, 1, 4]], [{ amount: 4 }], { currency: 'USD' }),
    sale(6, [[12, 2, 1000]], [{ amount: 1000 }]),
    sale(
      7,
      [
        [11, 1, 800],
        [13, 1, 300],
      ],
      [{ amount: 1100 }],
    ),
    sale(8, [[1, 1, 1200]], [transfer(1, 1000), { amount: 200 }]),
  ];
}

function input(overrides: Partial<DeclarationCalcInput> = {}) {
  return {
    sales: daySales(),
    rates: new Map([
      ['CUP', 1],
      ['USD', 400],
    ]),
    fiscalCardIds: new Set([1]),
    excludedInventoryIds: new Set<number>(),
    nonReplenishableInventoryIds: new Set<number>(),
    percentage: 30,
    carry: 0,
    ...overrides,
  } as DeclarationCalcInput;
}

describe('calculateDeclaration', () => {
  it('declara las ventas fiscales y completa con efectivo hasta el objetivo', () => {
    const result = calculateDeclaration(input());

    expect(result.totalSales).toBe(11700);
    expect(result.dayTarget).toBe(3510);
    expect(result.target).toBe(3510);
    // Fiscales: 1700 + 1200 (la 8 se declara entera: 1000 transferencia + 200 efectivo).
    const fiscal = result.sales.filter(
      (s) => s.kind === DeclaredSaleKind.FISCAL,
    );
    expect(fiscal.map((s) => s.saleId)).toEqual([1, 8]);
    expect(fiscal[1].fiscalAmount).toBe(1000);
    expect(fiscal[1].cashAmount).toBe(200);
    expect(result.fiscalAmount).toBe(2700);
    // Faltan 610: un Cigarros (500) es lo más cerca que se puede quedar.
    expect(Math.abs(result.declaredAmount - 3510)).toBeLessThanOrEqual(110);
    // La venta a la tarjeta no fiscal no se declara.
    expect(result.sales.some((s) => s.saleId === 4)).toBe(false);
    expect(result.alerts).toEqual([]);
  });

  it('cambia los productos que no participan por otros de ventas en efectivo', () => {
    // Cigarros (12) no participa: la venta 1 pierde 500 y le faltan 500 para
    // cubrir la transferencia de 1700.
    const result = calculateDeclaration(
      input({ excludedInventoryIds: new Set([12]) }),
    );
    const s1 = result.sales.find((s) => s.saleId === 1)!;
    expect(s1.replacedLines.map((l) => l.product)).toEqual(['Cigarros']);
    const substitutes = s1.lines.filter(
      (l) => l.reason === DeclaredLineReason.SUBSTITUTE,
    );
    // Un Ron (800) es lo que menos sobra: 300 quedan como efectivo.
    expect(substitutes).toHaveLength(1);
    expect(substitutes[0].product).toBe('Ron');
    expect(substitutes[0].quantity).toBe(1);
    expect(s1.amount).toBe(2000);
    expect(s1.fiscalAmount).toBe(1700);
    expect(s1.cashAmount).toBe(300);
    // Cigarros no aparece en la reposición.
    expect(result.inventories.some((i) => i.inventoryId === 12)).toBe(false);
    // El Ron sustituto cuenta como declarado en su inventario.
    expect(
      result.inventories.find((i) => i.inventoryId === 11)!.declaredQuantity,
    ).toBeGreaterThanOrEqual(1);
  });

  it('avisa si no hay con qué sustituir', () => {
    const result = calculateDeclaration(
      input({
        sales: [sale(1, [[12, 1, 500]], [transfer(1, 500)])],
        excludedInventoryIds: new Set([12]),
      }),
    );
    expect(result.alerts.map((a) => a.code)).toContain(
      DeclarationAlertCode.NO_SUBSTITUTE,
    );
  });

  it('declara siempre lo que no se puede reponer, aunque sea de una transferencia no fiscal', () => {
    const result = calculateDeclaration(
      input({ nonReplenishableInventoryIds: new Set([13]) }),
    );
    const forced = result.sales
      .flatMap((s) => s.lines)
      .filter((l) => l.reason === DeclaredLineReason.NON_REPLENISHABLE);
    expect(forced.map((l) => l.saleId).sort()).toEqual([4, 7]);
    const s4 = result.sales.find((s) => s.saleId === 4)!;
    expect(s4.kind).toBe(DeclaredSaleKind.CASH);
    expect(s4.amount).toBe(300);
    expect(s4.partial).toBe(true);
    const cafe = result.inventories.find((i) => i.inventoryId === 13)!;
    expect(cafe.declaredQuantity).toBe(cafe.soldQuantity);
  });

  it('avisa si las transferencias fiscales pasan del porcentaje', () => {
    const result = calculateDeclaration(input({ percentage: 10 }));
    const codes = result.alerts.map((a) => a.code);
    expect(codes).toContain(DeclarationAlertCode.FISCAL_OVER_TARGET);
    expect(codes).toContain(DeclarationAlertCode.OVER_TARGET);
    // No se completa con efectivo.
    expect(result.sales.every((s) => s.kind === DeclaredSaleKind.FISCAL)).toBe(
      true,
    );
  });

  it('compensa lo declarado de más en días anteriores', () => {
    const result = calculateDeclaration(input({ carry: 500 }));
    expect(result.target).toBe(3010);
    expect(Math.abs(result.declaredAmount - 3010)).toBeLessThanOrEqual(150);
  });

  it('no recibe compensación cuando el día no participa', () => {
    const result = calculateDeclaration(
      input({ carry: 500, participatesInCompensation: false }),
    );
    expect(result.carry).toBe(0);
    expect(result.target).toBe(3510);
    expect(Math.abs(result.declaredAmount - 3510)).toBeLessThanOrEqual(110);
  });

  it('convierte a CUP con la tasa del día y descuenta el cambio del efectivo', () => {
    const result = calculateDeclaration(input({ percentage: 100, carry: 0 }));
    // Al 100 % se declara todo lo declarable (no la venta 4).
    expect(result.declaredAmount).toBe(11700 - 1100);
    const s5 = result.sales.find((s) => s.saleId === 5)!;
    expect(s5.amount).toBe(1600);
    expect(s5.rate).toBe(400);
    expect(result.alerts.map((a) => a.code)).toEqual([
      DeclarationAlertCode.TARGET_NOT_REACHED,
    ]);
  });

  it('respeta las ventas añadidas y quitadas a mano', () => {
    const result = calculateDeclaration(
      input({
        includedSaleIds: new Set([4]),
        excludedSaleIds: new Set([2, 3, 6, 7]),
      }),
    );
    const ids = result.sales.map((s) => s.saleId);
    expect(ids).toContain(4);
    expect(ids).not.toContain(2);
    expect(ids).not.toContain(3);
  });

  it('avisa de las monedas sin tasa', () => {
    const result = calculateDeclaration(
      input({ rates: new Map([['CUP', 1]]) }),
    );
    expect(result.alerts[0].code).toBe(DeclarationAlertCode.MISSING_RATE);
    expect(result.totalSales).toBe(11700 - 1600);
  });
});

describe('closestUnits', () => {
  it('encuentra la combinación más cercana con objetivos grandes', () => {
    const pool = Array.from({ length: 300 }, (_, i) => ({
      sale: { id: i } as DaySale,
      line: { detailId: i, quantity: 20 } as DaySale['lines'][number],
      unit: 37_00 + i * 113,
      available: 20,
    }));
    const started = Date.now();
    const taken = closestUnits(pool, 500_000_00, (item, quantity) =>
      Math.round(item.unit * quantity),
    );
    const sum = taken.reduce((s, [item, q]) => s + item.unit * q, 0);
    expect(Math.abs(sum - 500_000_00)).toBeLessThan(37_00);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
