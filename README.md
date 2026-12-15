# Comptabilité

App de bureau pour travailleur autonome au Québec, qui remplace QuickBooks Online : factures, dépenses et
reçus, TPS/TVQ selon la méthode rapide, acomptes, rapports pour la déclaration (T2125 / TP-80). Tout reste sur
l'ordinateur ; aucun serveur, aucun abonnement. Les sauvegardes vont dans Google Drive.

Référence : le cahier des charges et les maquettes (projet Claude « Comptabilité »).

## Pile

| Couche | Choix |
|---|---|
| Coquille | Tauri 2 (Rust), installateur `.msi` |
| Interface | Svelte 5 + TypeScript, Tailwind 4, icônes Lucide, police Inter |
| Base | SQLite (un fichier), montants en cents, taux en « pcm » (pour cent mille) |
| Import QuickBooks | Script Python unique (`outils/import-qb`) |

## Organisation

```
src/                    interface (Svelte)
  ecrans/               un fichier par écran
  lib/                  appels au cœur Rust, formats (argent, %, dates), composants
src-tauri/
  migrations/           schéma de la base (seule définition, partagée avec le script d'import)
  src/                  base, paramètres, sauvegardes, historique, corbeille, commandes
outils/import-qb/       import de l'historique QuickBooks + mode d'emploi
outils/analyse-qb/      scripts d'analyse de l'export (mémoire)
.github/workflows/      compilation : tests, puis installateur .msi (onglet « Actions », section « Artifacts »)
                        et, si les secrets sont définis, envoi signé de la mise à jour par FTP
```

Dossier de données (choisi au premier lancement, jamais dans un dossier synchronisé) :

```
%USERPROFILE%\Compta\
  compta.sqlite
  Pièces jointes\AAAA\...      reçus ; Factures QB\ pour les PDF d'origine
  Pièces jointes\À classer\
  Import QB\                    export d'origine, rapports de contrôle
```

## Développement

```
npm install
npm run tauri dev        # app en mode développement
npm test                 # tests de l'interface (formats, calculs des rapports et du tableau de bord)
npm run dev              # puis http://localhost:1420/outils/apercu/ : l'interface dans un navigateur,
                         # avec des données fictives (?theme=sombre pour le mode sombre)
npm run check            # vérification TypeScript / Svelte
cd src-tauri && cargo test
python -m unittest discover outils/import-qb
```

## Avancement (v1 en six lots)

1. **Fondations + import QB** — base et migrations, Paramètres (année fiscale, entreprise et factures, sauvegarde,
   apparence, corbeille), sauvegardes automatiques avec rotation, historique par transaction, corbeille 30 jours ;
   script d'import QuickBooks avec rapport de contrôle. *Fait.*
2. **Consultation** — listes des factures, dépenses et contacts (filtres, recherche, totaux, fiche en lecture
   avec historique), « Marquer payée », recherche globale Ctrl+K, ouverture des PDF et des reçus. *Fait.*
3. **Dépenses** — saisie, glisser-déposer, « Reçus à valider ». *Fait.*
4. **Rapports** — état des résultats (ordre de Wealthsimple), bureau à domicile, TPS/TVQ méthode rapide,
   acomptes, immobilisations et DPA, revenus par année, « Vérifier l'année », dossier de vérification (ZIP),
   exports PDF et CSV ; archivage automatique des contacts inactifs (Paramètres › Contacts). *Fait.*
5. **Tableau de bord + acomptes** — total à mettre de côté (TPS + TVQ + impôt restants) et projection de fin
   d'année, revenus par mois, impayées, liste « À faire » (reçus, acomptes avec « Marquer payé » et montant
   suggéré de la TVQ, dépenses mensuelles manquantes, taux, frais annuels), liste de fin d'année en janvier ;
   acomptes d'impôt aux montants des avis (Rapports › Acomptes), codes de paiement masqués (Paramètres ›
   Acomptes). *Fait.*
6. Factures : éditeur, PDF au look QBO, numérotation sans trou.

## Mises à jour

L'app vérifie au démarrage un fichier `latest.json` et propose d'installer une version plus récente,
après en avoir vérifié la signature. L'adresse et la clé publique sont données à la compilation
(variables `COMPTA_MAJ_URL` et `COMPTA_MAJ_CLE`) : le dépôt n'en contient aucune, et une compilation
sans elles ne cherche jamais de mise à jour. Pour publier vos propres mises à jour :

1. `npx tauri signer generate -w comptabilite-maj.key` (gardez la clé privée et son mot de passe en lieu sûr :
   sans eux, les copies installées ne peuvent plus être mises à jour).
2. Créez un accès FTP vers un dossier servi en HTTPS.
3. Ajoutez les secrets du dépôt listés en tête de `.github/workflows/build.yml`.
4. Augmentez la version (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`) à chaque publication.
