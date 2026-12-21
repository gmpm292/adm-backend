/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledTask } from '../entities/scheduled-task.entity';
import { AttendanceGeneratorService } from '../handlers/attendance-generator.service';
import { WorkScheduleGeneratorService } from '../handlers/work-schedule-generator.service';
import { DayReportAutoCloseService } from '../../sales/day-report/services/day-report-auto-close.service';
import { WealthService } from '../../wealth/services/wealth.service';
import { DeclarationAutoService } from '../../declaration/services/declaration-auto.service';

/**
 * Asocia cada `handlerType` de una tarea programada con el código que la
 * ejecuta. Una tarea nueva necesita registrar aquí su handler.
 */
@Injectable()
export class TaskHandlerService {
  private readonly logger = new Logger(TaskHandlerService.name);
  private readonly taskHandlers = new Map<string, () => Promise<void>>();

  constructor(
    private readonly attendanceGeneratorService: AttendanceGeneratorService,
    private workScheduleGeneratorService: WorkScheduleGeneratorService,
    private readonly dayReportAutoCloseService: DayReportAutoCloseService,
    private readonly wealthService: WealthService,
    private readonly declarationAutoService: DeclarationAutoService,
  ) {
    this.registerHandlers();
  }

  private registerHandlers() {
    this.taskHandlers.set(
      'GENERATE_WORK_SCHEDULES',
      this.generateWorkSchedules.bind(this),
    );
    this.taskHandlers.set(
      'GENERATE_DAILY_ATTENDANCES',
      this.generateDailyAttendances.bind(this),
    );
    this.taskHandlers.set('SAVE_DAY_CLOSINGS', this.saveDayClosings.bind(this));
    this.taskHandlers.set(
      'TAKE_WEALTH_SNAPSHOTS',
      this.takeWealthSnapshots.bind(this),
    );
    this.taskHandlers.set(
      'SAVE_DAY_DECLARATIONS',
      this.saveDayDeclarations.bind(this),
    );
  }

  /**
   * Ejecuta el handler de la tarea. Un tipo sin handler solo avisa en el log,
   * y los errores se registran sin propagarse.
   */
  async executeTask(task: ScheduledTask): Promise<void> {
    const handler = this.taskHandlers.get(task.handlerType);

    if (!handler) {
      this.logger.warn(`No handler found for task type: ${task.handlerType}`);
      return;
    }

    try {
      await handler();
      this.logger.log(`Task executed successfully: ${task.name}`);
    } catch (err) {
      this.logger.error(
        `Error executing task ${task.name}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async generateWorkSchedules() {
    return this.workScheduleGeneratorService.verifyAndCompleteNextYearPlanning();
  }

  private async generateDailyAttendances() {
    return this.attendanceGeneratorService.generateDailyAttendancesWithChecks();
  }

  private async saveDayClosings() {
    await this.dayReportAutoCloseService.closeYesterday();
  }

  private async takeWealthSnapshots() {
    await this.wealthService.takeYesterdaySnapshots();
  }

  private async saveDayDeclarations() {
    await this.declarationAutoService.declareYesterday();
  }
}
