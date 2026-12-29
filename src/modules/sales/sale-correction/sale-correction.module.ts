import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeclarationModule } from '../../declaration/declaration.module';
import { Declaration } from '../../declaration/entities/declaration.entity';
import { SaleModule } from '../sale/sale.module';
import { SaleCorrectionResolver } from './resolvers/sale-correction.resolver';
import { SaleCorrectionService } from './services/sale-correction.service';

/** Corrección del cobro de ventas ya cobradas. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Declaration]),
    SaleModule,
    DeclarationModule,
  ],
  providers: [SaleCorrectionResolver, SaleCorrectionService],
})
export class SaleCorrectionModule {}
