/* eslint-disable @typescript-eslint/no-unsafe-assignment -- filas de consultas SQL */
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ConfigService } from '../../../common/config';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';
import { Role } from '../../../core/enums/role.enum';
import {
  addDays,
  calendarDayIn,
  isCalendarDate,
  offsetAtEndOfDay,
  resolveTimeZone,
} from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Business } from '../../company/business/entities/co_business.entity';
import { Office } from '../../company/office/entities/co_office.entity';
import { WealthFilterInput, WealthHistoryInput } from '../dto/wealth.input';
import { WealthSnapshot } from '../entities/wealth-snapshot.entity';
import { WealthGranularity } from '../enums/wealth-granularity.enum';

type Row = Record<string, any>;

/** Inventario valorado de un negocio y oficina, en CUP. */
type Valuation = {
  businessId: number;
  businessName: string;
  officeId: number | null;
  officeName: string | null;
  costCup: number;
  saleCup: number;
  units: number;
  products: number;
  unpricedProducts: number;
};

export type WealthValue = {
  costUsd: number;
  saleUsd: number;
  marginUsd: number;
  costCup: number;
  saleCup: number;
  marginCup: number;
  units: number;
  products: number;
  unpricedProducts: number;
};

export type WealthChange = {
  start: number;
  end: number;
  change: number;
  changePercent: number | null;
  annualizedPercent: number | null;
};

/** Días mínimos entre puntos para dar la tasa anual compuesta. */
const MIN_DAYS_TO_ANNUALIZE = 90;
/** Días máximos que se reconstruyen de una vez. */
const MAX_DAYS_TO_GENERATE = 366;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Valores de una consulta en construcción ($1, $2...). */
class QueryParams {
  public readonly values: unknown[] = [];

  public add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/**
 * Patrimonio: capital invertido en inventario. Valora las existencias al
 * costo y a precio de venta (precio base) y las convierte a CUP con las tasas
 * de la tabla de monedas, y de CUP a USD, la moneda de referencia.
 *
 * Cada día, al cierre, guarda una foto por oficina (`WealthSnapshot`) con los
 * precios y tasas de ese momento: es lo que permite medir el crecimiento,
 * porque productos y monedas solo guardan el precio y la tasa actuales.
 */
@Injectable()
export class WealthService {
  private readonly logger = new Logger(WealthService.name);

  constructor(
    @InjectRepository(WealthSnapshot)
    private readonly snapshotRepository: Repository<WealthSnapshot>,
    private readonly configService: ConfigService,
  ) {}

  private get manager(): EntityManager {
    return this.snapshotRepository.manager;
  }

  async timeZone(): Promise<string> {
    return resolveTimeZone(
      await this.configService.getAsync<string>('BUSINESS_TIME_ZONE'),
    );
  }

  // ---------------------------------------------------------------------------
  // Valoración
  // ---------------------------------------------------------------------------

