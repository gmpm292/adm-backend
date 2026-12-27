/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- filas de consultas SQL */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Role } from '../../../core/enums/role.enum';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';
import { ConflictError } from '../../../core/errors/appErrors/ConflictError.error';
import { NotFoundError } from '../../../core/errors/appErrors/NotFoundError.error';
import { calendarDayIn } from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Business } from '../../company/business/entities/co_business.entity';
import { Office } from '../../company/office/entities/co_office.entity';
import { DeclarationSettingsService } from '../../declaration/services/declaration-settings.service';
import { CurrencyService } from '../../payroll/currency/services/currency.service';
import { User } from '../../users/entities/user.entity';
import {
  SaveTaxSettlementInput,
  TaxCalculationInput,
  TaxSettlementsInput,
} from '../dto/tax.input';
import { TaxSettlement } from '../entities/tax-settlement.entity';
import { TaxPeriodKind, TaxScope } from '../enums/tax.enums';
import {
  addDays,
  calculateTaxes,
  daysBetween,
  OfficeTaxInput,
  periodKindOf,
  round2,
  TaxCalculation,
} from './tax-calculator';
import { TaxConfigService, WORKER_NAME_SQL } from './tax-config.service';

type Row = Record<string, any>;

/** Periodo más largo que se calcula de una vez. */
const MAX_DAYS = 731;

type Scope = {
  scope: TaxScope;
  business: { id: number; name: string };
  office: { id: number; name: string } | null;
  offices: Array<{ id: number; name: string }>;
};

export type TaxCalculationView = TaxCalculation & {
  savedSettlementId: number | null;
};

const named = (user?: User | null) =>
  user
    ? {
        id: user.id as number,
        name:
          user.fullName ||
          [user.name, user.lastName].filter(Boolean).join(' ') ||
          user.email,
      }
    : null;

/**
 * Cálculo de los impuestos de un periodo para una tienda o todo el negocio,
 * con lo declarado (módulo Declaración) y la configuración de impuestos, y
 * las liquidaciones guardadas.
 */
@Injectable()
export class TaxCalculationService {
  constructor(
    @InjectRepository(TaxSettlement)
    private readonly settlementRepository: Repository<TaxSettlement>,
    private readonly config: TaxConfigService,
    private readonly declarationSettings: DeclarationSettingsService,
    private readonly currencyService: CurrencyService,
  ) {}

  private get manager(): EntityManager {
    return this.settlementRepository.manager;
  }

  /** Tienda o negocio pedidos, si el usuario puede verlos. */
  async resolveScope(
    cu: JWTPayload,
    input: { scope: TaxScope; officeId?: number; businessId?: number },
    manager: EntityManager = this.manager,
  ): Promise<Scope> {
    if (input.scope === TaxScope.OFFICE) {
      const office = await this.config.resolveOffice(
        cu,
        input.officeId,
        manager,
      );
      const item = { id: office.id as number, name: office.name };
      return {
        scope: TaxScope.OFFICE,
        business: {
          id: office.business?.id as number,
          name: office.business?.name ?? '',
        },
        office: item,
        offices: [item],
      };
    }
    const isSuper = !!cu.role?.includes(Role.SUPER);
    const businessId = isSuper
      ? (input.businessId ?? cu.businessId)
      : cu.businessId;
    if (!businessId) throw new BadRequestError('Elige el negocio');
    if (cu.officeId) {
      throw new BadRequestError(
        'Con una tienda en la sesión solo se calcula esa tienda',
      );
    }
    const business = await manager
      .getRepository(Business)
      .findOne({ where: { id: businessId } });
    if (!business) throw new NotFoundError('Negocio no encontrado');
    const offices = await manager.getRepository(Office).find({
      where: { business: { id: businessId } },
      order: { name: 'ASC' },
    });
    return {
      scope: TaxScope.BUSINESS,
      business: { id: business.id as number, name: business.name },
      office: null,
      offices: offices.map((office) => ({
        id: office.id as number,
        name: office.name,
      })),
    };
  }

  private assertPeriod(fromDate: string, toDate: string) {
    if (fromDate > toDate) {
      throw new BadRequestError('La fecha de fin es anterior a la de inicio');
    }
    if (daysBetween(fromDate, toDate).length > MAX_DAYS) {
      throw new BadRequestError('El periodo no puede pasar de dos años');
    }
  }

