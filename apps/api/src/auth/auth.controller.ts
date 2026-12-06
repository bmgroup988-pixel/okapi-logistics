import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  changePasswordSchema,
  codeChannelConfirmSchema,
  codeChannelPrepareSchema,
  loginSchema,
  loginSendCodeSchema,
  loginVerifySchema,
  refreshSchema,
  type AuthTokensDto,
  type LoginResultDto,
  type MyCodesDto,
} from '@okapi/shared';
import { z } from 'zod';
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import type { CurrentUser as CurrentUserType } from './current-user';
import { CurrentUser, MfaExempt, Public } from './decorators';

const otpBodySchema = z.object({ otp: z.string().regex(/^\d{6}$/) });

function ctxOf(req: Request) {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId ?? null,
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Mot de passe ; renvoie la session, ou l'étape « code » si la personne en a une. */
  @Public()
  @Post('login')
  @HttpCode(200)
  login(
    @Body(new ZodValidationPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: Request,
  ): Promise<LoginResultDto> {
    return this.auth.login(body.email, body.password, body.otp, ctxOf(req));
  }

  /** « Recevoir le code par SMS / WhatsApp / e-mail » pendant l'étape du code. */
  @Public()
  @Post('login/send-code')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  sendLoginCode(
    @Body(new ZodValidationPipe(loginSendCodeSchema)) body: z.infer<typeof loginSendCodeSchema>,
  ) {
    return this.auth.sendLoginCode(body.challengeToken, body.channel);
  }

  /** Deuxième étape : code à 6 chiffres (application ou message). */
  @Public()
  @Post('login/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verifyLoginCode(
    @Body(new ZodValidationPipe(loginVerifySchema)) body: z.infer<typeof loginVerifySchema>,
    @Req() req: Request,
  ): Promise<AuthTokensDto> {
    return this.auth.verifyLoginCode(body.challengeToken, body.code, body.channel, ctxOf(req));
  }

  @Public()
  @Post('token')
  @HttpCode(200)
  refresh(
    @Body(new ZodValidationPipe(refreshSchema)) body: z.infer<typeof refreshSchema>,
    @Req() req: Request,
  ): Promise<AuthTokensDto> {
    return this.auth.refresh(body.refreshToken, ctxOf(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Body(new ZodValidationPipe(refreshSchema)) body: z.infer<typeof refreshSchema>,
  ): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }

  @MfaExempt()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: CurrentUserType,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>,
  ): Promise<void> {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword, body.code);
  }

  /** Code pour confirmer le changement de mot de passe (envoyé, ou « ouvrez l'application »). */
  @MfaExempt()
  @Post('operation-code')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  operationCode(@CurrentUser() user: CurrentUserType) {
    return this.auth.operationCode(user);
  }

  /** « Mes codes de connexion » : canal actuel et autres possibilités. */
  @MfaExempt()
  @Get('my-codes')
  myCodes(@CurrentUser() user: CurrentUserType): Promise<MyCodesDto> {
    return this.auth.myCodes(user);
  }

  /** Changer de canal, 1re étape : un code part vers le nouveau canal. */
  @MfaExempt()
  @Post('my-codes/prepare')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  prepareCodeChannel(
    @CurrentUser() user: CurrentUserType,
    @Body(new ZodValidationPipe(codeChannelPrepareSchema))
    body: z.infer<typeof codeChannelPrepareSchema>,
  ) {
    return this.auth.prepareCodeChannel(user, body.channel);
  }

  /** Changer de canal, 2e étape : le code reçu (ou celui de l'application) le confirme. */
  @MfaExempt()
  @Post('my-codes/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  confirmCodeChannel(
    @CurrentUser() user: CurrentUserType,
    @Body(new ZodValidationPipe(codeChannelConfirmSchema))
    body: z.infer<typeof codeChannelConfirmSchema>,
  ) {
    return this.auth.confirmCodeChannel(user, body.channel, body.code);
  }

  @MfaExempt()
  @Post('mfa/enroll')
  mfaEnroll(@CurrentUser() user: CurrentUserType) {
    return this.auth.mfaEnroll(user);
  }

  @MfaExempt()
  @Post('mfa/verify')
  @HttpCode(204)
  async mfaVerify(
    @CurrentUser() user: CurrentUserType,
    @Body(new ZodValidationPipe(otpBodySchema)) body: z.infer<typeof otpBodySchema>,
  ): Promise<void> {
    await this.auth.mfaVerify(user, body.otp);
  }
}
