import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { EntityManager, IsNull, Not, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { CreateInventoryInput } from '../dto/create-inventory.input';
import { UpdateInventoryInput } from '../dto/update-inventory.input';
import { BaseService } from '../../../../core/services/base.service';
import { Inventory } from '../entities/inventory.entity';
import {
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { ProductService } from '../../product/services/product.service';
import { InventoryMovementService } from '../../inventory-movement/services/inventory-movement.service';
import { ConflictError } from '../../../../core/errors/appErrors/ConflictError.error';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { NotFoundError } from '../../../../core/errors/appErrors/NotFoundError.error';
import { Office } from '../../../company/office/entities/co_office.entity';
import { Department } from '../../../company/department/entities/co_department.entity';
import { Team } from '../../../company/team/entities/co_team.entity';

/**
 * Inventarios: uno por producto, oficina y ubicación. Las existencias solo
 * cambian con movimientos (`InventoryMovementService`), que llaman a `adjust`.
 */
@Injectable()
export class InventoryService extends BaseService<Inventory> {
  constructor(
    @InjectRepository(Inventory)
    private inventoryRepository: Repository<Inventory>,
    @Inject(forwardRef(() => ProductService))
    private productService: ProductService,
    @Inject(forwardRef(() => InventoryMovementService))
    private movementService: InventoryMovementService,
    protected scopedAccessService: ScopedAccessService,
  ) {
    super(inventoryRepository);
  }

  /**
   * Abre el inventario de un producto en una oficina. Las existencias
   * iniciales entran como un movimiento `INITIAL_INVENTORY`, en la misma
   * transacción.
   */
  async create(
    createInventoryInput: CreateInventoryInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory> {
    // Sin transacción recibida, abre una y se vuelve a llamar dentro.
    if (!manager) {
      return this.inventoryRepository.manager.transaction((txManager) =>
        this.create(createInventoryInput, cu, scopes, txManager),
      );
    }

    const { productId, currentStock, ...rest } = createInventoryInput;
    const location = rest.location?.trim() || undefined;

    const product = await this.productService.findOne(
      productId,
      cu,
      scopes,
      manager,
    );

    // El producto es de toda la empresa; el inventario, de una oficina de
    // ella. Quien tiene oficina en la sesión crea en la suya (igual que hará
    // `forBaseCreate`), salvo con alcance sin OFFICE: los envíos a otra
    // oficina. Los demás, en la indicada.
    if (cu?.businessId && product.business?.id !== cu.businessId) {
      throw new ConflictError('El producto no pertenece a tu empresa');
    }
    const inOwnOffice =
      !!cu?.officeId && (!scopes || scopes.includes(ScopedAccessEnum.OFFICE));
    const officeId = inOwnOffice ? cu?.officeId : rest.officeId || cu?.officeId;
    if (!officeId) {
      throw new BadRequestError('Indica la oficina donde está el inventario');
    }
    const office = await manager.getRepository(Office).findOne({
      where: { id: officeId },
      relations: { business: true },
    });
    if (!office || office.business?.id !== product.business?.id) {
      throw new BadRequestError('La oficina no es de la empresa del producto');
    }
    const optional = <T>(id?: number) => (id ? ({ id } as T) : undefined);

    const inventory: Inventory = {
      minStock: rest.minStock,
      location,
      isSaleInventory: !!rest.isSaleInventory,
      product,
      business: product.business,
      office: { id: office.id } as Office,
      department: optional<Department>(rest.departmentId || cu?.departmentId),
      team: optional<Team>(rest.teamId || cu?.teamId),
      // Nace a cero: el stock inicial lo suma el movimiento de abajo.
      currentStock: 0,
    };

    await this.assertNotDuplicated(
      productId,
      office.id as number,
      location,
      undefined,
      manager,
    );
    if (inventory.isSaleInventory) {
      await this.assertSingleSaleInventory(
        productId,
        office.id as number,
        undefined,
        manager,
      );
    }

    const invCreated = await super.baseCreate({
      data: inventory,
      cu,
      scopes,
      manager,
    });

    if (currentStock > 0) {
      await this.movementService.create(
        {
          inventoryId: invCreated.id as number,
          type: 'IN',
          quantity: currentStock,
          reason: 'INITIAL_INVENTORY',
        },
        cu,
        scopes,
        manager,
      );
      invCreated.currentStock = currentStock;
    }

    return invCreated;
  }

  /**
   * Un producto tiene un solo inventario por ubicación dentro de cada
   * oficina; si no, las existencias se reparten sin que nadie sepa dónde.
   */
  private async assertNotDuplicated(
    productId: number,
    officeId: number,
    location: string | undefined,
    exceptId: number | undefined,
    manager: EntityManager,
  ): Promise<void> {
    const sameOffice = await manager.getRepository(Inventory).find({
      where: { product: { id: productId }, office: { id: officeId } },
    });
    const normalize = (value?: string) => (value ?? '').trim().toLowerCase();
    const duplicated = sameOffice.find(
      (other) =>
        other.id !== exceptId &&
        normalize(other.location) === normalize(location),
    );
    if (duplicated) {
      throw new ConflictError(
        location
          ? `Este producto ya tiene un inventario en «${location}» de esa oficina: indica otra ubicación (almacén, estante...)`
          : 'Este producto ya tiene un inventario sin ubicación en esa oficina: indica una ubicación distinta',
      );
    }
  }

  /**
   * A product has at most one sale inventory per office: sales take stock
   * only from it. The partial unique index in the database backs this up.
   */
  private async assertSingleSaleInventory(
    productId: number,
    officeId: number,
    exceptId: number | undefined,
    manager: EntityManager,
  ): Promise<void> {
    const current = await manager.getRepository(Inventory).findOne({
      where: {
        product: { id: productId },
        office: { id: officeId },
        isSaleInventory: true,
        ...(exceptId && { id: Not(exceptId) }),
      },
    });
    if (current) {
      const where = current.location ? ` («${current.location}»)` : '';
      throw new ConflictError(
        `Este producto ya tiene un inventario de venta${where} en esa oficina: desmárcalo antes de marcar otro`,
      );
    }
  }

  /**
   * Active sale inventories of a product, oldest first: the only ones a sale
   * takes stock from. With `officeId`, only that office's one.
   */
  async findSaleInventories(
    productId: number,
    officeId?: number,
    manager?: EntityManager,
  ): Promise<Inventory[]> {
    const repository =
      manager?.getRepository(Inventory) ?? this.inventoryRepository;
    return repository.find({
      where: {
        product: { id: productId },
        isSaleInventory: true,
        ...(officeId && { office: { id: officeId } }),
      },
      relations: { product: true, office: true },
      order: { createdAt: 'ASC' },
    });
  }

  /** Listado con el producto (categoría y unidad) y su lugar en la empresa. */
  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    return await super.baseFind({
      options,
      relationsToLoad: [
        'product',
        'product.category',
        'product.unitOfMeasure',
        'business',
        'office',
        'department',
        'team',
      ],
      cu,
      scopes,
      manager,
    });
  }

  /** Un inventario con producto, lugar y auditoría, dentro del alcance. */
  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory> {
    return super.baseFindOne({
      id,
      relationsToLoad: {
        product: { category: true, unitOfMeasure: true },
        business: true,
        office: true,
        department: true,
        team: true,
        createdBy: true,
        updatedBy: true,
        deletedBy: true,
      },
      cu,
      scopes,
      manager,
    });
  }

  /**
   * Inventarios activos de un producto, del más antiguo al más nuevo; con
   * `officeId`, solo los de esa oficina. El alcance se comprueba sobre el
   * producto, no sobre cada inventario.
   */
  async findByProduct(
    productId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
    officeId?: number,
  ): Promise<Inventory[]> {
    await this.productService.findOne(productId, cu, scopes, manager);
    const repository =
      manager?.getRepository(Inventory) ?? this.inventoryRepository;
    return repository.find({
      where: {
        product: { id: productId },
        ...(officeId && { office: { id: officeId } }),
      },
      relations: { product: true, office: true },
      order: { createdAt: 'ASC' },
    });
  }

  /**
   * Suma (o resta) existencias. El stock se suma en la propia sentencia:
   * leerlo y escribirlo por separado pierde unidades cuando dos ventas tocan
   * el mismo producto.
   */
  async adjust(
    id: number,
    adjustment: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory> {
    const inventory = await super.baseFindOne({
      id,
      relationsToLoad: { product: true },
      cu,
      scopes,
      manager,
    });

    const repository =
      manager?.getRepository(Inventory) ?? this.inventoryRepository;
    const result = await repository
      .createQueryBuilder()
      .update(Inventory)
      .set({ currentStock: () => '"currentStock" + :adjustment' })
      .where('id = :id AND "currentStock" + :adjustment >= 0', {
        id,
        adjustment,
      })
      .execute();

    if (!result.affected) {
      const where = inventory.location ? ` en «${inventory.location}»` : '';
      throw new ConflictError(
        `No hay existencias suficientes de "${inventory.product?.name}"${where}: hay ${inventory.currentStock} y se quieren sacar ${-adjustment}`,
      );
    }

    return { ...inventory, currentStock: inventory.currentStock + adjustment };
  }

  /**
   * Cambia el mínimo y la ubicación; las existencias no se editan aquí. La
   * ubicación nueva no puede repetirse en la oficina.
   * It also marks or unmarks the sale inventory (one per product and office).
   */
  async update(
    id: number,
    updateInventoryInput: UpdateInventoryInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory> {
    const inventory = await super.baseFindOne({
      id,
      relationsToLoad: { product: true, office: true },
      cu,
      scopes,
      manager,
    });

    // `null` vacía un dato; si no llega, se queda como estaba
    const data: Partial<Inventory> = {};
    if (updateInventoryInput.minStock !== undefined) {
      data.minStock = updateInventoryInput.minStock as number;
    }
    if (updateInventoryInput.location !== undefined) {
      const location = updateInventoryInput.location?.trim() || undefined;
      if (inventory.office?.id) {
        await this.assertNotDuplicated(
          inventory.product.id as number,
          inventory.office.id,
          location,
          id,
          manager ?? this.inventoryRepository.manager,
        );
      }
      data.location = (location ?? null) as string;
    }
    if (
      updateInventoryInput.isSaleInventory !== undefined &&
      updateInventoryInput.isSaleInventory !== inventory.isSaleInventory
    ) {
      if (updateInventoryInput.isSaleInventory && inventory.office?.id) {
        await this.assertSingleSaleInventory(
          inventory.product.id as number,
          inventory.office.id,
          id,
          manager ?? this.inventoryRepository.manager,
        );
      }
      data.isSaleInventory = updateInventoryInput.isSaleInventory;
    }

    return super.baseUpdate({
      id,
      data,
      cu,
      scopes,
      manager,
    });
  }

  /**
   * Elimina inventarios vacíos. Sus movimientos se conservan: son el
   * historial de lo que entró y salió, y las ventas apuntan a ellos.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory[]> {
    const inventories = await super.baseFindByIds({
      ids,
      relationsToLoad: { product: true },
      cu,
      scopes,
      manager,
    });
    if (inventories.length === 0) {
      throw new NotFoundError('No se encontraron los inventarios');
    }

    const withStock = inventories.find((inventory) => inventory.currentStock);
    if (withStock) {
      const where = withStock.location ? ` en «${withStock.location}»` : '';
      throw new ConflictError(
        `No se puede eliminar: quedan ${withStock.currentStock} unidades de "${withStock.product?.name}"${where}. Registra antes su salida.`,
      );
    }

    return super.baseDeleteMany({
      ids: inventories.map((i) => i.id) as Array<number>,
      cu,
      scopes,
      manager,
      softRemove: true,
    });
  }

  /**
   * Restaura solo los eliminados de la lista y devuelve cuántos. Exige que su
   * producto no esté eliminado y que no haya otro activo en esa ubicación.
   * A restored sale inventory needs the office to have no other active one.
   */
  async restore(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const inventories = await super.baseFindByIds({
      ids,
      relationsToLoad: { product: true, office: true },
      cu,
      scopes,
      manager,
      withDeleted: true,
    });

    const deletedInventories = inventories.filter((i) => i.deletedAt);
    if (deletedInventories.length === 0) return 0;

    const orphan = deletedInventories.find((i) => i.product?.deletedAt);
    if (orphan) {
      throw new ConflictError(
        `El producto "${orphan.product.name}" está eliminado: restáuralo primero`,
      );
    }
    const repository =
      manager?.getRepository(Inventory) ?? this.inventoryRepository;
    for (const inventory of deletedInventories) {
      if (!inventory.office?.id) continue;
      const active = await repository.find({
        where: {
          product: { id: inventory.product.id },
          office: { id: inventory.office.id },
          deletedAt: IsNull(),
        },
      });
      const normalize = (value?: string) => (value ?? '').trim().toLowerCase();
      if (
        active.some(
          (other) =>
            normalize(other.location) === normalize(inventory.location),
        )
      ) {
        throw new ConflictError(
          `Ya hay otro inventario de "${inventory.product.name}" en esa ubicación`,
        );
      }
      if (
        inventory.isSaleInventory &&
        active.some((other) => other.isSaleInventory)
      ) {
        throw new ConflictError(
          `"${inventory.product.name}" ya tiene otro inventario de venta en esa oficina: desmárcalo antes de restaurar este`,
        );
      }
    }

    return super.baseRestoreDeletedMany({
      ids: deletedInventories.map((i) => i.id) as Array<number>,
      cu,
      scopes,
      manager,
    });
  }
}
