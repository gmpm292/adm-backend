import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AccessTokenAuthGuard } from '../../auth/guards/access-token-auth.guard';
import { RoleGuard } from '../../auth/guards/role.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Role } from '../../../core/enums/role.enum';
import {
  SaveTaxExemptionInput,
  SaveTaxExpenseInput,
  SaveTaxSalaryInput,
  SaveTaxSettlementInput,
  SaveTaxTypeInput,
  TaxCalculationInput,
  TaxSettlementsInput,
} from '../dto/tax.input';
import { TaxExemption } from '../entities/tax-exemption.entity';
import { TaxExpense } from '../entities/tax-expense.entity';
import { TaxSalary } from '../entities/tax-salary.entity';
import { TaxCalculationService } from '../services/tax-calculation.service';
import { TaxConfigService } from '../services/tax-config.service';

// Como Declaración: solo SUPER y PRINCIPAL (este, en su negocio). Los tipos
// de impuesto valen para todos los negocios: los cambia solo SUPER.
@Resolver()
export class TaxResolver {
  constructor(
    private readonly config: TaxConfigService,
    private readonly calculation: TaxCalculationService,
  ) {}

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('taxTypes')
  taxTypes() {
    return this.config.types();
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveTaxType')
  saveTaxType(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveTaxTypeInput,
  ) {
    return this.config.saveType(user, input);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTaxType')
  removeTaxType(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.config.removeType(user, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('taxOfficeConfig')
  taxOfficeConfig(
    @CurrentUser() user: JWTPayload,
    @Args('officeId') officeId?: number,
  ) {
    return this.config.officeConfig(user, officeId);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveTaxSalary')
  saveTaxSalary(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveTaxSalaryInput,
  ) {
    return this.config.saveSalary(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTaxSalary')
  removeTaxSalary(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.config.remove(user, TaxSalary, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveTaxExpense')
  saveTaxExpense(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveTaxExpenseInput,
  ) {
    return this.config.saveExpense(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTaxExpense')
  removeTaxExpense(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.config.remove(user, TaxExpense, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveTaxExemption')
  saveTaxExemption(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveTaxExemptionInput,
  ) {
    return this.config.saveExemption(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTaxExemption')
  removeTaxExemption(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.config.remove(user, TaxExemption, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('taxCalculation')
  taxCalculation(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: TaxCalculationInput,
  ) {
    return this.calculation.calculate(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('taxSettlements')
  taxSettlements(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: TaxSettlementsInput,
  ) {
    return this.calculation.list(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('taxSettlement')
  taxSettlement(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.calculation.findOne(user, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveTaxSettlement')
  saveTaxSettlement(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveTaxSettlementInput,
  ) {
    return this.calculation.save(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeTaxSettlement')
  removeTaxSettlement(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.calculation.remove(user, id);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('lockTaxSettlement')
  lockTaxSettlement(
    @CurrentUser() user: JWTPayload,
    @Args('id') id: number,
    @Args('locked') locked: boolean,
  ) {
    return this.calculation.lock(user, id, locked);
  }
}
