-- Lot 4 : rapports, « Vérifier l'année », archivage automatique des contacts.
-- Archivage automatique : client ou fournisseur sans facture ni dépense depuis ce nombre d'années
-- (0 = jamais). Appliqué à chaque ouverture de l'app.
INSERT OR IGNORE INTO parametres (cle, valeur) VALUES ('contacts.archivage_annees', '2');
