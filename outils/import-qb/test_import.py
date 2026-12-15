"""Tests des parties délicates du script d'import (sans export réel).

    python -m unittest discover outils/import-qb
"""
import datetime as dt
import sqlite3
import tempfile
import unittest
from pathlib import Path

import import_qb
from recus import dates


class Repartition(unittest.TestCase):
    def test_taxes_reintegrees_au_cent(self):
        # Repas réparti en deux lignes : 14,75 + 2,54, 2,21 de taxes → 19,50 payés.
        parts = import_qb.repartir(221, [1475, 254])
        self.assertEqual(sum(parts), 221)
        self.assertEqual(parts, [189, 32])

    def test_une_seule_ligne(self):
        self.assertEqual(import_qb.repartir(339, [2268]), [339])

    def test_credit(self):
        self.assertEqual(sum(import_qb.repartir(-100, [-500, -300])), -100)


class Dates(unittest.TestCase):
    def test_formats(self):
        self.assertEqual(dates("Facture du 2026-12-03")[0], dt.date(2026, 12, 3))
        self.assertEqual(dates("Date : 03/12/2026")[0], dt.date(2026, 12, 3))
        self.assertEqual(dates("le 1er déc. 2026")[0], dt.date(2026, 12, 1))
        self.assertEqual(dates("Dec 3, 2026")[0], dt.date(2026, 12, 3))
        self.assertEqual(dates("rien ici"), [])

    def test_ordre_du_document(self):
        self.assertEqual(dates("Émis le 2026-11-02, échéance 2026-11-30"),
                         [dt.date(2026, 11, 2), dt.date(2026, 11, 30)])


class Noms(unittest.TestCase):
    def test_accents_qbo(self):
        self.assertEqual(import_qb.nfc("D#U00e9pense"), "Dépense")
        self.assertEqual(import_qb.cle_nom("Hydro Québec"), "hydro quebec")
        self.assertEqual(import_qb.nom_fichier('a:b/c?'), "a b c")

    def test_argent(self):
        self.assertEqual(import_qb.argent(554386).replace(chr(160), " "), "5 543,86 $")


class Schema(unittest.TestCase):
    def test_meme_schema_que_l_app(self):
        with tempfile.TemporaryDirectory() as d:
            db = import_qb.ouvrir_base(Path(d) / "compta.sqlite")
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 3)
            self.assertEqual(db.execute("SELECT count(*) FROM categories").fetchone()[0], 14)
            # Relancer ne réapplique rien.
            db.close()
            db = import_qb.ouvrir_base(Path(d) / "compta.sqlite")
            self.assertEqual(db.execute("SELECT count(*) FROM categories").fetchone()[0], 14)
            db.close()

    def test_textes_des_recus_pour_l_app(self):
        class Lecteur:
            def textes(self, fichiers):
                return {e: ("Hydro Fictif\nhydrofictif.ca\nMontant 12,00" if p.suffix == ".pdf" else "") for p, e in fichiers}

        with tempfile.TemporaryDirectory() as d:
            donnees = Path(d)
            db = import_qb.ouvrir_base(donnees / "compta.sqlite")
            (donnees / "Pièces jointes/2026").mkdir(parents=True)
            for nom in ("a.pdf", "b.jpg"):
                (donnees / "Pièces jointes/2026" / nom).write_bytes(nom.encode())
            db.executescript("""
                INSERT INTO fournisseurs (id, nom) VALUES (1, 'Hydro Fictif');
                INSERT INTO depenses (id, date, fournisseur_id, categorie_id, montant_cents) VALUES (1, '2026-01-02', 1, 5, 1200);
                INSERT INTO pieces_jointes (id, chemin, nom_origine, empreinte, taille) VALUES
                  (1, 'Pièces jointes/2026/a.pdf', 'a.pdf', 'e1', 5), (2, 'Pièces jointes/2026/b.jpg', 'b.jpg', 'e2', 5);
                INSERT INTO liens_pieces (piece_id, depense_id) VALUES (1, 1), (2, 1);
            """)
            imp = import_qb.Import.__new__(import_qb.Import)
            imp.db, imp.donnees, imp.lecteur = db, donnees, Lecteur()
            imp.stats = import_qb.collections.Counter()
            imp.textes_recus()
            rows = db.execute("SELECT piece_id, source FROM textes_pieces ORDER BY piece_id").fetchall()
            self.assertEqual(rows, [(1, "pdf"), (2, "vide")])
            self.assertEqual(imp.stats["textes_recus"], 1)
            db.close()


if __name__ == "__main__":
    unittest.main()