  /**
   * Inventario valorado por negocio y oficina. Sin `date`, las existencias
   * actuales; con `date`, las del cierre de ese día (existencias actuales
   * menos lo que se movió después). Los precios y tasas son siempre los
   * actuales. Las existencias negativas cuentan como 0.
   *
   * Un producto cuya moneda de costo o de venta no tiene tasa no se valora
   * (ni costo ni venta, para no falsear el margen) y se cuenta aparte.
   */
  private async valuate(
    filter: { businessId?: number; officeId?: number },
    date: string | null,
    manager: EntityManager = this.manager,
  ): Promise<Valuation[]> {
    const params = new QueryParams();

    let movedAfter = 'NULL::numeric';
    if (date) {
      // Las fechas guardadas están en la hora del servidor.
      const serverOffset = -new Date().getTimezoneOffset();
      const shift =
        offsetAtEndOfDay(await this.timeZone(), date) - serverOffset;
      movedAfter = `(SELECT sum(CASE WHEN m.type = 'IN' THEN m.quantity ELSE -m.quantity END)
                       FROM in_inventory_movements m
                      WHERE m."inventoryId" = i.id
                        AND m."createdAt" + make_interval(mins => ${params.add(shift)}::int)
                            >= ${params.add(addDays(date, 1))}::date)`;
    }

    const conditions = ['s.business_id IS NOT NULL'];
    if (filter.businessId) {
      conditions.push(`s.business_id = ${params.add(filter.businessId)}`);
    }
    if (filter.officeId) {
      conditions.push(`s.office_id = ${params.add(filter.officeId)}`);
    }

    const rows: Row[] = await manager.query(
      `WITH rates AS (
         SELECT upper(c.code) AS code, c."exchangeRateToCUP" AS rate
           FROM py_currencies c
          WHERE c."deletedAt" IS NULL
         UNION ALL
         -- El CUP vale 1 CUP aunque no esté en la tabla.
         SELECT 'CUP', 1
          WHERE NOT EXISTS (
                SELECT 1 FROM py_currencies c
                 WHERE upper(c.code) = 'CUP' AND c."deletedAt" IS NULL)
       ),
       stock AS (
         SELECT i."productId" AS product_id,
                COALESCE(o."businessId", i."businessId", p."businessId") AS business_id,
                i."officeId" AS office_id,
                GREATEST(i."currentStock" - COALESCE(${movedAfter}, 0), 0) AS qty
           FROM in_inventories i
           JOIN in_products p ON p.id = i."productId" AND p."deletedAt" IS NULL
           LEFT JOIN co_offices o ON o.id = i."officeId"
          WHERE i."deletedAt" IS NULL
            AND o."deletedAt" IS NULL
       ),
       valued AS (
         SELECT s.*, p."costPrice" * rc.rate AS unit_cost,
                p."basePrice" * rb.rate AS unit_sale,
                (rc.rate IS NULL OR rb.rate IS NULL) AS unpriced
           FROM stock s
           JOIN in_products p ON p.id = s.product_id
           LEFT JOIN rates rc ON rc.code = upper(p."costCurrency")
           LEFT JOIN rates rb ON rb.code = upper(p."baseCurrency")
          WHERE ${conditions.join(' AND ')}
       )
       SELECT v.business_id AS "businessId", b.name AS "businessName",
              v.office_id AS "officeId", o.name AS "officeName",
              COALESCE(sum(v.qty * v.unit_cost) FILTER (WHERE NOT v.unpriced), 0) AS "costCup",
              COALESCE(sum(v.qty * v.unit_sale) FILTER (WHERE NOT v.unpriced), 0) AS "saleCup",
              COALESCE(sum(v.qty), 0) AS units,
              count(DISTINCT v.product_id) FILTER (WHERE v.qty > 0) AS products,
              count(DISTINCT v.product_id) FILTER (WHERE v.qty > 0 AND v.unpriced) AS "unpricedProducts"
         FROM valued v
         JOIN co_businesses b ON b.id = v.business_id AND b."deletedAt" IS NULL
         LEFT JOIN co_offices o ON o.id = v.office_id
        GROUP BY 1, 2, 3, 4
        ORDER BY 2, 4 NULLS LAST`,
      params.values,
    );

    return rows.map((row) => ({
      businessId: Number(row.businessId),
      businessName: row.businessName,
      officeId: row.officeId === null ? null : Number(row.officeId),
      officeName: row.officeName ?? null,
      costCup: Number(row.costCup),
      saleCup: Number(row.saleCup),
      units: Number(row.units),
      products: Number(row.products),
      unpricedProducts: Number(row.unpricedProducts),
    }));
  }

  /** Cuántos CUP vale un USD según la tabla de monedas. */
  private async usdRateToCup(manager: EntityManager = this.manager) {
    const [row]: Row[] = await manager.query(
      `SELECT "exchangeRateToCUP" AS rate FROM py_currencies
        WHERE upper(code) = 'USD' AND "deletedAt" IS NULL
        LIMIT 1`,
    );
    const rate = Number(row?.rate);
    if (!row || !(rate > 0)) {
      throw new BadRequestError(
        'Falta la moneda USD con su tasa de cambio (Nomencladores → Monedas)',
      );
    }
    return rate;
  }

  private toValue(
    cup: {
      costCup: number;
      saleCup: number;
      units: number;
      products: number;
      unpricedProducts: number;
    },
    usdRate: number,
  ): WealthValue {
    const costUsd = cup.costCup / usdRate;
    const saleUsd = cup.saleCup / usdRate;
    return {
      costUsd: round2(costUsd),
      saleUsd: round2(saleUsd),
      marginUsd: round2(saleUsd - costUsd),
      costCup: round2(cup.costCup),
      saleCup: round2(cup.saleCup),
      marginCup: round2(cup.saleCup - cup.costCup),
      units: cup.units,
      products: cup.products,
      unpricedProducts: cup.unpricedProducts,
    };
  }

