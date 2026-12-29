import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { BaseService } from '../../../../core/services/base.service';
import { ScopedAccessEnum } from '../../../../core/enums/scoped-access.enum';
import { Role } from '../../../../core/enums/role.enum';
import {
  ListFilter,
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { ConditionalOperator } from '../../../../core/graphql/remote-operations/enums/conditional-operation.enum';
import { LogicalOperator } from '../../../../core/graphql/remote-operations/enums/logical-operator.enum';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ConflictError } from '../../../../core/errors/appErrors/ConflictError.error';
import { ForbiddenResourceError } from '../../../../core/errors/appErrors/ForbiddenResourceError';
import { NotFoundError } from '../../../../core/errors/appErrors/NotFoundError.error';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { ScopedAccessService } from '../../../scoped-access/services/scoped-access.service';
import { Business } from '../../../company/business/entities/co_business.entity';
import { Office } from '../../../company/office/entities/co_office.entity';
import { Department } from '../../../company/department/entities/co_department.entity';
import { Team } from '../../../company/team/entities/co_team.entity';
import { User } from '../../../users/entities/user.entity';
import { PaymentMethod } from '../../sale/enums/payment-method.enum';
import { TransferCard } from '../entities/transfer-card.entity';
import { CreateTransferCardInput } from '../dto/create-transfer-card.input';
import { UpdateTransferCardInput } from '../dto/update-transfer-card.input';

/**
 * Cards belong to a business; the global office/department/team scope would
 * hide business-wide cards from office users, so this service applies its own
 * hierarchy rule on top (see `appliesTo`).
 */
const CARD_SCOPES = [ScopedAccessEnum.BUSINESS];

const LEVELS = ['office', 'department', 'team'] as const;
type Level = (typeof LEVELS)[number];

/** A place in the company: the business and, optionally, the levels below. */
export type CardPlace = {
  businessId?: number;
  officeId?: number;
  departmentId?: number;
  teamId?: number;
};

const LEVEL_ID: Record<Level, keyof CardPlace> = {
  office: 'officeId',
  department: 'departmentId',
  team: 'teamId',
};

/** What a sale payment keeps of the card the money was transferred to. */
export type TransferCardSnapshot = {
  id: number;
  number: string;
  holder: string;
  bank: string;
  isFiscalAccount: boolean;
};

type PlaceRelations = {
  business: Business;
  office: Office | null;
  department: Department | null;
  team: Team | null;
};

type PlaceIds = {
  businessId?: number | null;
  officeId?: number | null;
  departmentId?: number | null;
  teamId?: number | null;
};

const hasRole = (cu: JWTPayload | undefined, ...roles: Role[]) =>
  !!cu?.role?.some((role) => roles.includes(role));

/**
 * Cards customers can transfer money to. A card applies to its place and
 * everything below it: with only a business, every office can see and use
 * it; with an office, only that office; and so on. SUPER, PRINCIPAL and
 * ADMIN manage them: an ADMIN only the ones of their own office.
 */
@Injectable()
export class TransferCardService extends BaseService<TransferCard> {
  constructor(
    @InjectRepository(TransferCard)
    private transferCardRepository: Repository<TransferCard>,
    protected scopedAccessService: ScopedAccessService,
  ) {
    super(transferCardRepository);
  }

  private scopesFor(cu?: JWTPayload, scopes?: ScopedAccessEnum[]) {
    return scopes ?? this.scopedAccessService.scopesOrDefault(cu, CARD_SCOPES);
  }

