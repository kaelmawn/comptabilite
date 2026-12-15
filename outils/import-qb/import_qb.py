#!/usr/bin/env python3
"""Import unique de l'historique QuickBooks Online dans la base de l'app de comptabilité.

Usage :
    py import_qb.py --export "C:\\chemin\\vers\\export QBO" --donnees "%USERPROFILE%\\Compta"

Le dossier d'export contient ce que QBO a produit, tel quel :
  * le ZIP « Export data » (Journal, Clients, Fournisseurs, État des résultats, …) ou ses fichiers .xlsx ;
  * les ZIP des pièces jointes (pdf-depenses-1.zip, …) ;
  * les PDF des factures par année (pdf-factures2018.pdf, …).

Le script :
  1. crée la base (compta.sqlite) si elle n'existe pas, avec le même schéma que l'app ;
  2. sauvegarde la base existante avant d'y toucher ;
  3. copie les fichiers exportés tels quels dans « Import QB\\Export AAAA-MM-JJ » ;
  4. importe clients, fournisseurs, factures (lignes, statut, PDF d'origine), dépenses (taxes réintégrées
     au coût) et reçus ; tout se fait dans une seule transaction SQLite ;
  5. écrit le rapport de contrôle (« Import QB\\rapport AAAA-MM-JJ HHhMM.md »).

Relancé sur la même base, il ne crée aucun doublon (référence QuickBooks de chaque élément) :
seules les nouvelles transactions sont ajoutées (utile si la bascule glisse de quelques jours).
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import hashlib
import json
import re
import shutil
import sqlite3
import sys
import tempfile
import unicodedata
import zipfile
from decimal import Decimal
from pathlib import Path

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI))

from factures_pdf import FacturePdf, extraire_pages, lire_pdf  # noqa: E402
from journal import (  # noqa: E402
    COMPTE_TAXES, COMPTES_PAIEMENT, COMPTES_REVENUS, Transaction, cents, lire_etat_resultats, lire_journal, lire_liste,
)
from recus import LecteurRecus, dates, empreinte  # noqa: E402

MIGRATIONS = ICI.parent.parent / "src-tauri" / "migrations"
NOM_BASE = "compta.sqlite"
DOSSIER_PJ = "Pièces jointes"
DOSSIER_IMPORT = "Import QB"

# Compte QuickBooks → catégorie de l'app (colonnes de Wealthsimple).
CATEGORIE_DU_COMPTE = {
    "Advertising": "Publicité",
    "Publicité": "Publicité",
    "Supplies": "Fournitures",
    "Office expenses": "Fournitures",
    "Téléphone": "Téléphone",
    "Formation": "Autres (Formation)",
    "Électricité": "Électricité",
    "Assurance": "Assurances",
    "Internet": "Autres - Résidence (Internet)",
    "Loyer": "Loyer - Résidence",
    "Travel": "Déplacements",
    "Travel meals": "Repas (50 %)",
    "Bank charges": "Frais bancaires",
    "Bien amortissables (Catégorie 50)": "Immobilisations (DPA)",
}
# Règles par fournisseur : l'emportent sur le compte QB (le compte « Utilities » 2018-2020 est réparti ainsi).
CATEGORIE_DU_FOURNISSEUR = {
    "fizz": "Téléphone",
    "hydro quebec": "Électricité",
    "sonnet assurance": "Assurances",
}
JOURS_RATTACHEMENT = 7


# Outils ----------------------------------------------------------------------------------------

def nfc(s: str) -> str:
    """Normalise les accents et décode les « #U00e9 » que QBO met dans certains noms de fichiers."""
    s = re.sub(r"#U([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), s)
    return unicodedata.normalize("NFC", s)


def cle_nom(s: str | None) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def argent(c: int) -> str:
    """Cents → « 1 234,56 $ » (espaces insécables)."""
    signe = "−" if c < 0 else ""
    c = abs(c)
    ent = f"{c // 100:,}".replace(",", "\u00a0")
    return f"{signe}{ent},{c % 100:02d}\u00a0$"


def nom_fichier(s: str) -> str:
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", s)
    return re.sub(r"\s+", " ", s).strip().rstrip(".")[:120]


def repartir(total: int, poids: list[int]) -> list[int]:
    """Répartit `total` cents proportionnellement à `poids` (plus grand reste) : la somme tombe juste."""
    base = sum(abs(p) for p in poids)
    if not poids:
        return []
    if base == 0:
        parts = [0] * len(poids)
        parts[0] = total
        return parts
    exacts = [Decimal(total) * abs(p) / base for p in poids]
    parts = [int(e.to_integral_value(rounding="ROUND_FLOOR")) for e in exacts]
    reste = total - sum(parts)
    ordre = sorted(range(len(poids)), key=lambda i: exacts[i] - parts[i], reverse=True)
    for i in ordre[: abs(reste)]:
        parts[i] += 1 if reste > 0 else -1
    return parts


# Base ------------------------------------------------------------------------------------------

def ouvrir_base(chemin: Path) -> sqlite3.Connection:
    db = sqlite3.connect(chemin)
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA journal_mode = WAL")
    version = db.execute("PRAGMA user_version").fetchone()[0]
    for f in sorted(MIGRATIONS.glob("*.sql")):
        n = int(f.name.split("_", 1)[0])
        if n > version:
            db.executescript("BEGIN;\n" + f.read_text(encoding="utf-8") + f"\nPRAGMA user_version = {n};\nCOMMIT;")
            version = n
    return db


def sauvegarder_avant(db: sqlite3.Connection, donnees: Path, horodatage: str) -> Path | None:
    n = db.execute("SELECT (SELECT count(*) FROM factures) + (SELECT count(*) FROM depenses)").fetchone()[0]
    if not n:
        return None
    dest = donnees / DOSSIER_IMPORT / f"compta avant import {horodatage}.sqlite"
    dest.parent.mkdir(parents=True, exist_ok=True)
    db.execute("VACUUM INTO ?", (str(dest),))
    return dest


# Lecture de l'export ---------------------------------------------------------------------------

class Export:
    def __init__(self, dossier: Path, travail: Path):
        self.dossier = dossier
        self.travail = travail
        self.xlsx: dict[str, Path] = {}
        self.dossiers_pj: list[Path] = []
        self.pdf_factures: list[Path] = sorted(p for p in dossier.rglob("*.pdf") if "factures" in p.name.lower())
        for f in sorted(dossier.rglob("*")):
            if f.is_file() and f.suffix.lower() == ".xlsx":
                self.xlsx[nfc(f.stem)] = f
        for i, z in enumerate(sorted(dossier.rglob("*.zip"))):
            dest = travail / f"zip{i}"
            with zipfile.ZipFile(z) as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    cible = dest / nfc(info.filename)
                    cible.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info) as src, open(cible, "wb") as out:
                        shutil.copyfileobj(src, out)
            for f in dest.rglob("*.xlsx"):
                self.xlsx.setdefault(nfc(f.stem), f)
            if any(d.is_dir() for d in dest.iterdir()):
                self.dossiers_pj.append(dest)
        if "Journal" not in self.xlsx:
            raise SystemExit(f"Journal.xlsx introuvable dans {dossier}")

    def fichier(self, debut: str) -> Path | None:
        return next((p for n, p in self.xlsx.items() if n.lower().startswith(debut.lower())), None)


