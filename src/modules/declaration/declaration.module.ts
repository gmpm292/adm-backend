import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DaySalesModule } from '../sales/day-sales/day-sales.module';
import { InventoryMovementModule } from '../inventory/inventory-movement/inventory-movement.module';
import { Declaration } from './entities/declaration.entity';
import { DeclarationSettings } from './entities/declaration-settings.entity';
import { Replenishment } from './entities/replenishment.entity';
import { DeclarationResolver } from './resolvers/declaration.resolver';
import { DeclarationAutoService } from './services/declaration-auto.service';
import { DeclarationSettingsService } from './services/declaration-settings.service';
import { DeclarationService } from './services/declaration.service';
import { ReplenishmentService } from './services/replenishment.service';

/**
 * Declaración fiscal por tienda: configuración, declaración del día (a mano
 * o con la tarea programada `SAVE_DAY_DECLARATIONS`) y reposición al almacén
 * de lo vendido y no declarado.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Declaration, DeclarationSettings, Replenishment]),
    DaySalesModule,
    InventoryMovementModule,
  ],
  providers: [
    DeclarationResolver,
    DeclarationSettingsService,
    DeclarationService,
    DeclarationAutoService,
    ReplenishmentService,
  ],
  exports: [DeclarationAutoService, DeclarationSettingsService],
})
export class DeclarationModule {}
