import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Role } from '../../../../core/enums/role.enum';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { AccessTokenAuthGuard } from '../../../auth/guards/access-token-auth.guard';
import { RoleGuard } from '../../../auth/guards/role.guard';
import { CorrectSalePaymentsInput } from '../dto/correct-sale-payments.input';
import { SaleCorrectionService } from '../services/sale-correction.service';

@Resolver('SaleCorrection')
export class SaleCorrectionResolver {
  constructor(private readonly correctionService: SaleCorrectionService) {}

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('saleCorrectionStatus')
  status(@CurrentUser() user: JWTPayload, @Args('saleId') saleId: number) {
    return this.correctionService.status(saleId, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('correctSalePayments')
  correct(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: CorrectSalePaymentsInput,
  ) {
    return this.correctionService.correct(input, user);
  }
}
