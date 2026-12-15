# Import QuickBooks Online → app de comptabilité

Script d'import **unique** de tout l'historique QBO (depuis 2018) dans la base de l'app. Il écrit directement dans
`compta.sqlite` et range les reçus et les PDF des factures dans le dossier de données. Il peut être relancé sans
Claude, sur une base vide ou sur la même base : rien n'est importé deux fois.

## Ce qu'il faut exporter de QBO

Mettre tous ces fichiers, tels quels, dans un même dossier (ex. `%USERPROFILE%\Desktop\Export QBO`) :

| Fichier | Où dans QBO |
|---|---|
| ZIP « Export data » (Journal, Clients, Fournisseurs, État des résultats, …) | Paramètres → Exporter les données |
| `pdf-depenses-1.zip`, `-2`, … (reçus) | Paramètres → Pièces jointes, Actions groupées → Exporter (lots de 300 au maximum) |
| `pdf-factures2018.pdf`, … (une par année) | Ventes → Factures, une année à la fois, Actions groupées → Imprimer |

Les noms des PDF de factures doivent contenir « factures ». Le reste est reconnu tout seul.

## Outils nécessaires (Windows)

1. **Python 3.11+** : <https://www.python.org/downloads/> (cocher « Add python.exe to PATH »), puis
   `py -m pip install openpyxl`.
2. **Poppler** (`pdftotext`, `pdftoppm`) : <https://github.com/oschwartz10612/poppler-windows/releases>, décompresser,
   ajouter le dossier `Library\bin` au PATH.
3. **qpdf** (découpe des PDF de factures) : <https://github.com/qpdf/qpdf/releases> (installateur Windows).
4. **Tesseract** avec le français : <https://github.com/UB-Mannheim/tesseract/wiki> (cocher « French » à
   l'installation).

Si un outil n'est pas dans le PATH, indiquer son chemin dans une variable d'environnement du même nom en majuscules,
ex. `set TESSERACT=C:\Program Files\Tesseract-OCR\tesseract.exe`.

## Lancer l'import

Fermer l'app, puis, depuis le dossier du dépôt :

```
py outils\import-qb\import_qb.py --export "%USERPROFILE%\Desktop\Export QBO" --donnees "%USERPROFILE%\Compta"
```

Durée : environ une minute la première fois (lecture optique des reçus image) ; quelques secondes ensuite (le texte
lu est gardé dans `Import QB\cache-textes-recus.json`).

Pour reprendre l'historique des acomptes provisionnels, ajouter `--acomptes "chemin\acomptes.csv"` (une ligne par
versement, même colonnes que `acomptes-modele.csv`). Ce fichier contient des données personnelles : le garder hors du
dépôt.

Ce que fait le script :

1. crée la base si elle n'existe pas, avec le même schéma que l'app (`src-tauri/migrations`) ;
2. si la base contient déjà des données, la copie d'abord dans `Import QB\compta avant import AAAA-MM-JJ HHhMM.sqlite` ;
3. recopie l'export tel quel dans `Import QB\Export AAAA-MM-JJ` (à garder 6 ans) ;
4. importe, dans une seule transaction (tout passe ou rien ne passe) : clients, fournisseurs, factures (lignes,
   statut, PDF d'origine), reçus de vente et remboursements Stripe, dépenses (taxes réintégrées au coût), reçus,
   texte de chaque reçu (table `textes_pieces`, photos comprises : l'app s'en sert pour reconnaître le fournisseur
   des nouveaux reçus déposés dans « Reçus à valider »), acomptes déjà versés si `--acomptes fichier.csv` est donné (format : `acomptes-modele.csv`) ;
5. écrit le **rapport de contrôle** `Import QB\rapport AAAA-MM-JJ HHhMM.md` (aussi gardé dans la base).

## Règles appliquées

- **Journal** = source principale. Ses totaux sont comparés, compte par compte, à l'état des résultats de QBO.
- **Dépenses** : chaque ligne répartie d'une dépense QB devient une dépense. La TPS/TVQ (et la taxe de 9 % sur
  l'assurance) que QB avait séparée est réintégrée au coût, répartie au cent près entre les lignes. Part du ménage
  100 % (la moitié était déjà entrée dans QB) ; % pro de la catégorie.
- **Catégories** = colonnes de dépenses de Wealthsimple (`CATEGORIE_DU_COMPTE` dans `import_qb.py`). Le compte
  « Utilities » (2018-2020) est réparti par fournisseur : Fizz → Téléphone, Hydro → Électricité, Sonnet → Assurances.
  Les anciens comptes (Loyer, Travel, Travel meals, Bank charges, Catégorie 50) deviennent des catégories archivées.
- **Factures** : lignes (activité, description, quantité, taux) lues dans le PDF de l'année et contrôlées contre le
  Journal ; si elles ne concordent pas, les lignes du Journal sont gardées et signalées. Statut payée / impayée selon le
  « Solde à payer » imprimé ; date de paiement d'après les paiements du client appliqués aux plus vieilles factures.
  Chaque facture garde son PDF QuickBooks d'origine (`Pièces jointes\AAAA\Factures QB`). TPS et TVQ (un seul compte
  dans QB) départagées par l'ordre et le ratio 5 % / 9,975 %.
- **Reçus** : le nom du dossier (« Dépense Fournisseur $montant-N ») donne le fournisseur et le montant. S'il y a
  plusieurs dépenses possibles, la date lue dans le reçu (texte, ou lecture optique) départage ; si deux reçus veulent
  la même dépense, la date la plus proche l'emporte. Un même document joint à tous les paiements d'une année (police
  d'assurance) est lié à chacun. Ce qui reste incertain est rattaché à la meilleure supposition et marqué « à
  confirmer » (liste dans le rapport). Les « Unattached documents » vont dans « À classer ».
- **Relancer** : chaque élément garde sa référence QuickBooks (`qb_ref`) ; une transaction déjà importée est
  ignorée. Les fichiers sont reconnus par leur empreinte (SHA-256) : jamais copiés deux fois.

## Tests

```
py -m unittest discover outils\import-qb
```
