import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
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
import { DeclarationSettingsService } from './declaration-settings.service';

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
   * Lo declarado de más (positivo) o de menos en los días anteriores del
   * mismo mes, desde la fecha de inicio.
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
    const [sales, rates, carry, inventories] = await Promise.all([
      this.daySales.salesOfDay(officeId, day, manager),
      this.currencyService.ratesOn(
        endOfDayInstant(timeZone, input.date),
        manager,
      ),
      this.carryOf(officeId, input.date, settings.startDate, manager),
      this.settingsService.saleInventories(officeId, manager),
    ]);

    const nonReplenishable = new Set(settings.nonReplenishableInventoryIds);
    const result = calculateDeclaration({
      sales,
      rates,
      fiscalCardIds: new Set(settings.fiscalCardIds),
      excludedInventoryIds: new Set(settings.excludedInventoryIds),
      nonReplenishableInventoryIds: nonReplenishable,
      percentage: settings.percentage,
      carry,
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

    const saved = await manager.getRepository(Declaration).findOne({
      where: { office: { id: officeId }, declarationDate: input.date },
    });

    return {
      office: { id: officeId, name: office.name },
      date: input.date,
      percentage: settings.percentage,
      fiscalCardIds: settings.fiscalCardIds,
      totalSales: result.totalSales,
      dayTarget: result.dayTarget,
      carry: result.carry,
      target: result.target,
      declaredAmount: result.declaredAmount,
      fiscalAmount: result.fiscalAmount,
      cashAmount: result.cashAmount,
      rates: [...rates.entries()]
        .filter(([currency]) => usedCurrencies.has(currency))
        .map(([currency, rate]) => ({ currency, rate }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      alerts: result.alerts,
      sales: result.sales,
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
    };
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
        declaredAmount: declaration.declaredAmount,
        fiscalAmount: declaration.fiscalAmount,
        cashAmount: declaration.cashAmount,
        rates: declaration.rates,
        alerts: declaration.alerts,
        sales: declaration.sales,
        inventories: declaration.inventories,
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
   * Elimina (borrado lógico) para poder repetir la declaración. Las de días
   * siguientes del mes guardan la compensación de cuando se hicieron.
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
    return super.baseDeleteMany({
      ids: declarations.map((declaration) => declaration.id) as number[],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
      softRemove: true,
    });
  }
}
