import type { Canal } from './modeles';
import { masquer, normaliserEmail, normaliserTelephone } from './telephone';

export interface Coordonnees {
  telephone?: string | null;
  email?: string | null;
  /** pays de la personne (ou de son agence) pour les numéros écrits sans indicatif */
  pays?: string | null;
}

/** Où chaque canal peut joindre la personne (numéro international, adresse), s'il le peut. */
export function destinations(c: Coordonnees): Partial<Record<Canal, string>> {
  const tel = normaliserTelephone(c.telephone, c.pays);
  const email = normaliserEmail(c.email);
  return {
    ...(tel ? { sms: tel, whatsapp: tel } : {}),
    ...(email ? { email } : {}),
  };
}

/** Canaux proposables : ouverts chez nous ET joignables pour la personne (adresse masquée). */
export function canauxProposes(c: Coordonnees, ouverts: readonly Canal[]) {
  const d = destinations(c);
  return ouverts
    .filter((canal) => d[canal])
    .map((canal) => ({ canal, destination: masquer(canal, d[canal]!) }));
}
