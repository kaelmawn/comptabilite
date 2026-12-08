"""Lecture des fichiers Excel de l'« Export data » de QuickBooks Online.

- Journal.xlsx : toutes les transactions, une ligne d'en-tête puis les lignes réparties.
- Clients.xlsx / Fournisseurs.xlsx : listes de coordonnées.
- État_des_résultats.xlsx : totaux par compte, enregistrés en formules (« =2326.63 ») sans valeur calculée.

Format constaté (export du 7 déc. 2026) : première colonne vide, dates JJ/MM/AAAA, montants avec point décimal.
"""
from __future__ import annotations

import datetime as dt
import re
import warnings
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

COMPTE_TAXES = "TPS/TVH - TVQ à payer"
COMPTES_REVENUS = {"Sales", "Billable Expense Income"}
COMPTES_PAIEMENT = {"Carte de crédit", "Compte chèques", "Stripe Bank account", "Comptes clients (CC)"}


def cents(v) -> int:
    """Montant Excel (float ou texte) → cents, sans erreur d'arrondi."""
    if v is None or v == "":
        return 0
    return int((Decimal(str(v)) * 100).quantize(Decimal("1")))


@dataclass
class Ligne:
    memo: str | None
    compte: str | None
    debit: int   # cents
    credit: int  # cents

    @property
    def net_debit(self) -> int:
        return self.debit - self.credit


@dataclass
class Transaction:
    rang: int              # position dans le Journal (ordre d'origine)
    date: dt.date
    type: str              # Dépense, Facture, Paiement, Reçu de vente, Remboursement, Virement, Dépôt
    numero: str | None
    nom: str | None
    entete: Ligne
    lignes: list[Ligne] = field(default_factory=list)

    @property
    def montant(self) -> int:
        """Montant de l'en-tête (débit ou crédit), en cents."""
        return self.entete.debit or self.entete.credit

    def lignes_compte(self, comptes: set[str] | str) -> list[Ligne]:
        if isinstance(comptes, str):
            comptes = {comptes}
        return [l for l in self.lignes if l.compte in comptes]


def _numero(v) -> str | None:
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def lire_journal(chemin: Path) -> list[Transaction]:
    wb = openpyxl.load_workbook(chemin, read_only=True, data_only=True)
    lignes = [r[1:9] for r in wb.active.iter_rows(values_only=True)]
    # Repère la ligne d'en-tête des colonnes (« Date », « Type d'opération », …).
    debut = next(i for i, r in enumerate(lignes) if r and r[0] == "Date") + 1
    tx: list[Transaction] = []
    cur: Transaction | None = None
    for r in lignes[debut:]:
        r = tuple(r) + (None,) * (8 - len(r))
        date, typ, no, nom, memo, compte, debit, credit = r[:8]
        if all(c is None for c in r):
            cur = None
            continue
        if date is not None and typ is not None:
            cur = Transaction(
                rang=len(tx),
                date=dt.datetime.strptime(str(date), "%d/%m/%Y").date(),
                type=str(typ),
                numero=_numero(no),
                nom=str(nom).strip() if nom else None,
                entete=Ligne(memo, compte, cents(debit), cents(credit)),
            )
            tx.append(cur)
        elif cur is not None and compte is not None:
            # La ligne de total (sans compte) est ignorée.
            cur.lignes.append(Ligne(memo, compte, cents(debit), cents(credit)))
    return tx


def lire_liste(chemin: Path) -> list[dict]:
    """Clients.xlsx ou Fournisseurs.xlsx → liste de dictionnaires (clés = titres des colonnes)."""
    wb = openpyxl.load_workbook(chemin, read_only=True, data_only=True)
    lignes = [r[1:] for r in wb.active.iter_rows(values_only=True)]
    i = next(i for i, r in enumerate(lignes) if r and r[0] in ("Client", "Fournisseur"))
    titres = [str(t) if t else f"col{j}" for j, t in enumerate(lignes[i])]
    res = []
    for r in lignes[i + 1 :]:
        if not r or r[0] is None or str(r[0]).strip() == "":
            continue
        res.append({t: (str(v).strip() if v is not None else None) for t, v in zip(titres, r)})
    return res


def lire_etat_resultats(chemin: Path) -> dict[str, int]:
    """Totaux par compte (cents). Les valeurs sont des formules « =1234.56 » : on lit le nombre."""
    wb = openpyxl.load_workbook(chemin, read_only=True, data_only=False)
    totaux = {}
    for r in wb.active.iter_rows(values_only=True):
        if not r or r[0] is None or len(r) < 2 or r[1] is None:
            continue
        m = re.fullmatch(r"=(-?\d+(?:\.\d+)?)", str(r[1]).strip())
        if m:
            totaux[str(r[0]).strip()] = cents(m.group(1))
    return totaux
