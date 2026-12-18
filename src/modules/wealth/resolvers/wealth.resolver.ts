import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AccessTokenAuthGuard } from '../../auth/guards/access-token-auth.guard';
import { RoleGuard } from '../../auth/guards/role.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Role } from '../../../core/enums/role.enum';
import { WealthFilterInput, WealthHistoryInput } from '../dto/wealth.input';
import { WealthService } from '../services/wealth.service';

@Resolver()
export class WealthResolver {
  constructor(private readonly wealthService: WealthService) {}

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('wealthCurrent')
  wealthCurrent(
    @CurrentUser() user: JWTPayload,
    @Args('input') input?: WealthFilterInput,
  ) {
    return this.wealthService.current(user, input);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('wealthHistory')
  wealthHistory(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: WealthHistoryInput,
  ) {
    return this.wealthService.history(user, input);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('generateWealthSnapshots')
  generateWealthSnapshots(
    @Args('dateFrom') dateFrom: string,
    @Args('dateTo') dateTo: string,
  ) {
    return this.wealthService.generateSnapshots(dateFrom, dateTo);
  }
}
