import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { conflit } from './erreurs';
import { MessagerieService } from './messagerie.service';
import type { Canal, Modele, VariablesModele } from './modeles';

/** Durée de vie d'un code envoyé, essais permis, délai avant d'en redemander un. */
export const VALIDITE_CODE_S = 600;
export const ESSAIS_CODE = 5;
export const DELAI_RENVOI_S = 45;
/** Au plus 6 codes par heure et par personne : un robot ne vide pas le crédit SMS. */
export const CODES_PAR_HEURE = 6;

/** Qui reçoit le code : le personnel (comptes du back-office, fournisseurs compris). */
export type Porteur = 'personnel';

export interface Emission<M extends Modele> {
  porteur: Porteur;
  porteurId: string;
  /** connexion, activation:sms, operation:mot_de_passe… */
  objet: string;
  canal: Canal;
  destination: string;
  modele: M;
  variables?: Omit<VariablesModele[M], 'code'>;
  langue?: string;
}

/**
 * Codes à 6 chiffres envoyés par SMS, WhatsApp ou e-mail. Gardés hachés (HMAC lié à la personne
 * et à l'objet : un code de connexion ne confirme pas une opération), 10 minutes, 5 essais ; un
 * nouveau code annule le précédent ; un code juste ne sert qu'une fois.
 * Repris d'OKAPI PAY (messagerie/codes.service.ts).
 */
@Injectable()
export class CodesService {
  constructor(
    private readonly prisma: PrismaService,
    readonly messagerie: MessagerieService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private empreinte(p: Porteur, id: string, objet: string, code: string) {
    return createHmac('sha256', this.config.get('JWT_ACCESS_SECRET', { infer: true }))
      .update(`code-verification:${p}:${id}:${objet}:${code}`)
      .digest('hex');
  }

  async emettre<M extends Modele>(e: Emission<M>) {
    const maintenant = Date.now();
    const recents = await this.prisma.verificationCode.findMany({
      where: {
        holder: e.porteur,
        holderId: e.porteurId,
        createdAt: { gte: new Date(maintenant - 3_600_000) },
      },
      orderBy: { createdAt: 'desc' },
      select: { purpose: true, createdAt: true },
    });
    if (recents.length >= CODES_PAR_HEURE)
      throw conflit('TROP_DE_CODES', 'Trop de codes demandés : réessayez dans une heure');
    const dernier = recents.find((r) => r.purpose === e.objet);
    const ecoule = dernier ? (maintenant - dernier.createdAt.getTime()) / 1000 : Infinity;
    if (ecoule < DELAI_RENVOI_S)
      throw conflit(
        'ATTENDRE',
        `Un code vient de partir : attendez ${Math.ceil(DELAI_RENVOI_S - ecoule)} secondes avant d'en demander un autre`,
      );

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.prisma.$transaction([
      // Le nouveau code remplace les précédents du même objet
      this.prisma.verificationCode.updateMany({
        where: { holder: e.porteur, holderId: e.porteurId, purpose: e.objet, usedAt: null },
        data: { usedAt: new Date(maintenant) },
      }),
      this.prisma.verificationCode.create({
        data: {
          holder: e.porteur,
          holderId: e.porteurId,
          purpose: e.objet,
          channel: e.canal,
          codeHash: this.empreinte(e.porteur, e.porteurId, e.objet, code),
          expiresAt: new Date(maintenant + VALIDITE_CODE_S * 1000),
        },
      }),
    ]);
    const { destination } = await this.messagerie.envoyer({
      canal: e.canal,
      destination: e.destination,
      modele: e.modele,
      variables: { ...(e.variables ?? {}), code } as VariablesModele[M],
      langue: e.langue,
      objet: e.porteur,
      objetId: e.porteurId,
    });
    return { canal: e.canal, destination, expireDans: VALIDITE_CODE_S };
  }

  /** Code envoyé qui attend d'être tapé pour cet objet (pas expiré, essais restants). */
  async enAttente(porteur: Porteur, porteurId: string, objet: string) {
    const c = await this.prisma.verificationCode.findFirst({
      where: {
        holder: porteur,
        holderId: porteurId,
        purpose: objet,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    return c && c.attempts < ESSAIS_CODE ? c : null;
  }

  /**
   * « absent » : aucun code valable (jamais envoyé, expiré, épuisé) ; sinon juste ou faux.
   * Un code juste est consommé (une seule fois, même si deux requêtes arrivent ensemble).
   */
  async verifier(
    porteur: Porteur,
    porteurId: string,
    objet: string,
    saisie: string,
  ): Promise<'juste' | 'faux' | 'absent'> {
    const c = await this.enAttente(porteur, porteurId, objet);
    if (!c) return 'absent';
    const attendu = Buffer.from(c.codeHash, 'hex');
    const recu = Buffer.from(
      this.empreinte(porteur, porteurId, objet, saisie.replace(/\s/g, '')),
      'hex',
    );
    if (attendu.length === recu.length && timingSafeEqual(attendu, recu)) {
      const { count } = await this.prisma.verificationCode.updateMany({
        where: { id: c.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      return count === 1 ? 'juste' : 'absent';
    }
    await this.prisma.verificationCode.update({
      where: { id: c.id },
      data: { attempts: { increment: 1 } },
    });
    return 'faux';
  }
}
