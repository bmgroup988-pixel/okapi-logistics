import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { conflit, erreur } from './erreurs';
import { CANAUX, rediger, type Canal, type Modele, type VariablesModele } from './modeles';
import { masquer } from './telephone';

export type Fournisseur = 'aucun' | 'essai';

export interface MessageEssai {
  canal: Canal;
  destination: string;
  modele: Modele;
  sujet: string;
  texte: string;
  le: Date;
}

export interface Envoi<M extends Modele> {
  canal: Canal;
  /** numéro international (+243…) ou adresse e-mail, déjà vérifiés */
  destination: string;
  modele: M;
  variables: VariablesModele[M];
  langue?: string;
  /** ce que le message concerne, pour le journal (personnel…) */
  objet?: string;
  objetId?: string;
}

export const LIBELLES: Record<Canal, string> = {
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  email: 'e-mail',
};

/**
 * Envoi des SMS, messages WhatsApp et e-mails des codes à usage unique par un branchement
 * unique : chaque canal est confié à un fournisseur réglé dans l'environnement du serveur
 * (MESSAGERIE_SMS, MESSAGERIE_WHATSAPP, MESSAGERIE_EMAIL). Tant qu'aucun fournisseur n'est
 * branché, le mode « essai » garde les messages sur le serveur (rien ne part) ; en production,
 * un canal sans fournisseur est fermé et n'est pas proposé.
 * Chaque envoi est inscrit au journal des messages, sans le code ni le texte.
 * Repris d'OKAPI PAY (messagerie/messagerie.service.ts).
 */
@Injectable()
export class MessagerieService {
  private readonly log = new Logger('Messagerie');
  /** Messages d'essai (développement et tests) : les 50 derniers, en mémoire seulement. */
  readonly boiteEssai: MessageEssai[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get production() {
    return this.config.get('NODE_ENV', { infer: true }) === 'production';
  }

  fournisseur(canal: Canal): Fournisseur {
    const regle = {
      sms: this.config.get('MESSAGERIE_SMS', { infer: true }),
      whatsapp: this.config.get('MESSAGERIE_WHATSAPP', { infer: true }),
      email: this.config.get('MESSAGERIE_EMAIL', { infer: true }),
    }[canal];
    return regle ?? (this.production ? 'aucun' : 'essai');
  }

  /** Un canal est ouvert s'il a un fournisseur ; l'essai ne compte pas en production. */
  ouvert(canal: Canal): boolean {
    const f = this.fournisseur(canal);
    return f !== 'aucun' && !(f === 'essai' && this.production);
  }

  canauxOuverts(): Canal[] {
    return CANAUX.filter((c) => this.ouvert(c));
  }

  /** État des canaux pour l'administration. */
  etat() {
    return CANAUX.map((canal) => ({
      canal,
      fournisseur: this.fournisseur(canal),
      ouvert: this.ouvert(canal),
    }));
  }

  async envoyer<M extends Modele>(e: Envoi<M>): Promise<{ destination: string }> {
    const destination = masquer(e.canal, e.destination);
    if (!this.ouvert(e.canal)) {
      throw conflit('CANAL_FERME', `Envoi par ${LIBELLES[e.canal]} pas encore disponible`);
    }
    const fournisseur = this.fournisseur(e.canal);
    const { sujet, texte } = rediger(e.modele, e.langue ?? 'fr', e.variables);
    const journal = (statut: 'envoye' | 'echec' | 'essai', extra: { error?: string } = {}) =>
      this.prisma.sentMessage.create({
        data: {
          channel: e.canal,
          template: e.modele,
          recipient: destination,
          provider: fournisseur,
          status: statut,
          subjectType: e.objet ?? null,
          subjectId: e.objetId ?? null,
          ...extra,
        },
      });
    try {
      // Mode essai : rien ne part. En développement, le texte s'affiche dans la console du
      // serveur (pour se connecter sans fournisseur) ; jamais en production.
      await journal('essai');
      this.boiteEssai.unshift({ ...e, sujet, texte, le: new Date() });
      this.boiteEssai.length = Math.min(this.boiteEssai.length, 50);
      if (this.config.get('NODE_ENV', { infer: true }) === 'development')
        this.log.log(`[essai] ${e.canal} → ${destination} : ${texte}`);
      return { destination };
    } catch (err) {
      await journal('echec', { error: String((err as Error).message ?? err).slice(0, 300) });
      throw erreur(
        HttpStatus.BAD_GATEWAY,
        'ENVOI_ECHEC',
        `Le message n'a pas pu partir par ${LIBELLES[e.canal]} : réessayez dans un instant`,
      );
    }
  }

  /** Derniers messages du journal (administration). */
  journal(limite = 100) {
    return this.prisma.sentMessage.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limite, 1), 500),
    });
  }
}
