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
        self.assertEqual(import_qb.argent(554386).replace(" ", " "), "5 543,86 $")


class Schema(unittest.TestCase):
    def test_meme_schema_que_l_app(self):
        with tempfile.TemporaryDirectory() as d:
            db = import_qb.ouvrir_base(Path(d) / "compta.sqlite")
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM categories").fetchone()[0], 14)
            # Relancer ne réapplique rien.
            db.close()
            db = import_qb.ouvrir_base(Path(d) / "compta.sqlite")
            self.assertEqual(db.execute("SELECT count(*) FROM categories").fetchone()[0], 14)
            db.close()


if __name__ == "__main__":
    unittest.main()
