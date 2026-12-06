-- Codes à usage unique par SMS, WhatsApp et e-mail (connexion, opérations sensibles) et
-- journal des messages envoyés (jamais le code ni le texte : canal, modèle, destinataire masqué).
-- Repris d'OKAPI PAY (migration 20261206190000_codes_messages), adapté aux tables de Logistics.

-- application : code de l'application d'authentification ; sms, whatsapp, email : code envoyé
ALTER TABLE "users" ADD COLUMN "code_channel" TEXT NOT NULL DEFAULT 'application';
ALTER TABLE "users" ADD CONSTRAINT "users_code_channel_check"
  CHECK (code_channel IN ('application', 'sms', 'whatsapp', 'email'));

CREATE TABLE "verification_codes" (
  "id" BIGSERIAL PRIMARY KEY,
  -- personnel (users.id) ; d'autres porteurs pourront venir (clients au retrait d'un colis…)
  "holder" TEXT NOT NULL CHECK (holder IN ('personnel')),
  "holder_id" TEXT NOT NULL,
  -- connexion, activation:sms, operation:mot_de_passe…
  "purpose" TEXT NOT NULL,
  "channel" TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  "code_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempts" SMALLINT NOT NULL DEFAULT 0,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "verification_codes_holder_idx"
  ON "verification_codes" ("holder", "holder_id", "purpose", "created_at" DESC);

CREATE TABLE "sent_messages" (
  "id" BIGSERIAL PRIMARY KEY,
  "channel" TEXT NOT NULL,
  "template" TEXT NOT NULL,
  -- numéro ou adresse masqués (+243 81•••••01) : le journal ne sert pas d'annuaire
  "recipient" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  -- envoye, echec, essai (aucun fournisseur : message gardé sur le serveur en test)
  "status" TEXT NOT NULL CHECK (status IN ('envoye', 'echec', 'essai')),
  "provider_ref" TEXT,
  "error" TEXT,
  "subject_type" TEXT,
  "subject_id" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX "sent_messages_created_at_idx" ON "sent_messages" ("created_at" DESC);

-- Journal des messages : ajout seulement. Logistics n'a pas encore de rôle applicatif dédié :
-- un déclencheur refuse toute modification ou suppression, quel que soit le rôle.
CREATE OR REPLACE FUNCTION sent_messages_insert_only() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'Journal des messages : ajout seulement (ni modification ni suppression)';
END;
$fn$ LANGUAGE plpgsql;
CREATE TRIGGER trg_sent_messages_insert_only
  BEFORE UPDATE OR DELETE ON "sent_messages"
  FOR EACH ROW EXECUTE FUNCTION sent_messages_insert_only();

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'okapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "sent_messages" FROM okapi_app;
  END IF;
END $$;
