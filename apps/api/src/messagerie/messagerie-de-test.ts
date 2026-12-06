import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import type { PrismaService } from '../prisma/prisma.service';
import { CodesService } from './codes.service';
import { ConfirmationService } from './confirmation.service';
import { MessagerieService } from './messagerie.service';

interface LigneCode {
  id: bigint;
  holder: string;
  holderId: string;
  purpose: string;
  channel: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
  createdAt: Date;
}

type Filtre = Partial<Record<keyof LigneCode, unknown>>;

/** Vrai si la ligne passe le filtre (égalité, null, `{ gt }`, `{ gte }`). */
function passe(l: LigneCode, where: Filtre = {}) {
  return Object.entries(where).every(([k, v]) => {
    const x = l[k as keyof LigneCode];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as { gt?: Date; gte?: Date };
      if (o.gt) return (x as Date) > o.gt;
      if (o.gte) return (x as Date) >= o.gte;
    }
    return x === v;
  });
}

/**
 * Base en mémoire pour les tests des codes (seulement ce que la messagerie utilise) : les tests
 * de l'API Logistics tournent sans PostgreSQL.
 */
export function baseEnMemoire() {
  const codes: LigneCode[] = [];
  const messages: Record<string, unknown>[] = [];
  let n = 0n;
  const recents = () => [...codes].sort((a, b) => +b.createdAt - +a.createdAt);
  const prisma = {
    verificationCode: {
      findMany: async ({ where }: { where: Filtre }) => recents().filter((l) => passe(l, where)),
      findFirst: async ({ where }: { where: Filtre }) =>
        recents().find((l) => passe(l, where)) ?? null,
      create: async ({ data }: { data: Partial<LigneCode> }) => {
        const l = {
          id: ++n,
          attempts: 0,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        } as LigneCode;
        codes.push(l);
        return l;
      },
      updateMany: async ({ where, data }: { where: Filtre; data: Partial<LigneCode> }) => {
        const touchees = codes.filter((l) => passe(l, where));
        touchees.forEach((l) => Object.assign(l, data));
        return { count: touchees.length };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: bigint };
        data: { attempts: { increment: number } };
      }) => {
        const l = codes.find((x) => x.id === where.id)!;
        l.attempts += data.attempts.increment;
        return l;
      },
    },
    sentMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        messages.push(data);
        return data;
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { prisma: prisma as unknown as PrismaService, codes, messages };
}

/** Services de messagerie pour les tests (mode essai : les messages restent dans la boîte). */
export function messagerieDeTest(env: Partial<Env> = {}) {
  const base = baseEnMemoire();
  const config = new ConfigService<Env, true>({
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'secret-de-test-123',
    ...env,
  });
  const messagerie = new MessagerieService(base.prisma, config);
  const codes = new CodesService(base.prisma, messagerie, config);
  const confirmation = new ConfirmationService(codes, messagerie, config);
  return { ...base, messagerie, codesService: codes, confirmation };
}

/** Le code à 6 chiffres du dernier message d'essai envoyé à cette destination. */
export function dernierCode(m: MessagerieService, destination?: string) {
  const msg = m.boiteEssai.find((x) => !destination || x.destination === destination);
  const code = /\b(\d{6})\b/.exec(msg?.texte ?? '')?.[1];
  if (!code) throw new Error('Aucun code dans la boîte d’essai');
  return code;
}
