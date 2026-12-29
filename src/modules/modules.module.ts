import { Module } from '@nestjs/common';
import { AppInfoModule } from './appInfo/appInfo.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { RoleGuardModule } from './role-guard-resource/role-guard.module';
import { CompanyModule } from './company/company.module';
import { InventoryGlobalModule } from './inventory/inventory-global.module';
import { SaleModule } from './sales/sale/sale.module';
import { SaleCorrectionModule } from './sales/sale-correction/sale-correction.module';
import { DayReportModule } from './sales/day-report/day-report.module';
import { PayrollModule } from './payroll/payroll.module';
import { EmailModule } from './email/email.module';
import { TelegramModule } from './telegram/telegram.module';
import { AttendanceModule } from './payroll/attendance/attendance.module';
import { TaskSchedulerModule } from './scheduler/scheduler.module';
import { QZTrayModule } from './qz-tray/qz-tray.module';
import { ScopedAccessModule } from './scoped-access/scoped-access.module';
import { StatisticsModule } from './statistics/statistics.module';
import { WealthModule } from './wealth/wealth.module';
import { DeclarationModule } from './declaration/declaration.module';
import { TaxModule } from './tax/tax.module';

@Module({
  imports: [
    ScopedAccessModule,
    AppInfoModule,
    UsersModule,
    AuthModule,
    RoleGuardModule,
    CompanyModule,
    InventoryGlobalModule,
    SaleModule,
    SaleCorrectionModule,
    DayReportModule,
    PayrollModule,
    EmailModule,
    TelegramModule,
    AttendanceModule,
    TaskSchedulerModule,
    QZTrayModule,
    StatisticsModule,
    WealthModule,
    DeclarationModule,
    TaxModule,
  ],
  providers: [],
})
export class Modules {}
