import {
  DaySale,
  DaySaleLine,
} from '../../sales/day-sales/types/day-sales.types';
import {
  DeclarationAlert,
  DeclarationAlertCode,
  DeclarationInventoryLine,
  DeclaredCardAmount,
  DeclaredLine,
  DeclaredLineReason,
  DeclaredSale,
  DeclaredSaleKind,
  ReplacedLine,
} from '../types/declaration.types';

/**
 * Cálculo de la declaración de un día, sin base de datos: recibe las ventas
 * del día y la configuración de la tienda y decide qué se declara.
 *
 * Todo se cuenta en centavos de CUP para no arrastrar errores de redondeo.
 *
 * Orden:
 * 1. Ventas añadidas a mano: se declaran completas, como efectivo.
 * 2. Ventas a tarjetas fiscales: se declaran completas. Sus líneas de
 *    inventarios que no participan se cambian por unidades de otras ventas en
 *    efectivo, lo más ajustado posible a lo que falta para cubrir la
 *    transferencia; lo que sobra queda como parte en efectivo.
 * 3. Líneas de inventarios que no se pueden reponer, de cualquier otra venta:
 *    se declaran siempre, como efectivo.
 * 4. Ventas en efectivo hasta quedar lo más cerca posible del objetivo:
 *    primero ventas completas y, para el resto, la combinación de unidades
 *    que más se acerca.
 *
 * Las ventas a tarjetas que no son fiscales, con tarjeta u otros medios no se
 * declaran, salvo sus productos que no se pueden reponer.
 */

export type DeclarationCard = {
  id: number;
  number: string | null;
  holder: string | null;
  bank: string | null;
};

export type DeclarationCalcInput = {
  sales: DaySale[];
  /** CUP por unidad de cada moneda (código en mayúsculas). */
  rates: Map<string, number>;
  /** Tarjetas fiscales de la tienda. */
  fiscalCardIds: Set<number>;
  /** Inventarios que no participan. */
  excludedInventoryIds: Set<number>;
  /** Inventarios que no se pueden reponer. */
  nonReplenishableInventoryIds: Set<number>;
  /** Porcentaje del total del día (0–100). */
  percentage: number;
  /** Lo declarado de más (o de menos, negativo) en días anteriores del mes. */
  carry: number;
  /** Si es falso, el día no recibe ni transfiere compensación. */
  participatesInCompensation?: boolean;
  /** Ventas que el usuario quiere declarar sí o sí. */
  includedSaleIds?: Set<number>;
  /** Ventas que el usuario no quiere declarar para llegar al objetivo. */
  excludedSaleIds?: Set<number>;
};

export type DeclarationCalcResult = {
  totalSales: number;
  dayTarget: number;
  carry: number;
  target: number;
  declaredAmount: number;
  fiscalAmount: number;
  cashAmount: number;
  sales: DeclaredSale[];
  inventories: Omit<DeclarationInventoryLine, 'replenishable'>[];
  alerts: DeclarationAlert[];
};

