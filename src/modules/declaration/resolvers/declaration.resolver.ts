import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AccessTokenAuthGuard } from '../../auth/guards/access-token-auth.guard';
import { RoleGuard } from '../../auth/guards/role.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Role } from '../../../core/enums/role.enum';
import {
  ListOptions,
  ListSummary,
} from '../../../core/graphql/remote-operations';
import { Opts } from '../../../core/graphql/remote-operations/decorators/opts.decorator';
import {
  CreateDeclarationInput,
  CreateReplenishmentInput,
  DeclarationInput,
  LockDeclarationsInput,
  RedoDeclarationsInput,
  SaveDeclarationSettingsInput,
} from '../dto/declaration.input';
import {
  DeclarationFiltersValidator,
  ReplenishmentFiltersValidator,
} from '../filters-validator/declaration-filters.validator';
import { DeclarationSettingsService } from '../services/declaration-settings.service';
import { DeclarationService } from '../services/declaration.service';
import { ReplenishmentService } from '../services/replenishment.service';

// Por ahora solo SUPER y PRINCIPAL (este, en las tiendas de su negocio).
@Resolver()
export class DeclarationResolver {
  constructor(
    private readonly settingsService: DeclarationSettingsService,
    private readonly declarationService: DeclarationService,
    private readonly replenishmentService: ReplenishmentService,
  ) {}

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('declarationSettings')
  declarationSettings(
    @CurrentUser() user: JWTPayload,
    @Args('officeId') officeId?: number,
  ) {
    return this.settingsService.get(user, officeId);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('saveDeclarationSettings')
  saveDeclarationSettings(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: SaveDeclarationSettingsInput,
  ) {
    return this.settingsService.save(user, input);
  }

  /** Atrasar o quitar el bloqueo lo comprueba el servicio: solo SUPER. */
  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('lockDeclarations')
  lockDeclarations(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: LockDeclarationsInput,
  ) {
    return this.settingsService.lock(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('declarationPreview')
  declarationPreview(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: DeclarationInput,
  ) {
    return this.declarationService.preview(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('declarations')
  declarations(
    @CurrentUser() user: JWTPayload,
    @Opts({ arg: 'options', dto: DeclarationFiltersValidator })
    options?: ListOptions,
  ): Promise<ListSummary> {
    return this.declarationService.find(options, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('declaration')
  declaration(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.declarationService.findOne(id, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('createDeclaration')
  createDeclaration(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: CreateDeclarationInput,
  ) {
    return this.declarationService.create(input, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeDeclarations')
  removeDeclarations(
    @CurrentUser() user: JWTPayload,
    @Args('ids') ids: number[],
  ) {
    return this.declarationService.remove(ids, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('redoDeclarations')
  redoDeclarations(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: RedoDeclarationsInput,
  ) {
    return this.declarationService.redo(user, input);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('replenishmentStatus')
  replenishmentStatus(
    @CurrentUser() user: JWTPayload,
    @Args('officeId') officeId?: number,
  ) {
    return this.replenishmentService.status(user, officeId);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('replenishments')
  replenishments(
    @CurrentUser() user: JWTPayload,
    @Opts({ arg: 'options', dto: ReplenishmentFiltersValidator })
    options?: ListOptions,
  ): Promise<ListSummary> {
    return this.replenishmentService.find(options, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('createReplenishment')
  createReplenishment(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: CreateReplenishmentInput,
  ) {
    return this.replenishmentService.create(input, user);
  }
}
