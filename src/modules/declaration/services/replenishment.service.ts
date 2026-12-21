/* eslint-disable @typescript-eslint/no-unsafe-assignment -- filas de consultas SQL */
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
import { NotFoundError } from '../../../core/errors/appErrors/NotFoundError.error';
import { addDays, endOfDayInstant } from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { ScopedAccessService } from '../../scoped-access/services/scoped-access.service';
import { User } from '../../users/entities/user.entity';
import { Inventory } from '../../inventory/inventory/entities/inventory.entity';
import { InventoryMovementService } from '../../inventory/inventory-movement/services/inventory-movement.service';
import { CreateReplenishmentInput } from '../dto/declaration.input';
import { Replenishment } from '../entities/replenishment.entity';
import { REPLENISHMENT_REASON } from '../enums/declaration.enums';
import { DeclarationSettingsService } from './declaration-settings.service';

type Row = Record<string, any>;

const REPLENISHMENT_SCOPES = [
  ScopedAccessEnum.BUSINESS,
  ScopedAccessEnum.OFFICE,
];

export type ReplenishmentWarehouse = {
  inventoryId: number;
  location: string | null;
  currentStock: number;
};

export type ReplenishmentLine = {
  inventoryId: number;
  productId: number;
  product: string;
  code: string | null;
  location: string | null;
  replenishable: boolean;
  saleStock: number;
  soldQuantity: number;
  declaredQuantity: number;
  /** Vendido y no declarado. */
  undeclaredQuantity: number;
  replenishedQuantity: number;
  /** Lo que falta por entrar al almacén. */
  pendingQuantity: number;
  warehouseStock: number;
  /** Existencia que debe tener el almacén al reponer lo pendiente. */
  targetWarehouseStock: number;
  warehouses: ReplenishmentWarehouse[];
};

export type ReplenishmentStatus = {
  office: { id: number; name: string };
  startDate: string;
  declarationsCount: number;
  lastDeclarationDate: string | null;
  lines: ReplenishmentLine[];
};

/**
 * Reposición: al declarar solo una parte de las ventas, lo vendido y no
 * declarado tiene que volver a entrar al almacén para que los inventarios
 * cuadren con la declaración. Se cuenta desde la fecha de inicio de la
 * configuración, sobre las declaraciones guardadas. Los inventarios que no
 * participan quedan fuera; los que no se pueden reponer se declaran
 * completos y no tienen nada pendiente.
 */
