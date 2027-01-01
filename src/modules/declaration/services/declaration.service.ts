import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, MoreThanOrEqual, Repository } from 'typeorm';
import { BaseService } from '../../../core/services/base.service';
import { ScopedAccessEnum } from '../../../core/enums/scoped-access.enum';
import {
  ListOptions,
  ListSummary,
} from '../../../core/graphql/remote-operations';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';
import { ConflictError } from '../../../core/errors/appErrors/ConflictError.error';
import { NotFoundError } from '../../../core/errors/appErrors/NotFoundError.error';
import {
  endOfDayInstant,
  offsetAtEndOfDay,
} from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { ScopedAccessService } from '../../scoped-access/services/scoped-access.service';
import { User } from '../../users/entities/user.entity';
import { CurrencyService } from '../../payroll/currency/services/currency.service';
import { DaySalesService } from '../../sales/day-sales/services/day-sales.service';
import {
  CreateDeclarationInput,
  DeclarationInput,
  RedoDeclarationsInput,
} from '../dto/declaration.input';
import { Declaration, DeclarationRate } from '../entities/declaration.entity';
import { DeclarationSettings } from '../entities/declaration-settings.entity';
import {
  DeclarationAlert,
  DeclarationInventoryLine,
  DeclaredSale,
  DeclaredSaleKind,
} from '../types/declaration.types';
import { calculateDeclaration } from './declaration-calculator';
import {
  assertUnlocked,
  DeclarationSettingsService,
} from './declaration-settings.service';

/** Las declaraciones son de una tienda: su negocio las ve todas. */
const DECLARATION_SCOPES = [ScopedAccessEnum.BUSINESS, ScopedAccessEnum.OFFICE];

export type DeclarationPreview = {
  office: { id: number; name: string };
  date: string;
  percentage: number;
  fiscalCardIds: number[];
  totalSales: number;
  dayTarget: number;
  carry: number;
  target: number;
  participatesInCompensation: boolean;
  declaredAmount: number;
  fiscalAmount: number;
  cashAmount: number;
  rates: DeclarationRate[];
  alerts: DeclarationAlert[];
  sales: DeclaredSale[];
  inventories: DeclarationInventoryLine[];
  /** Ventas del día que no se declaran completas (para añadirlas a mano). */
  undeclaredSales: Array<{
    saleId: number;
    invoiceNumber: string | null;
    soldAt: Date | string;
    amount: number;
    paymentMethods: string[];
  }>;
  savedDeclarationId: number | null;
  /** El día está en el periodo bloqueado: no se guarda ni se elimina. */
  locked: boolean;
};

/** Un día rehecho: lo declarado antes y ahora. */
export type RedoneDeclaration = {
  date: string;
  previousDeclaredAmount: number;
  previousCarry: number;
  declaration: Declaration;
};

/**
 * Declaración del día de una tienda: qué ventas se declaran, en CUP, para
 * llegar al porcentaje configurado (`calculateDeclaration`). Se guarda una
 * por tienda y día; la tarea nocturna guarda las que falten.
 */
