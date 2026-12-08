-- Schéma initial de l'app de comptabilité.
-- Conventions :
--   * montants en cents (INTEGER), jamais en nombres à virgule ;
--   * proportions et taux en « pcm » (pour cent mille) : 5 % = 5000, 9,975 % = 9975, 1/8 = 12500, 100 % = 100000 ;
--   * quantités en millièmes (1,25 h = 1250) ;
--   * dates au format AAAA-MM-JJ, horodatages au format ISO 8601 (heure locale) ;
--   * supprime_le non nul = dans la corbeille (purgée après 30 jours).
-- Ce fichier est appliqué par l'app (Rust) ET par le script d'import (outils/import-qb) :
-- c'est la seule définition du schéma. La version est tenue dans PRAGMA user_version.

PRAGMA foreign_keys = ON;

-- Réglages simples (entreprise, factures, sauvegarde, apparence) : clé → valeur texte.
CREATE TABLE parametres (
  cle    TEXT PRIMARY KEY,
  valeur TEXT
);

CREATE TABLE annees_fiscales (
  annee              INTEGER PRIMARY KEY,
  tps_pcm            INTEGER NOT NULL DEFAULT 5000,     -- taux TPS facturé
  tvq_pcm            INTEGER NOT NULL DEFAULT 9975,     -- taux TVQ facturé
  rapide_tps_pcm     INTEGER NOT NULL DEFAULT 3600,     -- méthode rapide, services
  rapide_tvq_pcm     INTEGER NOT NULL DEFAULT 6600,
  credit_pcm         INTEGER NOT NULL DEFAULT 1000,     -- crédit de 1 %
  plafond_tps_cents  INTEGER NOT NULL DEFAULT 3000000,  -- 30 000 $ (base TPS comprise)
  plafond_tvq_cents  INTEGER NOT NULL DEFAULT 3142100,  -- 31 421 $ (base TVQ comprise)
  bureau_pcm         INTEGER NOT NULL DEFAULT 12500,    -- 1/8
  menage_pcm         INTEGER NOT NULL DEFAULT 50000,    -- part du ménage (résidence)
  taux_global_pcm    INTEGER NOT NULL DEFAULT 28000,    -- impôt + RRQ/RQAP/FSS, approximatif
  taux_confirmes     INTEGER NOT NULL DEFAULT 0,        -- 0 = « taux à confirmer »
  verrouillee        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id               INTEGER PRIMARY KEY,
  nom              TEXT NOT NULL UNIQUE,
  groupe           TEXT NOT NULL CHECK (groupe IN ('entreprise','residence','immobilisation','non_deductible')),
  ligne_t2125      TEXT,
  ligne_tp80       TEXT,
  pro_pcm          INTEGER NOT NULL DEFAULT 100000,  -- % pro par défaut (résidence : proportion du bureau de l'année)
  menage_pcm       INTEGER NOT NULL DEFAULT 100000,  -- part du ménage par défaut pour une NOUVELLE saisie
  deductible_pcm   INTEGER NOT NULL DEFAULT 100000,  -- 50000 pour les repas
  comptes_qb       TEXT,                             -- comptes QuickBooks rattachés (pour mémoire)
  archivee         INTEGER NOT NULL DEFAULT 0,
  ordre            INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE clients (
  id          INTEGER PRIMARY KEY,
  nom         TEXT NOT NULL,
  entreprise  TEXT,
  adresse     TEXT,
  courriel    TEXT,
  telephone   TEXT,
  langue      TEXT NOT NULL DEFAULT 'fr',
  note        TEXT,
  actif       INTEGER NOT NULL DEFAULT 1,
  qb_ref      TEXT UNIQUE,
  cree_le     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  modifie_le  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  supprime_le TEXT
);

CREATE TABLE fournisseurs (
  id              INTEGER PRIMARY KEY,
  nom             TEXT NOT NULL,
  categorie_id    INTEGER REFERENCES categories(id),
  menage_pcm      INTEGER,          -- NULL = celui de la catégorie
  pro_pcm         INTEGER,          -- NULL = celui de la catégorie
  adresse         TEXT,
  courriel        TEXT,
  telephone       TEXT,
  note            TEXT,
  mensuel         TEXT NOT NULL DEFAULT 'auto' CHECK (mensuel IN ('auto','pas_mensuel','termine')),
  actif           INTEGER NOT NULL DEFAULT 1,
  qb_ref          TEXT UNIQUE,
  cree_le         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  modifie_le      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  supprime_le     TEXT
);

CREATE TABLE factures (
  id                INTEGER PRIMARY KEY,
  type              TEXT NOT NULL DEFAULT 'facture' CHECK (type IN ('facture','recu_vente','remboursement')),
  numero            INTEGER UNIQUE,          -- factures seulement, attribué à la finalisation
  date              TEXT NOT NULL,
  echeance          TEXT,
  client_id         INTEGER REFERENCES clients(id),
  statut            TEXT NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon','envoyee','payee','annulee')),
  date_paiement     TEXT,
  sous_total_cents  INTEGER NOT NULL DEFAULT 0,  -- négatif pour un remboursement
  tps_cents         INTEGER NOT NULL DEFAULT 0,
  tvq_cents         INTEGER NOT NULL DEFAULT 0,
  total_cents       INTEGER NOT NULL DEFAULT 0,
  taxes_incluses    INTEGER NOT NULL DEFAULT 0,  -- « Prix taxes incluses » (hébergement)
  note_client       TEXT,
  conditions        TEXT,
  origine           TEXT NOT NULL DEFAULT 'app' CHECK (origine IN ('app','qb')),
  qb_ref            TEXT UNIQUE,
  en_cours          TEXT,                         -- modifications non appliquées (JSON), facture finalisée
  cree_le           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  modifie_le        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  supprime_le       TEXT
);
CREATE INDEX factures_date ON factures(date);
CREATE INDEX factures_client ON factures(client_id);

CREATE TABLE lignes_facture (
  id                   INTEGER PRIMARY KEY,
  facture_id           INTEGER NOT NULL REFERENCES factures(id) ON DELETE CASCADE,
  ordre                INTEGER NOT NULL DEFAULT 0,
  activite             TEXT,
  description          TEXT,
  quantite_milli       INTEGER NOT NULL DEFAULT 1000,
  prix_unitaire_cents  INTEGER NOT NULL DEFAULT 0,
  taxable              INTEGER NOT NULL DEFAULT 1,
  montant_cents        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX lignes_facture_facture ON lignes_facture(facture_id);

CREATE TABLE depenses (
  id             INTEGER PRIMARY KEY,
  date           TEXT NOT NULL,
  fournisseur_id INTEGER REFERENCES fournisseurs(id),
  categorie_id   INTEGER NOT NULL REFERENCES categories(id),
  montant_cents  INTEGER NOT NULL,             -- montant du document, taxes comprises (négatif = crédit)
  menage_pcm     INTEGER NOT NULL DEFAULT 100000,
  pro_pcm        INTEGER NOT NULL DEFAULT 100000,
  note           TEXT,
  origine        TEXT NOT NULL DEFAULT 'app' CHECK (origine IN ('app','qb')),
  qb_ref         TEXT UNIQUE,
  qb_compte      TEXT,                          -- compte QuickBooks d'origine (contrôle)
  qb_montant_ht_cents INTEGER,                  -- montant hors taxes tel que QB l'avait classé (contrôle)
  en_cours       TEXT,
  cree_le        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  modifie_le     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  supprime_le    TEXT
);
CREATE INDEX depenses_date ON depenses(date);
CREATE INDEX depenses_fournisseur ON depenses(fournisseur_id);

-- Un fichier = une ligne (empreinte unique) ; il peut couvrir plusieurs dépenses ou factures.
CREATE TABLE pieces_jointes (
  id           INTEGER PRIMARY KEY,
  chemin       TEXT NOT NULL,          -- relatif au dossier de données (Pièces jointes/AAAA/...)
  nom_origine  TEXT NOT NULL,
  empreinte    TEXT NOT NULL UNIQUE,   -- SHA-256 du contenu
  taille       INTEGER NOT NULL,
  ajoute_le    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  sauvegarde   INTEGER NOT NULL DEFAULT 0   -- 1 = déjà copiée dans le dossier de sauvegarde
);

CREATE TABLE liens_pieces (
  piece_id    INTEGER NOT NULL REFERENCES pieces_jointes(id) ON DELETE CASCADE,
  depense_id  INTEGER REFERENCES depenses(id) ON DELETE CASCADE,
  facture_id  INTEGER REFERENCES factures(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'recu' CHECK (role IN ('recu','pdf_qb','pdf_app','autre')),
  a_confirmer INTEGER NOT NULL DEFAULT 0,   -- rattachement à faire confirmer
  CHECK ((depense_id IS NULL) <> (facture_id IS NULL))
);
CREATE UNIQUE INDEX liens_pieces_unique ON liens_pieces(piece_id, IFNULL(depense_id,0), IFNULL(facture_id,0));
CREATE INDEX liens_pieces_depense ON liens_pieces(depense_id);
CREATE INDEX liens_pieces_facture ON liens_pieces(facture_id);

CREATE TABLE immobilisations (
  id             INTEGER PRIMARY KEY,
  description    TEXT NOT NULL,
  date_achat     TEXT NOT NULL,
  cout_cents     INTEGER NOT NULL,
  categorie_dpa  TEXT,
  pro_pcm        INTEGER NOT NULL DEFAULT 100000,
  depense_id     INTEGER REFERENCES depenses(id),
  note           TEXT
);

CREATE TABLE dpa_annuelle (
  immobilisation_id INTEGER NOT NULL REFERENCES immobilisations(id) ON DELETE CASCADE,
  annee             INTEGER NOT NULL,
  dpa_cents         INTEGER NOT NULL,
  fnacc_fin_cents   INTEGER,
  PRIMARY KEY (immobilisation_id, annee)
);

CREATE TABLE acomptes (
  id                    INTEGER PRIMARY KEY,
  annee                 INTEGER NOT NULL,
  organisme             TEXT NOT NULL CHECK (organisme IN ('TVQ','TPS','RQ','ARC')),
  periode               TEXT,          -- ex. « T1 » ou « sept. »
  echeance_officielle   TEXT,
  date_prevue           TEXT,
  montant_suggere_cents INTEGER,
  montant_cents         INTEGER,       -- versé (ou fixé par l'avis)
  date_paiement         TEXT,
  paye                  INTEGER NOT NULL DEFAULT 0,
  note                  TEXT
);

-- Codes de paiement : à part, pour qu'aucun export ne les emporte par mégarde.
CREATE TABLE codes_paiement (
  annee     INTEGER NOT NULL,
  organisme TEXT NOT NULL CHECK (organisme IN ('TVQ','TPS','RQ','ARC')),
  code      TEXT NOT NULL,
  PRIMARY KEY (annee, organisme)
);

-- Historique par transaction : une version complète (JSON) aux moments importants.
CREATE TABLE versions (
  id        INTEGER PRIMARY KEY,
  entite    TEXT NOT NULL CHECK (entite IN ('facture','depense')),
  entite_id INTEGER NOT NULL,
  motif     TEXT NOT NULL CHECK (motif IN ('creation','import','finalisation','modification','annulation','suppression','restauration')),
  donnees   TEXT NOT NULL,
  cree_le   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime'))
);
CREATE INDEX versions_entite ON versions(entite, entite_id);

CREATE TABLE sauvegardes (
  id       INTEGER PRIMARY KEY,
  quand    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  raison   TEXT NOT NULL,         -- fermeture, quotidienne, manuelle, avant_import
  fichier  TEXT,
  taille   INTEGER,
  ok       INTEGER NOT NULL,
  message  TEXT
);

CREATE TABLE imports_qb (
  id        INTEGER PRIMARY KEY,
  quand     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  source    TEXT,
  rapport   TEXT                   -- rapport de contrôle (texte)
);

-- Points de « Vérifier l'année » marqués « OK, c'est voulu ».
CREATE TABLE verifications_ignorees (
  cle      TEXT PRIMARY KEY,
  quand    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime'))
);

-- Données de départ -----------------------------------------------------------

INSERT INTO parametres (cle, valeur) VALUES
  ('entreprise.nom', ''),
  ('entreprise.adresse', ''),
  ('entreprise.courriel', ''),
  ('entreprise.telephone', ''),
  ('entreprise.tps', ''),
  ('entreprise.tvq', ''),
  ('factures.prochain_numero', '234721'),
  ('factures.activite_defaut', 'Développement Web'),
  ('factures.taux_defaut_cents', '5500'),
  ('factures.conditions', 'Payable sur réception'),
  ('sauvegarde.dossier', ''),
  ('apparence.theme', 'systeme'),
  ('apparence.animations_reduites', '0');

INSERT INTO annees_fiscales (annee, taux_confirmes) VALUES
  (2018, 1), (2019, 1), (2020, 1), (2021, 1), (2022, 1), (2023, 1), (2024, 1), (2025, 1), (2026, 1);

-- Catégories = colonnes de dépenses de Wealthsimple (liste du 7 déc. 2026).
INSERT INTO categories (nom, groupe, ligne_t2125, pro_pcm, menage_pcm, deductible_pcm, comptes_qb, archivee, ordre) VALUES
  ('Publicité',                      'entreprise',     '8521', 100000, 100000, 100000, 'Advertising; Publicité', 0, 1),
  ('Fournitures',                    'entreprise',     '8811', 100000, 100000, 100000, 'Supplies; Office expenses', 0, 2),
  ('Téléphone',                      'entreprise',     '9220', 100000, 100000, 100000, 'Téléphone', 0, 3),
  ('Autres (Formation)',             'entreprise',     '9270', 100000, 100000, 100000, 'Formation', 0, 4),
  ('Électricité',                    'residence',      '9945',  12500,  50000, 100000, 'Électricité', 0, 5),
  ('Assurances',                     'residence',      '9945',  12500,  50000, 100000, 'Assurance', 0, 6),
  ('Intérêts hypothécaires',         'residence',      '9945',  12500,  50000, 100000, NULL, 0, 7),
  ('Impôts fonciers',                'residence',      '9945',  12500,  50000, 100000, NULL, 0, 8),
  ('Autres - Résidence (Internet)',  'residence',      '9945',  12500,  50000, 100000, 'Internet', 0, 9),
  ('Loyer - Résidence',              'residence',      '9945',  12500, 100000, 100000, 'Loyer', 1, 20),
  ('Déplacements',                   'entreprise',     '9200', 100000, 100000, 100000, 'Travel', 1, 21),
  ('Repas (50 %)',                   'entreprise',     '8523', 100000, 100000,  50000, 'Travel meals', 1, 22),
  ('Frais bancaires',                'entreprise',     '8710', 100000, 100000, 100000, 'Bank charges', 1, 23),
  ('Immobilisations (DPA)',          'immobilisation', '9936', 100000, 100000, 100000, 'Bien amortissables (Catégorie 50)', 1, 24);