@Injectable()
export class ReplenishmentService extends BaseService<Replenishment> {
  constructor(
    @InjectRepository(Replenishment)
    private replenishmentRepository: Repository<Replenishment>,
    private settingsService: DeclarationSettingsService,
    private movementService: InventoryMovementService,
    protected scopedAccessService: ScopedAccessService,
  ) {
    super(replenishmentRepository);
  }

  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return (
      scopes ??
      this.scopedAccessService.scopesOrDefault(cu, REPLENISHMENT_SCOPES)
    );
  }

  async status(
    cu: JWTPayload,
    officeId: number | undefined,
    manager: EntityManager = this.replenishmentRepository.manager,
  ): Promise<ReplenishmentStatus> {
    const office = await this.settingsService.resolveOffice(
      cu,
      officeId,
      manager,
    );
    const id = office.id as number;
    const settings = await this.settingsService.settingsOf(id, manager);
    if (!settings) {
      throw new BadRequestError(
        'Esta tienda no tiene configurada la declaración',
      );
    }
    const timeZone = await this.settingsService.timeZone();
    // Desde que empezó el día de inicio en el calendario del negocio.
    const since = endOfDayInstant(timeZone, addDays(settings.startDate, -1));

    const rows = (sql: string, params: unknown[]): Promise<Row[]> =>
      manager.query(sql, params);
    const [inventories, declared, replenished, warehouses, [summary]] =
      await Promise.all([
        this.settingsService.saleInventories(id, manager),
        rows(
          `SELECT x."inventoryId", sum(x."soldQuantity") AS sold,
                  sum(x."declaredQuantity") AS declared
             FROM dc_declarations d,
                  jsonb_to_recordset(d.inventories)
                    AS x("inventoryId" int, "soldQuantity" numeric, "declaredQuantity" numeric)
            WHERE d."deletedAt" IS NULL
              AND d."officeId" = $1
              AND d."declarationDate" >= $2::date
            GROUP BY 1`,
          [id, settings.startDate],
        ),
        rows(
          `SELECT r."inventoryId", sum(r.quantity) AS quantity
             FROM dc_replenishments r
            WHERE r."deletedAt" IS NULL
              AND r."officeId" = $1
              AND r."createdAt" >= $2
            GROUP BY 1`,
          [id, since],
        ),
        rows(
          `SELECT i.id AS "inventoryId", i."productId", i.location,
                  i."currentStock"
             FROM in_inventories i
            WHERE i."deletedAt" IS NULL
              AND i."officeId" = $1
              AND NOT i."isSaleInventory"
            ORDER BY i.location NULLS FIRST, i.id`,
          [id],
        ),
        rows(
          `SELECT count(*) AS count, max(d."declarationDate")::text AS last
             FROM dc_declarations d
            WHERE d."deletedAt" IS NULL
              AND d."officeId" = $1
              AND d."declarationDate" >= $2::date`,
          [id, settings.startDate],
        ),
      ]);

    const byInventory = <T>(rows: Row[], pick: (row: Row) => T) =>
      new Map(rows.map((row) => [Number(row.inventoryId), pick(row)]));
    const declaredBy = byInventory(declared, (row) => ({
      sold: Number(row.sold),
      declared: Number(row.declared),
    }));
    const replenishedBy = byInventory(replenished, (row) =>
      Number(row.quantity),
    );
    const excluded = new Set(settings.excludedInventoryIds);
    const nonReplenishable = new Set(settings.nonReplenishableInventoryIds);

    const lines = inventories
      .filter((inventory) => !excluded.has(inventory.inventoryId))
      .map((inventory): ReplenishmentLine => {
        const counts = declaredBy.get(inventory.inventoryId);
        const sold = counts?.sold ?? 0;
        const declaredQuantity = counts?.declared ?? 0;
        const replenishable = !nonReplenishable.has(inventory.inventoryId);
        const undeclared = Math.max(0, sold - declaredQuantity);
        const replenishedQuantity =
          replenishedBy.get(inventory.inventoryId) ?? 0;
        const pending = replenishable
          ? Math.max(0, undeclared - replenishedQuantity)
          : 0;
        const ownWarehouses = warehouses
          .filter((row) => Number(row.productId) === inventory.productId)
          .map((row) => ({
            inventoryId: Number(row.inventoryId),
            location: row.location ?? null,
            currentStock: Number(row.currentStock),
          }));
        const warehouseStock = ownWarehouses.reduce(
          (sum, row) => sum + row.currentStock,
          0,
        );
        return {
          inventoryId: inventory.inventoryId,
          productId: inventory.productId,
          product: inventory.product,
          code: inventory.code,
          location: inventory.location,
          replenishable,
          saleStock: inventory.currentStock,
          soldQuantity: sold,
          declaredQuantity,
          undeclaredQuantity: undeclared,
          replenishedQuantity,
          pendingQuantity: pending,
          warehouseStock,
          targetWarehouseStock: warehouseStock + pending,
          warehouses: ownWarehouses,
        };
      })
      .sort(
        (a, b) =>
          b.pendingQuantity - a.pendingQuantity ||
          a.product.localeCompare(b.product, 'es'),
      );

    return {
      office: { id, name: office.name },
      startDate: settings.startDate,
      declarationsCount: Number(summary?.count ?? 0),
      lastDeclarationDate: summary?.last ?? null,
      lines,
    };
  }

  /**
   * Registra la entrada al almacén de unidades pendientes de reponer: un
   * movimiento de entrada (`REPLENISHMENT`) y la reposición que lo descuenta
   * de lo pendiente.
   */
  async create(
    input: CreateReplenishmentInput,
    cu: JWTPayload,
  ): Promise<Replenishment> {
    return this.replenishmentRepository.manager.transaction(async (manager) => {
      const inventories = manager.getRepository(Inventory);
      const [inventory, warehouse] = await Promise.all(
        [input.inventoryId, input.warehouseInventoryId].map((id) =>
          inventories.findOne({
            where: { id },
            relations: { product: true, office: true, business: true },
          }),
        ),
      );
      if (!inventory?.isSaleInventory || !inventory.office) {
        throw new NotFoundError('Inventario de venta no encontrado');
      }
      if (
        !warehouse ||
        warehouse.isSaleInventory ||
        warehouse.office?.id !== inventory.office.id ||
        warehouse.product?.id !== inventory.product?.id
      ) {
        throw new BadRequestError(
          'Elige un almacén del mismo producto en la misma tienda',
        );
      }

      const status = await this.status(
        cu,
        inventory.office.id as number,
        manager,
      );
      const line = status.lines.find((row) => row.inventoryId === inventory.id);
      if (!line) {
        throw new BadRequestError(
          'Ese inventario no participa en la declaración',
        );
      }
      if (input.quantity > line.pendingQuantity) {
        throw new BadRequestError(
          line.pendingQuantity === 0
            ? 'No queda nada pendiente de reponer de ese producto'
            : `Solo ${line.pendingQuantity === 1 ? 'queda 1 unidad pendiente' : `quedan ${line.pendingQuantity} unidades pendientes`} de reponer`,
        );
      }

      const movement = await this.movementService.create(
        {
          inventoryId: warehouse.id as number,
          type: 'IN',
          quantity: input.quantity,
          reason: REPLENISHMENT_REASON,
          referenceId: input.notes?.trim() || 'Reposición por declaración',
        },
        cu,
        undefined,
        manager,
      );

      const created = await super.baseCreate({
        data: {
          inventory,
          warehouseInventory: warehouse,
          movement,
          quantity: input.quantity,
          notes: input.notes?.trim() || null,
          business: inventory.business,
          office: inventory.office,
          createdBy: { id: cu.sub } as User,
          updatedBy: { id: cu.sub } as User,
        } as Replenishment,
        cu,
        scopes: this.scopesFor(cu),
        manager,
        isSecurityBaseEntity: false,
      });
      return manager.getRepository(Replenishment).findOneOrFail({
        where: { id: created.id },
        relations: {
          inventory: { product: true },
          warehouseInventory: true,
          movement: true,
          office: true,
          createdBy: true,
        },
      });
    });
  }

  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    return super.baseFind({
      options,
      relationsToLoad: [
        'inventory',
        'inventory.product',
        'warehouseInventory',
        'office',
        'createdBy',
      ],
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
    });
  }
}
