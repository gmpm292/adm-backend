import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { calendarDayIn } from '../../../../core/utils/business-day';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { Declaration } from '../../../declaration/entities/declaration.entity';
import { DeclarationSettings } from '../../../declaration/entities/declaration-settings.entity';
import { DeclarationSettingsService } from '../../../declaration/services/declaration-settings.service';
import { DayReport } from '../../day-report/entities/day-report.entity';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../../day-report/enums/day-report.enums';
import { Sale } from '../../sale/entities/sale.entity';
import { SaleStatus } from '../../sale/enums/sale-status.enum';
import { SaleService } from '../../sale/services/sale.service';
import { CorrectSalePaymentsInput } from '../dto/correct-sale-payments.input';

export type SaleCorrectionStatus = {
  saleId: number;
  date: string;
  officeId: number | null;
  correctable: boolean;
  reason: string | null;
  lockedUntil: string | null;
  declarationId: number | null;
  closingReportId: number | null;
};

const CHARGED = [SaleStatus.CONFIRMED, SaleStatus.PARTIALLY_REFUNDED];

/**
 * Corrección del cobro de una venta ya cobrada. No se puede en un día con
 * las declaraciones bloqueadas; si ese día ya tiene guardada la declaración
 * o el cierre, el estado lo dice para rehacerlos.
 */
@Injectable()
export class SaleCorrectionService {
  constructor(
    @InjectRepository(Declaration)
    private readonly declarationRepository: Repository<Declaration>,
    private readonly saleService: SaleService,
    private readonly settingsService: DeclarationSettingsService,
  ) {}

  async status(
    saleId: number,
    cu: JWTPayload,
    manager: EntityManager = this.declarationRepository.manager,
  ): Promise<SaleCorrectionStatus> {
    const sale = await this.saleService.findOne(saleId, cu, undefined, manager);
    return this.statusOf(sale, manager);
  }

  async correct(
    input: CorrectSalePaymentsInput,
    cu: JWTPayload,
  ): Promise<{ sale: Sale; status: SaleCorrectionStatus }> {
    return this.declarationRepository.manager.transaction(async (manager) => {
      const before = await this.status(input.saleId, cu, manager);
      if (!before.correctable) {
        throw new BadRequestError(before.reason ?? 'No se puede corregir');
      }
      const sale = await this.saleService.correctPayments(
        input.saleId,
        input.payments,
        input.reason,
        cu,
        manager,
      );
      return { sale, status: await this.statusOf(sale, manager) };
    });
  }

  private async statusOf(
    sale: Sale,
    manager: EntityManager,
  ): Promise<SaleCorrectionStatus> {
    const timeZone = await this.settingsService.timeZone();
    const date = calendarDayIn(
      timeZone,
      new Date(sale.effectiveDate ?? sale.createdAt ?? Date.now()),
    );
    const officeId = sale.office?.id ?? null;

    const [settings, declaration, closing] = officeId
      ? await Promise.all([
          manager.getRepository(DeclarationSettings).findOne({
            where: { office: { id: officeId } },
          }),
          manager.getRepository(Declaration).findOne({
            where: { office: { id: officeId }, declarationDate: date },
          }),
          manager.getRepository(DayReport).findOne({
            where: {
              office: { id: officeId },
              reportDate: date,
              moment: DayReportMoment.CLOSING,
              inventoryKind: DayReportInventoryKind.SALE,
            },
          }),
        ])
      : [null, null, null];

    const lockedUntil = settings?.lockedUntil ?? null;
    let reason: string | null = null;
    if (!CHARGED.includes(sale.saleStatus)) {
      reason = 'Solo se puede corregir el cobro de una venta cobrada';
    } else if (lockedUntil && date <= lockedUntil) {
      reason = `Las declaraciones de la tienda están bloqueadas hasta el ${lockedUntil}: no se puede corregir una venta del ${date}`;
    }

    return {
      saleId: sale.id as number,
      date,
      officeId,
      correctable: reason === null,
      reason,
      lockedUntil,
      declarationId: declaration?.id ?? null,
      closingReportId: closing?.id ?? null,
    };
  }
}
