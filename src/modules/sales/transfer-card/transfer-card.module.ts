import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TransferCard } from './entities/transfer-card.entity';
import { TransferCardResolver } from './resolvers/transfer-card.resolver';
import { TransferCardService } from './services/transfer-card.service';

@Module({
  imports: [TypeOrmModule.forFeature([TransferCard])],
  providers: [TransferCardResolver, TransferCardService],
  exports: [TransferCardService],
})
export class TransferCardModule {}
