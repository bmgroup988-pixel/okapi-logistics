/**
 * Textes des messages. Courts (un SMS = 160 caractères), sans accent superflu dans les SMS
 * (certains téléphones les remplacent mal), et jamais d'autre information sensible que le code.
 * WhatsApp exige des modèles approuvés à l'avance : le nom de chaque modèle et l'ordre de ses
 * variables sont repris tels quels chez le fournisseur. Repris d'OKAPI PAY (messagerie/modeles.ts).
 */
export type Canal = 'sms' | 'whatsapp' | 'email';
export const CANAUX: readonly Canal[] = ['sms', 'whatsapp', 'email'];

export type Modele = 'code_connexion' | 'code_operation' | 'code_activation';

export interface VariablesModele {
  code_connexion: { code: string };
  code_operation: { code: string; operation: string };
  code_activation: { code: string };
}

/** Ordre des variables des modèles WhatsApp (repris chez le fournisseur). */
export const VARIABLES_WHATSAPP: Record<Modele, string[]> = {
  code_connexion: ['code'],
  code_operation: ['code'],
  code_activation: ['code'],
};

type Langue = 'fr' | 'en';

const TEXTES: {
  [M in Modele]: Record<Langue, (v: VariablesModele[M]) => { sujet: string; texte: string }>;
} = {
  code_connexion: {
    fr: (v) => ({
      sujet: `${v.code} : votre code de connexion OKAPI Logistics`,
      texte: `OKAPI Logistics : votre code de connexion est ${v.code}. Valable 10 minutes. Ne le donnez a personne, meme a un agent OKAPI.`,
    }),
    en: (v) => ({
      sujet: `${v.code}: your OKAPI Logistics sign-in code`,
      texte: `OKAPI Logistics: your sign-in code is ${v.code}. Valid for 10 minutes. Never share it, not even with OKAPI staff.`,
    }),
  },
  code_operation: {
    fr: (v) => ({
      sujet: `${v.code} : code de confirmation OKAPI Logistics`,
      texte: `OKAPI Logistics : code ${v.code} pour confirmer "${v.operation}". Valable 10 minutes. Si ce n'est pas vous, changez votre mot de passe.`,
    }),
    en: (v) => ({
      sujet: `${v.code}: OKAPI Logistics confirmation code`,
      texte: `OKAPI Logistics: code ${v.code} to confirm "${v.operation}". Valid for 10 minutes. If this wasn't you, change your password.`,
    }),
  },
  code_activation: {
    fr: (v) => ({
      sujet: `${v.code} : confirmez la réception de vos codes OKAPI Logistics`,
      texte: `OKAPI Logistics : tapez ${v.code} pour recevoir desormais vos codes ici. Valable 10 minutes.`,
    }),
    en: (v) => ({
      sujet: `${v.code}: confirm where you receive your OKAPI Logistics codes`,
      texte: `OKAPI Logistics: enter ${v.code} to receive your codes here from now on. Valid for 10 minutes.`,
    }),
  },
};

export function rediger<M extends Modele>(modele: M, langue: string, v: VariablesModele[M]) {
  const l: Langue = langue === 'en' ? 'en' : 'fr';
  return TEXTES[modele][l](v);
}