  /** Datos de una tienda en el periodo. */
  private async officeData(
    office: { id: number; name: string },
    fromDate: string,
    toDate: string,
    today: string,
    manager: EntityManager,
    currentRates: () => Promise<Map<string, number>>,
  ): Promise<OfficeTaxInput> {
    const [settings]: Row[] = await manager.query(
      `SELECT enabled, "startDate"::text AS "startDate"
         FROM dc_declaration_settings
        WHERE "deletedAt" IS NULL AND "officeId" = $1`,
      [office.id],
    );
    const declarations: Row[] = await manager.query(
      `SELECT "declarationDate"::text AS date, "declaredAmount", rates, sales
         FROM dc_declarations
        WHERE "deletedAt" IS NULL AND "officeId" = $1
          AND "declarationDate" BETWEEN $2::date AND $3::date
        ORDER BY "declarationDate"`,
      [office.id, fromDate, toDate],
    );

    // Días que deberían estar declarados: desde el inicio de la declaración
    // hasta ayer, mientras esté activa.
    const declared = new Set(declarations.map((row) => row.date as string));
    const missingDays: string[] = [];
    if (settings?.enabled) {
      const start = String(settings.startDate);
      const from = start > fromDate ? start : fromDate;
      const yesterday = addDays(today, -1);
      const to = toDate < yesterday ? toDate : yesterday;
      if (from <= to) {
        for (const day of daysBetween(from, to)) {
          if (!declared.has(day)) missingDays.push(day);
        }
      }
    }

    // Coste de lo declarado: el guardado en cada línea; en las antiguas, el
    // precio de coste actual del producto a la tasa de ese día.
    let cost = 0;
    let costFallbackLines = 0;
    let costMissingLines = 0;
    const pending: Array<{
      productId: number;
      quantity: number;
      rates: Map<string, number>;
    }> = [];
    for (const declaration of declarations) {
      const rates = new Map<string, number>(
        ((declaration.rates ?? []) as Row[]).map((rate) => [
          String(rate.currency).toUpperCase(),
          Number(rate.rate),
        ]),
      );
      for (const sale of declaration.sales ?? []) {
        for (const line of sale.lines ?? []) {
          const quantity = Number(line.quantity ?? 0);
          if (line.unitCost != null) {
            cost += quantity * Number(line.unitCost);
          } else if (line.productId) {
            pending.push({
              productId: Number(line.productId),
              quantity,
              rates,
            });
          }
        }
      }
    }
    if (pending.length) {
      const products: Row[] = await manager.query(
        `SELECT id, "costPrice", "costCurrency" FROM in_products WHERE id = ANY($1::int[])`,
        [[...new Set(pending.map((line) => line.productId))]],
      );
      const byId = new Map(products.map((p) => [Number(p.id), p]));
      for (const line of pending) {
        const product = byId.get(line.productId);
        const price = Number(product?.costPrice ?? 0);
        if (!product || !price) {
          costMissingLines++;
          continue;
        }
        const currency = String(product.costCurrency || 'CUP').toUpperCase();
        const rate =
          currency === 'CUP'
            ? 1
            : (line.rates.get(currency) ??
              (await currentRates()).get(currency));
        if (rate === undefined) {
          costMissingLines++;
          continue;
        }
        cost += line.quantity * price * rate;
        costFallbackLines++;
      }
    }

    const [salaries, expenses, exemptions]: Row[][] = await Promise.all([
      manager.query(
        `SELECT s."monthlyAmount", s."fromDate"::text AS "fromDate",
                s."toDate"::text AS "toDate", w.id AS "workerId",
                ${WORKER_NAME_SQL} AS worker
           FROM tx_salaries s
           JOIN py_workers w ON w.id = s."workerId"
           LEFT JOIN users u ON u.id = w."userId"
          WHERE s."deletedAt" IS NULL AND s."officeId" = $1
            AND (s."fromDate" IS NULL OR s."fromDate" <= $3::date)
            AND (s."toDate" IS NULL OR s."toDate" >= $2::date)`,
        [office.id, fromDate, toDate],
      ),
      manager.query(
        `SELECT concept, amount, kind, "fromDate"::text AS "fromDate",
                "toDate"::text AS "toDate", deductible
           FROM tx_expenses
          WHERE "deletedAt" IS NULL AND "officeId" = $1
            AND "fromDate" <= $3::date
            AND ("toDate" IS NULL OR "toDate" >= $2::date)`,
        [office.id, fromDate, toDate],
      ),
      manager.query(
        `SELECT "taxTypeId", "fromDate"::text AS "fromDate", "toDate"::text AS "toDate"
           FROM tx_exemptions
          WHERE "deletedAt" IS NULL AND "officeId" = $1`,
        [office.id],
      ),
    ]);

    return {
      office,
      hasDeclarationSettings: !!settings,
      declarations: declarations.map((row) => ({
        date: row.date,
        declaredAmount: Number(row.declaredAmount),
      })),
      missingDays,
      cost: round2(cost),
      costFallbackLines,
      costMissingLines,
      salaries: salaries.map((row) => ({
        workerId: Number(row.workerId),
        worker: row.worker,
        monthlyAmount: Number(row.monthlyAmount),
        fromDate: row.fromDate ?? null,
        toDate: row.toDate ?? null,
      })),
      expenses: expenses.map((row) => ({
        concept: row.concept,
        amount: Number(row.amount),
        kind: row.kind,
        fromDate: row.fromDate,
        toDate: row.toDate ?? null,
        deductible: !!row.deductible,
      })),
      exemptions: exemptions.map((row) => ({
        taxTypeId: Number(row.taxTypeId),
        fromDate: row.fromDate,
        toDate: row.toDate ?? null,
      })),
    };
  }

