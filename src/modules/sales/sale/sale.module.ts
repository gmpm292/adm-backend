import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SaleResolver } from './resolvers/sale.resolver';
import { SaleService } from './services/sale.service';
import { SaleCatalogService } from './services/sale-catalog.service';
import { Sale } from './entities/sale.entity';
import { User } from '../../users/entities/user.entity';
import { Customer } from '../customer/entities/customer.entity';
import { SaleDetail } from '../sale-detail/entities/sale-detail.entity';
import { Worker } from '../../payroll/worker/entities/worker.entity';
import { CustomerModule } from '../customer/customer.module';
import { SaleDetailModule } from '../sale-detail/sale-detail.module';
import { ProductModule } from '../../inventory/product/product.module';
import { WorkerModule } from '../../payroll/worker/worker.module';
import { InventoryModule } from '../../inventory/inventory/inventory.module';
import { InventoryMovementModule } from '../../inventory/inventory-movement/inventory-movement.module';
import { PaymentRollbackModule } from '../../payroll/payment-processing/payment-rollback.module';
import { TransferCardModule } from '../transfer-card/transfer-card.module';
import { PayrollPeriod } from '../../payroll/payroll-period/entities/payroll-period.entity';
import { Declaration } from '../../declaration/entities/declaration.entity';
import { DeclarationSettings } from '../../declaration/entities/declaration-settings.entity';
import { DayReport } from '../day-report/entities/day-report.entity';
import { Office } from '../../company/office/entities/co_office.entity';
import { SaleBackdateService } from './services/sale-backdate.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Sale,
      User,
      Customer,
      SaleDetail,
      Worker,
      PayrollPeriod,
      Declaration,
      DeclarationSettings,
      DayReport,
      Office,
    ]),
    forwardRef(() => CustomerModule),
    forwardRef(() => SaleDetailModule),
    forwardRef(() => ProductModule),
    forwardRef(() => WorkerModule),
    forwardRef(() => InventoryModule),
    forwardRef(() => InventoryMovementModule),
    PaymentRollbackModule,
    TransferCardModule,
  ],
  providers: [
    SaleResolver,
    SaleService,
    SaleCatalogService,
    SaleBackdateService,
  ],
  exports: [SaleResolver, SaleService],
})
export class SaleModule {}
