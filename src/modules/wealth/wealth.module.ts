import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WealthSnapshot } from './entities/wealth-snapshot.entity';
import { WealthResolver } from './resolvers/wealth.resolver';
import { WealthService } from './services/wealth.service';

/**
 * Patrimonio: capital invertido en inventario por negocio y oficina, en USD,
 * y su evolución a partir de una foto diaria (tarea programada
 * `TAKE_WEALTH_SNAPSHOTS`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([WealthSnapshot])],
  providers: [WealthResolver, WealthService],
  exports: [WealthService],
})
export class WealthModule {}
