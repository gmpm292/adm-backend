/* eslint-disable @typescript-eslint/no-unsafe-assignment -- filas de consultas SQL */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';
import { Role } from '../../../core/enums/role.enum';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';
import { ConflictError } from '../../../core/errors/appErrors/ConflictError.error';
import { NotFoundError } from '../../../core/errors/appErrors/NotFoundError.error';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Office } from '../../company/office/entities/co_office.entity';
import { DeclarationSettingsService } from '../../declaration/services/declaration-settings.service';
import { Worker } from '../../payroll/worker/entities/worker.entity';
import { User } from '../../users/entities/user.entity';
import {
  SaveTaxExemptionInput,
  SaveTaxExpenseInput,
  SaveTaxSalaryInput,
  SaveTaxTypeInput,
} from '../dto/tax.input';
import { TaxExemption } from '../entities/tax-exemption.entity';
import { TaxExpense } from '../entities/tax-expense.entity';
import { TaxSalary } from '../entities/tax-salary.entity';
import { TaxType } from '../entities/tax-type.entity';
import { TaxBase, TaxExpenseKind } from '../enums/tax.enums';
import { TaxRateVersion } from '../types/tax.types';

type Row = Record<string, any>;

export type TaxWorkerOption = { id: number; name: string; baseSalary: number };

export type TaxOfficeConfig = {
  office: { id: number; name: string };
  salaries: Array<{
    id: number;
    worker: { id: number; name: string };
    monthlyAmount: number;
    fromDate: string | null;
    toDate: string | null;
    notes: string | null;
  }>;
  expenses: TaxExpense[];
  exemptions: Array<{
    id: number;
    taxType: { id: number; name: string };
    fromDate: string;
    toDate: string | null;
    notes: string | null;
  }>;
  workers: TaxWorkerOption[];
};

/** Nombre de un trabajador en SQL (`w` trabajador, `u` su usuario). */
export const WORKER_NAME_SQL = `COALESCE(
  NULLIF(trim(u."fullName"), ''),
  NULLIF(trim(concat(u.name, ' ', u."lastName")), ''),
  NULLIF(trim(concat(w."tempFirstName", ' ', w."tempLastName")), ''),
  'Trabajador #' || w.id)`;

const overlaps = (
  a: { fromDate: string | null; toDate: string | null },
  b: { fromDate: string | null; toDate: string | null },
) =>
  (!a.fromDate || !b.toDate || a.fromDate <= b.toDate) &&
  (!b.fromDate || !a.toDate || b.fromDate <= a.toDate);

const cleanText = (value?: string | null) => value?.trim() || null;

/**
 * Configuración de los impuestos: los tipos (una tabla para todos) y, por
 * tienda, los salarios a declarar, los gastos fijos y las exenciones.
 */
@Injectable()
export class TaxConfigService {
  constructor(
    @InjectRepository(TaxType)
    private readonly typeRepository: Repository<TaxType>,
    private readonly declarationSettings: DeclarationSettingsService,
  ) {}

  private get manager(): EntityManager {
    return this.typeRepository.manager;
  }

  resolveOffice(
    cu: JWTPayload,
    officeId: number | undefined,
    manager: EntityManager = this.manager,
  ): Promise<Office> {
    return this.declarationSettings.resolveOffice(cu, officeId, manager);
  }

  // -------------------------------------------------------------------------
  // Tipos de impuesto
  // -------------------------------------------------------------------------

  types(manager: EntityManager = this.manager): Promise<TaxType[]> {
    return manager
      .getRepository(TaxType)
      .find({ order: { sortOrder: 'ASC', id: 'ASC' } });
  }

  private assertSuper(cu: JWTPayload) {
    if (!cu.role?.includes(Role.SUPER)) {
      throw new BadRequestError(
        'Solo SUPER cambia los tipos de impuesto: valen para todos los negocios',
      );
    }
  }

