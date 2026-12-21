/* eslint-disable @typescript-eslint/no-unsafe-assignment -- filas de consultas SQL */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ConfigService } from '../../../common/config';
import { Role } from '../../../core/enums/role.enum';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';
import { NotFoundError } from '../../../core/errors/appErrors/NotFoundError.error';
import {
  calendarDayIn,
  resolveTimeZone,
} from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Office } from '../../company/office/entities/co_office.entity';
import { User } from '../../users/entities/user.entity';
import { SaveDeclarationSettingsInput } from '../dto/declaration.input';
import { DeclarationSettings } from '../entities/declaration-settings.entity';

type Row = Record<string, any>;

export type DeclarationCardOption = {
  id: number;
  number: string;
  holder: string;
  bank: string;
  isFiscalAccount: boolean;
  isActive: boolean;
  selected: boolean;
};

export type DeclarationInventoryOption = {
  inventoryId: number;
  productId: number;
  product: string;
  code: string | null;
  location: string | null;
  currentStock: number;
  participates: boolean;
  replenishable: boolean;
};

export type DeclarationSettingsView = {
  office: { id: number; name: string };
  /** Si ya se guardó; si no, son los valores por defecto. */
  saved: boolean;
  enabled: boolean;
  percentage: number;
  startDate: string;
  cards: DeclarationCardOption[];
  inventories: DeclarationInventoryOption[];
};

/**
 * Configuración de la declaración por tienda. Las tarjetas que se ofrecen
 * son las que la tienda puede usar para cobrar; los inventarios, los de
 * venta de la tienda.
 */
@Injectable()
export class DeclarationSettingsService {
  constructor(
    @InjectRepository(DeclarationSettings)
    private readonly settingsRepository: Repository<DeclarationSettings>,
    private readonly configService: ConfigService,
  ) {}

  /** Zona horaria del negocio (`BUSINESS_TIME_ZONE`). */
  async timeZone(): Promise<string> {
    return resolveTimeZone(
      await this.configService.getAsync<string>('BUSINESS_TIME_ZONE'),
    );
  }

  /**
   * Tienda pedida, si el usuario puede verla: SUPER cualquiera; los demás,
   * la de su sesión o una de su negocio.
   */
  async resolveOffice(
    cu: JWTPayload,
    officeId: number | undefined,
    manager: EntityManager = this.settingsRepository.manager,
  ): Promise<Office> {
    const id = cu.officeId ?? officeId;
    if (!id) {
      throw new BadRequestError('Elige la tienda');
    }
    const office = await manager.getRepository(Office).findOne({
      where: { id },
      relations: { business: true },
    });
    const isSuper = !!cu.role?.includes(Role.SUPER);
    if (!office || (!isSuper && office.business?.id !== cu.businessId)) {
      throw new NotFoundError('Tienda no encontrada');
    }
    return office;
  }

  /** Configuración guardada de la tienda, o null. */
  settingsOf(
    officeId: number,
    manager: EntityManager = this.settingsRepository.manager,
  ): Promise<DeclarationSettings | null> {
    return manager
      .getRepository(DeclarationSettings)
      .findOne({ where: { office: { id: officeId } } });
  }

  async get(
    cu: JWTPayload,
    officeId: number | undefined,
    manager: EntityManager = this.settingsRepository.manager,
  ): Promise<DeclarationSettingsView> {
    const office = await this.resolveOffice(cu, officeId, manager);
    const settings = await this.settingsOf(office.id as number, manager);
    const fiscal = new Set(settings?.fiscalCardIds ?? []);
    const excluded = new Set(settings?.excludedInventoryIds ?? []);
    const nonReplenishable = new Set(
      settings?.nonReplenishableInventoryIds ?? [],
    );

    const cards: Row[] = await manager.query(
      `SELECT c.id, c.number, c.holder, c.bank, c."isFiscalAccount", c."isActive"
         FROM sl_transfer_cards c
        WHERE c."deletedAt" IS NULL
          AND (c.id = ANY($3::int[])
               OR (c."businessId" = $1 AND (c."officeId" IS NULL OR c."officeId" = $2)))
        ORDER BY c."isFiscalAccount" DESC, c.bank, c.number`,
      [office.business?.id ?? null, office.id, [...fiscal]],
    );
    const inventories = await this.saleInventories(
      office.id as number,
      manager,
    );

    return {
      office: { id: office.id as number, name: office.name },
      saved: !!settings,
      enabled: settings?.enabled ?? false,
      percentage: settings?.percentage ?? 0,
      startDate: settings?.startDate ?? calendarDayIn(await this.timeZone()),
      cards: cards.map((card) => ({
        id: Number(card.id),
        number: card.number,
        holder: card.holder,
        bank: card.bank,
        isFiscalAccount: !!card.isFiscalAccount,
        isActive: !!card.isActive,
        selected: fiscal.has(Number(card.id)),
      })),
      inventories: inventories.map((row) => ({
        ...row,
        participates: !excluded.has(row.inventoryId),
        replenishable: !nonReplenishable.has(row.inventoryId),
      })),
    };
  }