# Import ----------------------------------------------------------------------------------------

class Import:
    def __init__(self, db: sqlite3.Connection, export: Export, donnees: Path, lecteur: LecteurRecus):
        self.db = db
        self.export = export
        self.donnees = donnees
        self.lecteur = lecteur
        self.categories = {nom: id_ for id_, nom in db.execute("SELECT id, nom FROM categories")}
        self.cat_info = {r[0]: r for r in db.execute("SELECT id, nom, groupe, pro_pcm FROM categories")}
        self.clients: dict[str, int] = {}
        self.fournisseurs: dict[str, int] = {}
        self.stats = collections.Counter()
        self.notes: dict[str, list[str]] = collections.defaultdict(list)
        self.depenses_du_tx: dict[int, list[int]] = {}   # rang de la transaction → ids des dépenses
        self.facture_du_numero: dict[str, int] = {}
        self.pdf: dict[int, FacturePdf] = {}

    # Contacts -------------------------------------------------------------------
    def contacts(self, tx: list[Transaction]) -> None:
        f = self.export.fichier("Clients")
        for c in lire_liste(f) if f else []:
            tel = (c.get("Numéros de téléphone") or "").replace("Phone:", "").strip() or None
            self._client(c["Client"], c.get("Courriel"), tel, c.get("Adresse de facturation"))
        f = self.export.fichier("Fournisseurs")
        for c in lire_liste(f) if f else []:
            tel = (c.get("Numéros de téléphone") or "").replace("Phone:", "").strip() or None
            self._fournisseur(c["Fournisseur"], c.get("Courriel"), tel, c.get("Adresse"))
        for t in tx:
            if not t.nom:
                continue
            if t.type in ("Facture", "Paiement", "Reçu de vente", "Remboursement"):
                self._client(t.nom)
            elif t.type in ("Dépense", "Dépôt"):
                self._fournisseur(t.nom)

    def _client(self, nom, courriel=None, tel=None, adresse=None) -> int:
        if nom in self.clients:
            return self.clients[nom]
        ref = f"client:{nom}"
        cur = self.db.execute(
            "INSERT OR IGNORE INTO clients (nom, courriel, telephone, adresse, qb_ref) VALUES (?,?,?,?,?)",
            (nom, courriel, tel, adresse, ref),
        )
        self.stats["clients"] += cur.rowcount
        self.clients[nom] = self.db.execute("SELECT id FROM clients WHERE qb_ref=?", (ref,)).fetchone()[0]
        return self.clients[nom]

    def _fournisseur(self, nom, courriel=None, tel=None, adresse=None) -> int:
        if nom in self.fournisseurs:
            return self.fournisseurs[nom]
        ref = f"fournisseur:{nom}"
        cur = self.db.execute(
            "INSERT OR IGNORE INTO fournisseurs (nom, courriel, telephone, adresse, qb_ref) VALUES (?,?,?,?,?)",
            (nom, courriel, tel, adresse, ref),
        )
        self.stats["fournisseurs"] += cur.rowcount
        self.fournisseurs[nom] = self.db.execute("SELECT id FROM fournisseurs WHERE qb_ref=?", (ref,)).fetchone()[0]
        return self.fournisseurs[nom]

    # Dépenses -------------------------------------------------------------------
    def categorie(self, compte: str, fournisseur: str | None) -> int:
        nom = CATEGORIE_DU_FOURNISSEUR.get(cle_nom(fournisseur)) or CATEGORIE_DU_COMPTE.get(compte)
        if not nom:
            raise SystemExit(f"Compte QuickBooks sans catégorie : « {compte} » ({fournisseur}). "
                             "Ajoutez-le à CATEGORIE_DU_COMPTE dans import_qb.py.")
        return self.categories[nom]

    def depenses(self, tx: list[Transaction]) -> None:
        vus = collections.Counter()
        for t in tx:
            if t.type not in ("Dépense", "Dépôt"):
                continue
            lignes = [l for l in t.lignes if l.compte not in COMPTES_PAIEMENT and l.compte != COMPTE_TAXES
                      and l.compte not in COMPTES_REVENUS]
            if not lignes:
                continue
            # Les taxes que QB avait sorties du coût sont réintégrées, réparties au cent près entre les lignes.
            taxes = sum(l.net_debit for l in t.lignes if l.compte == COMPTE_TAXES)
            nets = [l.net_debit for l in lignes]
            parts = repartir(taxes, nets)
            total_paye = t.entete.credit - t.entete.debit
            if sum(nets) + taxes != total_paye:
                self.notes["Dépenses dont les lignes ne balancent pas avec le paiement"].append(
                    f"{t.date} {t.nom} : lignes {argent(sum(nets) + taxes)} ≠ paiement {argent(total_paye)}")
            empreinte_tx = hashlib.sha1(repr((t.date, t.type, t.nom, t.montant, [
                (l.compte, l.debit, l.credit, l.memo) for l in t.lignes])).encode()).hexdigest()[:12]
            vus[empreinte_tx] += 1
            base_ref = f"dep:{t.date}:{empreinte_tx}:{vus[empreinte_tx]}"
            ids = []
            fid = self._fournisseur(t.nom) if t.nom else None
            for i, (l, part) in enumerate(zip(lignes, parts)):
                cat = self.categorie(l.compte, t.nom)
                montant = l.net_debit + part
                ref = f"{base_ref}:{i + 1}"
                pro = self.cat_info[cat][3]
                cur = self.db.execute(
                    """INSERT OR IGNORE INTO depenses (date, fournisseur_id, categorie_id, montant_cents, menage_pcm,
                       pro_pcm, note, origine, qb_ref, qb_compte, qb_montant_ht_cents)
                       VALUES (?,?,?,?,100000,?,?, 'qb', ?,?,?)""",
                    (t.date.isoformat(), fid, cat, montant, pro, l.memo or t.entete.memo, ref, l.compte, l.net_debit),
                )
                did = self.db.execute("SELECT id FROM depenses WHERE qb_ref=?", (ref,)).fetchone()[0]
                if cur.rowcount:
                    self.stats["depenses"] += 1
                    self._version("depense", did)
                    if self.cat_info[cat][2] == "immobilisation":
                        self.db.execute(
                            "INSERT INTO immobilisations (description, date_achat, cout_cents, categorie_dpa, depense_id)"
                            " VALUES (?,?,?,?,?)",
                            (l.memo or t.nom or "Immobilisation", t.date.isoformat(), montant, "50", did))
                ids.append(did)
            self.depenses_du_tx[t.rang] = ids
        # Catégorie par défaut de chaque fournisseur = celle qu'il a le plus souvent.
        self.db.execute("""
            UPDATE fournisseurs SET categorie_id = (
              SELECT categorie_id FROM depenses d WHERE d.fournisseur_id = fournisseurs.id
              GROUP BY categorie_id ORDER BY count(*) DESC, max(date) DESC LIMIT 1)
            WHERE categorie_id IS NULL""")

    def _version(self, entite: str, id_: int) -> None:
        table = "depenses" if entite == "depense" else "factures"
        cur = self.db.execute(f"SELECT * FROM {table} WHERE id=?", (id_,))
        donnees = dict(zip([c[0] for c in cur.description], cur.fetchone()))
        if entite == "facture":
            cur = self.db.execute("SELECT * FROM lignes_facture WHERE facture_id=? ORDER BY ordre", (id_,))
            cols = [c[0] for c in cur.description]
            donnees["lignes"] = [dict(zip(cols, r)) for r in cur.fetchall()]
        self.db.execute("INSERT INTO versions (entite, entite_id, motif, donnees) VALUES (?,?, 'import', ?)",
                        (entite, id_, json.dumps(donnees, ensure_ascii=False)))

    # Factures -------------------------------------------------------------------
    def lire_pdf_factures(self) -> None:
        for f in self.export.pdf_factures:
            for fa in lire_pdf(f):
                self.pdf[fa.numero] = fa

    def factures(self, tx: list[Transaction]) -> None:
        paiements = self._paiements(tx)
        for t in tx:
            if t.type not in ("Facture", "Reçu de vente", "Remboursement"):
                continue
            # Crédit − débit : positif pour une vente, négatif pour un remboursement.
            lignes_j = [l for l in t.lignes if l.compte in COMPTES_REVENUS]
            montants_j = [-l.net_debit for l in lignes_j]
            taxes = [-l.net_debit for l in t.lignes if l.compte == COMPTE_TAXES and (l.debit or l.credit)]
            sous_total = sum(montants_j)
            tps, tvq = self._taxes(t, sous_total, taxes)
            total = sous_total + tps + tvq
            if abs(total) != t.montant:
                self.notes["Documents de vente dont le total ne balance pas"].append(
                    f"{t.type} {t.numero} : {argent(total)} ≠ {argent(t.montant)}")
            client = self._client(t.nom) if t.nom else None
            if t.type == "Facture":
                typ, numero, ref = "facture", int(t.numero), f"facture:{t.numero}"
            else:
                typ = "recu_vente" if t.type == "Reçu de vente" else "remboursement"
                numero, ref = None, f"{typ}:{t.numero or t.rang}"
            pdf = self.pdf.get(numero) if numero else None
            taxes_incluses = 0
            lignes = [(None, l.memo, 1000, m, m) for l, m in zip(lignes_j, montants_j)]
            if pdf:
                somme = int(pdf.somme_lignes * 100)
                if somme in (sous_total, total) and pdf.lignes:
                    taxes_incluses = int(somme == total and somme != sous_total)
                    lignes = [(l.activite, l.description, int(l.quantite * 1000), int(l.taux * 100),
                               int(l.montant * 100)) for l in pdf.lignes]
                else:
                    self.notes["Factures dont les lignes du PDF ne concordent pas (lignes du Journal gardées)"].append(
                        f"{numero} : PDF {argent(somme)}, Journal {argent(sous_total)}")
            elif numero:
                self.notes["Factures sans PDF"].append(str(numero))
            statut, date_paiement = "payee", t.date.isoformat()
            if typ == "facture":
                date_paiement = paiements.get(t.rang)
                if pdf and pdf.solde is not None:
                    statut = "envoyee" if pdf.solde > 0 else "payee"
                else:
                    statut = "payee" if date_paiement else "envoyee"
                if statut == "envoyee":
                    date_paiement = None
                elif not date_paiement:
                    self.notes["Factures payées selon le PDF, sans paiement retrouvé dans le Journal"].append(
                        str(numero))
            cur = self.db.execute(
                """INSERT OR IGNORE INTO factures (type, numero, date, echeance, client_id, statut, date_paiement,
                   sous_total_cents, tps_cents, tvq_cents, total_cents, taxes_incluses, note_client, origine, qb_ref)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'qb', ?)""",
                (typ, numero, t.date.isoformat(), pdf.echeance if pdf else None, client, statut, date_paiement,
                 sous_total, tps, tvq, total, taxes_incluses, t.entete.memo, ref),
            )
            fid = self.db.execute("SELECT id FROM factures WHERE qb_ref=?", (ref,)).fetchone()[0]
            if numero:
                self.facture_du_numero[str(numero)] = fid
            if not cur.rowcount:
                continue
            self.stats[f"documents_{typ}"] += 1
            self.stats["taxes_incluses"] += taxes_incluses
            for i, (act, desc, qte, prix, montant) in enumerate(lignes):
                self.db.execute(
                    """INSERT INTO lignes_facture (facture_id, ordre, activite, description, quantite_milli,
                       prix_unitaire_cents, montant_cents) VALUES (?,?,?,?,?,?,?)""",
                    (fid, i, act, desc, qte, prix, montant))
            if pdf:
                dest = self.donnees / DOSSIER_PJ / str(t.date.year) / "Factures QB" / f"Facture {numero}.pdf"
                if not dest.exists():
                    extraire_pages(pdf.fichier, pdf.pages, dest)
                self._piece(dest, f"Facture {numero}.pdf", facture_id=fid, role="pdf_qb", deja_en_place=True)
            self._version("facture", fid)

    def _taxes(self, t: Transaction, sous_total: int, taxes: list[int]) -> tuple[int, int]:
        """TPS et TVQ sont dans le même compte QB : l'ordre (TPS d'abord) et le ratio 5 % / 9,975 % les départagent."""
        if not taxes:
            return 0, 0
        attendu_tps, attendu_tvq = sous_total * 5 / 100, sous_total * 9.975 / 100
        tol = max(2, len(t.lignes))
        if len(taxes) == 2:
            a, b = taxes
            if abs(a - attendu_tps) <= tol and abs(b - attendu_tvq) <= tol:
                return a, b
            if abs(b - attendu_tps) <= tol and abs(a - attendu_tvq) <= tol:
                return b, a
            self.notes["Taxes de vente à vérifier (ratio inhabituel, ordre QB gardé)"].append(
                f"{t.type} {t.numero or ''} {t.date} : {argent(a)} / {argent(b)} sur {argent(sous_total)}")
            return a, b
        total = sum(taxes)
        if len(taxes) == 1:
            return (total, 0) if abs(total - attendu_tps) <= abs(total - attendu_tvq) else (0, total)
        self.notes["Taxes de vente à vérifier (plus de deux lignes)"].append(f"{t.type} {t.numero} {t.date}")
        return taxes[0], sum(taxes[1:])

    def _paiements(self, tx: list[Transaction]) -> dict[int, str]:
        """Paiements appliqués aux factures les plus anciennes du client → date de paiement par facture."""
        factures = collections.defaultdict(list)
        versements = collections.defaultdict(list)
        for t in tx:
            if t.type == "Facture":
                factures[t.nom].append([t.date, int(t.numero), t.rang, t.montant])
            elif t.type == "Paiement":
                montant = sum(l.credit - l.debit for l in t.lignes if l.compte == "Comptes clients (CC)")
                if montant:
                    versements[t.nom].append((t.date, montant))
        payees = {}
        for client, fs in factures.items():
            fs.sort()
            i = 0
            for date, montant in sorted(versements.get(client, [])):
                while montant > 0 and i < len(fs):
                    payer = min(montant, fs[i][3])
                    fs[i][3] -= payer
                    montant -= payer
                    if fs[i][3] == 0:
                        payees[fs[i][2]] = date.isoformat()
                        i += 1
        return payees

    # Pièces jointes -------------------------------------------------------------
    def _piece(self, chemin: Path, nom_origine: str, depense_id=None, facture_id=None, role="recu",
               a_confirmer=0, deja_en_place=False, nom_cible: Path | None = None) -> int:
        """Range un fichier (une seule copie par empreinte) et le lie à une dépense ou une facture."""
        e = empreinte(chemin)
        row = self.db.execute("SELECT id FROM pieces_jointes WHERE empreinte=?", (e,)).fetchone()
        if row:
            pid = row[0]
        else:
            if deja_en_place:
                cible = chemin
            else:
                cible = self._libre(nom_cible or (self.donnees / DOSSIER_PJ / "À classer" / nom_fichier(nom_origine)))
                cible.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(chemin, cible)
            rel = cible.relative_to(self.donnees).as_posix()
            pid = self.db.execute(
                "INSERT INTO pieces_jointes (chemin, nom_origine, empreinte, taille) VALUES (?,?,?,?)",
                (rel, nom_origine, e, cible.stat().st_size)).lastrowid
            self.stats["pieces"] += 1
        if depense_id or facture_id:
            cur = self.db.execute(
                "INSERT OR IGNORE INTO liens_pieces (piece_id, depense_id, facture_id, role, a_confirmer)"
                " VALUES (?,?,?,?,?)", (pid, depense_id, facture_id, role, a_confirmer))
            self.stats["liens"] += cur.rowcount
        return pid

    @staticmethod
    def _libre(cible: Path) -> Path:
        n, essai = 2, cible
        while essai.exists():
            essai = cible.with_name(f"{cible.stem} ({n}){cible.suffix}")
            n += 1
        return essai

    def recus(self, tx: list[Transaction]) -> None:
        # Dossiers « Dépense Fournisseur $montant-N ». QBO nomme les dossiers sur toute la liste des pièces jointes
        # (« -N » départage les homonymes), puis découpe l'export en lots de 300 fichiers : un même nom dans deux
        # ZIP = la même transaction, dont les fichiers ont été répartis entre les lots (une seule
        # dépense, un fichier dans chaque lot). Les dossiers sont donc regroupés par nom.
        dossiers: dict[tuple[str, str], list[Path]] = collections.defaultdict(list)
        orphelins: list[Path] = []
        for racine in self.export.dossiers_pj:
            for typ in racine.iterdir():
                if not typ.is_dir():
                    continue
                if typ.name.startswith("("):  # « (Unattached documents) »
                    orphelins += sorted(p for p in typ.rglob("*") if p.is_file())
                    continue
                for d in typ.iterdir():
                    if d.is_dir():
                        dossiers[(typ.name, d.name)] += sorted(p for p in d.rglob("*") if p.is_file())
        candidats = collections.defaultdict(list)
        for t in tx:
            if t.type == "Dépense" and t.rang in self.depenses_du_tx:
                candidats[(cle_nom(t.nom), t.montant)].append(t)

        resolus: dict[tuple[str, str], tuple[Transaction, int]] = {}   # dossier → (dépense, à confirmer)
        pris_directs = collections.Counter()
        ambigus = []
        for (typ, nom), fichiers in sorted(dossiers.items()):
            m = re.match(r"^(?:#(\S+) )?(.*) \$([\d,]+\.\d\d)(?:-\d+)?$", nom[len(typ) + 1:]) if nom.startswith(typ) else None
            if not m:
                self.notes["Dossiers de pièces jointes non reconnus (mis dans « À classer »)"].append(nom)
                orphelins += fichiers
                continue
            numero, qui, montant = m.group(1), m.group(2), cents(m.group(3).replace(",", ""))
            if typ == "Facture":
                fid = self.facture_du_numero.get(numero or "")
                for f in fichiers:
                    if fid:
                        cible = (self.donnees / DOSSIER_PJ / self._annee_facture(fid) / "Factures QB"
                                 / nom_fichier(f"Facture {numero} - {f.name}"))
                        self._piece(f, f.name, facture_id=fid, role="autre", nom_cible=cible)
                    else:
                        orphelins.append(f)
                continue
            cands = candidats.get((cle_nom(qui), montant), [])
            if len(cands) == 1:
                resolus[(typ, nom)] = (cands[0], 0)
                pris_directs[cands[0].rang] += 1
                self.stats["recus_directs"] += 1
            elif not cands:
                self.notes["Dossiers de reçus sans dépense correspondante (mis dans « À classer »)"].append(nom)
                orphelins += fichiers
            else:
                ambigus.append(((typ, nom), fichiers, cands))

        # Document partagé (ex. police d'assurance jointe aux 12 paiements de l'année) : tous les dossiers d'un
        # groupe contiennent exactement les mêmes fichiers, et il y a autant de dossiers que de paiements.
        groupes = collections.defaultdict(list)
        for item in ambigus:
            groupes[id(item[2])].append(item)
        partages: dict[tuple[str, str], list[Transaction]] = {}
        restants = []
        for items in groupes.values():
            cands = items[0][2]
            contenus = {frozenset(empreinte(f) for f in fs) for _, fs, _ in items}
            if len(items) > 1 and len(contenus) == 1 and len(items) == len(cands):
                partages[items[0][0]] = cands
                self.stats["recus_partages"] += len(cands)
            else:
                restants += items
        ambigus = restants

        # Départage par la date lue dans le reçu. Chaque dossier propose, dans l'ordre de ses dates, la seule
        # dépense à 7 jours ou moins de cette date. Si deux dossiers veulent la même dépense, la date la plus
        # proche l'emporte ; l'autre passe à sa date suivante. On répète jusqu'à ce que plus rien ne bouge.
        a_lire = [(f, empreinte(f)) for _, fs, _ in ambigus for f in fs]
        textes = self.lecteur.textes(a_lire)
        empreintes = dict(a_lire)
        voeux: dict[tuple[str, str], list[tuple[Transaction, int]]] = {}
        dates_lues: dict[tuple[str, str], list[dt.date]] = {}
        for cle, fichiers, cands in ambigus:
            ds = []
            for f in fichiers:
                ds += dates(f.name + "\n" + textes[empreintes[f]])
            dates_lues[cle] = ds
            v = []
            for d in ds:
                proches = [c for c in cands if abs((c.date - d).days) <= JOURS_RATTACHEMENT]
                if len(proches) == 1 and all(proches[0] is not x for x, _ in v):
                    v.append((proches[0], abs((proches[0].date - d).days)))
            voeux[cle] = v
        attribue: dict[tuple[str, str], Transaction] = {}
        rangs_pris: set[int] = set(pris_directs)
        for _ in range(100):
            demandes = collections.defaultdict(list)
            for cle, v in voeux.items():
                if cle in attribue:
                    continue
                for c, ecart in v:
                    if c.rang not in rangs_pris:
                        demandes[c.rang].append((ecart, cle, c))
                        break
            if not demandes:
                break
            for rang, liste in demandes.items():
                ecart, cle, c = min(liste, key=lambda x: (x[0], x[1]))
                attribue[cle] = c
                rangs_pris.add(rang)
        en_attente = []
        for cle, fichiers, cands in ambigus:
            if cle in attribue:
                resolus[cle] = (attribue[cle], 0)
                self.stats["recus_par_date"] += 1
            else:
                en_attente.append((cle, cands, dates_lues[cle]))

        # Non départagés : meilleure supposition parmi les dépenses encore libres, marquée « à confirmer ».
        for cle, cands, ds in en_attente:
            libres = [c for c in cands if c.rang not in rangs_pris] or cands
            if ds:
                choix = min(libres, key=lambda c: min(abs((c.date - d).days) for d in ds))
            else:
                choix = libres[0]
            rangs_pris.add(choix.rang)
            resolus[cle] = (choix, 1)
            self.stats["recus_a_confirmer"] += 1
            texte_dates = ", ".join(str(d) for d in ds[:3]) or "aucune date lisible"
            self.notes["Reçus à confirmer (rattachement supposé)"].append(
                f"{cle[1]} → dépense du {choix.date} (dates lues : {texte_dates} ; possibles : "
                + ", ".join(str(c.date) for c in sorted(cands, key=lambda c: c.date)) + ")")

        # Garde-fou : deux dossiers de noms différents sur la même dépense → à confirmer.
        noms_par_tx = collections.defaultdict(set)
        for cle, (t, _) in resolus.items():
            noms_par_tx[t.rang].add(cle[1])
        for cle, (t, a_confirmer) in list(resolus.items()):
            if len(noms_par_tx[t.rang]) > 1 and not a_confirmer:
                resolus[cle] = (t, 1)
                self.notes["Dépenses qui reçoivent deux dossiers de reçus (à confirmer)"].append(
                    f"{t.date} {t.nom} {argent(t.montant)} ← {cle[1]}")

        for cle, (t, a_confirmer) in sorted(resolus.items(), key=lambda x: (x[1][0].date, x[0])):
            montant = argent(t.montant).replace("\u00a0", "").rstrip("$")
            for f in dossiers[cle]:
                cible = self.donnees / DOSSIER_PJ / str(t.date.year) / (
                    nom_fichier(f"{t.date} {t.nom} {montant}") + f.suffix.lower())
                for did in self.depenses_du_tx[t.rang]:
                    self._piece(f, f.name, depense_id=did, a_confirmer=a_confirmer, nom_cible=cible)
        for cle, cands in partages.items():
            premier = min(cands, key=lambda c: c.date)
            for f in dossiers[cle]:
                cible = self.donnees / DOSSIER_PJ / str(premier.date.year) / (
                    nom_fichier(f"{premier.date} {premier.nom} - {f.stem}") + f.suffix.lower())
                for t in cands:
                    for did in self.depenses_du_tx[t.rang]:
                        self._piece(f, f.name, depense_id=did, nom_cible=cible)
        for f in orphelins:
            self._piece(f, f.name)

    def textes_recus(self) -> None:
        """Garde le texte de chaque reçu rattaché à une dépense (table textes_pieces) : l'app s'en sert pour
        reconnaître le fournisseur des nouveaux reçus déposés dans « Reçus à valider »."""
        rows = self.db.execute(
            """SELECT DISTINCT p.id, p.chemin, p.empreinte FROM pieces_jointes p
                 JOIN liens_pieces l ON l.piece_id = p.id AND l.role = 'recu'
                 JOIN depenses d ON d.id = l.depense_id AND d.fournisseur_id IS NOT NULL
                WHERE p.id NOT IN (SELECT piece_id FROM textes_pieces)""").fetchall()
        fichiers = [(self.donnees / chemin, e) for _, chemin, e in rows if (self.donnees / chemin).exists()]
        textes = self.lecteur.textes(fichiers)
        for pid, chemin, e in rows:
            t = textes.get(e, "")
            source = "vide" if len(re.sub(r"\s", "", t)) < 20 else ("pdf" if chemin.lower().endswith(".pdf") else "ocr")
            self.db.execute("INSERT OR REPLACE INTO textes_pieces (piece_id, texte, source) VALUES (?,?,?)",
                            (pid, t if source != "vide" else "", source))
            self.stats["textes_recus"] += source != "vide"

    def _annee_facture(self, fid: int) -> str:
        return self.db.execute("SELECT substr(date,1,4) FROM factures WHERE id=?", (fid,)).fetchone()[0]

    # Paramètres -----------------------------------------------------------------
    def parametres(self) -> None:
        maxi = self.db.execute("SELECT max(numero) FROM factures").fetchone()[0]
        if maxi:
            self.db.execute(
                "UPDATE parametres SET valeur = CAST(max(CAST(valeur AS INTEGER), ?) AS TEXT)"
                " WHERE cle = 'factures.prochain_numero'", (maxi + 1,))
        if not self.pdf:
            return
        # Nom, adresse et numéros de taxes imprimés en en-tête de la facture la plus récente,
        # repris seulement s'ils ne sont pas déjà dans les paramètres.
        pdf = self.pdf[max(self.pdf)]
        lignes = [l.strip() for l in pdf.texte.strip().splitlines()[:3]]
        entete = {"entreprise.nom": lignes[0] if lignes else None}
        if len(lignes) == 3 and not lignes[1].startswith("Nº"):
            entete["entreprise.adresse"] = f"{lignes[1]}\n{lignes[2]}"
        m = re.search(r"TPS/TVH\s*:\s*(\d+)", pdf.texte)
        entete["entreprise.tps"] = m.group(1) if m else None
        m = re.search(r"TVQ\s*:\s*(\d+)", pdf.texte)
        entete["entreprise.tvq"] = m.group(1) if m else None
        for cle, valeur in entete.items():
            if valeur:
                self.db.execute("UPDATE parametres SET valeur=? WHERE cle=? AND IFNULL(valeur,'')=''", (valeur, cle))


