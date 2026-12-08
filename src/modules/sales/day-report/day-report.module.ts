import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductModule } from '../../inventory/product/product.module';
import { DayReport } from './entities/day-report.entity';
import { DayReportResolver } from './resolvers/day-report.resolver';
import { DayReportService } from './services/day-report.service';

/** Opening and closing reports of the stores. */
@Module({
  imports: [
    TypeOrmModule.forFeature([DayReport]),
    forwardRef(() => ProductModule),
  ],
  providers: [DayReportResolver, DayReportService],
})
export class DayReportModule {}