@Injectable()
export class DeclarationService extends BaseService<Declaration> {
  constructor(
    @InjectRepository(Declaration)
    private declarationRepository: Repository<Declaration>,
    private settingsService: DeclarationSettingsService,
    private daySales: DaySalesService,
    private currencyService: CurrencyService,
    protected scopedAccessService: ScopedAccessService,
  ) {
    super(declarationRepository);
  }

  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return (
      scopes ?? this.scopedAccessService.scopesOrDefault(cu, DECLARATION_SCOPES)
    );
  }

  /** Configuración activa de la tienda que permite declarar `date`. */
  private async usableSettings(
    officeId: number,
    date: string,
    manager: EntityManager,
  ): Promise<DeclarationSettings> {
    const settings = await this.settingsService.settingsOf(officeId, manager);
    if (!settings) {
      throw new BadRequestError(
        'Esta tienda no tiene configurada la declaración',
      );
    }
    if (!settings.enabled) {
      throw new BadRequestError(
        'La declaración de esta tienda está desactivada',
      );
    }
    if (date < settings.startDate) {
      throw new BadRequestError(
        `La declaración de esta tienda empieza el ${settings.startDate}`,
      );
    }
    return settings;
  }

  /**
   * Lo declarado de más (positivo) o de menos en los días anteriores
   * participantes del mismo mes, desde la fecha de inicio.
   */
  private async carryOf(
    officeId: number,
    date: string,
    startDate: string,
    manager: EntityManager,
  ): Promise<number> {
    const monthStart = `${date.slice(0, 7)}-01`;
    const from = startDate > monthStart ? startDate : monthStart;
    const [row]: Array<{ carry: string | null }> = await manager.query(
      `SELECT sum(d."declaredAmount" - d."dayTarget") AS carry
         FROM dc_declarations d
        WHERE d."deletedAt" IS NULL
          AND d."participatesInCompensation"
          AND d."officeId" = $1
          AND d."declarationDate" >= $2::date
          AND d."declarationDate" < $3::date`,
      [officeId, from, date],
    );
    return Number(row?.carry ?? 0);
  }

  /** La declaración calculada ahora, con la guardada del mismo día si hay. */
  async preview(
    cu: JWTPayload,
    input: DeclarationInput,
    manager: EntityManager = this.declarationRepository.manager,
  ): Promise<DeclarationPreview> {
    const office = await this.settingsService.resolveOffice(
      cu,
      input.officeId,
      manager,
    );
    const officeId = office.id as number;
    const settings = await this.usableSettings(officeId, input.date, manager);

    const timeZone = await this.settingsService.timeZone();
    const day = this.daySales.resolveDay(
      input.date,
      offsetAtEndOfDay(timeZone, input.date),
    );
    const [sales, rates, carry, inventories, saved] = await Promise.all([
      this.daySales.salesOfDay(officeId, day, manager),
      this.currencyService.ratesOn(
        endOfDayInstant(timeZone, input.date),
        manager,
      ),
      this.carryOf(officeId, input.date, settings.startDate, manager),
      this.settingsService.saleInventories(officeId, manager),
      manager.getRepository(Declaration).findOne({
        where: { office: { id: officeId }, declarationDate: input.date },
      }),
    ]);
    const participatesInCompensation =
      input.participatesInCompensation ??
      saved?.participatesInCompensation ??
      true;

    const nonReplenishable = new Set(settings.nonReplenishableInventoryIds);
    const result = calculateDeclaration({
      sales,
      rates,
      fiscalCardIds: new Set(settings.fiscalCardIds),
      excludedInventoryIds: new Set(settings.excludedInventoryIds),
      nonReplenishableInventoryIds: nonReplenishable,
      percentage: settings.percentage,
      carry,
      participatesInCompensation,
      includedSaleIds: new Set(input.includedSaleIds ?? []),
      excludedSaleIds: new Set(input.excludedSaleIds ?? []),
    });

    // Nombres actuales de los inventarios (por si la venta no tenía código).
    const names = new Map(inventories.map((i) => [i.inventoryId, i]));
    // Declaradas completas: las demás se pueden añadir a mano.
    const declaredIds = new Set(
      result.sales
        .filter(
          (sale) => sale.kind === DeclaredSaleKind.FISCAL || !sale.partial,
        )
        .map((sale) => sale.saleId),
    );
    const usedCurrencies = new Set(sales.map((sale) => sale.currency));
    const unitCosts = await this.unitCosts(result.sales, rates, manager);

    return {
      office: { id: officeId, name: office.name },
      date: input.date,
      percentage: settings.percentage,
      fiscalCardIds: settings.fiscalCardIds,
      totalSales: result.totalSales,
      dayTarget: result.dayTarget,
      carry: result.carry,
      target: result.target,
      participatesInCompensation,
      declaredAmount: result.declaredAmount,
      fiscalAmount: result.fiscalAmount,
      cashAmount: result.cashAmount,
      rates: [...rates.entries()]
        .filter(([currency]) => usedCurrencies.has(currency))
        .map(([currency, rate]) => ({ currency, rate }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      alerts: result.alerts,
      sales: result.sales.map((sale) => ({
        ...sale,
        lines: sale.lines.map((line) => ({
          ...line,
          unitCost: unitCosts.get(line.productId) ?? null,
        })),
      })),
      inventories: result.inventories.map((line) => ({
        ...line,
        code: line.code ?? names.get(line.inventoryId)?.code ?? null,
        replenishable: !nonReplenishable.has(line.inventoryId),
      })),
      undeclaredSales: sales
        .filter((sale) => !declaredIds.has(sale.id))
        .map((sale) => ({
          saleId: sale.id,
          invoiceNumber: sale.invoiceNumber,
          soldAt: sale.soldAt,
          amount:
            Math.round(sale.revenue * (rates.get(sale.currency) ?? 0) * 100) /
            100,
          paymentMethods: [
            ...new Set(sale.payments.map((payment) => payment.paymentMethod)),
          ],
        })),
      savedDeclarationId: (saved?.id as number) ?? null,
      locked: !!settings.lockedUntil && input.date <= settings.lockedUntil,
    };
  }

  /**
   * Coste unitario en CUP de los productos declarados: su precio de coste a
   * la tasa del día. Sin precio de coste o sin tasa, no hay.
   */
  private async unitCosts(
    sales: DeclaredSale[],
    rates: Map<string, number>,
    manager: EntityManager,
  ): Promise<Map<number, number>> {
    const ids = [
      ...new Set(sales.flatMap((sale) => sale.lines.map((l) => l.productId))),
    ];
    if (!ids.length) return new Map();
    const products: Array<{
      id: number;
      costPrice: string | null;
      costCurrency: string | null;
    }> = await manager.query(
      `SELECT id, "costPrice", "costCurrency" FROM in_products WHERE id = ANY($1::int[])`,
      [ids],
    );
    const costs = new Map<number, number>();
    for (const product of products) {
      const price = Number(product.costPrice ?? 0);
      const rate = rates.get((product.costCurrency || 'CUP').toUpperCase());
      if (price > 0 && rate !== undefined) {
        costs.set(Number(product.id), Math.round(price * rate * 100) / 100);
      }
    }
    return costs;
  }

  /** Guarda la declaración como está ahora. Una por tienda y día. */
  async create(
    input: CreateDeclarationInput,
    cu: JWTPayload,
    options: { isAutomatic?: boolean } = {},
    manager?: EntityManager,
  ): Promise<Declaration> {
    if (!manager) {
      return this.declarationRepository.manager.transaction((txManager) =>
        this.create(input, cu, options, txManager),
      );
    }

    const declaration = await this.preview(cu, input, manager);
    if (declaration.locked) {
      const settings = await this.settingsService.settingsOf(
        declaration.office.id,
        manager,
      );
      assertUnlocked(settings, declaration.date, 'guardar');
    }
    if (declaration.savedDeclarationId) {
      throw new ConflictError(
        `Ya se guardó la declaración del ${declaration.date} de esta tienda: elimínala para repetirla`,
      );
    }
    const office = await this.settingsService.resolveOffice(
      cu,
      declaration.office.id,
      manager,
    );

    const created = await super.baseCreate({
      data: {
        declarationDate: declaration.date,
        percentage: declaration.percentage,
        totalSales: declaration.totalSales,
        dayTarget: declaration.dayTarget,
        carry: declaration.carry,
        target: declaration.target,
        participatesInCompensation: declaration.participatesInCompensation,
        declaredAmount: declaration.declaredAmount,
        fiscalAmount: declaration.fiscalAmount,
        cashAmount: declaration.cashAmount,
        rates: declaration.rates,
        alerts: declaration.alerts,
        sales: declaration.sales,
        inventories: declaration.inventories,
        includedSaleIds: [...new Set(input.includedSaleIds ?? [])],
        excludedSaleIds: [...new Set(input.excludedSaleIds ?? [])],
        isAutomatic: !!options.isAutomatic,
        notes: input.notes?.trim() || null,
        business: office.business,
        office,
        createdBy: { id: cu.sub } as User,
        updatedBy: { id: cu.sub } as User,
      } as Declaration,
      cu,
      scopes: this.scopesFor(cu),
      manager,
      // Es de la tienda declarada, no de la del usuario.
      isSecurityBaseEntity: false,
    });
    return this.findOne(created.id as number, cu, undefined, manager);
  }

  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    return super.baseFind({
      options,
      relationsToLoad: ['business', 'office', 'createdBy'],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
  }

  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Declaration> {
    const declaration = await super.baseFindOne({
      id,
      relationsToLoad: {
        business: true,
        office: true,
        createdBy: true,
        updatedBy: true,
      },
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    if (!declaration) {
      throw new NotFoundError('Declaración no encontrada');
    }
    return declaration;
  }

  /**
   * Rehace con la configuración actual las declaraciones guardadas de la
   * tienda desde `fromDate`: las elimina y las vuelve a guardar en orden, para
   * que cada día compense con los anteriores ya rehechos. Conserva las ventas
   * añadidas o quitadas a mano, la participación en la compensación, la nota y
   * si fue automática. Todo o nada.
   */
  async redo(
    cu: JWTPayload,
    input: RedoDeclarationsInput,
    manager?: EntityManager,
  ): Promise<RedoneDeclaration[]> {
    if (!manager) {
      return this.declarationRepository.manager.transaction((txManager) =>
        this.redo(cu, input, txManager),
      );
    }
    const office = await this.settingsService.resolveOffice(
      cu,
      input.officeId,
      manager,
    );
    const officeId = office.id as number;
    const settings = await this.usableSettings(
      officeId,
      input.fromDate,
      manager,
    );
    assertUnlocked(settings, input.fromDate, 'rehacer');

    const previous = await manager.getRepository(Declaration).find({
      where: {
        office: { id: officeId },
        declarationDate: MoreThanOrEqual(input.fromDate),
      },
      order: { declarationDate: 'ASC' },
    });
    if (previous.length === 0) {
      throw new BadRequestError(
        `No hay declaraciones guardadas desde el ${input.fromDate}`,
      );
    }
    await super.baseDeleteMany({
      ids: previous.map((declaration) => declaration.id as number),
      cu,
      scopes: this.scopesFor(cu),
      manager,
      softRemove: true,
    });

    const redone: RedoneDeclaration[] = [];
    for (const old of previous) {
      const declaration = await this.create(
        {
          officeId,
          date: old.declarationDate,
          participatesInCompensation: old.participatesInCompensation ?? true,
          includedSaleIds: old.includedSaleIds ?? [],
          excludedSaleIds: old.excludedSaleIds ?? [],
          notes: old.notes ?? undefined,
        },
        cu,
        { isAutomatic: old.isAutomatic },
        manager,
      );
      redone.push({
        date: old.declarationDate,
        previousDeclaredAmount: old.declaredAmount,
        previousCarry: old.carry,
        declaration,
      });
    }
    return redone;
  }

  /**
   * Elimina (borrado lógico) para poder repetir la declaración. Las de días
   * siguientes del mes guardan la compensación de cuando se hicieron. Las
   * del periodo bloqueado de su tienda no se pueden eliminar.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Declaration[]> {
    const declarations = await super.baseFindByIds({
      ids,
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
    if (declarations.length === 0) {
      throw new NotFoundError('No se encontraron las declaraciones');
    }
    const withOffice = await (manager ?? this.declarationRepository.manager)
      .getRepository(Declaration)
      .find({
        where: { id: In(declarations.map((d) => d.id as number)) },
        relations: { office: true },
      });
    for (const declaration of withOffice) {
      if (!declaration.office) continue;
      const settings = await this.settingsService.settingsOf(
        declaration.office.id as number,
        manager,
      );
      assertUnlocked(settings, declaration.declarationDate, 'eliminar');
    }
    return super.baseDeleteMany({
      ids: declarations.map((declaration) => declaration.id) as number[],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
      softRemove: true,
    });
  }
}
