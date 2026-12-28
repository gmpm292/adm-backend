import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeclarationModule } from '../declaration/declaration.module';
import { CurrencyModule } from '../payroll/currency/currency.module';
import { TaxExemption } from './entities/tax-exemption.entity';
import { TaxExpense } from './entities/tax-expense.entity';
import { TaxSalary } from './entities/tax-salary.entity';
import { TaxSettlement } from './entities/tax-settlement.entity';
import { TaxType } from './entities/tax-type.entity';
import { TaxResolver } from './resolvers/tax.resolver';
import { TaxCalculationService } from './services/tax-calculation.service';
import { TaxConfigService } from './services/tax-config.service';

/**
 * Impuestos: tipos (una tabla para todos), salarios, gastos fijos y
 * exenciones por tienda, y el cálculo de un periodo sobre lo declarado.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      TaxType,
      TaxExemption,
      TaxSalary,
      TaxExpense,
      TaxSettlement,
    ]),
    DeclarationModule,
    CurrencyModule,
  ],
  providers: [TaxResolver, TaxConfigService, TaxCalculationService],
})
export class TaxModule {}
