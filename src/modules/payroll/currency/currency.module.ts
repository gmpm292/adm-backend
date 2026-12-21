import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Currency } from './entities/currency.entity';
import { CurrencyRate } from './entities/currency-rate.entity';
import { CurrencyResolver } from './resolvers/currency.resolver';
import { CurrencyService } from './services/currency.service';
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Currency, CurrencyRate])],
  providers: [CurrencyResolver, CurrencyService],
  exports: [CurrencyResolver, CurrencyService],
})
export class CurrencyModule {}
