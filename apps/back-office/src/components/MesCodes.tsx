import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { CHANNEL_LABELS, useAuth, type CodeChannel, type MessageChannel } from '../lib/auth';
import { ChoixCanal } from './ChoixCanal';

interface MyCodes {
  channel: CodeChannel | null;
  authenticator: boolean;
  channels: Array<{ channel: MessageChannel; destination: string }>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : 'Serveur injoignable');

/**
 * « Mes codes de connexion » : la personne choisit où elle reçoit ses codes (application
 * d'authentification, SMS, WhatsApp ou e-mail). Le changement est confirmé par un code reçu par
 * le nouveau moyen : on est sûr qu'il arrive avant de s'en servir. Le numéro est celui de la
 * fiche (saisi par un administrateur, page Utilisateurs) ; l'e-mail est l'identifiant de
 * connexion. Repris d'OKAPI PAY.
 */
export function MesCodes() {
  const { refreshMe } = useAuth();
  const [state, setState] = useState<MyCodes | null>(null);
  const [choice, setChoice] = useState<CodeChannel | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<MyCodes>('/auth/my-codes')
      .then(setState)
      .catch((e: unknown) => setError(message(e)));
  }, []);

  async function prepare(c: CodeChannel) {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      const r = await api<{ destination?: string | null }>('/auth/my-codes/prepare', {
        method: 'POST',
        body: { channel: c },
      });
      setChoice(c);
      setCode('');
      setSent(
        r.destination
          ? `Code envoyé par ${CHANNEL_LABELS[c]} ${c === 'email' ? 'à' : 'au'} ${r.destination}. Saisissez-le pour confirmer.`
          : c === 'application'
            ? 'Saisissez le code affiché dans votre application d’authentification.'
            : `Saisissez le dernier code reçu par ${CHANNEL_LABELS[c]}.`,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!choice) return;
    setError(null);
    setBusy(true);
    try {
      await api('/auth/my-codes/confirm', {
        method: 'POST',
        body: { channel: choice, code: code.replace(/\s/g, '') },
      });
      setDone(`Vos codes arriveront désormais par ${CHANNEL_LABELS[choice]}.`);
      setChoice(null);
      setSent(null);
      setState(await api<MyCodes>('/auth/my-codes'));
      // La double authentification peut venir d'être mise en place (rôle qui l'exige)
      await refreshMe();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const options = state
    ? [
        ...(state.authenticator
          ? [{ canal: 'application' as const, detail: 'Google Authenticator ou autre' }]
          : []),
        ...state.channels.map((c) => ({ canal: c.channel, detail: c.destination })),
      ]
    : [];

  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <h3>Mes codes de connexion</h3>
      <form onSubmit={confirm} style={{ display: 'grid', gap: 8 }}>
        {!state ? (
          <p className="muted">{error ?? 'Chargement…'}</p>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Vos codes arrivent aujourd’hui par{' '}
              <b>
                {state.channel
                  ? CHANNEL_LABELS[state.channel]
                  : 'aucun moyen (pas de double authentification)'}
              </b>
              .
            </p>
            {options.length === 0 ? (
              <p className="muted">
                Aucun moyen disponible pour l’instant : demandez à un administrateur d’enregistrer
                votre numéro de téléphone sur votre fiche, ou configurez une application
                d’authentification ci-dessus.
              </p>
            ) : (
              <ChoixCanal
                titre="Recevoir mes codes par :"
                options={options}
                actif={state.channel}
                occupe={busy}
                verrouilleActif
                action={(o) =>
                  o.canal === state.channel
                    ? 'Actuel'
                    : o.canal === choice && o.canal !== 'application'
                      ? 'Renvoyer'
                      : 'Choisir'
                }
                onChoisir={(c) => void prepare(c)}
              />
            )}
            {sent && (
              <>
                <p className="muted" style={{ margin: 0 }}>
                  {sent}
                </p>
                <div className="field">
                  <label htmlFor="code-canal">Code à 6 chiffres</label>
                  <input
                    id="code-canal"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={7}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    autoFocus
                  />
                </div>
                <button
                  className="btn primary"
                  disabled={busy || !/^\d{6}$/.test(code.replace(/\s/g, ''))}
                >
                  Confirmer
                </button>
              </>
            )}
            {done && <p style={{ color: 'var(--ok)', margin: 0 }}>{done}</p>}
            {error && <p className="error">{error}</p>}
          </>
        )}
      </form>
    </div>
  );
}
