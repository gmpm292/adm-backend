import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductModule } from '../../inventory/product/product.module';
import { DayReport } from './entities/day-report.entity';
import { DaySalesModule } from '../day-sales/day-sales.module';
import { DayReportResolver } from './resolvers/day-report.resolver';
import { DayReportService } from './services/day-report.service';
import { DayReportAutoCloseService } from './services/day-report-auto-close.service';

/**
 * Opening and closing reports of the stores. `DayReportAutoCloseService`
 * saves the closings left unsaved (scheduled task `SAVE_DAY_CLOSINGS`).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([DayReport]),
    forwardRef(() => ProductModule),
    DaySalesModule,
  ],
  providers: [DayReportResolver, DayReportService, DayReportAutoCloseService],
  exports: [DayReportAutoCloseService],
})
export class DayReportModule {}