  /** Inventarios de venta de la tienda, por nombre de producto. */
  async saleInventories(
    officeId: number,
    manager: EntityManager,
  ): Promise<
    Omit<DeclarationInventoryOption, 'participates' | 'replenishable'>[]
  > {
    const rows: Row[] = await manager.query(
      `SELECT i.id AS "inventoryId", p.id AS "productId", p.name AS product,
              p.code, i.location, i."currentStock"
         FROM in_inventories i
         JOIN in_products p ON p.id = i."productId" AND p."deletedAt" IS NULL
        WHERE i."deletedAt" IS NULL
          AND i."officeId" = $1
          AND i."isSaleInventory"
        ORDER BY p.name, i.location NULLS FIRST, i.id`,
      [officeId],
    );
    return rows.map((row) => ({
      inventoryId: Number(row.inventoryId),
      productId: Number(row.productId),
      product: row.product,
      code: row.code ?? null,
      location: row.location ?? null,
      currentStock: Number(row.currentStock),
    }));
  }

  async save(
    cu: JWTPayload,
    input: SaveDeclarationSettingsInput,
  ): Promise<DeclarationSettingsView> {
    return this.settingsRepository.manager.transaction(async (manager) => {
      const office = await this.resolveOffice(cu, input.officeId, manager);
      const view = await this.get(cu, office.id as number, manager);

      const unique = (ids?: number[]) => [...new Set(ids ?? [])];
      const fiscalCardIds = unique(input.fiscalCardIds);
      const cardIds = new Set(view.cards.map((card) => card.id));
      if (fiscalCardIds.some((id) => !cardIds.has(id))) {
        throw new BadRequestError(
          'Hay tarjetas fiscales que esta tienda no puede usar',
        );
      }
      const inventoryIds = new Set(
        view.inventories.map((inventory) => inventory.inventoryId),
      );
      const excludedInventoryIds = unique(input.excludedInventoryIds);
      const nonReplenishableInventoryIds = unique(
        input.nonReplenishableInventoryIds,
      );
      if (
        [...excludedInventoryIds, ...nonReplenishableInventoryIds].some(
          (id) => !inventoryIds.has(id),
        )
      ) {
        throw new BadRequestError(
          'Hay inventarios que no son de venta de esta tienda',
        );
      }
      if (input.enabled && fiscalCardIds.length === 0) {
        throw new BadRequestError('Elige al menos una tarjeta fiscal');
      }

      const repository = manager.getRepository(DeclarationSettings);
      const settings =
        (await this.settingsOf(office.id as number, manager)) ??
        repository.create({
          office,
          business: office.business,
          createdBy: { id: cu.sub } as User,
        });
      Object.assign(settings, {
        enabled: input.enabled,
        percentage: input.percentage,
        startDate: input.startDate,
        fiscalCardIds,
        excludedInventoryIds,
        // Un inventario que no participa tampoco se repone: no hace falta marcarlo.
        nonReplenishableInventoryIds: nonReplenishableInventoryIds.filter(
          (id) => !excludedInventoryIds.includes(id),
        ),
        updatedBy: { id: cu.sub } as User,
      });
      await repository.save(settings);
      return this.get(cu, office.id as number, manager);
    });
  }

  /** Tiendas con la declaración activa. */
  async enabledOffices(
    manager: EntityManager = this.settingsRepository.manager,
  ): Promise<DeclarationSettings[]> {
    return manager.getRepository(DeclarationSettings).find({
      where: { enabled: true },
      relations: { office: true },
    });
  }
}
