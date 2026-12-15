-- Texte lu dans une pièce jointe (PDF ou OCR) : sert à reconnaître le fournisseur des nouveaux reçus.
CREATE TABLE textes_pieces (
  piece_id INTEGER PRIMARY KEY REFERENCES pieces_jointes(id) ON DELETE CASCADE,
  texte    TEXT NOT NULL,
  source   TEXT NOT NULL CHECK (source IN ('pdf','ocr','vide')),
  lu_le    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime'))
);
-- Reçus déposés dans l'app, en attente de validation (rien n'est une dépense avant la validation).
CREATE TABLE recus_a_valider (
  id           INTEGER PRIMARY KEY,
  chemin       TEXT NOT NULL,          -- relatif au dossier de données : « Reçus à valider/<nom> »
  nom_origine  TEXT NOT NULL,
  empreinte    TEXT NOT NULL UNIQUE,   -- SHA-256 hex du contenu
  taille       INTEGER NOT NULL,
  ajoute_le    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S','now','localtime')),
  texte        TEXT,                   -- lu par l'interface (cache)
  source       TEXT,                   -- 'pdf' | 'ocr' | 'vide'
  proposition  TEXT                    -- JSON libre écrit par l'interface (cache de la lecture)
);
