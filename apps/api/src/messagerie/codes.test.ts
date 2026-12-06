import { test as it } from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { codeErreur } from './erreurs';
import { dernierCode, messagerieDeTest } from './messagerie-de-test';
import type { Personne } from './confirmation.service';

const TEL = '+243812345678';

const personne = (canal = 'sms'): Personne => ({
  porteur: 'personnel',
  porteurId: 'u1',
  canal,
  coordonnees: { telephone: '0812 345 678', email: 'agent@example.com', pays: 'CD' },
});

/** Les codes déjà envoyés comptent comme anciens (délai entre deux envois). */
function vieillir(codes: { createdAt: Date }[]) {
  for (const c of codes) c.createdAt = new Date(c.createdAt.getTime() - 2 * 3_600_000);
}

async function erreurDe(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof HttpException);
    return codeErreur(e)?.code;
  }
  assert.fail('une erreur était attendue');
}

it('envoie un code, le vérifie une seule fois', async () => {
  const t = messagerieDeTest();
  const r = await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  assert.equal(r.canal, 'sms');
  assert.equal(r.destination, '+243 81•••••78');
  const code = dernierCode(t.messagerie, TEL);
  assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', code), 'juste');
  assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', code), 'absent');
});

it('garde le code haché et un journal sans code ni texte, numéro masqué', async () => {
  const t = messagerieDeTest();
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  const code = dernierCode(t.messagerie, TEL);
  assert.ok(t.codes.every((c) => !c.codeHash.includes(code) && c.codeHash.length === 64));
  assert.equal(t.messages.length, 1);
  const ligne = JSON.stringify(t.messages[0]);
  assert.ok(!ligne.includes(code));
  assert.ok(!ligne.includes('812345678'));
  assert.equal(t.messages[0]!.status, 'essai');
});

it('un code de connexion ne confirme pas une autre opération', async () => {
  const t = messagerieDeTest();
  await t.confirmation.envoyer(personne(), 'email', 'connexion', 'code_connexion');
  const code = dernierCode(t.messagerie, 'agent@example.com');
  assert.equal(
    await t.codesService.verifier('personnel', 'u1', 'operation:mot_de_passe', code),
    'absent',
  );
  assert.equal(await t.codesService.verifier('personnel', 'u2', 'connexion', code), 'absent');
});

it('5 essais faux épuisent le code', async () => {
  const t = messagerieDeTest();
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  const code = dernierCode(t.messagerie, TEL);
  const faux = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++)
    assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', faux), 'faux');
  assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', code), 'absent');
});

it('45 secondes entre deux envois, 6 codes par heure au plus', async () => {
  const t = messagerieDeTest();
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  assert.equal(
    await erreurDe(t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion')),
    'ATTENDRE',
  );
  // Un autre objet n'attend pas
  await t.confirmation.envoyer(personne(), 'sms', 'activation:sms', 'code_activation');
  for (let i = 0; i < 4; i++) {
    t.codes.forEach((c) => (c.createdAt = new Date(c.createdAt.getTime() - 60_000)));
    await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  }
  t.codes.forEach((c) => (c.createdAt = new Date(c.createdAt.getTime() - 60_000)));
  assert.equal(
    await erreurDe(t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion')),
    'TROP_DE_CODES',
  );
  vieillir(t.codes);
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
});

it('un nouveau code annule le précédent', async () => {
  const t = messagerieDeTest();
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  const ancien = dernierCode(t.messagerie, TEL);
  vieillir(t.codes);
  await t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion');
  const nouveau = dernierCode(t.messagerie, TEL);
  if (ancien !== nouveau)
    assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', ancien), 'faux');
  assert.equal(await t.codesService.verifier('personnel', 'u1', 'connexion', nouveau), 'juste');
});

it('en production, aucun canal sans fournisseur branché', async () => {
  const t = messagerieDeTest({ NODE_ENV: 'production' });
  assert.deepEqual(t.messagerie.canauxOuverts(), []);
  assert.deepEqual(t.confirmation.proposes(personne()), []);
  assert.equal(t.confirmation.canalEffectif(personne()), null);
  assert.equal(
    await erreurDe(t.confirmation.envoyer(personne(), 'sms', 'connexion', 'code_connexion')),
    'CANAL',
  );
  // L'essai réglé à la main ne s'ouvre pas non plus en production
  const t2 = messagerieDeTest({ NODE_ENV: 'production', MESSAGERIE_SMS: 'essai' });
  assert.equal(t2.messagerie.ouvert('sms'), false);
});

it('un canal réglé sur « aucun » est fermé, les autres restent proposés', () => {
  const t = messagerieDeTest({ MESSAGERIE_WHATSAPP: 'aucun' });
  assert.deepEqual(
    t.confirmation.proposes(personne()).map((c) => c.canal),
    ['sms', 'email'],
  );
});

it('canal choisi indisponible : premier canal joignable', () => {
  const t = messagerieDeTest({ MESSAGERIE_SMS: 'aucun' });
  assert.equal(t.confirmation.canalEffectif(personne('sms')), 'whatsapp');
  assert.equal(t.confirmation.canalEffectif(personne('email')), 'email');
});

it('changer le mot de passe exige le code envoyé', async () => {
  const t = messagerieDeTest();
  const p = personne('email');
  assert.equal(await erreurDe(t.confirmation.exiger(p, 'mot_de_passe', undefined)), 'CODE_REQUIS');
  const r = await t.confirmation.demander(p, 'mot_de_passe');
  assert.equal(r.canal, 'email');
  const code = dernierCode(t.messagerie, 'agent@example.com');
  assert.equal(
    await erreurDe(t.confirmation.exiger(p, 'mot_de_passe', code === '000000' ? '111111' : '000000')),
    'CODE_INCORRECT',
  );
  await t.confirmation.exiger(p, 'mot_de_passe', code);
});

it('sans aucun moyen de recevoir un code, rien n’est exigé', async () => {
  const t = messagerieDeTest({ NODE_ENV: 'production' });
  await t.confirmation.exiger(personne(), 'mot_de_passe', undefined);
});
