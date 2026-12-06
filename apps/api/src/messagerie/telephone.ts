/**
 * Numéros de téléphone au format international (+243812345678) pour l'envoi des SMS et des
 * messages WhatsApp. Les rapports et les guichets écrivent les numéros de mille façons
 * (« 0812 345 678 », « 00243… », « +229 01 90… ») : on les ramène à une seule forme.
 */

/** Indicatif téléphonique des pays où OKAPI travaille ou livre. */
const INDICATIFS: Record<string, string> = {
  CD: '243',
  CG: '242',
  BJ: '229',
  TG: '228',
  CI: '225',
  BF: '226',
  ML: '223',
  NE: '227',
  SN: '221',
  CM: '237',
  GA: '241',
  TD: '235',
  CF: '236',
  GQ: '240',
  RW: '250',
  BI: '257',
  UG: '256',
  KE: '254',
  TZ: '255',
  ZM: '260',
  AO: '244',
  ZA: '27',
  NG: '234',
  GH: '233',
  FR: '33',
  BE: '32',
  CN: '86',
  AE: '971',
  TR: '90',
};

/**
 * Pays où le 0 du début fait partie du numéro (il reste après l'indicatif) : Bénin (numéros à
 * 10 chiffres « 01… » depuis 2024) et Côte d'Ivoire (10 chiffres depuis 2021).
 */
const ZERO_GARDE = new Set(['BJ', 'CI']);

/**
 * Forme internationale « +indicatifnuméro », ou null si le numéro est inutilisable.
 * `pays` (code ISO à 2 lettres) sert pour les numéros écrits sans indicatif.
 */
export function normaliserTelephone(brut: string | null | undefined, pays?: string | null) {
  if (!brut) return null;
  let n = brut.trim().replace(/[\s.\-()/]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  if (n.startsWith('+')) {
    const chiffres = n.slice(1);
    return /^\d{8,15}$/.test(chiffres) ? `+${chiffres}` : null;
  }
  if (!/^\d{6,14}$/.test(n)) return null;
  const code = pays?.toUpperCase() ?? '';
  const indicatif = INDICATIFS[code];
  // Déjà écrit avec l'indicatif, sans le + (243812345678)
  if (indicatif && n.startsWith(indicatif) && n.length >= indicatif.length + 8) return `+${n}`;
  if (!indicatif) return null;
  const national = n.startsWith('0') && !ZERO_GARDE.has(code) ? n.slice(1) : n;
  return national.length >= 7 ? `+${indicatif}${national}` : null;
}

/** Adresse e-mail plausible, en minuscules, ou null. */
export function normaliserEmail(brut: string | null | undefined) {
  const e = brut?.trim().toLowerCase();
  return e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
}

/** « +243 81•••••78 » : assez pour reconnaître son numéro, pas assez pour le relever. */
export function masquerTelephone(tel: string) {
  if (tel.length < 8) return '•••';
  return `${tel.slice(0, 4)} ${tel.slice(4, 6)}${'•'.repeat(Math.max(3, tel.length - 8))}${tel.slice(-2)}`;
}

/** « pa•••@gmail.com » */
export function masquerEmail(email: string) {
  const [nom = '', domaine = ''] = email.split('@');
  return `${nom.slice(0, 2)}•••@${domaine}`;
}

export const masquer = (canal: string, destination: string) =>
  canal === 'email' ? masquerEmail(destination) : masquerTelephone(destination);
