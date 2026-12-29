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
import { CreateDayReportInput, DayReportInput } from '../dto/day-report.input';
import { DayReportFiltersValidator } from '../filters-validator/day-report-filters.validator';
import { DayReportService } from '../services/day-report.service';

// From SUPERVISOR up, each one with their store. Deleting a saved report
// (to make it again) is for ADMIN up.
@Resolver('DayReport')
export class DayReportResolver {
  constructor(private readonly dayReportService: DayReportService) {}

  @Roles(
    Role.SUPER,
    Role.PRINCIPAL,
    Role.ADMIN,
    Role.MANAGER,
    Role.SUPERVISOR,
    Role.AGENT,
  )
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('dayReportPreview')
  async preview(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: DayReportInput,
  ) {
    return this.dayReportService.preview(user, input);
  }

  @Roles(
    Role.SUPER,
    Role.PRINCIPAL,
    Role.ADMIN,
    Role.MANAGER,
    Role.SUPERVISOR,
    Role.AGENT,
  )
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('dayReports')
  async findAll(
    @CurrentUser() user: JWTPayload,
    @Opts({ arg: 'options', dto: DayReportFiltersValidator })
    options?: ListOptions,
  ): Promise<ListSummary> {
    return this.dayReportService.find(options, user);
  }

  @Roles(
    Role.SUPER,
    Role.PRINCIPAL,
    Role.ADMIN,
    Role.MANAGER,
    Role.SUPERVISOR,
    Role.AGENT,
  )
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('dayReport')
  async findOne(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    return this.dayReportService.findOne(id, user);
  }

  @Roles(
    Role.SUPER,
    Role.PRINCIPAL,
    Role.ADMIN,
    Role.MANAGER,
    Role.SUPERVISOR,
    Role.AGENT,
  )
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('createDayReport')
  async create(
    @CurrentUser() user: JWTPayload,
    @Args('input') input: CreateDayReportInput,
  ) {
    return this.dayReportService.create(input, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('refreshDayReportSummary')
  async refreshSummary(
    @CurrentUser() user: JWTPayload,
    @Args('id') id: number,
  ) {
    return this.dayReportService.refreshSummary(id, user);
  }

  @Roles(Role.SUPER, Role.PRINCIPAL, Role.ADMIN)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('removeDayReports')
  async remove(@CurrentUser() user: JWTPayload, @Args('ids') ids: number[]) {
    return this.dayReportService.remove(ids, user);
  }
}
