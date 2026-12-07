import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AccessTokenAuthGuard } from '../../../auth/guards/access-token-auth.guard';
import { RoleGuard } from '../../../auth/guards/role.guard';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { Role } from '../../../../core/enums/role.enum';
import {
  ListOptions,
  ListSummary,
} from '../../../../core/graphql/remote-operations';
import { Opts } from '../../../../core/graphql/remote-operations/decorators/opts.decorator';
import { CreateTransferCardInput } from '../dto/create-transfer-card.input';
import { UpdateTransferCardInput } from '../dto/update-transfer-card.input';
import { TransferCardFiltersValidator } from '../filters-validator/transfer-card-filters.validator';
import { TransferCardService } from '../services/transfer-card.service';

// Managed from ADMIN up. Cashiers get the usable cards through `saleCatalog`.
@Resolver('TransferCard')
export class TransferCardResolver {
  constructor(private readonly transferCardService: TransferCardService) {}

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('createTransferCard')
  async create(
    @CurrentUser() user: JWTPayload,
    @Args('createTransferCardInput')
    createTransferCardInput: CreateTransferCardInput,
  ) {
    return this.transferCardService.create(createTransferCardInput, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('transferCards')
  async findAll(
    @CurrentUser() user: JWTPayload,
    @Opts({ arg: 'options', dto: TransferCardFiltersValidator })
    options?: ListOptions,
  ): Promise<ListSummary> {
    return this.transferCardService.find(options, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('transferCard')
  async findOne(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.transferCardService.findOne(id, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('updateTransferCard')
  async update(
    @CurrentUser() user: JWTPayload,
    @Args('updateTransferCardInput')
    updateTransferCardInput: UpdateTransferCardInput,
  ) {
    return this.transferCardService.update(
      updateTransferCardInput.id,
      updateTransferCardInput,
      user,
    );
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTransferCards')
  async remove(@CurrentUser() user: JWTPayload, @Args('ids') ids: number[]) {
    return this.transferCardService.remove(ids, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('restoreTransferCards')
  async restore(@CurrentUser() user: JWTPayload, @Args('ids') ids: number[]) {
    return this.transferCardService.restore(ids, user);
  }
}