  /**
   * Solo el SUPER elige negocio y oficina. Si otro rol recibe acceso desde
   * la tabla de permisos, se limita a su negocio y, si tiene, a su oficina.
   */
  private scopedFilter(cu: JWTPayload, input?: WealthFilterInput | null) {
    const filter = {
      businessId: input?.businessId ?? undefined,
      officeId: input?.officeId ?? undefined,
    };
    if (cu.role?.includes(Role.SUPER)) return filter;
    return {
      businessId: cu.businessId ?? -1,
      officeId: cu.officeId ?? filter.officeId,
    };
  }

  /** Valor del inventario ahora, por oficina y en total. */
  async current(cu: JWTPayload, input?: WealthFilterInput | null) {
    const usdRate = await this.usdRateToCup();
    const rows = await this.valuate(this.scopedFilter(cu, input), null);

    const total = rows.reduce(
      (sum, row) => ({
        costCup: sum.costCup + row.costCup,
        saleCup: sum.saleCup + row.saleCup,
        units: sum.units + row.units,
        // Un producto en dos oficinas cuenta en cada una.
        products: sum.products + row.products,
        unpricedProducts: sum.unpricedProducts + row.unpricedProducts,
      }),
      { costCup: 0, saleCup: 0, units: 0, products: 0, unpricedProducts: 0 },
    );

    return {
      usdRateToCup: usdRate,
      total: this.toValue(total, usdRate),
      offices: rows.map((row) => ({
        business: { id: row.businessId, name: row.businessName },
        office:
          row.officeId === null
            ? null
            : { id: row.officeId, name: row.officeName ?? '' },
        value: this.toValue(row, usdRate),
      })),
      computedAt: new Date(),
    };
  }

  // ---------------------------------------------------------------------------
  // Fotos diarias
  // ---------------------------------------------------------------------------

  /**
   * Guarda la foto del cierre de `date` de cada oficina que aún no la tenga.
   * Devuelve cuántas creó.
   */
  async takeSnapshots(
    date: string,
    estimated: boolean,
    manager: EntityManager = this.manager,
  ): Promise<number> {
    const usdRate = await this.usdRateToCup(manager);
    const rows = await this.valuate({}, date, manager);
    const existing = await manager.getRepository(WealthSnapshot).find({
      where: { snapshotDate: date },
      relations: { business: true, office: true },
    });
    const taken = new Set(
      existing.map((s) => `${s.business.id}-${s.office?.id ?? 'none'}`),
    );

    const toCreate = rows
      .filter(
        (row) => !taken.has(`${row.businessId}-${row.officeId ?? 'none'}`),
      )
      .map((row) =>
        manager.getRepository(WealthSnapshot).create({
          snapshotDate: date,
          business: { id: row.businessId } as Business,
          office:
            row.officeId === null ? null : ({ id: row.officeId } as Office),
          costValueCup: round2(row.costCup),
          saleValueCup: round2(row.saleCup),
          costValueUsd: round2(row.costCup / usdRate),
          saleValueUsd: round2(row.saleCup / usdRate),
          usdRateToCup: usdRate,
          units: row.units,
          products: row.products,
          unpricedProducts: row.unpricedProducts,
          estimated,
        }),
      );
    if (toCreate.length > 0) {
      await manager.getRepository(WealthSnapshot).save(toCreate);
    }
    return toCreate.length;
  }

  /** Tarea diaria: la foto del día que acaba de terminar. */
  async takeYesterdaySnapshots(): Promise<number> {
    const date = addDays(calendarDayIn(await this.timeZone()), -1);
    const created = await this.takeSnapshots(date, false);
    this.logger.log(`Patrimonio: ${created} fotos del cierre del ${date}`);
    return created;
  }

  /**
   * Reconstruye las fotos que faltan entre dos días ya cerrados, con las
   * existencias de cada día y los precios y tasas de hoy (estimadas). Un
   * final posterior a ayer (calendario del negocio) se toma como ayer.
   */
  async generateSnapshots(dateFrom: string, dateTo: string): Promise<number> {
    if (!isCalendarDate(dateFrom) || !isCalendarDate(dateTo)) {
      throw new BadRequestError('Fecha no válida');
    }
    if (dateFrom > dateTo) {
      throw new BadRequestError('La fecha inicial es posterior a la final');
    }
    // Solo días ya cerrados: el navegador puede ir por delante del negocio.
    const yesterday = addDays(calendarDayIn(await this.timeZone()), -1);
    if (dateFrom > yesterday) {
      throw new BadRequestError(
        `Solo se reconstruyen días ya cerrados: hasta el ${yesterday}`,
      );
    }
    if (dateTo > yesterday) dateTo = yesterday;
    const days =
      (Date.parse(`${dateTo}T00:00:00Z`) -
        Date.parse(`${dateFrom}T00:00:00Z`)) /
        DAY_IN_MS +
      1;
    if (days > MAX_DAYS_TO_GENERATE) {
      throw new BadRequestError(
        `Como máximo ${MAX_DAYS_TO_GENERATE} días de una vez`,
      );
    }

    return this.manager.transaction(async (manager) => {
      let created = 0;
      for (let date = dateFrom; date <= dateTo; date = addDays(date, 1)) {
        created += await this.takeSnapshots(date, true, manager);
      }
      return created;
    });
  }