  async create(
    input: CreateTransferCardInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<TransferCard> {
    if (!manager) {
      return this.transferCardRepository.manager.transaction((txManager) =>
        this.create(input, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const number = this.normalizeNumber(input.number);
    const place = await this.resolvePlace(cu, input, undefined, manager);
    await this.checkUniqueNumber(
      number,
      place.business.id as number,
      undefined,
      true,
      manager,
    );

    const card = {
      number,
      holder: input.holder.trim(),
      bank: input.bank.trim(),
      isFiscalAccount: input.isFiscalAccount ?? false,
      isActive: input.isActive ?? true,
      ...place,
      ...(cu && {
        createdBy: { id: cu.sub } as User,
        updatedBy: { id: cu.sub } as User,
      }),
    } as TransferCard;

    // The place is already resolved: skip `forBaseCreate`.
    const created = await super.baseCreate({
      data: card,
      cu,
      scopes,
      manager,
      isSecurityBaseEntity: false,
    });
    return this.findOne(created.id as number, cu, scopes, manager);
  }

  /** Cards the user can see: those of their place and the levels above. */
  async find(
    options?: ListOptions,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<ListSummary> {
    return super.baseFind({
      options: {
        ...options,
        filters: [...(options?.filters ?? []), ...this.visibilityFilters(cu)],
      },
      relationsToLoad: ['business', 'office', 'department', 'team'],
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
    withDeleted = false,
  ): Promise<TransferCard> {
    const [card] = await super.baseFindByIds({
      ids: [id],
      relationsToLoad: {
        business: true,
        office: true,
        department: true,
        team: true,
        createdBy: true,
        updatedBy: true,
      },
      cu,
      scopes: this.scopesFor(cu, scopes),
      manager,
      withDeleted,
    });
    if (!card || !this.isVisibleTo(card, cu)) {
      throw new NotFoundError('No se encontró la tarjeta');
    }
    return card;
  }

  async update(
    id: number,
    input: UpdateTransferCardInput,
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<TransferCard> {
    if (!manager) {
      return this.transferCardRepository.manager.transaction((txManager) =>
        this.update(id, input, cu, scopes, txManager),
      );
    }
    scopes = this.scopesFor(cu, scopes);

    const card = await this.findOne(id, cu, scopes, manager);
    this.assertCanManage(card, cu);

    const place = await this.resolvePlace(cu, input, card, manager);
    const number =
      input.number !== undefined
        ? this.normalizeNumber(input.number)
        : card.number;
    if (number !== card.number || place.business.id !== card.business?.id) {
      await this.checkUniqueNumber(
        number,
        place.business.id as number,
        id,
        true,
        manager,
      );
    }

    await super.baseUpdate({
      id,
      data: {
        number,
        ...(input.holder !== undefined && { holder: input.holder.trim() }),
        ...(input.bank !== undefined && { bank: input.bank.trim() }),
        ...(input.isFiscalAccount !== undefined && {
          isFiscalAccount: input.isFiscalAccount,
        }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...place,
        ...(cu && { updatedBy: { id: cu.sub } as User }),
      } as TransferCard,
      cu,
      scopes,
      manager,
    });
    return this.findOne(id, cu, scopes, manager);
  }

  /**
   * Soft delete. Sales keep a copy of the card in each payment, so their
   * history does not change.
   */
  async remove(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<TransferCard[]> {
    scopes = this.scopesFor(cu, scopes);
    const cards = (
      await super.baseFindByIds({
        ids,
        relationsToLoad: { business: true, office: true },
        cu,
        scopes,
        manager,
      })
    ).filter((card) => this.isVisibleTo(card, cu));
    if (cards.length === 0) {
      throw new NotFoundError('No se encontraron las tarjetas');
    }
    cards.forEach((card) => this.assertCanManage(card, cu));

    return super.baseDeleteMany({
      ids: cards.map((card) => card.id) as number[],
      cu,
      scopes,
      manager,
      softRemove: true,
    });
  }

  /** Restores the deleted ones whose number is still free in the business. */
  async restore(
    ids: number[],
    cu?: JWTPayload,
    scopes?: ScopedAccessEnum[],
    manager?: EntityManager,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    scopes = this.scopesFor(cu, scopes);

    const deleted = (
      await super.baseFindByIds({
        ids,
        relationsToLoad: { business: true, office: true },
        cu,
        scopes,
        manager,
        withDeleted: true,
      })
    ).filter((card) => card.deletedAt && this.isVisibleTo(card, cu));
    if (deleted.length === 0) return 0;

    for (const card of deleted) {
      this.assertCanManage(card, cu);
      await this.checkUniqueNumber(
        card.number,
        card.business?.id as number,
        card.id,
        false,
        manager,
      );
    }

    return super.baseRestoreDeletedMany({
      ids: deleted.map((card) => card.id) as number[],
      cu,
      scopes,
      manager,
    });
  }

  /**
   * Active cards usable at a place (a sale's store and, if known, the
   * cashier's department and team), sorted by bank and holder.
   */
  async findUsable(
    place: CardPlace,
    manager?: EntityManager,
  ): Promise<TransferCard[]> {
    if (!place.businessId) return [];
    const query = (
      manager?.getRepository(TransferCard) ?? this.transferCardRepository
    )
      .createQueryBuilder('card')
      .where('card.isActive = true')
      .andWhere('card.businessId = :businessId', {
        businessId: place.businessId,
      });
    for (const level of LEVELS) {
      const levelId = place[LEVEL_ID[level]];
      if (!levelId) continue;
      query.andWhere(
        `(card.${level}Id IS NULL OR card.${level}Id = :${level}Id)`,
        { [`${level}Id`]: levelId },
      );
    }
    return query
      .orderBy('card.bank', 'ASC')
      .addOrderBy('card.holder', 'ASC')
      .getMany();
  }

  /**
   * Turns the payments of a sale into what is stored: a TRANSFER payment must
   * name an active card usable at `place`, and keeps a copy of it in
   * `paymentDetails.transferCard` so later edits to the card do not change
   * the sale. Other payments drop `transferCardId`. A TRANSFER payment keeps
   * its `reference` (nº de la transferencia) in `paymentDetails.reference`.
   *
   * `keptCards`: copies of cards the sale already had. When correcting a
   * payment they are accepted even if the card is no longer usable.
   */
  async attachToPayments<
    T extends {
      paymentMethod: PaymentMethod;
      transferCardId?: number;
      reference?: string | null;
    },
  >(
    payments: T[],
    place: CardPlace,
    manager?: EntityManager,
    keptCards: TransferCardSnapshot[] = [],
  ): Promise<
    Array<
      Omit<T, 'transferCardId' | 'reference'> & {
        paymentDetails?: {
          transferCard: TransferCardSnapshot;
          reference?: string;
        };
      }
    >
  > {
    const needsCard = payments.some(
      (payment) => payment.paymentMethod === PaymentMethod.TRANSFER,
    );
    const usable = needsCard ? await this.findUsable(place, manager) : [];

    return payments.map(({ transferCardId, reference, ...payment }) => {
      if (payment.paymentMethod !== PaymentMethod.TRANSFER) return payment;
      if (!transferCardId) {
        throw new BadRequestError(
          'Elige la tarjeta a la que se transfirió el pago',
        );
      }
      const card = usable.find((candidate) => candidate.id === transferCardId);
      const kept = keptCards.find(
        (candidate) => candidate.id === transferCardId,
      );
      if (!card && !kept) {
        throw new BadRequestError(
          'La tarjeta elegida no está activa o no se puede usar en esta tienda',
        );
      }
      const code = reference?.trim();
      return {
        ...payment,
        paymentDetails: {
          transferCard: card
            ? this.snapshot(card)
            : (kept as TransferCardSnapshot),
          ...(code && { reference: code }),
        },
      };
    });
  }

  snapshot(card: TransferCard): TransferCardSnapshot {
    return {
      id: card.id as number,
      number: card.number,
      holder: card.holder,
      bank: card.bank,
      isFiscalAccount: card.isFiscalAccount,
    };
  }

  /**
   * A card applies to a place when it is in the same business and every level
   * it sets matches the place. A level the place does not have is no
   * restriction: an office manager sees the cards of their departments.
   */
  private appliesTo(card: TransferCard, place: CardPlace): boolean {
    if (place.businessId && card.business?.id !== place.businessId) {
      return false;
    }
    return LEVELS.every((level) => {
      const cardLevelId = card[level]?.id;
      const placeLevelId = place[LEVEL_ID[level]];
      return !cardLevelId || !placeLevelId || cardLevelId === placeLevelId;
    });
  }

  private isVisibleTo(card: TransferCard, cu?: JWTPayload): boolean {
    if (!cu || hasRole(cu, Role.SUPER)) return true;
    return this.appliesTo(card, {
      businessId: cu.businessId,
      officeId: cu.officeId,
      departmentId: cu.departmentId,
      teamId: cu.teamId,
    });
  }

  /** List filters for `isVisibleTo`: each level is empty or the user's. */
  private visibilityFilters(cu?: JWTPayload): ListFilter[] {
    if (!cu || hasRole(cu, Role.SUPER)) return [];
    const place: CardPlace = {
      officeId: cu.officeId,
      departmentId: cu.departmentId,
      teamId: cu.teamId,
    };
    return LEVELS.filter((level) => place[LEVEL_ID[level]]).map(
      (level) =>
        ({
          filters: [
            {
              property: `${level}Id`,
              operator: ConditionalOperator.IS_NULL,
            },
            {
              property: `${level}Id`,
              operator: ConditionalOperator.EQUAL,
              value: String(place[LEVEL_ID[level]]),
              logicalOperator: LogicalOperator.OR,
            },
          ],
        }) as unknown as ListFilter,
    );
  }

  /**
   * SUPER manages every card, PRINCIPAL those of their business and ADMIN
   * those of their own office (business-wide cards are read-only to them).
   */
  private assertCanManage(card: TransferCard, cu?: JWTPayload): void {
    if (!cu || hasRole(cu, Role.SUPER)) return;
    const sameBusiness = card.business?.id === cu.businessId;
    const allowed = hasRole(cu, Role.PRINCIPAL)
      ? sameBusiness
      : sameBusiness && !!cu.officeId && card.office?.id === cu.officeId;
    if (!allowed) {
      throw new ForbiddenResourceError(
        'Solo puedes modificar las tarjetas de tu oficina',
      );
    }
  }

  /**
   * Business, office, department and team for a card, as relations. Values
   * left out keep `current` (or nothing on create); `null` removes a level.
   * Only SUPER chooses the business and only SUPER or PRINCIPAL the office;
   * an ADMIN's cards stay in their office. Each level must belong to the
   * one above.
   */
  private async resolvePlace(
    cu: JWTPayload | undefined,
    requested: PlaceIds,
    current: TransferCard | undefined,
    manager: EntityManager,
  ): Promise<PlaceRelations> {
    const pick = (
      value: number | null | undefined,
      currentLevel?: { id?: number } | null,
    ) => (value === undefined ? (currentLevel?.id ?? null) : value);

    let businessId = pick(requested.businessId, current?.business);
    let officeId = pick(requested.officeId, current?.office);
    const departmentId = pick(requested.departmentId, current?.department);
    const teamId = pick(requested.teamId, current?.team);

    if (cu && !hasRole(cu, Role.SUPER)) {
      if (
        requested.businessId !== undefined &&
        requested.businessId !== cu.businessId
      ) {
        throw new ForbiddenResourceError('Solo Super puede cambiar la empresa');
      }
      businessId = cu.businessId ?? null;

      if (!hasRole(cu, Role.PRINCIPAL)) {
        if (
          requested.officeId !== undefined &&
          requested.officeId !== cu.officeId
        ) {
          throw new ForbiddenResourceError(
            'Solo puedes gestionar tarjetas de tu oficina',
          );
        }
        officeId = cu.officeId ?? null;
      }
    }

    if (!businessId) throw new BadRequestError('Indica la empresa');
    if (departmentId && !officeId) {
      throw new BadRequestError(
        'Para elegir un departamento, elige su oficina',
      );
    }
    if (teamId && !departmentId) {
      throw new BadRequestError('Para elegir un equipo, elige su departamento');
    }

    const business = await manager
      .getRepository(Business)
      .findOne({ where: { id: businessId } });
    if (!business) throw new BadRequestError('La empresa no existe');

    if (officeId) {
      const office = await manager.getRepository(Office).findOne({
        where: { id: officeId },
        relations: { business: true },
      });
      if (!office || office.business?.id !== businessId) {
        throw new BadRequestError('La oficina no pertenece a la empresa');
      }
    }
    if (departmentId) {
      const department = await manager.getRepository(Department).findOne({
        where: { id: departmentId },
        relations: { office: true },
      });
      if (!department || department.office?.id !== officeId) {
        throw new BadRequestError('El departamento no pertenece a la oficina');
      }
    }
    if (teamId) {
      const team = await manager.getRepository(Team).findOne({
        where: { id: teamId },
        relations: { department: true },
      });
      if (!team || team.department?.id !== departmentId) {
        throw new BadRequestError('El equipo no pertenece al departamento');
      }
    }

    return {
      business: { id: businessId } as Business,
      office: officeId ? ({ id: officeId } as Office) : null,
      department: departmentId ? ({ id: departmentId } as Department) : null,
      team: teamId ? ({ id: teamId } as Team) : null,
    };
  }

  /** Digits only: spaces and dashes are removed. */
  private normalizeNumber(value: string): string {
    const number = value.replace(/[\s-]/g, '');
    if (!/^\d{12,19}$/.test(number)) {
      throw new BadRequestError(
        'El número de tarjeta debe tener entre 12 y 19 dígitos',
      );
    }
    return number;
  }

  /**
   * A number appears once per business. Deleted cards count too (restore
   * them instead), except when restoring.
   */
  private async checkUniqueNumber(
    number: string,
    businessId: number,
    exceptId: number | undefined,
    includeDeleted: boolean,
    manager?: EntityManager,
  ): Promise<void> {
    const query = (
      manager?.getRepository(TransferCard) ?? this.transferCardRepository
    )
      .createQueryBuilder('card')
      .where('card.number = :number', { number })
      .andWhere('card.businessId = :businessId', { businessId });
    if (exceptId) query.andWhere('card.id <> :exceptId', { exceptId });
    if (includeDeleted) query.withDeleted();
    const existing = await query.getOne();
    if (!existing) return;
    throw new ConflictError(
      existing.deletedAt
        ? 'Hay una tarjeta eliminada con ese número: restáurala'
        : 'Ya existe una tarjeta con ese número',
    );
  }
}