  /** Liquidación guardada del mismo alcance y periodo. */
  private findSaved(
    scope: Scope,
    fromDate: string,
    toDate: string,
    manager: EntityManager,
  ): Promise<Row[]> {
    return manager.query(
      `SELECT id FROM tx_settlements
        WHERE "deletedAt" IS NULL AND "businessId" = $1
          AND "officeId" IS NOT DISTINCT FROM $2
          AND "fromDate" = $3::date AND "toDate" = $4::date`,
      [scope.business.id, scope.office?.id ?? null, fromDate, toDate],
    );
  }

  /**
   * Pagos a cuenta: en el año natural completo, el impuesto sobre
   * utilidades de los trimestres guardados de ese año y alcance.
   */
  private async paymentsOnAccount(
    scope: Scope,
    fromDate: string,
    toDate: string,
    manager: EntityManager,
  ): Promise<number> {
    if (periodKindOf(fromDate, toDate) !== TaxPeriodKind.YEAR) return 0;
    const [row]: Row[] = await manager.query(
      `SELECT COALESCE(sum("profitTax"), 0) AS total FROM tx_settlements
        WHERE "deletedAt" IS NULL AND "businessId" = $1
          AND "officeId" IS NOT DISTINCT FROM $2
          AND "periodKind" = $3
          AND "fromDate" >= $4::date AND "toDate" <= $5::date`,
      [
        scope.business.id,
        scope.office?.id ?? null,
        TaxPeriodKind.QUARTER,
        fromDate,
        toDate,
      ],
    );
    return Number(row?.total ?? 0);
  }

  async calculate(
    cu: JWTPayload,
    input: TaxCalculationInput,
    manager: EntityManager = this.manager,
  ): Promise<TaxCalculationView> {
    this.assertPeriod(input.fromDate, input.toDate);
    const scope = await this.resolveScope(cu, input, manager);
    const today = calendarDayIn(await this.declarationSettings.timeZone());
    let rates: Map<string, number> | null = null;
    const currentRates = async () =>
      (rates ??= await this.currencyService.ratesOn(new Date(), manager));

    const offices: OfficeTaxInput[] = [];
    for (const office of scope.offices) {
      offices.push(
        await this.officeData(
          office,
          input.fromDate,
          input.toDate,
          today,
          manager,
          currentRates,
        ),
      );
    }
    const [types, paymentsOnAccount, saved] = await Promise.all([
      this.config.types(manager),
      this.paymentsOnAccount(scope, input.fromDate, input.toDate, manager),
      this.findSaved(scope, input.fromDate, input.toDate, manager),
    ]);

    const result = calculateTaxes({
      scope: scope.scope,
      business: scope.business,
      office: scope.office,
      fromDate: input.fromDate,
      toDate: input.toDate,
      today,
      taxTypes: types.map((type) => ({
        id: type.id as number,
        name: type.name,
        base: type.base,
        periodicity: type.periodicity,
        deductible: type.deductible,
        enabled: type.enabled,
        sortOrder: type.sortOrder,
        rates: type.rates,
      })),
      offices,
      paymentsOnAccount,
    });
    return { ...result, savedSettlementId: saved[0]?.id ?? null };
  }

  // -------------------------------------------------------------------------
  // Liquidaciones
  // -------------------------------------------------------------------------

  private view(settlement: TaxSettlement) {
    return {
      ...settlement,
      scope: settlement.office ? TaxScope.OFFICE : TaxScope.BUSINESS,
      business: {
        id: settlement.business?.id as number,
        name: settlement.business?.name ?? '',
      },
      office: settlement.office
        ? { id: settlement.office.id as number, name: settlement.office.name }
        : null,
      lockedBy: named(settlement.lockedBy),
      createdBy: named(settlement.createdBy),
      result: { ...settlement.result, savedSettlementId: settlement.id },
    };
  }

