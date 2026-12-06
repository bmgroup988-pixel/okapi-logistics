import { test as it } from 'node:test';
import assert from 'node:assert/strict';
import { masquer, normaliserEmail, normaliserTelephone } from './telephone';

it('ramène les écritures courantes à la forme internationale', () => {
  assert.equal(normaliserTelephone('0812 345 678', 'CD'), '+243812345678');
  assert.equal(normaliserTelephone('+243 81 234 5678'), '+243812345678');
  assert.equal(normaliserTelephone('00243812345678'), '+243812345678');
  assert.equal(normaliserTelephone('243812345678', 'CD'), '+243812345678');
  assert.equal(normaliserTelephone('81-234-56-78', 'CD'), '+243812345678');
});

it('garde le 0 des numéros du Bénin et de Côte d’Ivoire', () => {
  assert.equal(normaliserTelephone('01 90 12 34 56', 'BJ'), '+2290190123456');
  assert.equal(normaliserTelephone('0707070707', 'CI'), '+2250707070707');
});

it('refuse un numéro inutilisable', () => {
  assert.equal(normaliserTelephone('', 'CD'), null);
  assert.equal(normaliserTelephone('0812345678'), null); // pays inconnu
  assert.equal(normaliserTelephone('abc', 'CD'), null);
  assert.equal(normaliserTelephone('+12'), null);
});

it('masque le numéro et l’adresse dans les écrans et le journal', () => {
  assert.equal(masquer('sms', '+243812345678'), '+243 81•••••78');
  assert.equal(masquer('email', 'patient@exemple.com'), 'pa•••@exemple.com');
  assert.equal(normaliserEmail(' Patient@Exemple.COM '), 'patient@exemple.com');
  assert.equal(normaliserEmail('pas-une-adresse'), null);
});

it('numéros chinois (agences de départ en Chine)', () => {
  assert.equal(normaliserTelephone('138 0013 8000', 'CN'), '+8613800138000');
  assert.equal(normaliserTelephone('+86 138 0013 8000'), '+8613800138000');
});
