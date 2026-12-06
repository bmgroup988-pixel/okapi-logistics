import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, clearTokens, hasRefreshToken, setTokens } from './api';

/** Miroir de MFA_REQUIRED_ROLES (packages/shared/src/permissions.ts) — rôles
 * pour lesquels la double authentification est obligatoire. */
const MFA_REQUIRED_ROLES = ['SUPER_ADMIN', 'ADMIN_DAF'];

export interface Me {
  id: string;
  email: string;
  fullName: string;
  locale: string;
  roles: Array<{ code: string; scopeCountryId: string | null; scopeAgencyId: string | null }>;
  permissions: string[];
  mfaEnabled: boolean;
  authenticatorEnabled: boolean;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

/** Moyens de recevoir un code à usage unique (miroir de CODE_CHANNELS, @okapi/shared). */
export type CodeChannel = 'application' | 'sms' | 'whatsapp' | 'email';
export type MessageChannel = Exclude<CodeChannel, 'application'>;

export const CHANNEL_LABELS: Record<CodeChannel, string> = {
  application: 'application d’authentification',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  email: 'e-mail',
};

/** Connexion : mot de passe juste, un code à 6 chiffres est attendu (LoginCodeStepDto). */
export interface LoginCodeStep {
  step: 'code';
  challengeToken: string;
  channel: CodeChannel;
  destination?: string | null;
  warning?: string;
  channels: Array<{ channel: MessageChannel; destination: string }>;
  authenticator: boolean;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  /** Mot de passe : connecte directement (null), ou renvoie l'étape « code ». */
  login: (email: string, password: string) => Promise<LoginCodeStep | null>;
  /** Deuxième étape : code à 6 chiffres. */
  verifyCode: (challengeToken: string, code: string, channel: CodeChannel) => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: string) => boolean;
  /** Compte fournisseur pur (portail self-service), sans accès staff — docs/11 §7. */
  isSupplierOnly: boolean;
  /** SUPER_ADMIN/ADMIN_DAF sans MFA activée — bloque tout sauf /profile côté API. */
  mfaSetupRequired: boolean;
  /** Recharge /me — à appeler après activation réussie de la MFA. */
  refreshMe: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!hasRefreshToken()) {
        setLoading(false);
        return;
      }
      try {
        setMe(await api<Me>('/me'));
      } catch {
        clearTokens();
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const open = async (tokens: Tokens) => {
    setTokens(tokens.accessToken, tokens.refreshToken);
    setMe(await api<Me>('/me'));
  };

  const login = async (email: string, password: string) => {
    const r = await api<Tokens | LoginCodeStep>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if ('step' in r) return r;
    await open(r);
    return null;
  };

  const verifyCode = async (challengeToken: string, code: string, channel: CodeChannel) => {
    await open(
      await api<Tokens>('/auth/login/verify', {
        method: 'POST',
        body: { challengeToken, code, channel },
      }),
    );
  };

  const logout = async () => {
    const refreshToken = localStorage.getItem('okapi.refresh');
    try {
      if (refreshToken) await api('/auth/logout', { method: 'POST', body: { refreshToken } });
    } catch {
      /* ignore */
    }
    clearTokens();
    setMe(null);
  };

  const can = (perm: string) => !!me?.permissions.includes(perm);
  const isSupplierOnly = can('shipment:read') && !can('parcel:read');
  const mfaSetupRequired =
    !!me && !me.mfaEnabled && me.roles.some((r) => MFA_REQUIRED_ROLES.includes(r.code));

  const refreshMe = async () => {
    setMe(await api<Me>('/me'));
  };

  return (
    <Ctx.Provider
      value={{
        me,
        loading,
        login,
        verifyCode,
        logout,
        can,
        isSupplierOnly,
        mfaSetupRequired,
        refreshMe,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth hors AuthProvider');
  return v;
}
