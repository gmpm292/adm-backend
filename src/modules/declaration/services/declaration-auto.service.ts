import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Role } from '../../../core/enums/role.enum';
import { SystemUtilsService } from '../../../core/services/system-utils.service';
import { addDays, calendarDayIn } from '../../../core/utils/business-day';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Declaration } from '../entities/declaration.entity';
import { AUTO_DECLARATION_NOTE } from '../enums/declaration.enums';
import { DeclarationSettingsService } from './declaration-settings.service';
import { DeclarationService } from './declaration.service';

/**
 * Guarda la declaración del día que acaba de terminar en cada tienda con la
 * declaración activa que no la guardó a mano (tarea programada
 * `SAVE_DAY_DECLARATIONS`).
 */
@Injectable()
export class DeclarationAutoService {
  private readonly logger = new Logger(DeclarationAutoService.name);

  constructor(
    @InjectRepository(Declaration)
    private readonly declarationRepository: Repository<Declaration>,
    private readonly declarationService: DeclarationService,
    private readonly settingsService: DeclarationSettingsService,
    private readonly utils: SystemUtilsService,
  ) {}

  async declareYesterday(): Promise<number> {
    const timeZone = await this.settingsService.timeZone();
    return this.declareDay(addDays(calendarDayIn(timeZone), -1));
  }

  /** Devuelve cuántas guardó. Un fallo en una tienda no detiene las demás. */
  async declareDay(date: string): Promise<number> {
    const systemUser = this.utils.getSystemUser();
    const cu = {
      sub: systemUser.id as number,
      role: (systemUser.role as Role[]) ?? [Role.SUPER],
    } as JWTPayload;

    const settings = await this.settingsService.enabledOffices();
    let saved = 0;
    let pending = 0;
    for (const setting of settings) {
      if (!setting.office || date < setting.startDate) continue;
      // Un día bloqueado ya no se guarda.
      if (setting.lockedUntil && date <= setting.lockedUntil) continue;
      const exists = await this.declarationRepository.exists({
        where: { office: { id: setting.office.id }, declarationDate: date },
      });
      if (exists) continue;
      pending++;
      try {
        await this.declarationService.create(
          {
            officeId: setting.office.id as number,
            date,
            notes: AUTO_DECLARATION_NOTE,
          },
          cu,
          { isAutomatic: true },
        );
        saved++;
      } catch (error) {
        this.logger.error(
          `No se guardó la declaración del ${date} de ${setting.office.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    this.logger.log(
      `Declaraciones automáticas del ${date}: ${saved} de ${pending} pendientes`,
    );
    return saved;
  }
}
