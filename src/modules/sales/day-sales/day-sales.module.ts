import { Module } from '@nestjs/common';
import { DaySalesService } from './services/day-sales.service';

/**
 * The sales of a store in one day: shared by the opening and closing reports
 * and the tax declaration, so that both give the same figures.
 */
@Module({
  providers: [DaySalesService],
  exports: [DaySalesService],
})
export class DaySalesModule {}
