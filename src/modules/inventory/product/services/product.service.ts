import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { v4 as uuidv4 } from 'uuid';

import { CreateProductInput } from '../dto/create-product.input';
import { CreateProductVariantsInput } from '../dto/create-product-variants.input';
import { UpdateProductInput } from '../dto/update-product.input';
import { BaseService } from '../../../../core/services/base.service';
import { Product } from '../entities/product.entity';
import {
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { ConflictError } from '../../../../core/errors/appErrors/ConflictError.error';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { InventoryService } from '../../inventory/services/inventory.service';
import { CategoryService } from '../../category/services/category.service';
import { CurrencyService } from '../../../payroll/currency/services/currency.service';
import { ProductPaymentOptions } from '../types/product-payment-options.type';
import { InventoryMovementService } from '../../inventory-movement/services/inventory-movement.service';
import { ReserveReleaseReason } from '../enums/reserve-release-reason';
import { ConditionalOperator } from '../../../../core/graphql/remote-operations/enums/conditional-operation.enum';
import { InventoryMovement } from '../../inventory-movement/entities/inventory-movement.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { UnitOfMeasureService } from '../../unit-of-measure/services/unit-of-measure.service';
import { MaterialCostService } from '../../../payroll/material-cost/services/material-cost.service';
import { MaterialCost } from '../../../payroll/material-cost/entities/material-cost.entity';
import { CATALOG_SCOPES } from '../../catalog-scopes';

/** First key of the advisory lock taken while generating a product code. */
const PRODUCT_CODE_LOCK = 41_001;

/**
 * Productos: catálogo de toda la empresa (sin oficina, `CATALOG_SCOPES`),
 * precios por moneda y reservas de existencias para las ventas (reservar,
 * confirmar y devolver). Las existencias son de cada oficina: sus inventarios.
 */
@Injectable()
export class ProductService extends BaseService<Product> {
  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private inventoryService: InventoryService,
    private inventoryMovementService: InventoryMovementService,
    @Inject(forwardRef(() => CategoryService))
    private categoryService: CategoryService,
    private unitOfMeasureService: UnitOfMeasureService,
    private materialCostService: MaterialCostService,

    protected scopedAccessService: ScopedAccessService,
    protected currencyService: CurrencyService,
  ) {
    super(productRepository);
  }

  /** Alcance recibido o, si no llega, el de empresa (salvo que esté configurado otro). */
  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return (
      scopes ?? this.scopedAccessService.scopesOrDefault(cu, CATALOG_SCOPES)
    );
  }

  /**
   * Crea el producto en una categoría y hereda de ella la empresa (es de toda
   * la empresa, sin oficina). El nombre no se repite en la categoría (contando
   * los eliminados).
   */
  async create(
    createProductInput: CreateProductInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Product> {
    scopes = this.scopesFor(cu, scopes);
    // The generated code needs a transaction (see `nextCode`).
    if (!manager) {
      return this.productRepository.manager.transaction((txManager) =>
        this.create(createProductInput, cu, scopes, txManager),
      );
    }
    // El lugar sale de la categoría: los ids del formulario se ignoran
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      categoryId,
      unitOfMeasureId,
      materialCostId,
      businessId,
      officeId,
      departmentId,
      teamId,
      code: requestedCode,
      barcode: requestedBarcode,
      ...rest
    } = createProductInput;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    rest.name = rest.name.trim();
    this.assertValidRules(rest);

    const category = await this.categoryService.findOne(
      categoryId,
      cu,
      scopes,
      manager,
    );
    await this.assertUniqueName(rest.name, categoryId, undefined, manager);

    const productBusinessId = category.business?.id;
    let code = this.normalizeCode(requestedCode);
    if (code) {
      await this.assertUniqueCode(code, productBusinessId, undefined, manager);
    } else {
      code = await this.nextCode(productBusinessId, manager);
    }
    const barcode = this.normalizeBarcode(requestedBarcode);
    if (barcode) {
      await this.assertUniqueBarcode(
        barcode,
        productBusinessId,
        undefined,
        manager,
      );
    }

    const unitOfMeasure = await this.unitOfMeasureService.findOne(
      unitOfMeasureId,
      cu,
      scopes,
      manager,
    );

    let materialCost: MaterialCost | undefined = undefined;
    if (materialCostId) {
      materialCost = await this.materialCostService.findOne(
        materialCostId,
        cu,
        scopes,
        manager,
      );
    }

    const product: Product = {
      ...rest,
      code,
      barcode,
      category,
      unitOfMeasure,
      materialCost,
      business: category.business,
    } as Product;

    return super.baseCreate({
      data: product,
      uniqueFields: [],
      cu,
      scopes,
      manager,
    });
  }

  /**
   * Un producto por cada valor de una característica: «Anillo · Talla 1»,
   * «Anillo · Talla 2»... con los mismos datos y la característica puesta en
   * cada uno. Abre su inventario vacío en `officeIds`. Todos o ninguno.
   */
  async createVariants(
    input: CreateProductVariantsInput,
    cu?: JWTPayload,
    manager?: EntityManager,
  ): Promise<Product[]> {
    if (!manager) {
      return this.productRepository.manager.transaction((txManager) =>
        this.createVariants(input, cu, txManager),
      );
    }

    const variantName = input.variantName.trim();
    const values = input.values.map((value) => value.trim());
    if (!variantName) {
      throw new BadRequestError(
        'Indica qué cambia entre ellos: talla, color...',
      );
    }
    if (values.some((value) => !value)) {
      throw new BadRequestError('Hay un valor vacío');
    }
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value.toLowerCase())) {
        throw new BadRequestError(`El valor «${value}» está repetido`);
      }
      seen.add(value.toLowerCase());
    }

    const baseName = input.product.name.trim();
    // La característica que varía sustituye a la que ya tuviera ese nombre
    const attributes = Object.fromEntries(
      Object.entries(input.product.attributes ?? {}).filter(
        ([key]) => key.trim().toLowerCase() !== variantName.toLowerCase(),
      ),
    );

    const products: Product[] = [];
    for (const value of values) {
      const name = `${baseName} · ${variantName} ${value}`;
      if (name.length > 100) {
        throw new BadRequestError(
          `«${name}» pasa de 100 caracteres: acorta el nombre o el valor`,
        );
      }
      // Each variant gets its own generated code and no barcode: the base
      // product's ones would be repeated.
      const product = await this.create(
        {
          ...input.product,
          code: undefined,
          barcode: undefined,
          name,
          attributes: { ...attributes, [variantName]: value },
        },
        cu,
        undefined,
        manager,
      );
      for (const officeId of new Set(input.officeIds ?? [])) {
        await this.inventoryService.create(
          { productId: product.id as number, officeId, currentStock: 0 },
          cu,
          undefined,
          manager,
        );
      }
      products.push(product);
    }
    return products;
  }

  /** Listado con categoría, inventarios, unidad, material y lugar. */
  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    scopes = this.scopesFor(cu, scopes);
    return await super.baseFind({
      options,
      relationsToLoad: [
        'category',
        'inventories',
        'unitOfMeasure',
        'materialCost',
        'materialCost.currency',
        'business',
        'office',
      ],
      cu,
      scopes,
      manager,
    });
  }

  /** Un producto con todas sus relaciones, dentro del alcance del usuario. */
  async findOne(
    id: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Product> {
    scopes = this.scopesFor(cu, scopes);
    return super.baseFindOne({
      id,
      relationsToLoad: {
        category: true,
        inventories: { office: true },
        unitOfMeasure: true,
        materialCost: { currency: true, unitOfMeasure: true },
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

  /** Productos activos de una categoría; el alcance se mira en ella. */
  async findByCategory(
    categoryId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Product[]> {
    scopes = this.scopesFor(cu, scopes);
    await this.categoryService.findOne(categoryId, cu, scopes, manager);
    const repository =
      manager?.getRepository(Product) ?? this.productRepository;
    return repository.find({
      where: { category: { id: categoryId } },
      relations: ['category', 'inventories', 'unitOfMeasure', 'materialCost'],
    });
  }

  /**
   * Cambia los campos que llegan. La categoría nueva debe ser de la empresa
   * del producto. Los ids de empresa,
   * oficina, departamento y equipo del formulario se ignoran.
   */
  async update(
    id: number,
    updateProductInput: UpdateProductInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Product> {
    scopes = this.scopesFor(cu, scopes);
    const product = await super.baseFindOne({
      id,
      relationsToLoad: { category: true, business: true },
      cu,
      scopes,
      manager,
    });

    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      id: _id,
      categoryId,
      unitOfMeasureId,
      materialCostId,
      businessId,
      officeId,
      departmentId,
      teamId,
      ...changes
    } = updateProductInput;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    if (changes.name !== undefined) changes.name = changes.name.trim();

    // Lo que llega sustituye a lo guardado; lo que no llega se queda
    const data: Partial<Product> = { ...changes } as Partial<Product>;
    this.assertValidRules({ ...product, ...data });

    const productBusinessId = product.business?.id;
    if (changes.code !== undefined) {
      const code = this.normalizeCode(changes.code);
      if (!code) {
        throw new BadRequestError(
          'El código del producto no puede quedar vacío',
        );
      }
      await this.assertUniqueCode(code, productBusinessId, id, manager);
      data.code = code;
    }
    if (changes.barcode !== undefined) {
      data.barcode = this.normalizeBarcode(changes.barcode);
      if (data.barcode) {
        await this.assertUniqueBarcode(
          data.barcode,
          productBusinessId,
          id,
          manager,
        );
      }
    }

    if (categoryId) {
      const category = await this.categoryService.findOne(
        categoryId,
        cu,
        scopes,
        manager,
      );
      if (category.business?.id !== product.business?.id) {
        throw new BadRequestError(
          'La categoría nueva tiene que ser de la empresa del producto',
        );
      }
      data.category = category;
    }
    await this.assertUniqueName(
      data.name ?? product.name,
      categoryId ?? (product.category?.id as number),
      id,
      manager,
    );

    if (unitOfMeasureId) {
      data.unitOfMeasure = await this.unitOfMeasureService.findOne(
        unitOfMeasureId,
        cu,
        scopes,
        manager,
      );
    }

    // `null` quita el material; si no llega, se queda el que tenía
    if (materialCostId === null) {
      data.materialCost = null as unknown as MaterialCost;
    } else if (materialCostId !== undefined) {
      data.materialCost = await this.materialCostService.findOne(
        materialCostId,
        cu,
        scopes,
        manager,
      );
    }

    return super.baseUpdate({
      id,
      data,
      cu,
      scopes,
      manager,
    });
  }

  /** Reglas que el formulario ya comprueba, repetidas aquí por si acaso */
  private assertValidRules(
    product: Pick<Partial<Product>, 'saleRules' | 'pricingConfig'>,
  ): void {
    const min = product.saleRules?.minQuantity;
    const max = product.saleRules?.maxQuantity;
    if (min && max && min > max) {
      throw new BadRequestError(
        'La cantidad mínima de venta no puede ser mayor que la máxima',
      );
    }
    const fixed = product.pricingConfig?.fixedPrices ?? [];
    if (new Set(fixed.map((p) => p.currency)).size !== fixed.length) {
      throw new BadRequestError('Hay dos precios fijos en la misma moneda');
    }
  }

  /** Code as stored: trimmed and upper-cased; empty means "generate one". */
  private normalizeCode(code?: string | null): string {
    return (code ?? '').trim().toUpperCase();
  }

  /** Barcode as stored: trimmed; empty means none. */
  private normalizeBarcode(barcode?: string | null): string | null {
    const value = (barcode ?? '').trim();
    return value || null;
  }

  /** Same business filter as the unique indexes (NULL business included). */
  private sameBusiness(
    query: ReturnType<Repository<Product>['createQueryBuilder']>,
    businessId: number | undefined,
  ) {
    return businessId
      ? query.andWhere('product."businessId" = :businessId', { businessId })
      : query.andWhere('product."businessId" IS NULL');
  }

  /**
   * Next free generated code of the business: P00001, P00002... Takes a
   * transaction-wide lock so two products created at once never get the
   * same one.
   */
  private async nextCode(
    businessId: number | undefined,
    manager: EntityManager,
  ): Promise<string> {
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [
      PRODUCT_CODE_LOCK,
      businessId ?? 0,
    ]);
    const query = manager
      .getRepository(Product)
      .createQueryBuilder('product')
      .withDeleted()
      .select(`COALESCE(max(substring(product.code from 2)::int), 0)`, 'last')
      .where(`product.code ~ '^P[0-9]{1,9}$'`);
    const row = await this.sameBusiness(query, businessId).getRawOne<{
      last: number | string;
    }>();
    const next = Number(row?.last ?? 0) + 1;
    return `P${String(next).padStart(5, '0')}`;
  }

  /** Codes are unique within the business, deleted products included. */
  private async assertUniqueCode(
    code: string,
    businessId: number | undefined,
    exceptId: number | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    const repository =
      manager?.getRepository(Product) ?? this.productRepository;
    const query = repository
      .createQueryBuilder('product')
      .withDeleted()
      .where('product.code = :code', { code });
    if (exceptId) query.andWhere('product.id != :exceptId', { exceptId });
    const duplicated = await this.sameBusiness(query, businessId).getOne();
    if (duplicated) {
      throw new ConflictError(
        duplicated.deletedAt
          ? `El código ${code} es del producto eliminado "${duplicated.name}"`
          : `El código ${code} ya es de "${duplicated.name}"`,
      );
    }
  }

  /** A barcode belongs to one active product of the business. */
  private async assertUniqueBarcode(
    barcode: string,
    businessId: number | undefined,
    exceptId: number | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    const repository =
      manager?.getRepository(Product) ?? this.productRepository;
    const query = repository
      .createQueryBuilder('product')
      .where('product.barcode = :barcode', { barcode });
    if (exceptId) query.andWhere('product.id != :exceptId', { exceptId });
    const duplicated = await this.sameBusiness(query, businessId).getOne();
    if (duplicated) {
      throw new ConflictError(
        `El código de barras ${barcode} ya es de "${duplicated.name}"`,
      );
    }
  }

  /** Dos productos con el mismo nombre en una categoría son el mismo */
  private async assertUniqueName(
    name: string,
    categoryId: number,
    exceptId: number | undefined,
    manager?: EntityManager,
  ): Promise<void> {
    const repository =
      manager?.getRepository(Product) ?? this.productRepository;
    const duplicated = await repository
      .createQueryBuilder('product')
      .where('LOWER(TRIM(product.name)) = LOWER(:name)', { name: name.trim() })
      .andWhere('"product"."categoryId" = :categoryId', { categoryId })
      .andWhere(exceptId ? 'product.id != :exceptId' : '1=1', { exceptId })
      .withDeleted()
      .getOne();
    if (duplicated) {
      throw new ConflictError(
        duplicated.deletedAt
          ? `Ya hay un producto eliminado llamado "${duplicated.name}" en esta categoría: restáuralo desde el listado`
          : `Ya hay un producto llamado "${duplicated.name}" en esta categoría`,
      );
    }
  }

  /**
   * Elimina productos sin existencias junto con sus inventarios (vacíos).
   * Las ventas y movimientos que los nombran se conservan.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Product[]> {
    scopes = this.scopesFor(cu, scopes);
    if (!manager) {
      return this.productRepository.manager.transaction((txManager) =>
        this.remove(ids, cu, scopes, txManager),
      );
    }

    const products = await super.baseFindByIds({
      ids,
      relationsToLoad: { inventories: true },
      cu,
      scopes,
      manager,
    });

    for (const product of products) {
      const stock = (product.inventories ?? []).reduce(
        (sum, inventory) => sum + inventory.currentStock,
        0,
      );
      if (stock > 0) {
        throw new ConflictError(
          `No se puede eliminar "${product.name}": aún tiene ${stock} unidades en inventario. Registra antes su salida.`,
        );
      }
      if (product.inventories?.length) {
        await this.inventoryService.remove(
          product.inventories.map((i) => i.id) as number[],
          cu,
          scopes,
          manager,
        );
      }
    }

    return super.baseDeleteMany({
      ids: products.map((p) => p.id) as Array<number>,
      cu,
      scopes,
      manager,
      softRemove: true,
    });
  }

  /** Restaura los productos y los inventarios que se eliminaron con ellos */
  async restore(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<number> {
    scopes = this.scopesFor(cu, scopes);
    if (ids.length === 0) return 0;
    if (!manager) {
      return this.productRepository.manager.transaction((txManager) =>
        this.restore(ids, cu, scopes, txManager),
      );
    }

    const products = await super.baseFindByIds({
      ids,
      relationsToLoad: { inventories: true, category: true, business: true },
      cu,
      scopes,
      manager,
      withDeleted: true,
    });

    const deletedProducts = products.filter((p) => p.deletedAt);
    if (deletedProducts.length === 0) return 0;

    for (const product of deletedProducts) {
      if (product.category?.deletedAt) {
        throw new ConflictError(
          `La categoría de "${product.name}" está eliminada: restáurala primero`,
        );
      }
      await this.assertUniqueName(
        product.name,
        product.category?.id as number,
        product.id,
        manager,
      );
      if (product.barcode) {
        await this.assertUniqueBarcode(
          product.barcode,
          product.business?.id,
          product.id,
          manager,
        );
      }
    }

    const restored = await super.baseRestoreDeletedMany({
      ids: deletedProducts.map((p) => p.id) as Array<number>,
      cu,
      scopes,
      manager,
    });

    // Los inventarios se borraron con el producto, en el mismo instante: se
    // restauran los eliminados hasta 5 s antes o después que él.
    for (const product of deletedProducts) {
      const inventoryIds = (product.inventories ?? [])
        .filter(
          (i) =>
            i.deletedAt &&
            Math.abs(
              new Date(i.deletedAt).getTime() -
                new Date(product.deletedAt as Date).getTime(),
            ) < 5000,
        )
        .map((i) => i.id as number);
      if (inventoryIds.length) {
        await this.inventoryService.restore(inventoryIds, cu, scopes, manager);
      }
    }

    return restored;
  }

  /**
   * Precio de una cantidad del producto en cada moneda aceptada (o solo en
   * `currency`). A diferencia de `buildPaymentOptions`, valida la cantidad
   * mínima y máxima de venta y que la moneda se acepte.
   */
  async calculatePaymentOptions(
    productId: number,
    quantity: number = 1,
    currency?: string,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ProductPaymentOptions> {
    const product = await super.baseFindOne({
      id: productId,
      cu,
      scopes,
      manager,
    });

    // Validar cantidad
    if (
      product.saleRules?.minQuantity &&
      quantity < product.saleRules.minQuantity
    ) {
      throw new BadRequestError(
        `La cantidad mínima de "${product.name}" es ${product.saleRules.minQuantity}`,
      );
    }

    if (
      product.saleRules?.maxQuantity &&
      quantity > product.saleRules.maxQuantity
    ) {
      throw new BadRequestError(
        `La cantidad máxima de "${product.name}" es ${product.saleRules.maxQuantity}`,
      );
    }

    // Validar moneda si fue introducida.
    if (currency && !this.acceptedCurrenciesOf(product).includes(currency)) {
      throw new BadRequestError(
        `La moneda ${currency} no se permite para este producto`,
      );
    }

    return this.buildPaymentOptions(product, quantity, currency);
  }

  /** Monedas en las que se puede cobrar el producto; su moneda base siempre. */
  private acceptedCurrenciesOf(product: Product): string[] {
    const accepted = product.pricingConfig?.acceptedCurrencies ?? [];
    return accepted.includes(product.baseCurrency)
      ? accepted
      : [product.baseCurrency, ...accepted];
  }

  /**
   * Precio del producto en cada moneda aceptada, sin validar las reglas de
   * cantidad (el catálogo de venta lo usa para mostrar precios unitarios).
   * Una moneda sin tasa de cambio configurada se omite, salvo que sea la
   * única pedida.
   */
  async buildPaymentOptions(
    product: Product,
    quantity: number = 1,
    currency?: string,
  ): Promise<ProductPaymentOptions> {
    const basePrice = Number(product.basePrice);
    const decimalPlaces = product.pricingConfig?.decimalPlaces ?? 2;
    const round = (value: number) => parseFloat(value.toFixed(decimalPlaces));
    const currencies = currency
      ? [currency]
      : this.acceptedCurrenciesOf(product);

    const bulkDiscount = (product.saleRules?.bulkDiscounts ?? [])
      .filter((d) => quantity >= d.minQty)
      .sort((a, b) => b.minQty - a.minQty)[0];

    const paymentOptions: ProductPaymentOptions['paymentOptions'] = [];
    for (const code of currencies) {
      const fixedPrice = product.pricingConfig?.fixedPrices?.find(
        (p) => p.currency === code,
      );

      // Prioridad: precio fijo en esa moneda, precio base si es la moneda
      // base, o precio base convertido con la tasa y el margen de cambio.
      let unitPrice: number;
      let exchangeRate: number | undefined;
      if (fixedPrice) {
        unitPrice = Number(fixedPrice.amount);
      } else if (code === product.baseCurrency) {
        unitPrice = basePrice;
      } else {
        try {
          exchangeRate = await this.currencyService.getExchangeRate(
            product.baseCurrency,
            code,
          );
        } catch {
          if (currency) {
            throw new BadRequestError(
              `No hay tasa de cambio configurada entre ${product.baseCurrency} y ${code}`,
            );
          }
          continue;
        }
        const marginMultiplier =
          1 + (product.pricingConfig?.exchangeRateMargin || 0) / 100;
        unitPrice = basePrice * exchangeRate * marginMultiplier;
      }

      // El descuento por volumen (el del mayor escalón alcanzado) solo se
      // aplica en las monedas que indica.
      if (bulkDiscount?.applicableCurrencies?.includes(code)) {
        unitPrice *= 1 - bulkDiscount.discount / 100;
      }

      unitPrice = round(unitPrice);
      paymentOptions.push({
        currency: code,
        unitPrice,
        total: round(unitPrice * quantity),
        isFixedPrice: !!fixedPrice,
        ...(exchangeRate !== undefined && { exchangeRate }),
      });
    }

    return {
      basePrice,
      baseCurrency: product.baseCurrency,
      paymentOptions,
      quantity,
      minQuantity: product.saleRules?.minQuantity,
      maxQuantity: product.saleRules?.maxQuantity,
    };
  }

  /**
   * Reserva existencias para una venta: crea salidas marcadas como reserva.
   * Stock comes only from the product's sale inventories (the one of office
   * `officeId`, the sale's store, when given; oldest first otherwise).
   * Devuelve el `reservationId` que agrupa esas salidas. Lanza si el producto
   * no tiene inventario de venta o si no hay stock suficiente.
   */
  public async validateAndReserveStock(
    productId: number,
    quantity: number,
    reason: ReserveReleaseReason,
    referenceId: string, // ID de la transacción que causa la reserva
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
    reservationId = uuidv4(), // Si existe es un ajuste a una reserva anterior, sino generar un UUID único para esta reserva
    officeId?: number,
  ): Promise<string> {
    // El inventario se lleva en unidades enteras.
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BadRequestError(
        'La cantidad debe ser un número entero mayor que cero',
      );
    }

    // Checks the product exists and is within the user's scope.
    const product = await this.findOne(productId, cu, scopes, manager);
    const inventory = await this.inventoryService.findSaleInventories(
      productId,
      officeId,
      manager,
    );
    if (inventory.length === 0) {
      throw new BadRequestError(
        `"${product.name}" no tiene inventario de venta${officeId ? ' en esta tienda' : ''}: marca uno en Inventarios para poder venderlo`,
      );
    }

    const availableStock = inventory.reduce(
      (sum, inv) => sum + inv.currentStock,
      0,
    );

    if (availableStock < quantity) {
      const name = product.name;
      throw new BadRequestError(
        `Stock insuficiente de "${name}": disponible ${availableStock}, solicitado ${quantity}`,
      );
    }

    // Reservar stock usando FIFO
    let remainingQuantity = quantity;
    const sortedInventory = [...inventory].sort(
      (a, b) =>
        new Date(a.createdAt as Date).getTime() -
        new Date(b.createdAt as Date).getTime(),
    );

    for (const inventoryItem of sortedInventory) {
      if (remainingQuantity <= 0) break;
      const quantityToDeduct = Math.min(
        remainingQuantity,
        inventoryItem.currentStock,
      );

      if (quantityToDeduct > 0) {
        // Crear movimiento de salida
        await this.inventoryMovementService.create(
          {
            inventoryId: inventoryItem.id as number,
            type: 'OUT',
            quantity: quantityToDeduct,
            reason,
            isReservation: true,
            reservationId,
            referenceId,
          },
          cu,
          scopes,
          manager,
        );

        remainingQuantity -= quantityToDeduct;
      }
    }

    if (remainingQuantity > 0) {
      throw new BadRequestError(
        `No se pudo reservar todo el stock del producto #${productId}`,
      );
    }

    return reservationId;
  }

  /**
   * Devuelve al inventario unidades de una reserva (cancelación o devolución)
   * con entradas bajo el mismo `reservationId`. No deja devolver más de lo
   * que salió.
   */
  public async releaseStock(
    productId: number,
    quantity: number,
    reason: ReserveReleaseReason,
    reservationId: string, // ID de la reserva original
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<void> {
    const movements = (
      await this.inventoryMovementService.find(
        {
          // Sin límite de página: hacen falta todos los de la reserva
          take: undefined,
          filters: [
            {
              property: 'reservationId',
              operator: ConditionalOperator.EQUAL,
              value: reservationId,
            },
          ],
        },
        cu,
        scopes,
        manager,
      )
    ).data as Array<InventoryMovement>;

    if (!movements || movements.length === 0) {
      // Ventas cargadas sin movimientos de inventario (datos importados): al
      // devolverlas la mercancía entra igualmente, al primer inventario.
      // The sale inventory is preferred over the oldest one.
      if (reason === ReserveReleaseReason.SALE_REFUND) {
        const inventory = await this.returnTarget(
          productId,
          cu,
          scopes,
          manager,
        );
        if (inventory) {
          await this.inventoryMovementService.create(
            {
              inventoryId: inventory.id as number,
              type: 'IN',
              quantity,
              reason,
              reservationId,
            },
            cu,
            scopes,
            manager,
          );
          return;
        }
      }
      throw new BadRequestError(
        `No se encontró la reserva de existencias ${reservationId}`,
      );
    }

    // Lo que sigue fuera de cada inventario: salidas menos lo ya devuelto.
    const outstanding = new Map<number, number>();
    for (const movement of movements) {
      const inventoryId = movement.inventory.id as number;
      const signed =
        movement.type === 'OUT' ? movement.quantity : -movement.quantity;
      outstanding.set(
        inventoryId,
        (outstanding.get(inventoryId) ?? 0) + signed,
      );
    }

    const totalOutstanding = [...outstanding.values()].reduce(
      (sum, value) => sum + Math.max(value, 0),
      0,
    );
    if (totalOutstanding < quantity) {
      throw new BadRequestError(
        `Se quieren devolver ${quantity} unidades pero solo salieron ${totalOutstanding}`,
      );
    }

    // El stock vuelve a los mismos inventarios de los que salió; si alguno se
    // eliminó después, al primer inventario activo del producto.
    const deleted = new Set(
      movements
        .filter((movement) => movement.inventory.deletedAt)
        .map((movement) => movement.inventory.id as number),
    );
    const fallback = deleted.size
      ? await this.returnTarget(productId, cu, scopes, manager)
      : undefined;

    let remainingQuantity = quantity;
    for (const [inventoryId, pending] of outstanding) {
      if (remainingQuantity <= 0) break;
      const quantityToReturn = Math.min(remainingQuantity, pending);
      if (quantityToReturn <= 0) continue;

      const target = deleted.has(inventoryId) ? fallback?.id : inventoryId;
      if (!target) {
        throw new BadRequestError(
          'El inventario del que salió este producto ya no existe: crea uno para recibir la devolución',
        );
      }

      await this.inventoryMovementService.create(
        {
          inventoryId: target,
          type: 'IN',
          quantity: quantityToReturn,
          reason,
          reservationId, // Mismo ID de reserva
          referenceId: movements[0].referenceId, // Misma referencia
        },
        cu,
        scopes,
        manager,
      );

      remainingQuantity -= quantityToReturn;
    }
  }

  /**
   * Inventory that receives returned stock when the original one is gone:
   * the oldest sale inventory, or else the oldest active inventory.
   */
  private async returnTarget(
    productId: number,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<Inventory | undefined> {
    const inventories = await this.inventoryService.findByProduct(
      productId,
      cu,
      scopes,
      manager,
    );
    return (
      inventories.find((inventory) => inventory.isSaleInventory) ??
      inventories[0]
    );
  }

  /**
   * Al cobrar la venta, sus salidas reservadas pasan a `SALE_CONFIRMED` con la
   * referencia de la venta. El stock ya salió al reservar. Con `effectiveDate`
   * (venta atrasada) la salida queda fechada en ese día, no en el del cobro.
   */
  public async confirmSale(
    reservationId: string,
    saleReferenceId: string,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
    effectiveDate?: Date,
  ): Promise<void> {
    // Buscar todas las reservas con este reservationId
    const reservations = (
      await this.inventoryMovementService.find(
        {
          // Sin límite de página: hacen falta todas las salidas de la reserva
          take: undefined,
          filters: [
            {
              property: 'reservationId',
              operator: ConditionalOperator.EQUAL,
              value: reservationId,
            },
            {
              property: 'isReservation',
              operator: ConditionalOperator.EQUAL,
              value: 'true',
            },
          ],
        },
        cu,
        scopes,
        manager,
      )
    ).data as Array<InventoryMovement>;

    if (!reservations || reservations.length === 0) {
      throw new BadRequestError(
        `No se encontró la reserva de existencias ${reservationId}`,
      );
    }

    // La reserva pasa a ser una salida por venta; la cantidad no cambia, así
    // que el stock no se toca.
    const repository =
      manager?.getRepository(InventoryMovement) ??
      this.inventoryMovementService.getRepository();
    await repository.update(
      reservations.map((movement) => movement.id as number),
      {
        isReservation: false,
        referenceId: saleReferenceId,
        reason: 'SALE_CONFIRMED',
        ...(effectiveDate && { createdAt: effectiveDate }),
        ...(cu && { updatedBy: { id: cu.sub } }),
      },
    );
  }
}
