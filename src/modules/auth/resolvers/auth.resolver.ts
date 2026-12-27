/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-floating-promises */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { JwtService } from '@nestjs/jwt';

import { UsersService } from '../../users/services/users.service';

import { CurrentUser } from '../decorators/current-user.decorator';
import { LoginOutput } from '../dto/login-output';
import { JWTPayload } from '../dto/jwt-payload.dto';
import { AccessTokenAuthGuard } from '../guards/access-token-auth.guard';
import { ClassicLocalAuthGuard } from '../guards/classic-local-auth.guard';
import { AuthService } from '../services/auth.service';
import { RefreshTokenAuthGuard } from '../guards/refresh-token-auth.guard';
import { MobileLocalAuthGuard } from '../guards/mobile-local-auth.guard';
import { Roles } from '../decorators/roles.decorator';
import { RoleGuard } from '../guards/role.guard';
import { ImpersonalLoginInput } from '../dto/impersonal-login.input';
import { AccessTokenReason } from '../enums/access-token-reason';
import { NotProtectByTwoFactorAuth } from '../decorators/two-factor-auth.decorator';
import { User } from '../../users/entities/user.entity';
import { AuthParameterKey } from '../enums/auth-parameter-key.enum';
import { extractJWT } from '../helpers/app-jwt-extractor.helper';
import { Role } from '../../../core/enums/role.enum';
import { BadRequestError } from '../../../core/errors/appErrors/BadRequestError.error';

/**
 * Solo una comprobación de código de 2FA por petición HTTP: con alias o
 * consultas agrupadas se podrían probar muchos códigos a la vez.
 */
function assertSingleTwoFactorCheck(context: any): void {
  const req = context?.req;
  if (!req) return;
  if (req.twoFactorCodeChecked) {
    throw new BadRequestError('Only one 2FA code per request');
  }
  req.twoFactorCodeChecked = true;
}

@Resolver()
export class AuthResolver {
  public constructor(
    private authService: AuthService,
    private jwtService: JwtService,
    private usersService: UsersService, //private workersService: WorkersService,
    //private readonly workerLogsService: WorkerLogsService,
  ) {}

  @UseGuards(ClassicLocalAuthGuard)
  @Query('classicLogin')
  public async classicLogin(
    @CurrentUser() user: User,
    @Context() context,
  ): Promise<LoginOutput> {
    const { res } = context;

    await this.usersService.chekCompanyInfo(user);

    const accessToken = this.authService.createAccessToken(user);
    // Check if user have active session and notifi close
    await this.authService.checkAndNotifyCloseActiveSession(user);
    // Adds access token to list or map of authorized tokens
    await this.authService.saveAccessToken(
      user,
      accessToken,
      AccessTokenReason.UserSingleLogin,
      context,
    );
    // Adds access token to cookies
    this.authService.addAccessTokenToCookies(accessToken, res);

    // Save refresh token and add to cookies
    const refreshToken = await this.authService.issueRefreshToken(user, res);

    return {
      accessToken,
      refreshToken,
      profile: user,
    };
  }

