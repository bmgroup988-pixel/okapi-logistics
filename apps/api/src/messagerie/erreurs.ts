import { HttpException, HttpStatus } from '@nestjs/common';

/** Erreurs au format de l'API (`{ error: { code, message } }`, voir AllExceptionsFilter). */
export const erreur = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ error: { code, message } }, status);

/** 409 : la demande est correcte mais ne peut pas aboutir maintenant (attendre, canal fermé…). */
export const conflit = (code: string, message: string) => erreur(HttpStatus.CONFLICT, code, message);

/** 400 : la saisie ne convient pas (code faux, canal indisponible…). */
export const invalide = (code: string, message: string) =>
  erreur(HttpStatus.BAD_REQUEST, code, message);

/** Code d'erreur métier porté par une HttpException de ce format, s'il y en a un. */
export function codeErreur(e: unknown): { code?: string; message?: string } | undefined {
  if (!(e instanceof HttpException)) return undefined;
  const r = e.getResponse() as { error?: { code?: string; message?: string } };
  return r?.error;
}