const toCents = (amount: number) => Math.round(amount * 100);
const fromCents = (cents: number) => Math.round(cents) / 100;
const money = (cents: number) =>
  fromCents(cents).toLocaleString('es', {
    useGrouping: 'always',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** Unidades de una línea de venta en efectivo que se pueden declarar. */
export type PoolItem = {
  sale: DaySale;
  line: DaySaleLine;
  /** Centavos de CUP de una unidad. */
  unit: number;
  available: number;
};

type SaleBuilder = {
  sale: DaySale;
  kind: DeclaredSaleKind;
  rate: number;
  saleCents: number;
  fiscalCents: number;
  cards: Map<number, DeclaredCardAmount & { cents: number }>;
  lines: Array<DeclaredLine & { cents: number }>;
  replacedLines: ReplacedLine[];
};

/** Pagos netos de la venta en centavos de CUP; el cambio sale del efectivo. */
function netPayments(sale: DaySale, rates: Map<string, number>) {
  const payments = sale.payments.map((payment) => ({
    payment,
    cents: toCents(
      payment.amount * (rates.get(payment.currency || sale.currency) ?? 0),
    ),
  }));
  let change = toCents(sale.changeAmount * (rates.get(sale.currency) ?? 0));
  if (change > 0 && payments.length > 0) {
    const cash = payments.find((item) => item.payment.paymentMethod === 'CASH');
    const target =
      cash ?? payments.reduce((a, b) => (b.cents > a.cents ? b : a));
    const taken = Math.min(change, target.cents);
    target.cents -= taken;
    change -= taken;
  }
  return payments;
}

export function calculateDeclaration(
  input: DeclarationCalcInput,
): DeclarationCalcResult {
  const alerts: DeclarationAlert[] = [];
  const included = input.includedSaleIds ?? new Set<number>();
  const excluded = input.excludedSaleIds ?? new Set<number>();
  const participates = (line: DaySaleLine) =>
    line.inventoryId === null ||
    !input.excludedInventoryIds.has(line.inventoryId);
  const replenishable = (line: DaySaleLine) =>
    line.inventoryId === null ||
    !input.nonReplenishableInventoryIds.has(line.inventoryId);

  // Ventas con tasa conocida, con sus pagos y líneas en centavos de CUP.
  type Prepared = {
    sale: DaySale;
    rate: number;
    saleCents: number;
    fiscalCents: number;
    cards: Map<number, DeclaredCardAmount & { cents: number }>;
    cashOnly: boolean;
    lineCents: Map<number, number>;
  };
  const prepared: Prepared[] = [];
  const missingRates = new Set<string>();
  for (const sale of input.sales) {
    const rate = input.rates.get(sale.currency);
    if (rate === undefined) {
      missingRates.add(sale.currency || '?');
      continue;
    }
    const payments = netPayments(sale, input.rates);
    const cards = new Map<number, DeclaredCardAmount & { cents: number }>();
    let fiscalCents = 0;
    for (const { payment, cents } of payments) {
      const card = payment.transferCard;
      if (
        payment.paymentMethod !== 'TRANSFER' ||
        card?.id == null ||
        !input.fiscalCardIds.has(card.id) ||
        cents <= 0
      ) {
        continue;
      }
      fiscalCents += cents;
      const entry = cards.get(card.id) ?? {
        cardId: card.id,
        number: card.number,
        holder: card.holder,
        bank: card.bank,
        amount: 0,
        cents: 0,
      };
      entry.cents += cents;
      cards.set(card.id, entry);
    }
    prepared.push({
      sale,
      rate,
      saleCents: toCents(sale.revenue * rate),
      fiscalCents,
      cards,
      // Sin pagos guardados (ventas antiguas): efectivo.
      cashOnly: payments.every(
        ({ payment, cents }) => payment.paymentMethod === 'CASH' || cents <= 0,
      ),
      lineCents: new Map(
        sale.lines.map((line) => [line.detailId, toCents(line.amount * rate)]),
      ),
    });
  }
  for (const currency of missingRates) {
    alerts.push({
      code: DeclarationAlertCode.MISSING_RATE,
      message: `No hay tasa de cambio de ${currency}: sus ventas no se tienen en cuenta`,
      saleId: null,
    });
  }

  const totalCents = prepared.reduce((sum, p) => sum + p.saleCents, 0);
  const dayTargetCents = Math.round((totalCents * input.percentage) / 100);
  const carryCents =
    input.participatesInCompensation === false ? 0 : toCents(input.carry);
  const targetCents = Math.max(0, dayTargetCents - carryCents);

  const builders = new Map<number, SaleBuilder>();
  const builderFor = (p: Prepared, kind: DeclaredSaleKind) => {
    let builder = builders.get(p.sale.id);
    if (!builder) {
      builder = {
        sale: p.sale,
        kind,
        rate: p.rate,
        saleCents: p.saleCents,
        fiscalCents: kind === DeclaredSaleKind.FISCAL ? p.fiscalCents : 0,
        cards:
          kind === DeclaredSaleKind.FISCAL
            ? p.cards
            : new Map<number, DeclaredCardAmount & { cents: number }>(),
        lines: [],
        replacedLines: [],
      };
      builders.set(p.sale.id, builder);
    }
    return builder;
  };
  const declare = (
    p: Prepared,
    owner: SaleBuilder,
    line: DaySaleLine,
    quantity: number,
    cents: number,
    reason: DeclaredLineReason,
  ) => {
    const existing = owner.lines.find(
      (l) => l.detailId === line.detailId && l.reason === reason,
    );
    if (existing) {
      existing.quantity += quantity;
      existing.cents += cents;
      return;
    }
    owner.lines.push({
      saleId: p.sale.id,
      detailId: line.detailId,
      productId: line.productId,
      product: line.product,
      code: line.code,
      inventoryId: line.inventoryId,
      quantity,
      unitPrice: 0,
      amount: 0,
      reason,
      cents,
    });
  };
  let declaredCents = 0;

  // Unidades de ventas en efectivo que se pueden usar para sustituir o para
  // llegar al objetivo. Las que no se pueden reponer se declaran aparte.
  const pool: PoolItem[] = [];
  const preparedById = new Map(prepared.map((p) => [p.sale.id, p]));
  for (const p of prepared) {
    if (
      p.fiscalCents > 0 ||
      !p.cashOnly ||
      included.has(p.sale.id) ||
      excluded.has(p.sale.id)
    ) {
      continue;
    }
    for (const line of p.sale.lines) {
      if (!participates(line) || !replenishable(line) || line.quantity <= 0) {
        continue;
      }
      pool.push({
        sale: p.sale,
        line,
        unit: (p.lineCents.get(line.detailId) ?? 0) / line.quantity,
        available: line.quantity,
      });
    }
  }
  /** Centavos de `quantity` unidades: la última se lleva el redondeo. */
  const takeCents = (item: PoolItem, quantity: number) => {
    const lineCents =
      preparedById.get(item.sale.id)?.lineCents.get(item.line.detailId) ?? 0;
    return quantity === item.available && quantity === item.line.quantity
      ? lineCents
      : Math.round(item.unit * quantity);
  };
  const take = (
    item: PoolItem,
    quantity: number,
    owner: SaleBuilder,
    reason: DeclaredLineReason,
  ) => {
    const cents = takeCents(item, quantity);
    item.available -= quantity;
    declare(
      preparedById.get(item.sale.id) as Prepared,
      owner,
      item.line,
      quantity,
      cents,
      reason,
    );
    declaredCents += cents;
    return cents;
  };

  // 1. Ventas añadidas a mano.
  for (const p of prepared) {
    if (!included.has(p.sale.id) || p.fiscalCents > 0) continue;
    const owner = builderFor(p, DeclaredSaleKind.CASH);
    for (const line of p.sale.lines) {
      if (!participates(line)) continue;
      const cents = p.lineCents.get(line.detailId) ?? 0;
      declare(p, owner, line, line.quantity, cents, DeclaredLineReason.MANUAL);
      declaredCents += cents;
    }
  }

  // 2. Ventas a tarjetas fiscales.
  let fiscalDeclaredCents = 0;
  for (const p of prepared) {
    if (p.fiscalCents <= 0) continue;
    const owner = builderFor(p, DeclaredSaleKind.FISCAL);
    let keptCents = 0;
    for (const line of p.sale.lines) {
      const cents = p.lineCents.get(line.detailId) ?? 0;
      if (participates(line)) {
        declare(
          p,
          owner,
          line,
          line.quantity,
          cents,
          DeclaredLineReason.FISCAL,
        );
        keptCents += cents;
      } else {
        owner.replacedLines.push({
          detailId: line.detailId,
          productId: line.productId,
          product: line.product,
          code: line.code,
          inventoryId: line.inventoryId,
          quantity: line.quantity,
          amount: fromCents(cents),
        });
      }
    }
    declaredCents += keptCents;

    const deficit = p.fiscalCents - keptCents;
    if (owner.replacedLines.length > 0 && deficit > 0) {
      const covered = substitute(pool, deficit, (item, quantity) =>
        take(item, quantity, owner, DeclaredLineReason.SUBSTITUTE),
      );
      if (covered < deficit) {
        alerts.push({
          code: DeclarationAlertCode.NO_SUBSTITUTE,
          message: `Venta ${p.sale.invoiceNumber ?? p.sale.id}: no hay ventas en efectivo para sustituir los productos que no participan; faltan ${money(deficit - covered)} CUP para cubrir la transferencia`,
          saleId: p.sale.id,
        });
      }
    }
    fiscalDeclaredCents += p.fiscalCents;
  }
  if (fiscalDeclaredCents > dayTargetCents) {
    alerts.push({
      code: DeclarationAlertCode.FISCAL_OVER_TARGET,
      message: `Las transferencias a tarjetas fiscales (${money(fiscalDeclaredCents)} CUP) pasan del ${input.percentage}% de las ventas del día (${money(dayTargetCents)} CUP)`,
      saleId: null,
    });
  }

  // 3. Productos que no se pueden reponer, de las demás ventas.
  for (const p of prepared) {
    if (p.fiscalCents > 0 || included.has(p.sale.id)) continue;
    for (const line of p.sale.lines) {
      if (!participates(line) || replenishable(line)) continue;
      const cents = p.lineCents.get(line.detailId) ?? 0;
      declare(
        p,
        builderFor(p, DeclaredSaleKind.CASH),
        line,
        line.quantity,
        cents,
        DeclaredLineReason.NON_REPLENISHABLE,
      );
      declaredCents += cents;
    }
  }

  if (declaredCents > targetCents) {
    alerts.push({
      code: DeclarationAlertCode.OVER_TARGET,
      message: `Lo que hay que declarar sí o sí (${money(declaredCents)} CUP) pasa del objetivo (${money(targetCents)} CUP): la diferencia se compensa en los días siguientes del mes`,
      saleId: null,
    });
  }

  // 4. Ventas en efectivo hasta el objetivo.
  const fill = (item: PoolItem, quantity: number) => {
    const p = preparedById.get(item.sale.id) as Prepared;
    return take(
      item,
      quantity,
      builderFor(p, DeclaredSaleKind.CASH),
      DeclaredLineReason.FILL,
    );
  };
  let remaining = targetCents - declaredCents;
  if (remaining > 0) {
    // Ventas completas (lo que queda de ellas), de mayor a menor.
    const bySale = new Map<number, PoolItem[]>();
    for (const item of pool) {
      if (item.available <= 0) continue;
      bySale.set(item.sale.id, [...(bySale.get(item.sale.id) ?? []), item]);
    }
    const wholeSales = [...bySale.values()]
      .map((items) => ({
        items,
        cents: items.reduce((s, i) => s + takeCents(i, i.available), 0),
      }))
      .sort((a, b) => b.cents - a.cents);
    for (const candidate of wholeSales) {
      if (candidate.cents <= 0 || candidate.cents > remaining) continue;
      for (const item of candidate.items) {
        remaining -= fill(item, item.available);
      }
    }
  }
  if (remaining > 0) {
    // El resto, con las unidades que quedan: la combinación más cercana.
    for (const [item, quantity] of closestUnits(pool, remaining, takeCents)) {
      remaining -= fill(item, quantity);
    }
  }
  // Solo es un problema si no quedan ventas con las que llegar; si no, la
  // diferencia es lo más cerca que se puede quedar con unidades enteras.
  const leftInPool = pool.reduce(
    (sum, item) =>
      sum + (item.available > 0 ? takeCents(item, item.available) : 0),
    0,
  );
  if (remaining > 0 && leftInPool < remaining) {
    alerts.push({
      code: DeclarationAlertCode.TARGET_NOT_REACHED,
      message: `No hay ventas en efectivo suficientes para llegar al objetivo: faltan ${money(remaining)} CUP`,
      saleId: null,
    });
  }

  // Resultado.
  const sales: DeclaredSale[] = [...builders.values()]
    .filter((b) => b.lines.length > 0 || b.kind === DeclaredSaleKind.FISCAL)
    .sort(
      (a, b) =>
        new Date(a.sale.soldAt).getTime() - new Date(b.sale.soldAt).getTime() ||
        a.sale.id - b.sale.id,
    )
    .map((b) => {
      const amountCents = b.lines.reduce((s, l) => s + l.cents, 0);
      const fiscalCents = b.fiscalCents;
      const declaredDetails = new Map<number, number>();
      for (const line of b.lines) {
        if (line.saleId !== b.sale.id) continue;
        declaredDetails.set(
          line.detailId,
          (declaredDetails.get(line.detailId) ?? 0) + line.quantity,
        );
      }
      const partial =
        b.replacedLines.length > 0 ||
        b.sale.lines.some(
          (line) => (declaredDetails.get(line.detailId) ?? 0) < line.quantity,
        );
      return {
        saleId: b.sale.id,
        invoiceNumber: b.sale.invoiceNumber,
        soldAt: b.sale.soldAt,
        kind: b.kind,
        currency: b.sale.currency,
        rate: b.rate,
        saleAmount: fromCents(b.saleCents),
        amount: fromCents(amountCents),
        fiscalAmount: fromCents(fiscalCents),
        cashAmount: fromCents(Math.max(0, amountCents - fiscalCents)),
        fiscalCards: [...b.cards.values()].map(({ cents, ...card }) => ({
          ...card,
          amount: fromCents(cents),
        })),
        partial,
        lines: b.lines.map(({ cents, ...line }) => ({
          ...line,
          amount: fromCents(cents),
          unitPrice: line.quantity > 0 ? fromCents(cents / line.quantity) : 0,
        })),
        replacedLines: b.replacedLines,
      };
    });

  // Unidades vendidas y declaradas por inventario (solo los que participan).
  const inventories = new Map<
    number,
    Omit<DeclarationInventoryLine, 'replenishable'>
  >();
  const inventoryLine = (line: DaySaleLine) => {
    const id = line.inventoryId as number;
    let entry = inventories.get(id);
    if (!entry) {
      entry = {
        inventoryId: id,
        productId: line.productId,
        product: line.product,
        code: line.code,
        soldQuantity: 0,
        declaredQuantity: 0,
      };
      inventories.set(id, entry);
    }
    return entry;
  };
  for (const p of prepared) {
    for (const line of p.sale.lines) {
      if (line.inventoryId === null || !participates(line)) continue;
      inventoryLine(line).soldQuantity += line.quantity;
    }
  }
  for (const b of builders.values()) {
    for (const line of b.lines) {
      if (line.inventoryId === null) continue;
      const entry = inventories.get(line.inventoryId);
      if (entry) entry.declaredQuantity += line.quantity;
    }
  }

  const declared = sales.reduce((s, sale) => s + toCents(sale.amount), 0);
  const fiscal = sales.reduce((s, sale) => s + toCents(sale.fiscalAmount), 0);
  return {
    totalSales: fromCents(totalCents),
    dayTarget: fromCents(dayTargetCents),
    carry: fromCents(carryCents),
    target: fromCents(targetCents),
    declaredAmount: fromCents(declared),
    fiscalAmount: fromCents(fiscal),
    cashAmount: fromCents(
      sales.reduce((s, sale) => s + toCents(sale.cashAmount), 0),
    ),
    sales,
    inventories: [...inventories.values()].sort((a, b) =>
      a.product.localeCompare(b.product, 'es'),
    ),
    alerts,
  };
}

/**
 * Toma unidades del `pool` para cubrir `deficit` centavos con el menor
 * exceso posible: si se puede, de un solo producto; si no, de los más caros
 * primero y el último ajustado. Devuelve los centavos cubiertos.
 */
function substitute(
  pool: PoolItem[],
  deficit: number,
  take: (item: PoolItem, quantity: number) => number,
): number {
  const candidates = pool.filter((item) => item.available > 0 && item.unit > 0);

  let best: { item: PoolItem; quantity: number; excess: number } | null = null;
  for (const item of candidates) {
    const quantity = Math.ceil(deficit / item.unit - 1e-9);
    if (quantity > item.available) continue;
    const excess = Math.round(item.unit * quantity) - deficit;
    if (
      !best ||
      excess < best.excess ||
      (excess === best.excess && quantity < best.quantity)
    ) {
      best = { item, quantity, excess };
    }
  }
  if (best) return take(best.item, best.quantity);

  // Ningún producto basta solo: varios, de mayor a menor precio.
  let covered = 0;
  for (const item of candidates.sort((a, b) => b.unit - a.unit)) {
    const missing = deficit - covered;
    if (missing <= 0) break;
    const quantity = Math.min(
      item.available,
      Math.ceil(missing / item.unit - 1e-9),
    );
    covered += take(item, quantity);
  }
  return covered;
}

/** Tamaño máximo de la tabla de `closestUnits`. */
const MAX_STEPS = 200_000;

/**
 * Unidades del `pool` cuya suma queda lo más cerca posible de `target`
 * centavos (por debajo o, si así se acerca más, por encima). Mochila acotada
 * con las unidades agrupadas en potencias de dos; con objetivos grandes se
 * cuenta en pasos de más de un centavo.
 */
export function closestUnits(
  pool: PoolItem[],
  target: number,
  takeCents: (item: PoolItem, quantity: number) => number,
): Array<[PoolItem, number]> {
  const items = pool.filter((item) => item.available > 0 && item.unit > 0);
  if (items.length === 0 || target <= 0) return [];

  const maxUnit = Math.max(...items.map((item) => item.unit));
  const limit = target + maxUnit;
  const step = Math.max(1, Math.ceil(limit / MAX_STEPS));
  const size = Math.ceil(limit / step) + 1;

  // Trozos de 1, 2, 4... unidades de cada línea.
  const chunks: Array<{ item: PoolItem; quantity: number; weight: number }> =
    [];
  for (const item of items) {
    let left = item.available;
    for (let quantity = 1; left > 0; quantity *= 2) {
      const take = Math.min(quantity, left);
      const weight = Math.round(takeCents(item, take) / step);
      if (weight > 0) chunks.push({ item, quantity: take, weight });
      left -= take;
    }
  }

  // from[s]: trozo con el que se llegó por primera vez a la suma s (+1).
  const from = new Int32Array(size);
  const reached = new Uint8Array(size);
  reached[0] = 1;
  chunks.forEach((chunk, index) => {
    for (let s = size - 1; s >= chunk.weight; s--) {
      if (!reached[s] && reached[s - chunk.weight]) {
        reached[s] = 1;
        from[s] = index + 1;
      }
    }
  });

  const goal = target / step;
  let best = 0;
  for (let s = 1; s < size; s++) {
    if (!reached[s]) continue;
    const distance = Math.abs(s - goal);
    const bestDistance = Math.abs(best - goal);
    if (distance < bestDistance || (distance === bestDistance && s < best)) {
      best = s;
    }
  }

  const taken = new Map<PoolItem, number>();
  for (let s = best; s > 0; ) {
    const chunk = chunks[from[s] - 1];
    taken.set(chunk.item, (taken.get(chunk.item) ?? 0) + chunk.quantity);
    s -= chunk.weight;
  }
  return [...taken.entries()];
}