  @UseGuards(MobileLocalAuthGuard)
  @Query('mobileLogin')
  public async mobileLogin(
    @CurrentUser() user: User,
    @Context() context,
  ): Promise<LoginOutput> {
    const { res } = context;

    await this.usersService.chekCompanyInfo(user);

    const accessToken = this.authService.createAccessToken(user);
    // Check if user have active session and notifi close
    await this.authService.checkAndNotifyCloseActiveSession(user);
    // Adds access token to list or map of authorized tokens
    await this.authService.saveAccessToken(
      user,
      accessToken,
      AccessTokenReason.UserSingleLogin,
      context,
    );
    // Adds access token to cookies
    this.authService.addAccessTokenToCookies(accessToken, res);

    // Save refresh token and add to cookies
    const refreshToken = await this.authService.issueRefreshToken(user, res);

    return {
      accessToken,
      refreshToken,
      profile: user,
    };
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Query('impersonalLogin')
  public async impersonalLogin(
    @CurrentUser() user: JWTPayload,
    @Context() context,
    @Args('input') input: ImpersonalLoginInput,
  ): Promise<LoginOutput> {
    const { res } = context;

    await this.logout(user, context);

    const newUser = await this.usersService.findOne(input.userId);
    await this.usersService.chekCompanyInfo(newUser);

    const accessToken = this.authService.createAccessToken(
      newUser,
      input.timeInSec,
      true,
    );
    // Adds access token to list or map of authorized tokens
    await this.authService.saveAccessToken(
      newUser,
      accessToken,
      AccessTokenReason.UserInspect,
      context,
    );
    // Adds access token to cookies
    this.authService.addAccessTokenToCookies(accessToken, res, input.timeInSec);

    // Add Log in WorkerLogs
    // this.workerLogsService.create({
    //   info: 'Impersonal Login',
    //   workerId: user.sub,
    // });

    return {
      accessToken,
      refreshToken: '',
      profile: newUser,
    };
  }

  @NotProtectByTwoFactorAuth()
  @UseGuards(AccessTokenAuthGuard)
  @Mutation('logout')
  public async logout(
    @CurrentUser() payload: JWTPayload,
    @Context() context,
  ): Promise<User | Worker> {
    const { res } = context;
    // Remove access and refresh tokens from cookies
    this.authService.clearAuthCookies(res);

    // Remove refresh token from database
    await this.usersService.saveRefreshToken(payload.sub, null);
    const user = await this.usersService.findOne(payload.sub);
    await this.authService.removeAccessToken(user);

    // Add Log in WorkerLogs
    // this.workerLogsService.create({ info: 'Logout', workerId: payload.sub });

    return user;
  }

  @UseGuards(RefreshTokenAuthGuard)
  @Mutation('refresh')
  public async refresh(
    @CurrentUser() user: User,
    @Context() context,
  ): Promise<Pick<LoginOutput, 'accessToken'>> {
    const { res, req } = context;
    const refreshPayload = req?.refreshPayload as JWTPayload;
    const twoFactorAuthPassed = refreshPayload?.twoFactorAuthPassed ?? false;

    const accessToken = this.authService.createAccessToken(
      user,
      undefined,
      twoFactorAuthPassed,
    );
    // Adds access token to list or map of authorized tokens
    await this.authService.saveAccessToken(
      user,
      accessToken,
      AccessTokenReason.UserSingleLogin,
      context,
    );

    this.authService.addAccessTokenToCookies(accessToken, res);

    // Rotate the refresh token, so the session lasts while the user is active
    await this.authService.issueRefreshToken(
      user,
      res,
      twoFactorAuthPassed,
      extractJWT(req, AuthParameterKey.RefreshToken),
    );

    return { accessToken };
  }

  @NotProtectByTwoFactorAuth()
  @UseGuards(AccessTokenAuthGuard)
  @Query('verify2FA')
  public async verify2FA(
    @Args('token2fa') token2fa: string,
    @CurrentUser() user: JWTPayload,
    @Context() context,
  ): Promise<LoginOutput> {
    assertSingleTwoFactorCheck(context);
    const userVerified = await this.authService.verify2FACode(
      user.sub,
      token2fa,
    );

    // Check if user have active session and notifi close
    await this.authService.checkAndNotifyCloseActiveSession(userVerified);
    return this.startVerifiedSession(userVerified, context);
  }

  /**
   * Emite el token de acceso y el refresh con el 2FA superado, los registra
   * como la sesión activa y los pone en las cookies.
   */
  private async startVerifiedSession(
    user: User,
    context: any,
  ): Promise<LoginOutput> {
    const { res } = context;
    const accessToken = this.authService.createAccessToken(
      user,
      undefined,
      true,
    );
    // Adds access token to list of authorized tokens
    await this.authService.saveAccessToken(
      user,
      accessToken,
      AccessTokenReason.UserSingleLogin,
      context,
    );
    // Adds access token to cookies
    this.authService.addAccessTokenToCookies(accessToken, res);

    // Save refresh token and add to cookies
    const refreshToken = await this.authService.issueRefreshToken(
      user,
      res,
      true,
    );

    return {
      accessToken,
      refreshToken,
      profile: user,
    };
  }

  @NotProtectByTwoFactorAuth()
  @UseGuards(AccessTokenAuthGuard)
  @Mutation('generate2faSecret')
  async generate2FASecret(@CurrentUser() user: JWTPayload) {
    const secret = await this.authService.generate2FASecret(user);

    return secret;
  }

  @NotProtectByTwoFactorAuth()
  @UseGuards(AccessTokenAuthGuard)
  @Mutation('finishConfigure2FA')
  async finishConfigure2FA(
    @CurrentUser() user: JWTPayload,
    @Args('token2fa') token2fa: string,
    @Context() context,
  ) {
    assertSingleTwoFactorCheck(context);
    const userEnabled = await this.authService.finishConfigure2FA(
      user.sub,
      token2fa,
    );
    // El código ya se comprobó: la sesión queda verificada sin pedir otro
    // (antes había que verificar aparte y, si el código caducaba entre las
    // dos llamadas, el 2FA quedaba activado con un error en pantalla).
    await this.startVerifiedSession(
      await this.usersService.findOne(user.sub),
      context,
    );

    return Boolean(userEnabled);
  }

  @UseGuards(AccessTokenAuthGuard)
  @Mutation('disableOwn2FA')
  async disableOwn2FA(
    @CurrentUser() user: JWTPayload,
    @Args('token2fa') token2fa: string,
    @Context() context,
  ) {
    assertSingleTwoFactorCheck(context);
    const userRes = await this.authService.disableOwn2FA(user.sub, token2fa);
    return Boolean(userRes);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('reset2FASettings')
  async reset2FASettings(
    @CurrentUser() user: JWTPayload,
    @Args('id') id: number,
  ) {
    const userRes = await this.authService.reset2FASettings(id);
    return Boolean(userRes);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('enable2FA')
  async enable2FA(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    const userRes = await this.authService.enable2FA(id);
    return Boolean(userRes);
  }

  @Roles(Role.SUPER)
  @UseGuards(AccessTokenAuthGuard, RoleGuard)
  @Mutation('disable2FA')
  async disable2FA(@CurrentUser() user: JWTPayload, @Args('id') id: number) {
    const userRes = await this.authService.disable2FA(id);
    return Boolean(userRes);
  }
}
