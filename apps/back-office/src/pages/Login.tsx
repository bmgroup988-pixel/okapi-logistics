import { useState } from 'react';
import {
  CHANNEL_LABELS,
  useAuth,
  type CodeChannel,
  type LoginCodeStep,
  type MessageChannel,
} from '../lib/auth';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApplyBrandColors, useBranding } from '../lib/branding';
import { ChoixCanal } from '../components/ChoixCanal';
import { Footer } from '../components/Footer';
import { InstallPrompt } from '../components/InstallPrompt';
import { OkapiLoader } from '../components/OkapiLoader';

/** « par SMS au +243 81•••••01 » */
const where = (channel: MessageChannel, destination: string) =>
  `par ${CHANNEL_LABELS[channel]} ${channel === 'email' ? 'à' : 'au'} ${destination}`;

/**
 * Connexion en deux temps : mot de passe, puis — si la personne a une double authentification —
 * code à 6 chiffres, lu dans l'application d'authentification ou reçu par SMS, WhatsApp ou
 * e-mail (repris d'OKAPI PAY). La personne peut changer de moyen pendant l'étape du code.
 */
export function Login() {
  const { login, verifyCode } = useAuth();
  const { t } = useT();
  const { data: branding } = useBranding();
  useApplyBrandColors();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<LoginCodeStep | null>(null);
  /** d'où vient le code attendu, et où il est parti */
  const [channel, setChannel] = useState<CodeChannel>('application');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown) => {
    setError(err instanceof Error ? err.message : 'Échec de connexion');
    // Étape expirée (5 minutes) : retour au mot de passe
    if (err instanceof ApiError && err.code === 'CHALLENGE_EXPIRED') setStep(null);
  };

  /** « Recevoir le code par SMS / WhatsApp / e-mail » */
  const receiveBy = async (c: MessageChannel) => {
    if (!step) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const r = await api<{ destination: string | null }>('/auth/login/send-code', {
        method: 'POST',
        body: { challengeToken: step.challengeToken, channel: c },
      });
      setChannel(c);
      setSentTo(r.destination ? where(c, r.destination) : null);
      setCode('');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (step) {
        await verifyCode(step.challengeToken, code.replace(/\s/g, ''), channel);
        return;
      }
      const r = await login(email, password);
      if (r) {
        setStep(r);
        setCode('');
        setPassword('');
        setChannel(r.channel);
        setSentTo(
          r.channel !== 'application' && r.destination ? where(r.channel, r.destination) : null,
        );
        setInfo(r.warning ?? null);
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  // Bouton actif seulement quand la saisie est complète
  const ready = step ? /^\d{6}$/.test(code.replace(/\s/g, '')) : !!email && !!password;

  return (
    <div className="login-wrap">
      <div className="login-center">
      <InstallPrompt />
      <form className="login-card" onSubmit={submit}>
        {branding?.logoUrl ? (
          <img src={branding.logoUrl} alt="Logo" className="logo" style={{ objectFit: 'contain', background: '#fff' }} />
        ) : (
          <div className="logo" />
        )}
        <h2 style={{ marginTop: 0 }}>{t('app.title')}</h2>
        {!step ? (
          <>
            <div className="field">
              <label htmlFor="email">{t('auth.email')}</label>
              <input
                id="email"
                type="email"
                value={email}
                autoComplete="username"
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pw">{t('auth.password')}</label>
              <input
                id="pw"
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </>
        ) : (
          <>
            <p>
              {channel === 'application'
                ? 'Ouvrez votre application d’authentification et saisissez le code OKAPI Logistics.'
                : sentTo
                  ? `Code envoyé ${sentTo}. Il est valable 10 minutes.`
                  : `Saisissez le dernier code reçu par ${CHANNEL_LABELS[channel]}.`}
            </p>
            {info && <p className="muted">{info}</p>}
            <div className="field">
              <label htmlFor="otp">{t('auth.otp')}</label>
              <input
                id="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                autoFocus
              />
            </div>
          </>
        )}
        <button
          className="btn primary"
          style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          disabled={busy || !ready}
        >
          {busy ? (
            <>
              <OkapiLoader size={18} tone="white" label="Connexion en cours" />
              <span>Connexion…</span>
            </>
          ) : step ? (
            'Valider le code'
          ) : (
            t('auth.login')
          )}
        </button>
        {step && (step.channels.length > 0 || step.authenticator) && (
          <ChoixCanal
            titre="Recevoir le code par :"
            options={[
              ...(step.authenticator
                ? [{ canal: 'application' as const, detail: 'Google Authenticator, Microsoft…' }]
                : []),
              ...step.channels.map((c) => ({ canal: c.channel, detail: c.destination })),
            ]}
            actif={channel}
            occupe={busy}
            onChoisir={(c) => {
              if (c === 'application') {
                setChannel('application');
                setSentTo(null);
                setCode('');
              } else void receiveBy(c);
            }}
          />
        )}
        {step && (
          <button
            type="button"
            className="btn"
            style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
            onClick={() => {
              setStep(null);
              setError(null);
              setInfo(null);
            }}
          >
            ← Revenir au mot de passe
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </form>
      </div>
      <Footer />
    </div>
  );
}