  /** Ordena y comprueba el historial de tipos. */
  private normalizeRates(
    base: TaxBase,
    rates: SaveTaxTypeInput['rates'],
  ): TaxRateVersion[] {
    if (!rates.length) {
      throw new BadRequestError('Añade al menos un tipo con su fecha');
    }
    const sorted = [...rates].sort((a, b) =>
      a.validFrom.localeCompare(b.validFrom),
    );
    sorted.forEach((version, index) => {
      if (index > 0 && version.validFrom === sorted[index - 1].validFrom) {
        throw new BadRequestError(
          `Hay dos tipos que empiezan el ${version.validFrom}`,
        );
      }
    });
    return sorted.map((version) => {
      const parts = (version.parts ?? [])
        .map((part) => ({ name: part.name.trim(), rate: part.rate }))
        .filter((part) => part.name);
      if (parts.length) {
        const sum = parts.reduce((total, part) => total + part.rate, 0);
        if (Math.abs(sum - version.rate) > 0.0001) {
          throw new BadRequestError(
            `Las partes del tipo desde el ${version.validFrom} suman ${sum} %, no ${version.rate} %`,
          );
        }
      }
      let brackets: TaxRateVersion['brackets'] = null;
      if (base === TaxBase.PERSONAL_INCOME) {
        const list = [...(version.brackets ?? [])].sort(
          (a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity),
        );
        if (!list.length) {
          throw new BadRequestError(
            `El tipo desde el ${version.validFrom} necesita su escala de tramos`,
          );
        }
        if (list.slice(0, -1).some((bracket) => bracket.upTo == null)) {
          throw new BadRequestError(
            'Solo el último tramo puede no tener límite',
          );
        }
        brackets = list.map((bracket) => ({
          upTo: bracket.upTo ?? null,
          rate: bracket.rate,
        }));
      }
      return {
        validFrom: version.validFrom,
        rate: version.rate,
        parts: parts.length ? parts : null,
        brackets,
        notes: cleanText(version.notes),
      };
    });
  }

  async saveType(cu: JWTPayload, input: SaveTaxTypeInput): Promise<TaxType> {
    this.assertSuper(cu);
    return this.manager.transaction(async (manager) => {
      const repository = manager.getRepository(TaxType);
      const name = input.name.trim();
      const duplicate = await repository.findOne({
        where: { name, ...(input.id ? { id: Not(input.id) } : {}) },
      });
      if (duplicate) {
        throw new ConflictError(`Ya hay un impuesto llamado «${name}»`);
      }
      const type = input.id
        ? await repository.findOne({ where: { id: input.id } })
        : repository.create();
      if (!type) throw new NotFoundError('Impuesto no encontrado');
      const last = input.id
        ? null
        : await repository
            .createQueryBuilder('t')
            .select('max(t."sortOrder")', 'max')
            .getRawOne<{ max: number | null }>();
      Object.assign(type, {
        name,
        description: cleanText(input.description),
        base: input.base,
        periodicity: input.periodicity,
        // Lo retenido a los trabajadores y el propio impuesto sobre
        // utilidades no son gastos de la empresa.
        deductible:
          input.base === TaxBase.SALES || input.base === TaxBase.SALARIES
            ? input.deductible
            : false,
        enabled: input.enabled,
        sortOrder:
          input.sortOrder ?? type.sortOrder ?? Number(last?.max ?? 0) + 1,
        rates: this.normalizeRates(input.base, input.rates),
      });
      return repository.save(type);
    });
  }

  /** Lo elimina con sus exenciones. Las liquidaciones guardadas no cambian. */
  async removeType(cu: JWTPayload, id: number): Promise<boolean> {
    this.assertSuper(cu);
    return this.manager.transaction(async (manager) => {
      const type = await manager.getRepository(TaxType).findOne({
        where: { id },
      });
      if (!type) throw new NotFoundError('Impuesto no encontrado');
      await manager.getRepository(TaxExemption).softDelete({ taxType: { id } });
      await manager.getRepository(TaxType).softDelete(id);
      return true;
    });
  }

  // -------------------------------------------------------------------------
  // Configuración de una tienda
  // -------------------------------------------------------------------------

