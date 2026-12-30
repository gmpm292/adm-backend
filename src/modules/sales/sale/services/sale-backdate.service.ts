import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ConfigService } from '../../../../common/config/config.service';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ForbiddenResourceError } from '../../../../core/errors/appErrors/ForbiddenResourceError';
import {
  calendarDayIn,
  isCalendarDate,
  noonIn,
  resolveTimeZone,
} from '../../../../core/utils/business-day';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { Office } from '../../../company/office/entities/co_office.entity';
import { Declaration } from '../../../declaration/entities/declaration.entity';
import { DeclarationSettings } from '../../../declaration/entities/declaration-settings.entity';
import { assertUnlocked } from '../../../declaration/services/declaration-settings.service';
import { PayrollPeriod } from '../../../payroll/payroll-period/entities/payroll-period.entity';
import { DayReport } from '../../day-report/entities/day-report.entity';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../../day-report/enums/day-report.enums';
import { canManageSales } from '../helpers/sale-scopes';
import { errorText } from '../helpers/sale-payments.helper';

/**
 * Si se puede registrar una venta atrasada en una tienda y un día, y qué hay
 * que rehacer después: la declaración y el cierre guardados de ese día no se
 * actualizan solos.
 */
export type SaleBackdateStatus = {
  date: string;
  officeId: number | null;
  allowed: boolean;
  reason: string | null;
  payrollPeriodId: number | null;
  payrollPeriodName: string | null;
  lockedUntil: string | null;
  declarationId: number | null;
  closingReportId: number | null;
};

type BackdateInspection = Pick<
  SaleBackdateStatus,
  | 'reason'
  | 'payrollPeriodId'
  | 'payrollPeriodName'
  | 'lockedUntil'
  | 'declarationId'
  | 'closingReportId'
>;

/**
 * Reglas de las ventas con fecha anterior: el período de nómina que cubre el
 * día tiene que existir y estar abierto, y las declaraciones de la tienda no
 * pueden estar bloqueadas para ese día. Lo usa el cobro (`SaleService`) y la
 * consulta que avisa en la pantalla de venta antes de cobrar.
 */
@Injectable()
export class SaleBackdateService {
  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(Office)
    private readonly officeRepository: Repository<Office>,
  ) {}

  /** Zona horaria del negocio (`BUSINESS_TIME_ZONE`). */
  async timeZone(): Promise<string> {
    return resolveTimeZone(
      await this.configService.getAsync<string>('BUSINESS_TIME_ZONE'),
    );
  }

  /** Error si el día no admite ventas atrasadas en esa empresa y tienda. */
  async assertBackdateAllowed(
    day: string,
    businessId: number | undefined,
    officeId: number | null,
    manager: EntityManager,
  ): Promise<void> {
    const { reason } = await this.inspect(day, businessId, officeId, manager);
    if (reason) throw new BadRequestError(reason);
  }

  /** Estado para la pantalla de venta: no lanza, el motivo va en `reason`. */
  async status(
    officeId: number,
    date: string,
    cu: JWTPayload,
    manager: EntityManager = this.officeRepository.manager,
  ): Promise<SaleBackdateStatus> {
    if (!canManageSales(cu)) {
      throw new ForbiddenResourceError(
        'Solo los roles SUPER, PRINCIPAL y ADMIN pueden registrar ventas con fecha anterior',
      );
    }

    const status: SaleBackdateStatus = {
      date,
      officeId,
      allowed: false,
      reason: null,
      payrollPeriodId: null,
      payrollPeriodName: null,
      lockedUntil: null,
      declarationId: null,
      closingReportId: null,
    };

    if (!isCalendarDate(date)) {
      return { ...status, reason: 'La fecha de la venta debe ser YYYY-MM-DD' };
    }
    const timeZone = await this.timeZone();
    const today = calendarDayIn(timeZone);
    if (date >= today) {
      return {
        ...status,
        reason: `La fecha de la venta debe ser anterior a hoy (${today})`,
      };
    }

    const office = await manager.getRepository(Office).findOne({
      where: { id: officeId },
      relations: { business: true },
    });
    if (!office) {
      return { ...status, reason: 'La tienda indicada no existe' };
    }

    const inspection = await this.inspect(
      date,
      office.business?.id,
      officeId,
      manager,
    );
    return { ...status, ...inspection, allowed: inspection.reason === null };
  }

  private async inspect(
    day: string,
    businessId: number | undefined,
    officeId: number | null,
    manager: EntityManager,
  ): Promise<BackdateInspection> {
    const inspection: BackdateInspection = {
      reason: null,
      payrollPeriodId: null,
      payrollPeriodName: null,
      lockedUntil: null,
      declarationId: null,
      closingReportId: null,
    };

    if (businessId) {
      // Las comisiones de la venta se imputan al período que cubre su fecha.
      const period = await manager
        .getRepository(PayrollPeriod)
        .createQueryBuilder('period')
        .where('period."businessId" = :businessId', { businessId })
        .andWhere('period."startDate" <= :at AND period."endDate" >= :at', {
          at: noonIn(await this.timeZone(), day),
        })
        .getOne();

      if (!period) {
        inspection.reason = `No hay un período de nómina que cubra el ${day}. Crea el período antes de registrar ventas en esa fecha`;
        return inspection;
      }
      inspection.payrollPeriodId = period.id as number;
      inspection.payrollPeriodName = period.name;
      if (period.isClosed) {
        inspection.reason = `El período de nómina ${period.name} está cerrado: no se pueden registrar ventas en esa fecha`;
        return inspection;
      }
    }

    if (officeId) {
      const [settings, declaration, closing] = await Promise.all([
        manager.getRepository(DeclarationSettings).findOne({
          where: { office: { id: officeId } },
        }),
        manager.getRepository(Declaration).findOne({
          where: { office: { id: officeId }, declarationDate: day },
        }),
        manager.getRepository(DayReport).findOne({
          where: {
            office: { id: officeId },
            reportDate: day,
            moment: DayReportMoment.CLOSING,
            inventoryKind: DayReportInventoryKind.SALE,
          },
        }),
      ]);

      inspection.lockedUntil = settings?.lockedUntil ?? null;
      inspection.declarationId = (declaration?.id as number) ?? null;
      inspection.closingReportId = (closing?.id as number) ?? null;

      try {
        assertUnlocked(settings, day, 'registrar ventas con fecha anterior');
      } catch (error) {
        inspection.reason = errorText(error);
      }
    }

    return inspection;
  }
}
