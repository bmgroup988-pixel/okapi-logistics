/**
 * Choix du moyen de recevoir un code : une ligne par canal (application d'authentification, SMS,
 * WhatsApp, e-mail), avec son icône, sa couleur et le numéro ou l'adresse masqués. La ligne du
 * canal en cours est marquée ; la toucher renvoie le code. Même fichier dans le back-office et le
 * portail (et OKAPI Logistics) : le garder identique.
 */

export type CanalChoix = 'application' | 'sms' | 'whatsapp' | 'email';

export interface OptionCanal {
  canal: CanalChoix;
  /** numéro ou adresse masqués, ou précision (« Google Authenticator… ») */
  detail?: string;
}

const NOMS: Record<CanalChoix, string> = {
  application: 'Application d’authentification',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
};

export function IconeCanal({ canal }: { canal: CanalChoix }) {
  const commun = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };
  switch (canal) {
    case 'sms':
      return (
        <svg {...commun}>
          <path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-4.5 3.5v-3.5H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" />
          <path d="M8 11h.01M12 11h.01M16 11h.01" strokeWidth={2.6} />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg {...commun}>
          <path d="M3.6 20.4l1.2-4.1a8.4 8.4 0 1 1 3.1 3z" />
          <path d="M9 8.6c.2-.5.5-.6.8-.6h.5c.2 0 .4.1.5.4l.6 1.5c.1.2 0 .5-.1.6l-.5.6c.6 1.2 1.6 2.1 2.8 2.7l.6-.6c.2-.2.4-.2.6-.1l1.5.7c.2.1.3.3.3.5v.5c0 .3-.2.6-.6.8-.6.3-1.4.4-2.3.1-2.2-.8-4-2.6-4.8-4.8-.3-.9-.2-1.7.1-2.3z" />
        </svg>
      );
    case 'email':
      return (
        <svg {...commun}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
        </svg>
      );
    default:
      return (
        <svg {...commun}>
          <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
          <path d="M11 18.5h2" />
          <path d="m9.5 10.5 1.8 1.8 3.2-3.3" />
        </svg>
      );
  }
}

/**
 * `actif` : canal par lequel le code est attendu ; `action` : texte à droite de chaque ligne
 * (par défaut « Renvoyer » sur la ligne active, « Recevoir » sur les autres).
 */
export function ChoixCanal({
  titre,
  options,
  actif,
  occupe,
  onChoisir,
  action,
  verrouilleActif,
}: {
  titre: string;
  options: OptionCanal[];
  actif?: CanalChoix | null;
  occupe?: boolean;
  onChoisir: (c: CanalChoix) => void;
  action?: (o: OptionCanal, estActif: boolean) => string;
  /** la ligne active ne se touche pas (choix déjà en place) */
  verrouilleActif?: boolean;
}) {
  if (options.length === 0) return null;
  return (
    <fieldset className="choix-canal">
      <legend>{titre}</legend>
      <ul>
        {options.map((o) => {
          const estActif = o.canal === actif;
          const libelle = action
            ? action(o, estActif)
            : estActif
              ? o.canal === 'application'
                ? 'En cours'
                : 'Renvoyer'
              : o.canal === 'application'
                ? 'Utiliser'
                : 'Recevoir';
          return (
            <li key={o.canal}>
              <button
                type="button"
                className={`canal-option${estActif ? ' actif' : ''}`}
                data-canal={o.canal}
                aria-pressed={estActif}
                disabled={occupe || (estActif && (verrouilleActif || o.canal === 'application'))}
                onClick={() => onChoisir(o.canal)}
              >
                <span className="canal-icone">
                  <IconeCanal canal={o.canal} />
                </span>
                <span className="canal-texte">
                  <strong>{NOMS[o.canal]}</strong>
                  {o.detail && <small>{o.detail}</small>}
                </span>
                <span className="canal-action">{libelle}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
