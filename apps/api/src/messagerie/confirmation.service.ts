import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decryptSecret, totpVerify } from '../common/crypto.util';
import type { Env } from '../config/env.schema';
import { CodesService, type Porteur } from './codes.service';
import { canauxProposes, destinations, type Coordonnees } from './contacts';
import { invalide } from './erreurs';
import { MessagerieService } from './messagerie.service';
import { CANAUX, type Canal } from './modeles';

/** Opérations sensibles confirmées par un code (libellé repris dans le message). */
export const OPERATIONS = {
  mot_de_passe: 'changer le mot de passe',
} as const;
export type Operation = keyof typeof OPERATIONS;

/** Ce qu'il faut savoir d'une personne pour lui demander et vérifier un code. */
export interface Personne {
  porteur: Porteur;
  porteurId: string;
  /** application, sms, whatsapp ou email */
  canal: string;
  coordonnees: Coordonnees;
  langue?: string;
  /** application d'authentification activée : secret chiffré */
  totpSecretChiffre?: string | null;
}

export const estCanalMessage = (c: string): c is Canal => (CANAUX as readonly string[]).includes(c);

/**
 * Confirmation par un code : celui de l'application d'authentification, ou un code envoyé par
 * SMS, WhatsApp ou e-mail selon le choix de la personne. Repris d'OKAPI PAY
 * (messagerie/confirmation.service.ts).
 */
@Injectable()
export class ConfirmationService {
  constructor(
    readonly codes: CodesService,
    readonly messagerie: MessagerieService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Canaux par lesquels on peut joindre cette personne maintenant. */
  proposes(p: Personne) {
    return canauxProposes(p.coordonnees, this.messagerie.canauxOuverts());
  }

  /** Le canal choisi par la personne, s'il est utilisable ; sinon l'application, ou rien. */
  canalEffectif(p: Personne): Canal | 'application' | null {
    if (estCanalMessage(p.canal) && this.proposes(p).some((c) => c.canal === p.canal))
      return p.canal;
    if (p.totpSecretChiffre) return 'application';
    // Canal choisi devenu indisponible, ou pas d'application : premier canal joignable
    return this.proposes(p)[0]?.canal ?? null;
  }

  /** Le code de l'application d'authentification est-il juste ? */
  totpJuste(p: Personne, code: string) {
    if (!p.totpSecretChiffre) return false;
    const secret = decryptSecret(
      p.totpSecretChiffre,
      this.config.get('JWT_ACCESS_SECRET', { infer: true }),
    );
    return totpVerify(secret, code.replace(/\s/g, ''));
  }

  /** Envoie un code par message, sans contrôle de canal (la personne l'a demandé). */
  async envoyer(
    p: Personne,
    canal: Canal,
    objet: string,
    modele: 'code_connexion' | 'code_activation',
  ) {
    const destination = destinations(p.coordonnees)[canal];
    if (!destination || !this.messagerie.ouvert(canal))
      throw invalide('CANAL', 'Ce moyen de recevoir un code n’est pas disponible pour vous');
    return this.codes.emettre({
      porteur: p.porteur,
      porteurId: p.porteurId,
      objet,
      canal,
      destination,
      modele,
      langue: p.langue,
    });
  }

  /** Première étape d'une opération sensible : envoie le code, ou dit d'ouvrir l'application. */
  async demander(p: Personne, operation: Operation) {
    const canal = this.canalEffectif(p);
    if (canal === null) return { canal: null };
    if (canal === 'application') return { canal };
    const destination = destinations(p.coordonnees)[canal]!;
    return this.codes.emettre({
      porteur: p.porteur,
      porteurId: p.porteurId,
      objet: `operation:${operation}`,
      canal,
      destination,
      modele: 'code_operation',
      variables: { operation: OPERATIONS[operation] },
      langue: p.langue,
    });
  }

  /**
   * Vérifie le code d'une opération sensible : code envoyé s'il y en a un en attente, sinon
   * celui de l'application. Sans application ni canal joignable, rien n'est exigé.
   */
  async exiger(p: Personne, operation: Operation, code: string | undefined) {
    const objet = `operation:${operation}`;
    const attente = await this.codes.enAttente(p.porteur, p.porteurId, objet);
    if (!attente && this.canalEffectif(p) === null) return;
    if (!code?.trim())
      throw invalide('CODE_REQUIS', 'Code de confirmation obligatoire pour cette opération');
    if (attente) {
      const r = await this.codes.verifier(p.porteur, p.porteurId, objet, code);
      if (r === 'juste') return;
      if (r === 'faux' || !p.totpSecretChiffre)
        throw invalide('CODE_INCORRECT', 'Code de confirmation incorrect ou expiré');
    }
    if (this.totpJuste(p, code)) return;
    throw invalide('CODE_INCORRECT', 'Code de confirmation incorrect ou expiré');
  }
}
