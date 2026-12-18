import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '../../../../common/config';
import { Role } from '../../../../core/enums/role.enum';
import { SystemUtilsService } from '../../../../core/services/system-utils.service';
import {
  addDays,
  calendarDayIn,
  offsetAtEndOfDay,
  resolveTimeZone,
} from '../../../../core/utils/business-day';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { DayReport } from '../entities/day-report.entity';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../enums/day-report.enums';
import { DayReportService } from './day-report.service';

type Row = Record<string, any>;

export const AUTO_CLOSE_NOTE = 'Cierre guardado automáticamente';

/**
 * Guarda el cierre del día de cada tienda que no lo guardó a mano (tarea
 * programada `SAVE_DAY_CLOSINGS`). Es el mismo cierre que se guarda desde
 * Apertura y cierre, sin unidades contadas y en la moneda más usada.
 */
@Injectable()
export class DayReportAutoCloseService {
  private readonly logger = new Logger(DayReportAutoCloseService.name);

  constructor(
    @InjectRepository(DayReport)
    private readonly dayReportRepository: Repository<DayReport>,
    private readonly dayReportService: DayReportService,
    private readonly configService: ConfigService,
    private readonly utils: SystemUtilsService,
  ) {}

  /** El cierre del día que acaba de terminar, en el calendario del negocio. */
  async closeYesterday(): Promise<number> {
    const timeZone = resolveTimeZone(
      await this.configService.getAsync<string>('BUSINESS_TIME_ZONE'),
    );
    return this.closeDay(addDays(calendarDayIn(timeZone), -1), timeZone);
  }

  /**
   * Guarda los cierres que faltan de `date`: de inventarios de venta y de
   * almacenes, en cada tienda que tenga inventarios de ese tipo. Un fallo en
   * una tienda se registra y no detiene las demás. Devuelve cuántos guardó.
   */
  async closeDay(date: string, timeZone: string): Promise<number> {
    const systemUser = this.utils.getSystemUser();
    const cu = {
      sub: systemUser.id as number,
      role: (systemUser.role as Role[]) ?? [Role.SUPER],
    } as JWTPayload;
    const utcOffsetMinutes = offsetAtEndOfDay(timeZone, date);

    const pending: Row[] = await this.dayReportRepository.manager.query(
      `SELECT DISTINCT o.id AS "officeId", o.name AS "officeName",
              i."isSaleInventory" AS "isSale"
         FROM in_inventories i
         JOIN co_offices o ON o.id = i."officeId" AND o."deletedAt" IS NULL
        WHERE i."deletedAt" IS NULL
          AND NOT EXISTS (
                SELECT 1 FROM sl_day_reports r
                 WHERE r."officeId" = o.id
                   AND r."reportDate" = $1::date
                   AND r.moment = $2
                   AND r."inventoryKind" = CASE WHEN i."isSaleInventory" THEN $3 ELSE $4 END
                   AND r."deletedAt" IS NULL)
        ORDER BY 2, 3 DESC`,
      [
        date,
        DayReportMoment.CLOSING,
        DayReportInventoryKind.SALE,
        DayReportInventoryKind.WAREHOUSE,
      ],
    );

    let saved = 0;
    for (const row of pending) {
      const inventoryKind = row.isSale
        ? DayReportInventoryKind.SALE
        : DayReportInventoryKind.WAREHOUSE;
      try {
        await this.dayReportService.create(
          {
            officeId: Number(row.officeId),
            date,
            moment: DayReportMoment.CLOSING,
            inventoryKind,
            utcOffsetMinutes,
            notes: AUTO_CLOSE_NOTE,
          },
          cu,
        );
        saved++;
      } catch (error) {
        this.logger.error(
          `No se guardó el cierre (${inventoryKind}) del ${date} de ${row.officeName}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    this.logger.log(
      `Cierres automáticos del ${date}: ${saved} de ${pending.length} pendientes`,
    );
    return saved;
  }
}