  private async load(
    cu: JWTPayload,
    id: number,
    manager: EntityManager = this.manager,
  ): Promise<TaxSettlement> {
    const settlement = await manager.getRepository(TaxSettlement).findOne({
      where: { id },
      relations: {
        business: true,
        office: true,
        lockedBy: true,
        createdBy: true,
      },
    });
    const isSuper = !!cu.role?.includes(Role.SUPER);
    if (
      !settlement ||
      (!isSuper && settlement.business?.id !== cu.businessId) ||
      (cu.officeId && settlement.office?.id !== cu.officeId)
    ) {
      throw new NotFoundError('Liquidación no encontrada');
    }
    return settlement;
  }

  async findOne(cu: JWTPayload, id: number) {
    return this.view(await this.load(cu, id));
  }

  async list(cu: JWTPayload, input: TaxSettlementsInput) {
    const scope = await this.resolveScope(cu, input);
    const query = this.settlementRepository
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.business', 'business')
      .leftJoinAndSelect('s.office', 'office')
      .leftJoinAndSelect('s.lockedBy', 'lockedBy')
      .leftJoinAndSelect('s.createdBy', 'createdBy')
      .where('business.id = :businessId', { businessId: scope.business.id })
      .orderBy('s.fromDate', 'DESC')
      .addOrderBy('s.toDate', 'ASC');
    if (scope.office) {
      query.andWhere('office.id = :officeId', { officeId: scope.office.id });
    } else {
      query.andWhere('s.officeId IS NULL');
    }
    if (input.year) {
      query.andWhere(`date_part('year', s.fromDate) = :year`, {
        year: input.year,
      });
    }
    return (await query.getMany()).map((settlement) => this.view(settlement));
  }

  /** Calcula de nuevo y guarda la copia. Una por alcance y periodo. */
  async save(cu: JWTPayload, input: SaveTaxSettlementInput) {
    return this.manager.transaction(async (manager) => {
      const result = await this.calculate(cu, input, manager);
      if (result.savedSettlementId) {
        throw new ConflictError(
          'Ya hay una liquidación guardada de este periodo: elimínala para repetirla',
        );
      }
      const repository = manager.getRepository(TaxSettlement);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { savedSettlementId, ...copy } = result;
      const settlement = await repository.save(
        repository.create({
          periodKind: result.periodKind,
          fromDate: result.fromDate,
          toDate: result.toDate,
          totalCompany: result.totalCompany,
          totalWithheld: result.totalWithheld,
          total: result.total,
          profitTax: result.profit.tax,
          result: copy,
          locked: false,
          notes: input.notes?.trim() || null,
          business: { id: result.business.id } as Business,
          office: result.office ? ({ id: result.office.id } as Office) : null,
          createdBy: { id: cu.sub } as User,
          updatedBy: { id: cu.sub } as User,
        } as TaxSettlement),
      );
      return this.view(await this.load(cu, settlement.id as number, manager));
    });
  }

  async remove(cu: JWTPayload, id: number): Promise<boolean> {
    return this.manager.transaction(async (manager) => {
      const settlement = await this.load(cu, id, manager);
      if (settlement.locked) {
        throw new BadRequestError(
          'La liquidación está bloqueada: desbloquéala para eliminarla',
        );
      }
      await manager.getRepository(TaxSettlement).save({
        id,
        deletedBy: { id: cu.sub } as User,
      } as TaxSettlement);
      await manager.getRepository(TaxSettlement).softDelete(id);
      return true;
    });
  }

  /** Bloquear lo puede hacer quien la ve; desbloquear, solo SUPER. */
  async lock(cu: JWTPayload, id: number, locked: boolean) {
    return this.manager.transaction(async (manager) => {
      const settlement = await this.load(cu, id, manager);
      if (!locked && !cu.role?.includes(Role.SUPER)) {
        throw new BadRequestError(
          'Solo SUPER puede desbloquear una liquidación',
        );
      }
      if (settlement.locked !== locked) {
        await manager.getRepository(TaxSettlement).save({
          id,
          locked,
          lockedAt: locked ? new Date() : null,
          lockedBy: locked ? ({ id: cu.sub } as User) : null,
          updatedBy: { id: cu.sub } as User,
        } as TaxSettlement);
      }
      return this.view(await this.load(cu, id, manager));
    });
  }
}