# Acomptes (historique saisi à la main) --------------------------------------------------------

def importer_acomptes(db: sqlite3.Connection, csv_chemin: Path) -> int:
    import csv
    n = 0
    with open(csv_chemin, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            existe = db.execute(
                "SELECT 1 FROM acomptes WHERE annee=? AND organisme=? AND IFNULL(periode,'')=?",
                (int(r["annee"]), r["organisme"], r["periode"] or "")).fetchone()
            if existe:
                continue
            montant = cents(r["montant"]) if r["montant"] else None
            suggere = cents(r["montant_suggere"]) if r.get("montant_suggere") else None
            db.execute(
                """INSERT INTO acomptes (annee, organisme, periode, date_prevue, montant_suggere_cents, montant_cents,
                   date_paiement, paye, note) VALUES (?,?,?,?,?,?,?,?,?)""",
                (int(r["annee"]), r["organisme"], r["periode"] or None, r["date_prevue"] or None, suggere, montant,
                 r["date_paiement"] or None, int(r["paye"]), r["note"] or None))
            n += 1
    return n


# Rapport de contrôle -----------------------------------------------------------------------------

def rapport(db: sqlite3.Connection, imp: Import, tx: list[Transaction], export: Export, sauvegarde: Path | None) -> str:
    L = []
    w = L.append
    aujourdhui = dt.date.today().isoformat()
    w(f"# Rapport de contrôle de l'import QuickBooks — {dt.datetime.now():%Y-%m-%d %Hh%M}\n")
    if sauvegarde:
        w(f"Base sauvegardée avant l'import : `{sauvegarde.name}`.\n")
    s = imp.stats
    w("## Ce qui a été importé (cette fois-ci)\n")
    w(f"- Clients : {s['clients']} · fournisseurs : {s['fournisseurs']}")
    w(f"- Factures : {s['documents_facture']} (dont {s['taxes_incluses']} à prix taxes incluses) · reçus de vente :"
      f" {s['documents_recu_vente']} · remboursements : {s['documents_remboursement']}")
    w(f"- Dépenses : {s['depenses']} · acomptes de l'historique : {s['acomptes']}")
    w(f"- Fichiers : {s['pieces']} distincts, {s['liens']} liens · reçus rattachés directement : {s['recus_directs']},"
      f" par la date du reçu : {s['recus_par_date']}, document partagé : {s['recus_partages']} paiements,"
      f" à confirmer : {s['recus_a_confirmer']}\n")

    # 1. Totaux par compte QB, toutes dates, contre l'état des résultats exporté.
    w("## 1. Totaux du Journal contre l'état des résultats de QuickBooks (toutes dates)\n")
    net = collections.Counter()
    for t in tx:
        for l in t.lignes + [t.entete]:
            if l.compte:
                net[l.compte] += l.net_debit
    etat_f = export.fichier("État_des_résultats") or export.fichier("État") or export.fichier("Etat")
    if etat_f:
        etat = lire_etat_resultats(etat_f)
        w("| Compte QB | Journal | État des résultats | Écart |\n|---|---:|---:|---:|")
        ecarts = 0
        for compte, attendu in sorted(etat.items()):
            if compte.startswith(("Total", "PROFIT")):
                continue
            calc = -net[compte] if compte in COMPTES_REVENUS else net[compte]
            ecart = calc - attendu
            ecarts += abs(ecart) > 1
            w(f"| {compte} | {argent(calc)} | {argent(attendu)} | {'**' + argent(ecart) + '**' if abs(ecart) > 1 else '0'} |")
        w(f"\n{'Aucun écart de plus de 0,01 $.' if not ecarts else f'**{ecarts} compte(s) avec un écart.**'}\n")
    else:
        w("État des résultats introuvable dans l'export : contrôle impossible.\n")

    # 2. Revenus et taxes par année : base de l'app contre le Journal.
    w("## 2. Revenus et taxes facturées par année (app contre Journal)\n")
    j_rev, j_tax = collections.Counter(), collections.Counter()
    for t in tx:
        if t.type in ("Facture", "Reçu de vente", "Remboursement"):
            j_rev[t.date.year] += -sum(l.net_debit for l in t.lignes if l.compte in COMPTES_REVENUS)
            j_tax[t.date.year] += -sum(l.net_debit for l in t.lignes if l.compte == COMPTE_TAXES)
    w("| Année | Revenus (app) | Revenus (Journal) | TPS (app) | TVQ (app) | Taxes (Journal) | Écart |\n"
      "|---|---:|---:|---:|---:|---:|---:|")
    for an, rev, tps, tvq in db.execute(
            "SELECT CAST(substr(date,1,4) AS INTEGER), sum(sous_total_cents), sum(tps_cents), sum(tvq_cents)"
            " FROM factures WHERE supprime_le IS NULL AND statut <> 'annulee' GROUP BY 1 ORDER BY 1"):
        ecart = (rev - j_rev[an]) + (tps + tvq - j_tax[an])
        w(f"| {an} | {argent(rev)} | {argent(j_rev[an])} | {argent(tps)} | {argent(tvq)} | {argent(j_tax[an])} |"
          f" {argent(ecart) if ecart else '0'} |")
    w("")

    # 3. Dépenses par année et catégorie.
    w("## 3. Dépenses par année et catégorie\n")
    w("« App » = montant payé, taxes comprises (comme le veut la méthode rapide). « QB » = montant hors taxes tel que"
      " QuickBooks l'avait classé. La différence est la TPS/TVQ (et la taxe de 9 % sur l'assurance) que QB avait"
      " sortie du coût.\n")
    w("| Année | Catégorie | App (taxes comprises) | QB (hors taxes) | Nb |\n|---|---|---:|---:|---:|")
    for an, cat, app, qb, n in db.execute(
            """SELECT substr(d.date,1,4), c.nom, sum(montant_cents), sum(qb_montant_ht_cents), count(*)
               FROM depenses d JOIN categories c ON c.id = d.categorie_id WHERE d.supprime_le IS NULL
               GROUP BY 1, 2 ORDER BY 1, c.ordre"""):
        w(f"| {an} | {cat} | {argent(app)} | {argent(qb or 0)} | {n} |")
    total_app = db.execute("SELECT sum(montant_cents) FROM depenses WHERE origine='qb'").fetchone()[0] or 0
    total_j = 0
    for t in tx:
        if t.type in ("Dépense", "Dépôt") and t.rang in imp.depenses_du_tx:
            total_j += sum(l.net_debit for l in t.lignes if l.compte not in COMPTES_PAIEMENT
                           and l.compte not in COMPTES_REVENUS)
    w(f"\nTotal payé selon le Journal (lignes + taxes) : {argent(total_j)} · total importé : {argent(total_app)} ·"
      f" écart : {argent(total_app - total_j) if total_app != total_j else '0'}.\n")
    a_venir = db.execute("SELECT count(*), sum(montant_cents) FROM depenses WHERE date > ?", (aujourdhui,)).fetchone()
    if a_venir[0]:
        w(f"Dépenses à venir (datées après aujourd'hui, saisies d'avance) : {a_venir[0]}, {argent(a_venir[1])}."
          " Elles restent hors des totaux tant que leur date n'est pas passée.\n")

    # 4. Factures.
    w("## 4. Factures\n")
    nums = [r[0] for r in db.execute("SELECT numero FROM factures WHERE numero IS NOT NULL ORDER BY numero")]
    prochain = db.execute("SELECT valeur FROM parametres WHERE cle='factures.prochain_numero'").fetchone()[0]
    if nums:
        w(f"- {len(nums)} factures numérotées, de {nums[0]} à {nums[-1]}. Prochain numéro de l'app : {prochain}.")
        trous = [f"{a + 1}" if b - a == 2 else f"{a + 1}–{b - 1}" for a, b in zip(nums, nums[1:]) if 1 < b - a < 1000]
        sauts = [f"{a} → {b}" for a, b in zip(nums, nums[1:]) if b - a >= 1000]
        if sauts:
            w(f"- Changement de série (conservé tel quel) : {', '.join(sauts)}.")
        manquants = sum(b - a - 1 for a, b in zip(nums, nums[1:]) if 1 < b - a < 1000)
        w(f"- Trous dans la numérotation : {len(trous)} ({manquants} numéros) : {', '.join(trous) or 'aucun'}."
          " Probablement des factures supprimées dans QB ; ils ne bloquent rien.")
    impayees = db.execute(
        """SELECT numero, date, c.nom, total_cents FROM factures f LEFT JOIN clients c ON c.id = f.client_id
           WHERE statut='envoyee' ORDER BY numero""").fetchall()
    w(f"- Impayées selon le solde imprimé sur le PDF : {len(impayees)}")
    for n, d, c, tot in impayees:
        w(f"  - {n} du {d}, {c} : {argent(tot)}")
    w("")

    # 5. Reçus.
    w("## 5. Reçus\n")
    sans = db.execute(
        """SELECT f.nom, count(*) FROM depenses d LEFT JOIN fournisseurs f ON f.id=d.fournisseur_id
           WHERE NOT EXISTS (SELECT 1 FROM liens_pieces l WHERE l.depense_id = d.id)
           GROUP BY f.nom ORDER BY 2 DESC""").fetchall()
    avec = db.execute("SELECT count(DISTINCT depense_id) FROM liens_pieces WHERE depense_id IS NOT NULL").fetchone()[0]
    nb_dep = db.execute("SELECT count(*) FROM depenses").fetchone()[0]
    w(f"- Dépenses avec reçu : {avec} sur {nb_dep} ; sans reçu : {sum(r[1] for r in sans)}. Par fournisseur :"
      f" {', '.join(f'{n} ({k})' for n, k in sans[:12])}{' …' if len(sans) > 12 else ''}.")
    a_classer = db.execute(
        "SELECT count(*) FROM pieces_jointes p WHERE NOT EXISTS (SELECT 1 FROM liens_pieces l WHERE l.piece_id=p.id)"
    ).fetchone()[0]
    w(f"- Fichiers « À classer » (sans transaction) : {a_classer}.")
    multi = db.execute(
        "SELECT count(*) FROM (SELECT piece_id FROM liens_pieces GROUP BY piece_id HAVING count(*) > 1)").fetchone()[0]
    w(f"- Fichiers liés à plusieurs transactions (ex. police d'assurance) : {multi}.\n")

    # 6. Quasi-doublons de noms.
    w("## 6. Noms à fusionner peut-être\n")
    for table, titre in (("clients", "Clients"), ("fournisseurs", "Fournisseurs")):
        noms = [r[0] for r in db.execute(f"SELECT nom FROM {table} ORDER BY nom")]
        paires = []
        for i, a in enumerate(noms):
            for b in noms[i + 1:]:
                ka, kb = cle_nom(a), cle_nom(b)
                if ka and kb and ka != kb and (ka.startswith(kb + " ") or kb.startswith(ka + " ")
                                               or ka.replace(" ", "") == kb.replace(" ", "")):
                    paires.append(f"« {a} » / « {b} »")
        w(f"- {titre} : {', '.join(paires) or 'aucun'}")
    w("")

    # 7. Notes.
    if imp.notes:
        w("## 7. Points à regarder\n")
        for titre, items in imp.notes.items():
            w(f"**{titre}** ({len(items)})\n")
            for it in items:
                w(f"- {it}")
            w("")
    return "\n".join(L)


# Programme principal -------------------------------------------------------------------------------

def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Import de l'historique QuickBooks Online dans l'app de comptabilité.")
    p.add_argument("--export", required=True, type=Path, help="dossier contenant les fichiers exportés de QBO")
    p.add_argument("--donnees", required=True, type=Path, help="dossier de données de l'app (ex. %USERPROFILE%\\Compta)")
    p.add_argument("--acomptes", type=Path,
                   help="CSV des acomptes déjà versés (même format que acomptes-modele.csv), facultatif")
    p.add_argument("--sans-copie", action="store_true", help="ne pas recopier l'export dans « Import QB »")
    a = p.parse_args(argv)

    donnees: Path = a.donnees
    donnees.mkdir(parents=True, exist_ok=True)
    horodatage = f"{dt.datetime.now():%Y-%m-%d %Hh%M}"
    db = ouvrir_base(donnees / NOM_BASE)
    sauvegarde = sauvegarder_avant(db, donnees, horodatage)

    if not a.sans_copie:
        dest = donnees / DOSSIER_IMPORT / f"Export {dt.date.today()}"
        if not dest.exists():
            shutil.copytree(a.export, dest)

    with tempfile.TemporaryDirectory(prefix="import-qb-") as tmp:
        print("Lecture de l'export…", flush=True)
        export = Export(a.export, Path(tmp))
        tx = lire_journal(export.xlsx["Journal"])
        lecteur = LecteurRecus(donnees / DOSSIER_IMPORT / "cache-textes-recus.json")
        imp = Import(db, export, donnees, lecteur)
        try:
            db.execute("BEGIN")
            print(f"{len(tx)} transactions. Contacts…", flush=True)
            imp.contacts(tx)
            print("Dépenses…", flush=True)
            imp.depenses(tx)
            print("Factures (lecture des PDF)…", flush=True)
            imp.lire_pdf_factures()
            imp.factures(tx)
            print("Reçus (lecture des dates, OCR au besoin)…", flush=True)
            imp.recus(tx)
            print("Textes des reçus (apprentissage des fournisseurs)…", flush=True)
            imp.textes_recus()
            imp.parametres()
            if a.acomptes and a.acomptes.exists():
                imp.stats["acomptes"] = importer_acomptes(db, a.acomptes)
            texte = rapport(db, imp, tx, export, sauvegarde)
            db.execute("INSERT INTO imports_qb (source, rapport) VALUES (?,?)", (str(a.export), texte))
            db.execute("COMMIT")
        except BaseException:
            db.execute("ROLLBACK")
            raise
    chemin_rapport = donnees / DOSSIER_IMPORT / f"rapport {horodatage}.md"
    chemin_rapport.write_text(texte, encoding="utf-8")
    db.close()
    print(texte)
    print(f"\nRapport enregistré : {chemin_rapport}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