  async workersOf(
    officeId: number,
    manager: EntityManager = this.manager,
  ): Promise<TaxWorkerOption[]> {
    const rows: Row[] = await manager.query(
      `SELECT w.id, ${WORKER_NAME_SQL} AS name, w."baseSalary"
         FROM py_workers w
         LEFT JOIN users u ON u.id = w."userId"
        WHERE w."deletedAt" IS NULL AND w."officeId" = $1
        ORDER BY 2`,
      [officeId],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      name: row.name,
      baseSalary: Number(row.baseSalary ?? 0),
    }));
  }

  async officeConfig(
    cu: JWTPayload,
    officeId: number | undefined,
  ): Promise<TaxOfficeConfig> {
    const office = await this.resolveOffice(cu, officeId);
    const id = office.id as number;
    const [salaries, expenses, exemptions, workers] = await Promise.all([
      this.salariesOf(id),
      this.manager.getRepository(TaxExpense).find({
        where: { office: { id } },
        order: { kind: 'ASC', fromDate: 'DESC', id: 'DESC' },
      }),
      this.manager.getRepository(TaxExemption).find({
        where: { office: { id } },
        relations: { taxType: true },
        order: { fromDate: 'DESC', id: 'DESC' },
      }),
      this.workersOf(id),
    ]);
    return {
      office: { id, name: office.name },
      salaries,
      expenses,
      exemptions: exemptions.map((exemption) => ({
        id: exemption.id as number,
        taxType: {
          id: exemption.taxType.id as number,
          name: exemption.taxType.name,
        },
        fromDate: exemption.fromDate,
        toDate: exemption.toDate,
        notes: exemption.notes ?? null,
      })),
      workers,
    };
  }

  /** Salarios de la tienda con el nombre del trabajador. */
  async salariesOf(
    officeId: number,
    manager: EntityManager = this.manager,
    salaryId?: number,
  ): Promise<TaxOfficeConfig['salaries']> {
    const rows: Row[] = await manager.query(
      `SELECT s.id, s."monthlyAmount", s."fromDate"::text AS "fromDate",
              s."toDate"::text AS "toDate", s.notes,
              w.id AS "workerId", ${WORKER_NAME_SQL} AS worker
         FROM tx_salaries s
         JOIN py_workers w ON w.id = s."workerId"
         LEFT JOIN users u ON u.id = w."userId"
        WHERE s."deletedAt" IS NULL AND s."officeId" = $1
          AND ($2::int IS NULL OR s.id = $2)
        ORDER BY worker, s."fromDate" NULLS FIRST, s.id`,
      [officeId, salaryId ?? null],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      worker: { id: Number(row.workerId), name: row.worker },
      monthlyAmount: Number(row.monthlyAmount),
      fromDate: row.fromDate ?? null,
      toDate: row.toDate ?? null,
      notes: row.notes ?? null,
    }));
  }

  /** La fila a editar, si es de una tienda que el usuario puede ver. */
  private async editable<T extends TaxSalary | TaxExpense | TaxExemption>(
    cu: JWTPayload,
    entity: new () => T,
    id: number,
    manager: EntityManager,
  ): Promise<{ row: T; office: Office }> {
    const row = await manager.getRepository(entity).findOne({
      where: { id } as never,
      relations: { office: true } as never,
    });
    if (!row?.office) throw new NotFoundError('No encontrado');
    const office = await this.resolveOffice(
      cu,
      row.office.id as number,
      manager,
    );
    return { row, office };
  }

  private assertDates(fromDate?: string | null, toDate?: string | null) {
    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestError('La fecha de fin es anterior a la de inicio');
    }
  }

  async saveSalary(cu: JWTPayload, input: SaveTaxSalaryInput) {
    this.assertDates(input.fromDate, input.toDate);
    return this.manager.transaction(async (manager) => {
      const repository = manager.getRepository(TaxSalary);
      const { row, office } = input.id
        ? await this.editable(cu, TaxSalary, input.id, manager)
        : {
            row: repository.create(),
            office: await this.resolveOffice(cu, input.officeId, manager),
          };
      const officeId = office.id as number;
      const worker = await manager.getRepository(Worker).findOne({
        where: { id: input.workerId, office: { id: officeId } },
      });
      if (!worker) {
        throw new BadRequestError('El trabajador no es de esta tienda');
      }
      const period = {
        fromDate: input.fromDate ?? null,
        toDate: input.toDate ?? null,
      };
      const others = await repository.find({
        where: {
          office: { id: officeId },
          worker: { id: input.workerId },
          ...(input.id ? { id: Not(input.id) } : {}),
        },
      });
      if (others.some((other) => overlaps(other, period))) {
        throw new ConflictError(
          'Este trabajador ya tiene un salario en esas fechas: edítalo o pon fechas que no se solapen',
        );
      }
      Object.assign(row, {
        ...period,
        worker,
        monthlyAmount: input.monthlyAmount,
        notes: cleanText(input.notes),
        office,
        business: office.business,
        ...(input.id ? {} : { createdBy: { id: cu.sub } as User }),
        updatedBy: { id: cu.sub } as User,
      });
      const saved = await repository.save(row);
      const [view] = await this.salariesOf(
        officeId,
        manager,
        saved.id as number,
      );
      return view;
    });
  }

  async saveExpense(cu: JWTPayload, input: SaveTaxExpenseInput) {
    const oneTime = input.kind === TaxExpenseKind.ONE_TIME;
    if (!oneTime) this.assertDates(input.fromDate, input.toDate);
    return this.manager.transaction(async (manager) => {
      const repository = manager.getRepository(TaxExpense);
      const { row, office } = input.id
        ? await this.editable(cu, TaxExpense, input.id, manager)
        : {
            row: repository.create(),
            office: await this.resolveOffice(cu, input.officeId, manager),
          };
      Object.assign(row, {
        concept: input.concept.trim(),
        amount: input.amount,
        kind: input.kind,
        fromDate: input.fromDate,
        toDate: oneTime ? null : (input.toDate ?? null),
        deductible: input.deductible,
        notes: cleanText(input.notes),
        office,
        business: office.business,
        ...(input.id ? {} : { createdBy: { id: cu.sub } as User }),
        updatedBy: { id: cu.sub } as User,
      });
      return repository.save(row);
    });
  }

  async saveExemption(cu: JWTPayload, input: SaveTaxExemptionInput) {
    this.assertDates(input.fromDate, input.toDate);
    return this.manager.transaction(async (manager) => {
      const repository = manager.getRepository(TaxExemption);
      const { row, office } = input.id
        ? await this.editable(cu, TaxExemption, input.id, manager)
        : {
            row: repository.create(),
            office: await this.resolveOffice(cu, input.officeId, manager),
          };
      const taxType = await manager.getRepository(TaxType).findOne({
        where: { id: input.taxTypeId },
      });
      if (!taxType) throw new NotFoundError('Impuesto no encontrado');
      if (taxType.base === TaxBase.PERSONAL_INCOME) {
        throw new BadRequestError(
          'Lo retenido a los trabajadores no se puede eximir: es su impuesto',
        );
      }
      Object.assign(row, {
        taxType,
        fromDate: input.fromDate,
        toDate: input.toDate ?? null,
        notes: cleanText(input.notes),
        office,
        business: office.business,
        ...(input.id ? {} : { createdBy: { id: cu.sub } as User }),
        updatedBy: { id: cu.sub } as User,
      });
      const saved = await repository.save(row);
      return {
        id: saved.id,
        taxType: { id: taxType.id, name: taxType.name },
        fromDate: saved.fromDate,
        toDate: saved.toDate,
        notes: saved.notes ?? null,
      };
    });
  }

  async remove(
    cu: JWTPayload,
    entity: typeof TaxSalary | typeof TaxExpense | typeof TaxExemption,
    id: number,
  ): Promise<boolean> {
    return this.manager.transaction(async (manager) => {
      await this.editable(cu, entity as new () => TaxSalary, id, manager);
      await manager.getRepository<TaxSalary>(entity).save({
        id,
        deletedBy: { id: cu.sub } as User,
      } as TaxSalary);
      await manager.getRepository(entity).softDelete(id);
      return true;
    });
  }
}
