"""Lecture des PDF de factures exportés de QuickBooks (un PDF par année, toutes les factures à la suite).

Pour chaque facture : numéro, pages, lignes (activité, description, quantité, taux, montant)
et solde à payer imprimé. Le texte vient de `pdftotext -layout` (poppler).
Les mises en page varient selon les années (colonne DATE, colonne TAXES, « INVOICE Nº ») :
on repère les colonnes d'après la ligne d'en-tête de chaque tableau.
"""
from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path

RE_NUMERO = re.compile(r"(?:N[º°o]\.? DE FACTURE|INVOICE N[º°o]\.?|FACTURE N[º°o]\.?)\s+(\d{6})")
# Fin du tableau des lignes : le bloc des totaux (parfois précédé, sur la même ligne, de la note au client).
RE_FIN_LIGNES = re.compile(r"(^|\s{2,})(TOTAL PARTIEL|SOUS-TOTAL|TPS @|TVQ @|TOTAL\s{2,}|PAIEMENT\s{2,}|SOLDE À PAYER|REMISE)")
RE_NOMBRE = r"-?[\d,]*\d(?:\.\d+)?"
RE_LIGNE = re.compile(
    rf"^(?P<gauche>.*?\S)\s{{2,}}(?P<qte>{RE_NOMBRE})\s+(?P<taux>{RE_NOMBRE})(?P<taxe>\s+\S.*?)?\s+(?P<montant>-?[\d,]+\.\d\d)\s*$"
)
RE_LIGNE_MONTANT_SEUL = re.compile(r"^(?P<gauche>.*?\S)\s{2,}(?P<montant>-?[\d,]+\.\d\d)\s*$")
RE_SOLDE = re.compile(r"SOLDE À PAYER[\s\S]{0,200}?\$?\s*(-?[\d,]+\.\d\d)")
RE_ECHEANCE = re.compile(r"ÉCHÉANCE\s+(\d{2})/(\d{2})/(\d{4})")
RE_DATE_DEBUT = re.compile(r"^\s*\d{2}/\d{2}/\d{4}\s+")


def dec(s: str) -> Decimal:
    return Decimal(s.replace(",", ""))


@dataclass
class LignePdf:
    activite: str
    description: str
    quantite: Decimal
    taux: Decimal
    montant: Decimal


@dataclass
class FacturePdf:
    numero: int
    fichier: Path
    pages: list[int] = field(default_factory=list)   # numéros de page (1 = première)
    lignes: list[LignePdf] = field(default_factory=list)
    solde: Decimal | None = None
    echeance: str | None = None   # AAAA-MM-JJ
    texte: str = ""

    @property
    def somme_lignes(self) -> Decimal:
        return sum((l.montant for l in self.lignes), Decimal("0"))


def _colonnes(entete: str) -> dict[str, int]:
    cols = {}
    for nom in ("DATE", "ACTIVITÉ", "DESCRIPTION", "QTÉ", "TAUX", "TAXES", "MONTANT"):
        i = entete.find(nom)
        if i >= 0:
            cols[nom] = i
    return cols


def _decouper(gauche: str, cols: dict[str, int]) -> tuple[str, str]:
    """Sépare l'activité de la description d'après la position de l'en-tête DESCRIPTION."""
    d = cols.get("DESCRIPTION")
    a = cols.get("ACTIVITÉ", 0)
    gauche = gauche.rstrip()
    if d is None:
        return "", gauche.strip()
    # La description commence parfois une ou deux positions avant l'en-tête : on coupe sur
    # le dernier blanc double avant la colonne.
    coupe = d
    m = list(re.finditer(r"\s{2,}", gauche[: d + 2]))
    if m and m[-1].end() >= a + 1:
        coupe = m[-1].end()
    activite = gauche[:coupe]
    if "DATE" in cols and cols["DATE"] < a:
        activite = RE_DATE_DEBUT.sub("", activite) if RE_DATE_DEBUT.match(activite) else activite[a:]
    return activite.strip(), gauche[coupe:].strip()


def _lignes(texte: str) -> list[LignePdf]:
    lignes: list[LignePdf] = []
    cols: dict[str, int] | None = None
    for brut in texte.splitlines():
        if "DESCRIPTION" in brut and "MONTANT" in brut:
            cols = _colonnes(brut)
            continue
        if cols is None:
            continue
        if RE_FIN_LIGNES.search(brut):
            cols = None
            continue
        if not brut.strip():
            continue
        m = RE_LIGNE.match(brut)
        if m:
            act, desc = _decouper(m.group("gauche"), cols)
            lignes.append(LignePdf(act, desc, dec(m.group("qte")), dec(m.group("taux")), dec(m.group("montant"))))
            continue
        m = RE_LIGNE_MONTANT_SEUL.match(brut)
        if m and len(m.group("gauche")) < cols.get("MONTANT", 999) - 5:
            act, desc = _decouper(m.group("gauche"), cols)
            lignes.append(LignePdf(act, desc, Decimal("1"), dec(m.group("montant")), dec(m.group("montant"))))
            continue
        # Suite d'une ligne (texte replié) : on ajoute ce qui tombe dans les colonnes activité / description.
        if lignes:
            limite = cols.get("QTÉ", len(brut)) - 2
            act, desc = _decouper(brut[:limite], cols)
            dernier = lignes[-1]
            if act:
                dernier.activite = f"{dernier.activite} {act}".strip()
            if desc:
                dernier.description = f"{dernier.description} {desc}".strip()
    return lignes


def lire_pdf(fichier: Path) -> list[FacturePdf]:
    texte = subprocess.run(
        ["pdftotext", "-layout", str(fichier), "-"], capture_output=True, text=True, encoding="utf-8", check=True
    ).stdout
    pages = texte.split("\f")
    factures: list[FacturePdf] = []
    for no, page in enumerate(pages, start=1):
        if not page.strip():
            continue
        m = RE_NUMERO.search(page)
        if m:
            factures.append(FacturePdf(int(m.group(1)), fichier, [no], texte=page))
        elif factures:
            factures[-1].pages.append(no)
            factures[-1].texte += "\n" + page
    for f in factures:
        f.lignes = _lignes(f.texte)
        soldes = RE_SOLDE.findall(f.texte)
        if soldes:
            f.solde = dec(soldes[-1])
        m = RE_ECHEANCE.search(f.texte)
        if m:
            f.echeance = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"

    return factures


def extraire_pages(source: Path, pages: list[int], destination: Path) -> None:
    """Copie les pages d'une facture dans son propre PDF (qpdf)."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    plage = f"{pages[0]}-{pages[-1]}"
    subprocess.run(["qpdf", "--empty", "--pages", str(source), plage, "--", str(destination)], check=True)


if __name__ == "__main__":
    import sys

    for chemin in sys.argv[1:]:
        for f in lire_pdf(Path(chemin)):
            print(f.numero, f.pages, f.solde, f.somme_lignes)
            for l in f.lignes:
                print("   ", l)