  // ---------------------------------------------------------------------------
  // Evolución
  // ---------------------------------------------------------------------------

  /**
   * Suma de las fotos por día (o el último día de cada semana o mes) y el
   * cambio entre el primer y el último punto.
   */
  async history(cu: JWTPayload, input: WealthHistoryInput) {
    if (!isCalendarDate(input.dateFrom) || !isCalendarDate(input.dateTo)) {
      throw new BadRequestError('Fecha no válida');
    }
    if (input.dateFrom > input.dateTo) {
      throw new BadRequestError('La fecha inicial es posterior a la final');
    }
    const filter = this.scopedFilter(cu, input);
    const granularity = input.granularity ?? WealthGranularity.DAY;

    const params = new QueryParams();
    const conditions = [
      `w."deletedAt" IS NULL`,
      `w."snapshotDate" >= ${params.add(input.dateFrom)}::date`,
      `w."snapshotDate" <= ${params.add(input.dateTo)}::date`,
    ];
    if (filter.businessId) {
      conditions.push(`w."businessId" = ${params.add(filter.businessId)}`);
    }
    if (filter.officeId) {
      conditions.push(`w."officeId" = ${params.add(filter.officeId)}`);
    }
    const period =
      granularity === WealthGranularity.DAY
        ? 'd.day'
        : `date_trunc('${granularity === WealthGranularity.WEEK ? 'week' : 'month'}', d.day)`;

    const rows: Row[] = await this.manager.query(
      `WITH daily AS (
         SELECT w."snapshotDate" AS day,
                sum(w."costValueUsd") AS cost_usd,
                sum(w."saleValueUsd") AS sale_usd,
                sum(w."costValueCup") AS cost_cup,
                sum(w."saleValueCup") AS sale_cup,
                max(w."usdRateToCup") AS rate,
                bool_or(w.estimated) AS estimated
           FROM wl_wealth_snapshots w
          WHERE ${conditions.join(' AND ')}
          GROUP BY 1
       ),
       ranked AS (
         SELECT d.*, row_number() OVER (PARTITION BY ${period} ORDER BY d.day DESC) AS rn
           FROM daily d
       )
       SELECT to_char(day, 'YYYY-MM-DD') AS date, cost_usd, sale_usd,
              cost_cup, sale_cup, rate, estimated
         FROM ranked
        WHERE rn = 1
        ORDER BY day`,
      params.values,
    );

    const points = rows.map((row) => {
      const costUsd = Number(row.cost_usd);
      const saleUsd = Number(row.sale_usd);
      return {
        date: row.date as string,
        costUsd: round2(costUsd),
        saleUsd: round2(saleUsd),
        marginUsd: round2(saleUsd - costUsd),
        costCup: round2(Number(row.cost_cup)),
        saleCup: round2(Number(row.sale_cup)),
        usdRateToCup: Number(row.rate),
        estimated: !!row.estimated,
      };
    });

    if (points.length === 0) return { points, growth: null };
    const first = points[0];
    const last = points[points.length - 1];
    const days = Math.round(
      (Date.parse(`${last.date}T00:00:00Z`) -
        Date.parse(`${first.date}T00:00:00Z`)) /
        DAY_IN_MS,
    );
    return {
      points,
      growth: {
        startDate: first.date,
        endDate: last.date,
        days,
        cost: this.change(first.costUsd, last.costUsd, days),
        sale: this.change(first.saleUsd, last.saleUsd, days),
        margin: this.change(first.marginUsd, last.marginUsd, days),
        costCup: this.change(first.costCup, last.costCup, days),
      },
    };
  }

  private change(start: number, end: number, days: number): WealthChange {
    const changePercent =
      start > 0 ? round2(((end - start) / start) * 100) : null;
    const annualizedPercent =
      start > 0 && end > 0 && days >= MIN_DAYS_TO_ANNUALIZE
        ? round2((Math.pow(end / start, 365 / days) - 1) * 100)
        : null;
    return {
      start,
      end,
      change: round2(end - start),
      changePercent,
      annualizedPercent,
    };
  }
}
