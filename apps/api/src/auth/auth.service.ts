import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  permissionsForRoles,
  ROLE_CODES,
  type MeDto,
  type AuthTokensDto,
  type CodeChannelOptionDto,
  type Locale,
  type LoginResultDto,
  type LoginCodeStepDto,
  type MyCodesDto,
  type RoleCode,
} from '@okapi/shared';
import { createHmac } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import {
  decryptSecret,
  encryptSecret,
  generateBase32Secret,
  jwtSign,
  jwtVerify,
  randomTokenB64Url,
  sha256Hex,
  totpAuthUri,
  totpVerify,
} from '../common/crypto.util';
import type { Env } from '../config/env.schema';
import { CodesService } from '../messagerie/codes.service';
import {
  ConfirmationService,
  estCanalMessage,
  type Personne,
} from '../messagerie/confirmation.service';
import { codeErreur, invalide } from '../messagerie/erreurs';
import type { Canal } from '../messagerie/modeles';
import { PrismaService } from '../prisma/prisma.service';
import type { CurrentUser } from './current-user';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
/** Jeton de l'étape « code » de la connexion : 5 minutes. */
const AUD_LOGIN_CODE = 'okapi-login-code';
const CHALLENGE_TTL_S = 300;

interface LoginContext {
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly config: ConfigService<Env, true>,
    private readonly codes: CodesService,
    private readonly confirmation: ConfirmationService,
  ) {}

  private get masterKey(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }

  /* ------------------------------------------------------------------ login */
  /**
   * Connexion en deux temps : mot de passe, puis — si la personne a une double authentification
   * (application ou canal de message) — code à 6 chiffres (`step: 'code'`).
   */
  async login(
    email: string,
    password: string,
    otp: string | undefined,
    ctx: LoginContext,
  ): Promise<LoginResultDto> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    const genericFail = new UnauthorizedException({
      error: { code: 'UNAUTHENTICATED', message: 'Identifiants invalides' },
    });

    if (!user || !user.isActive || user.deletedAt) {
      await this.audit.record({
        action: 'LOGIN_FAILED',
        entityType: 'user',
        actorLabel: email,
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      throw genericFail;
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Compte temporairement verrouillé' },
      });
    }

    const ok = await this.passwords.verify(user.passwordHash, password);
    if (!ok) {
      await this.recordFailure(user, email, ctx);
      throw genericFail;
    }

    // Ancien envoi en une fois (mot de passe + code de l'application) : toujours accepté.
    if (otp && user.totpEnabled) {
      const secret = user.totpSecretEnc ? decryptSecret(user.totpSecretEnc, this.masterKey) : '';
      if (!secret || !totpVerify(secret, otp)) {
        await this.recordFailure(user, `${email} (OTP)`, ctx);
        throw genericFail;
      }
      return this.finishLogin(user, ctx);
    }

    // Deuxième étape : code de l'application d'authentification, ou code envoyé par SMS,
    // WhatsApp ou e-mail selon le choix de la personne (« Mes codes de connexion »).
    if (user.totpEnabled || estCanalMessage(user.codeChannel)) {
      const p = await this.personne(user);
      const canal = this.confirmation.canalEffectif(p);
      if (canal !== null) {
        const step: LoginCodeStepDto = {
          step: 'code',
          challengeToken: jwtSign(
            { sub: user.id, aud: AUD_LOGIN_CODE },
            this.challengeKey,
            CHALLENGE_TTL_S,
          ),
          channel: canal,
          channels: this.options(p),
          authenticator: user.totpEnabled,
        };
        if (canal !== 'application') Object.assign(step, await this.sendLoginCodeSoft(p, canal));
        return step;
      }
      // Canal choisi fermé, aucun autre moyen et pas d'application : rien à demander.
    }

    return this.finishLogin(user, ctx);
  }

  /** Connexion réussie : compteurs remis à zéro, session ouverte, audit. */
  private async finishLogin(user: { id: string; email: string }, ctx: LoginContext) {
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const session = await this.issueSession(user.id, user.email, ctx);
    await this.audit.record({
      action: 'LOGIN',
      entityType: 'user',
      entityId: user.id,
      actorUserId: user.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return session;
  }

  /** Échec (mot de passe ou code) : après 5, le compte est verrouillé 15 minutes. */
  private async recordFailure(
    user: { id: string; failedLoginCount: number },
    label: string,
    ctx: LoginContext,
  ) {
    const failed = user.failedLoginCount + 1;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: failed,
        lockedUntil:
          failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    await this.audit.record({
      action: 'LOGIN_FAILED',
      entityType: 'user',
      entityId: user.id,
      actorLabel: label,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
  }

  /* ------------------------------------------------ codes à usage unique (OTP) */
  /**
   * Clé du jeton de l'étape « code » : dérivée de la clé des jetons d'accès mais distincte,
   * pour qu'un jeton d'étape ne puisse jamais servir de jeton d'accès.
   */
  private get challengeKey(): string {
    return createHmac('sha256', this.masterKey).update('okapi:login-code:v1').digest('hex');
  }

  /** Pays de la personne (agence ou pays de ses rôles), pour les numéros sans indicatif. */
  private async countryOf(userId: string): Promise<string | null> {
    const role = await this.prisma.userRole.findFirst({
      where: { userId, OR: [{ scopeAgencyId: { not: null } }, { scopeCountryId: { not: null } }] },
      include: { agency: { include: { country: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (role?.agency) return role.agency.country.iso2;
    if (role?.scopeCountryId) {
      const c = await this.prisma.country.findUnique({ where: { id: role.scopeCountryId } });
      return c?.iso2 ?? null;
    }
    return null;
  }

  /** La personne vue par le service des codes (canal, coordonnées, application). */
  async personne(user: {
    id: string;
    email: string;
    phone: string | null;
    codeChannel: string;
    defaultLocale: string;
    totpEnabled: boolean;
    totpSecretEnc: string | null;
  }): Promise<Personne> {
    return {
      porteur: 'personnel',
      porteurId: user.id,
      canal: user.codeChannel,
      coordonnees: {
        telephone: user.phone,
        email: user.email,
        pays: user.phone && !/^\s*(\+|00)/.test(user.phone) ? await this.countryOf(user.id) : null,
      },
      langue: user.defaultLocale,
      totpSecretChiffre: user.totpEnabled ? user.totpSecretEnc : null,
    };
  }

  private options(p: Personne): CodeChannelOptionDto[] {
    return this.confirmation
      .proposes(p)
      .map((c) => ({ channel: c.canal, destination: c.destination }));
  }

  /** Envoie le code de connexion ; une attente (code déjà parti) n'empêche pas de le taper. */
  private async sendLoginCodeSoft(p: Personne, canal: Canal) {
    try {
      const r = await this.confirmation.envoyer(p, canal, 'connexion', 'code_connexion');
      return { destination: r.destination };
    } catch (e) {
      const err = codeErreur(e);
      if (err?.code === 'ATTENDRE' || err?.code === 'TROP_DE_CODES')
        return { destination: null, warning: err.message };
      throw e;
    }
  }

  /** Jeton de l'étape « code » : vérifié, puis le compte (actif, non verrouillé). */
  private async userFromChallenge(challengeToken: string) {
    const expired = new UnauthorizedException({
      error: {
        code: 'CHALLENGE_EXPIRED',
        message: 'Étape expirée : reconnectez-vous avec votre mot de passe',
      },
    });
    let claims: { sub?: string; aud?: string };
    try {
      claims = jwtVerify<{ sub: string; aud: string }>(challengeToken, this.challengeKey);
    } catch {
      throw expired;
    }
    if (claims.aud !== AUD_LOGIN_CODE || !claims.sub) throw expired;
    const user = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user || !user.isActive || user.deletedAt) throw expired;
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Compte temporairement verrouillé' },
      });
    }
    return user;
  }

  /** « Recevoir le code par SMS / WhatsApp / e-mail » pendant l'étape du code. */
  async sendLoginCode(challengeToken: string, channel: Canal) {
    const user = await this.userFromChallenge(challengeToken);
    const r = await this.confirmation.envoyer(
      await this.personne(user),
      channel,
      'connexion',
      'code_connexion',
    );
    return { channel, destination: r.destination };
  }

  /** Deuxième étape : code à 6 chiffres (message en attente, sinon application). */
  async verifyLoginCode(
    challengeToken: string,
    code: string,
    channel: 'application' | Canal | undefined,
    ctx: LoginContext,
  ): Promise<AuthTokensDto> {
    const user = await this.userFromChallenge(challengeToken);
    const p = await this.personne(user);
    const attente =
      channel !== 'application'
        ? await this.codes.enAttente('personnel', user.id, 'connexion')
        : null;
    if (attente) {
      const r = await this.codes.verifier('personnel', user.id, 'connexion', code);
      if (r !== 'juste') {
        await this.recordFailure(user, `${user.email} (code ${attente.channel})`, ctx);
        throw new UnauthorizedException({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Code incorrect ou expiré : vérifiez le dernier message reçu',
          },
        });
      }
      return this.finishLogin(user, ctx);
    }
    if (!this.confirmation.totpJuste(p, code)) {
      await this.recordFailure(user, `${user.email} (OTP)`, ctx);
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Code incorrect ou expiré' },
      });
    }
    return this.finishLogin(user, ctx);
  }

  /** « Mes codes de connexion » : où la personne reçoit ses codes, et les autres possibilités. */
  async myCodes(current: CurrentUser): Promise<MyCodesDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    const p = await this.personne(user);
    return {
      // Sans application ni canal choisi, la connexion ne demande pas de code
      channel:
        user.totpEnabled || estCanalMessage(user.codeChannel)
          ? this.confirmation.canalEffectif(p)
          : null,
      authenticator: user.totpEnabled,
      channels: this.options(p),
    };
  }

  /** Changer de canal, 1re étape : un code part vers le nouveau canal pour prouver qu'il arrive. */
  async prepareCodeChannel(current: CurrentUser, channel: 'application' | Canal) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    if (channel === 'application') {
      if (!user.totpEnabled)
        throw invalide(
          'APPLICATION',
          'Application pas encore enregistrée : configurez-la d’abord (« Double authentification »)',
        );
      return { channel: 'application' as const };
    }
    return this.confirmation.envoyer(
      await this.personne(user),
      channel,
      `activation:${channel}`,
      'code_activation',
    );
  }

  /** Changer de canal, 2e étape : le code reçu (ou celui de l'application) le confirme. */
  async confirmCodeChannel(current: CurrentUser, channel: 'application' | Canal, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    if (channel === 'application') {
      if (!this.confirmation.totpJuste(await this.personne(user), code))
        throw invalide('CODE_INCORRECT', 'Code de l’application incorrect');
    } else {
      const r = await this.codes.verifier('personnel', user.id, `activation:${channel}`, code);
      if (r !== 'juste') throw invalide('CODE_INCORRECT', 'Code incorrect ou expiré');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { codeChannel: channel } });
    await this.audit.record({
      action: 'UPDATE',
      entityType: 'user',
      entityId: user.id,
      actorUserId: user.id,
      before: { codeChannel: user.codeChannel },
      after: { codeChannel: channel },
    });
    return { channel };
  }

  /** Code pour confirmer une opération sensible (changer son mot de passe). */
  async operationCode(current: CurrentUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    return this.confirmation.demander(await this.personne(user), 'mot_de_passe');
  }

  /* ---------------------------------------------------------------- refresh */
  async refresh(rawRefreshToken: string, ctx: LoginContext): Promise<AuthTokensDto> {
    const hash = sha256Hex(rawRefreshToken);
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt < new Date() ||
      !session.user.isActive
    ) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Session invalide ou expirée' },
      });
    }

    // rotation à usage unique
    const next = await this.issueSession(session.userId, session.user.email, ctx);
    await this.prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    return next;
  }

  async logout(rawRefreshToken: string): Promise<void> {
    const hash = sha256Hex(rawRefreshToken);
    await this.prisma.userSession.updateMany({
      where: { refreshTokenHash: hash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async issueSession(
    userId: string,
    email: string,
    ctx: LoginContext,
  ): Promise<AuthTokensDto> {
    const raw = randomTokenB64Url(48);
    const session = await this.prisma.userSession.create({
      data: {
        userId,
        refreshTokenHash: sha256Hex(raw),
        userAgent: ctx.userAgent ?? null,
        ip: ctx.ip ?? null,
        expiresAt: new Date(Date.now() + this.tokens.refreshTtl * 1000),
      },
    });
    return {
      accessToken: this.tokens.signAccess({ sub: userId, email, sid: session.id }),
      refreshToken: raw,
      expiresIn: this.tokens.accessTtl,
    };
  }

  /* ---------------------------------------------------- contexte utilisateur */
  async loadUserContext(userId: string, sessionId: string | null): Promise<CurrentUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: true } } },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Compte introuvable ou désactivé' },
      });
    }

    const roleCodes = user.roles.map((r) => r.role.code);
    const validRoleCodes = roleCodes.filter((c): c is RoleCode =>
      (ROLE_CODES as readonly string[]).includes(c),
    );
    // Rôles "non scopés par défaut" (pays/agence) traités comme globaux —
    // AGENT_FRET et FOURNISSEUR sont toujours explicitement scopés (agence,
    // resp. fournisseur), jamais globaux par absence de scope (docs/11 §5).
    const isGlobal =
      roleCodes.includes('SUPER_ADMIN') ||
      user.roles.some(
        (r) =>
          r.role.code !== 'AGENT_FRET' &&
          r.role.code !== 'FOURNISSEUR' &&
          !r.scopeCountryId &&
          !r.scopeAgencyId,
      );

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      locale: user.defaultLocale,
      roleCodes,
      permissions: permissionsForRoles(validRoleCodes),
      mfaEnabled: await this.mfaActive(user),
      scope: {
        isGlobal,
        countryIds: unique(user.roles.map((r) => r.scopeCountryId).filter(Boolean) as string[]),
        agencyIds: unique(user.roles.map((r) => r.scopeAgencyId).filter(Boolean) as string[]),
        supplierIds: unique(
          user.roles.map((r) => r.scopeSupplierId).filter(Boolean) as string[],
        ),
      },
      sessionId,
    };
  }

  async me(user: CurrentUser): Promise<MeDto> {
    const full = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { roles: { include: { role: true } } },
    });
    return {
      id: full.id,
      email: full.email,
      fullName: full.fullName,
      locale: (full.defaultLocale as Locale) ?? 'fr',
      roles: full.roles.map((r) => ({
        code: r.role.code,
        scopeCountryId: r.scopeCountryId,
        scopeAgencyId: r.scopeAgencyId,
        scopeSupplierId: r.scopeSupplierId,
      })),
      permissions: [...user.permissions],
      mfaEnabled: await this.mfaActive(full),
      authenticatorEnabled: full.totpEnabled,
    };
  }

  /**
   * Double authentification en place : application d'authentification, ou codes reçus par un
   * canal de message choisi et joignable (un canal fermé ne compte pas).
   */
  private async mfaActive(user: Parameters<AuthService['personne']>[0]): Promise<boolean> {
    if (user.totpEnabled) return true;
    if (!estCanalMessage(user.codeChannel)) return false;
    const canal = this.confirmation.canalEffectif(await this.personne(user));
    return canal !== null && canal !== 'application';
  }

  /**
   * Changement de mot de passe par l'utilisateur lui-même — exige l'actuel, et un code de
   * confirmation (application ou message) dès que la personne peut en recevoir un.
   */
  async changePassword(
    user: CurrentUser,
    currentPassword: string,
    newPassword: string,
    code?: string,
  ): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const ok = await this.passwords.verify(row.passwordHash, currentPassword);
    if (!ok) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Mot de passe actuel incorrect' },
      });
    }
    await this.confirmation.exiger(await this.personne(row), 'mot_de_passe', code);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await this.passwords.hash(newPassword) },
    });
    await this.audit.record({
      action: 'UPDATE',
      entityType: 'user',
      entityId: user.id,
      actorUserId: user.id,
      after: { passwordChanged: true },
    });
  }

  /* ---------------------------------------------------------------- MFA / TOTP */
  async mfaEnroll(user: CurrentUser): Promise<{ secret: string; otpauthUri: string }> {
    const secret = generateBase32Secret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpSecretEnc: encryptSecret(secret, this.masterKey), totpEnabled: false },
    });
    return { secret, otpauthUri: totpAuthUri(secret, user.email) };
  }

  async mfaVerify(user: CurrentUser, otp: string): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!row.totpSecretEnc) {
      throw new ForbiddenException({
        error: { code: 'CONFLICT', message: 'Aucun secret MFA en cours d’enrôlement' },
      });
    }
    const secret = decryptSecret(row.totpSecretEnc, this.masterKey);
    if (!totpVerify(secret, otp)) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Code invalide' },
      });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
    await this.audit.record({
      action: 'UPDATE',
      entityType: 'user',
      entityId: user.id,
      actorUserId: user.id,
      after: { totpEnabled: true },
    });
  }
}

function unique<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}
