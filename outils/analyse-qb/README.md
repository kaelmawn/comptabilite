# Scripts d'analyse de l'export QuickBooks (7 déc. 2026)

Écrits pendant l'analyse de l'export d'essai ; gardés pour mémoire. Le script d'import
(`outils/import-qb`) a repris et remplacé `journal.py` et `dates2.py`.

| Fichier | Rôle |
|---|---|
| `impot.py` | Estimation de l'impôt 2026 par paliers (fédéral + Québec, abattement de 16,5 %, RRQ/RQAP/FSS du travailleur autonome), contrôlée sur l'exemple de Revenu Québec à 60 000 $. A servi à fixer le taux global de 28 %. |

Les anciennes versions de `journal.py` et `dates2.py` sont dans le projet Claude « Comptabilité » (`outils/analyse-qb/`).
