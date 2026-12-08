"""Lecture des reçus : texte (pdftotext, sinon OCR Tesseract fra+eng) et dates trouvées dans le document.

Repris du script d'analyse `dates2.py` (7 déc. 2026). Le texte lu est mis en cache (fichier JSON
à côté de la base) pour qu'un nouvel import ne relise pas tous les reçus.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MOIS = {
    "janv": 1, "jan": 1, "févr": 2, "fevr": 2, "feb": 2, "fév": 2, "mars": 3, "mar": 3, "avr": 4, "apr": 4,
    "mai": 5, "may": 5, "juin": 6, "jun": 6, "juil": 7, "jul": 7, "août": 8, "aout": 8, "aug": 8,
    "sept": 9, "sep": 9, "oct": 10, "nov": 11, "déc": 12, "dec": 12,
}
MOTIFS = [
    (r"(20[12]\d)[-/.](\d{1,2})[-/.](\d{1,2})", "ymd"),
    (r"\b(\d{1,2})[/.](\d{1,2})[/.](20[12]\d)", "dmy"),
    (r"\b(\d{1,2})(?:er)? ([A-Za-zéûÉ]{3,9})\.? (20[12]\d)", "dMy"),
    (r"\b([A-Z][a-z]{2,8})\.? (\d{1,2}),? (20[12]\d)", "Mdy"),
    (r"\b(\d{1,2})-([A-Za-z]{3})-(20[12]\d)", "dMy"),
    (r"\b(\d{1,2})_(\d{1,2})_(20[12]\d)", "mdy"),
]


def _mois(mot: str) -> int | None:
    k = next((x for x in MOIS if mot.lower().startswith(x)), None)
    return MOIS[k] if k else None


def dates(texte: str) -> list[dt.date]:
    """Toutes les dates plausibles du texte, dans l'ordre où elles apparaissent."""
    trouvees = []
    for motif, sorte in MOTIFS:
        for m in re.finditer(motif, texte):
            a, b, c = m.groups()
            try:
                if sorte == "ymd":
                    y, mo, d = int(a), int(b), int(c)
                elif sorte == "dmy":
                    d, mo, y = int(a), int(b), int(c)
                elif sorte == "mdy":
                    mo, d, y = int(a), int(b), int(c)
                elif sorte == "dMy":
                    mo = _mois(b)
                    if not mo:
                        continue
                    d, y = int(a), int(c)
                else:  # Mdy
                    mo = _mois(a)
                    if not mo:
                        continue
                    d, y = int(b), int(c)
                trouvees.append((m.start(), dt.date(y, mo, d)))
            except ValueError:
                pass
    return [d for _, d in sorted(trouvees, key=lambda x: x[0])]


def _outil(nom: str) -> str:
    chemin = os.environ.get(nom.upper()) or shutil.which(nom)
    if not chemin:
        raise SystemExit(
            f"Outil introuvable : {nom}. Installez-le (voir le README d'outils/import-qb) "
            f"ou indiquez son chemin dans la variable d'environnement {nom.upper()}."
        )
    return chemin


def empreinte(chemin: Path) -> str:
    h = hashlib.sha256()
    with open(chemin, "rb") as f:
        for bloc in iter(lambda: f.read(1 << 20), b""):
            h.update(bloc)
    return h.hexdigest()


def _lire_texte(chemin: Path) -> str:
    """Texte des deux premières pages d'un PDF ; OCR si le PDF est une image ou si c'est une photo."""
    suffixe = chemin.suffix.lower()
    texte = ""
    if suffixe == ".pdf":
        texte = subprocess.run(
            [_outil("pdftotext"), "-l", "2", str(chemin), "-"], capture_output=True, text=True, encoding="utf-8",
            errors="replace",
        ).stdout
    elif suffixe in (".txt", ".csv", ".html", ".htm"):
        texte = chemin.read_text(encoding="utf-8", errors="replace")
    if len(texte.strip()) >= 30 or suffixe not in (".pdf", ".png", ".jpg", ".jpeg", ".gif", ".tif", ".tiff", ".bmp", ".webp"):
        return texte
    with tempfile.TemporaryDirectory() as tmp:
        images = [chemin]
        if suffixe == ".pdf":
            subprocess.run([_outil("pdftoppm"), "-r", "200", "-png", "-f", "1", "-l", "1", str(chemin), f"{tmp}/p"],
                           capture_output=True)
            images = sorted(Path(tmp).glob("p*.png"))
        ocr = ""
        for img in images:
            ocr += subprocess.run(
                [_outil("tesseract"), str(img), "-", "-l", "fra+eng"], capture_output=True, text=True,
                encoding="utf-8", errors="replace",
            ).stdout
    return ocr


class LecteurRecus:
    """Lit le texte des reçus avec un cache persistant indexé par l'empreinte du fichier."""

    def __init__(self, cache: Path):
        self.cache_chemin = cache
        try:
            self.cache: dict[str, str] = json.loads(cache.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.cache = {}

    def textes(self, fichiers: list[tuple[Path, str]]) -> dict[str, str]:
        """fichiers = [(chemin, empreinte)] → {empreinte: texte}. Lit en parallèle ce qui manque au cache."""
        a_lire = {e: p for p, e in fichiers if e not in self.cache}
        if a_lire:
            with ThreadPoolExecutor(max_workers=max(2, (os.cpu_count() or 2))) as ex:
                for e, t in zip(a_lire, ex.map(_lire_texte, a_lire.values())):
                    self.cache[e] = t
            self.cache_chemin.parent.mkdir(parents=True, exist_ok=True)
            self.cache_chemin.write_text(json.dumps(self.cache, ensure_ascii=False), encoding="utf-8")
        return {e: self.cache.get(e, "") for _, e in fichiers}
