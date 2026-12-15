//! Lot 4 — rapports : acomptes de l'année, immobilisations et DPA, points de « Vérifier l'année » marqués
//! « OK, c'est voulu », archivage automatique des contacts, dossier de vérification (ZIP) et exports.
//!
//! Les calculs (état des résultats, méthode rapide, bureau à domicile) se font dans l'interface
//! (`src/lib/rapports.ts`) à partir des listes déjà chargées : ils restent instantanés et testés au cent.
//! Le cœur fournit les données qui ne sont pas dans ces listes et écrit les fichiers.

use crate::erreur::{Erreur, Resultat};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};

// Acomptes -----------------------------------------------------------------------------------------

/// Un acompte (sans son code de paiement : les codes ne sortent jamais par les rapports).
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Acompte {
    pub id: i64,
    pub annee: i64,
    pub organisme: String,
    pub periode: Option<String>,
    pub echeance_officielle: Option<String>,
    pub date_prevue: Option<String>,
    pub montant_suggere_cents: Option<i64>,
    pub montant_cents: Option<i64>,
    pub date_paiement: Option<String>,
    pub paye: bool,
    pub note: Option<String>,
}

pub fn acomptes(conn: &Connection, annee: Option<i64>) -> Resultat<Vec<Acompte>> {
    let mut st = conn.prepare(
        "SELECT id, annee, organisme, periode, echeance_officielle, date_prevue, montant_suggere_cents,
                montant_cents, date_paiement, paye, note
           FROM acomptes WHERE ?1 IS NULL OR annee = ?1
          ORDER BY annee, CASE organisme WHEN 'RQ' THEN 1 WHEN 'ARC' THEN 2 WHEN 'TVQ' THEN 3 ELSE 4 END,
                   IFNULL(date_paiement, IFNULL(date_prevue, '9999')), id",
    )?;
    let v = st
        .query_map([annee], |r| {
            Ok(Acompte {
                id: r.get(0)?,
                annee: r.get(1)?,
                organisme: r.get(2)?,
                periode: r.get(3)?,
                echeance_officielle: r.get(4)?,
                date_prevue: r.get(5)?,
                montant_suggere_cents: r.get(6)?,
                montant_cents: r.get(7)?,
                date_paiement: r.get(8)?,
                paye: r.get::<_, i64>(9)? != 0,
                note: r.get(10)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

// Immobilisations et DPA -----------------------------------------------------------------------------

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Dpa {
    pub annee: i64,
    pub dpa_cents: i64,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Immobilisation {
    pub id: i64,
    pub description: String,
    pub date_achat: String,
    pub cout_cents: i64,
    pub categorie_dpa: Option<String>,
    pub pro_pcm: i64,
    pub depense_id: Option<i64>,
    pub note: Option<String>,
    pub dpa: Vec<Dpa>,
}

pub fn immobilisations(conn: &Connection) -> Resultat<Vec<Immobilisation>> {
    let mut st = conn.prepare(
        "SELECT i.id, i.description, i.date_achat, i.cout_cents, i.categorie_dpa, i.pro_pcm, i.depense_id, i.note
           FROM immobilisations i
           LEFT JOIN depenses d ON d.id = i.depense_id
          WHERE d.id IS NULL OR d.supprime_le IS NULL
          ORDER BY i.date_achat, i.id",
    )?;
    let mut v: Vec<Immobilisation> = st
        .query_map([], |r| {
            Ok(Immobilisation {
                id: r.get(0)?,
                description: r.get(1)?,
                date_achat: r.get(2)?,
                cout_cents: r.get(3)?,
                categorie_dpa: r.get(4)?,
                pro_pcm: r.get(5)?,
                depense_id: r.get(6)?,
                note: r.get(7)?,
                dpa: vec![],
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut st = conn.prepare("SELECT annee, dpa_cents FROM dpa_annuelle WHERE immobilisation_id = ?1 ORDER BY annee")?;
    for i in &mut v {
        i.dpa = st
            .query_map([i.id], |r| Ok(Dpa { annee: r.get(0)?, dpa_cents: r.get(1)? }))?
            .collect::<Result<_, _>>()?;
    }
    Ok(v)
}

/// Inscrit (ou efface, avec None) la DPA d'une immobilisation pour une année : le montant calculé dans
/// Wealthsimple. L'app la place à la ligne 9936.
pub fn dpa_enregistrer(conn: &Connection, immobilisation_id: i64, annee: i64, dpa_cents: Option<i64>) -> Resultat<()> {
    let existe: Option<i64> =
        conn.query_row("SELECT id FROM immobilisations WHERE id = ?1", [immobilisation_id], |r| r.get(0)).optional()?;
    if existe.is_none() {
        return Err(Erreur::msg("Cette immobilisation n'existe plus."));
    }
    match dpa_cents {
        Some(c) if c < 0 => return Err(Erreur::msg("La DPA ne peut pas être négative.")),
        Some(c) => {
            conn.execute(
                "INSERT INTO dpa_annuelle (immobilisation_id, annee, dpa_cents) VALUES (?1, ?2, ?3)
                 ON CONFLICT(immobilisation_id, annee) DO UPDATE SET dpa_cents = excluded.dpa_cents",
                params![immobilisation_id, annee, c],
            )?;
        }
        None => {
            conn.execute(
                "DELETE FROM dpa_annuelle WHERE immobilisation_id = ?1 AND annee = ?2",
                params![immobilisation_id, annee],
            )?;
        }
    }
    Ok(())
}

// « Vérifier l'année » : points marqués « OK, c'est voulu » ------------------------------------------

pub fn verifications_ignorees(conn: &Connection) -> Resultat<Vec<String>> {
    let mut st = conn.prepare("SELECT cle FROM verifications_ignorees ORDER BY cle")?;
    let v = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn verification_ignorer(conn: &Connection, cle: &str, ignorer: bool) -> Resultat<()> {
    let cle = cle.trim();
    if cle.is_empty() || cle.len() > 200 {
        return Err(Erreur::msg("Point de vérification invalide."));
    }
    if ignorer {
        conn.execute("INSERT OR IGNORE INTO verifications_ignorees (cle) VALUES (?1)", [cle])?;
    } else {
        conn.execute("DELETE FROM verifications_ignorees WHERE cle = ?1", [cle])?;
    }
    Ok(())
}

// Archivage automatique des contacts -------------------------------------------------------------------

/// Archive les clients et fournisseurs sans facture ni dépense depuis `contacts.archivage_annees` ans
/// (2 par défaut, 0 = jamais). Un contact sans aucun document n'est archivé que s'il vient de QuickBooks
/// ou a été créé avant cette limite : un contact tout juste ajouté n'est pas touché. Appliqué à chaque
/// ouverture : un contact réactivé à la main est donc réarchivé tant qu'aucun document récent ne le nomme.
/// Renvoie le nombre de contacts archivés.
pub fn archiver_inactifs(conn: &Connection, aujourdhui: chrono::NaiveDate) -> Resultat<usize> {
    let annees: u32 = crate::parametres::lire(conn, "contacts.archivage_annees")?
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(2);
    if annees == 0 {
        return Ok(0);
    }
    let limite = aujourdhui
        .checked_sub_months(chrono::Months::new(12 * annees))
        .ok_or_else(|| Erreur::msg("Date invalide."))?
        .format("%Y-%m-%d")
        .to_string();
    let mut n = 0;
    for (table, docs, colonne) in [("clients", "factures", "client_id"), ("fournisseurs", "depenses", "fournisseur_id")] {
        n += conn.execute(
            &format!(
                "UPDATE {table} SET actif = 0, modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime')
                  WHERE actif = 1 AND supprime_le IS NULL AND (
                    (SELECT max(date) FROM {docs} d WHERE d.{colonne} = {table}.id AND d.supprime_le IS NULL) < ?1
                    OR (NOT EXISTS (SELECT 1 FROM {docs} d WHERE d.{colonne} = {table}.id AND d.supprime_le IS NULL)
                        AND (qb_ref IS NOT NULL OR substr(cree_le, 1, 10) < ?1)))"
            ),
            [&limite],
        )?;
    }
    Ok(n)
}

/// Règle le délai d'archivage (0 = jamais, au plus 50 ans).
pub fn regler_archivage(conn: &Connection, annees: i64) -> Resultat<()> {
    if !(0..=50).contains(&annees) {
        return Err(Erreur::msg("Indiquez un nombre d'années entre 0 (jamais) et 50."));
    }
    conn.execute(
        "INSERT INTO parametres (cle, valeur) VALUES ('contacts.archivage_annees', ?1)
         ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
        [annees.to_string()],
    )?;
    Ok(())
}

/// Un fournisseur archivé (à la main ou automatiquement) redevient actif dès qu'une dépense le nomme.
pub fn reactiver_fournisseur(conn: &Connection, depense_id: i64) -> Resultat<()> {
    conn.execute(
        "UPDATE fournisseurs SET actif = 1, modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime')
          WHERE actif = 0 AND id = (SELECT fournisseur_id FROM depenses WHERE id = ?1)",
        [depense_id],
    )?;
    Ok(())
}

// Dossier de vérification ---------------------------------------------------------------------------

/// Un fichier du dossier qui vient du dossier de données : reçu d'une dépense ou PDF d'une facture.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ElementDossier {
    pub depense_id: Option<i64>,
    pub facture_id: Option<i64>,
    pub piece_id: i64,
    /// Chemin dans le ZIP, sous le dossier de l'année (ex. « Reçus/Électricité/2026-12-03 Fournisseur 123,45.pdf »).
    pub chemin: String,
    #[serde(skip)]
    pub source: String,
}

/// Fichier préparé par l'interface (sommaire, rapports en PDF, listes en CSV).
#[derive(Debug, Deserialize)]
pub struct FichierGenere {
    pub nom: String,
    pub octets: Vec<u8>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct ResumeDossier {
    pub fichier: String,
    pub recus: usize,
    pub factures: usize,
    /// Fichiers attendus mais introuvables dans le dossier de données (le ZIP est fait quand même).
    pub manquants: Vec<String>,
}

/// Nom de fichier sûr pour Windows : sans < > : " / \ | ? * ni caractères de contrôle, sans espace ni point final.
pub fn nom_fichier(s: &str) -> String {
    let t: String = s
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '-' } else { c })
        .collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = t.trim_end_matches(['.', ' ']).to_string();
    if t.is_empty() {
        "Sans nom".into()
    } else {
        t.chars().take(120).collect()
    }
}

/// 12345 → « 123,45 » ; -1050 → « -10,50 » (sans séparateur de milliers : c'est un nom de fichier).
pub fn montant_fichier(cents: i64) -> String {
    let signe = if cents < 0 { "-" } else { "" };
    format!("{signe}{},{:02}", cents.abs() / 100, cents.abs() % 100)
}

fn unique(pris: &mut HashSet<String>, base: &str, ext: &str) -> String {
    let mut n = 1;
    loop {
        let nom = if n == 1 { format!("{base}{ext}") } else { format!("{base} - {n}{ext}") };
        if pris.insert(nom.to_lowercase()) {
            return nom;
        }
        n += 1;
    }
}

fn extension(chemin: &str) -> String {
    Path::new(chemin)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
        .unwrap_or_default()
}

/// Liste des reçus et des PDF de factures de l'année, avec leur nom dans le dossier. Sert à l'interface
/// (colonne « Reçu » des listes) et à la création du ZIP : les deux voient donc les mêmes noms.
pub fn plan_dossier(conn: &Connection, annee: i64) -> Resultat<Vec<ElementDossier>> {
    let (debut, fin) = (format!("{annee}-01-01"), format!("{annee}-12-31"));
    let mut pris = HashSet::new();
    let mut v = vec![];
    let mut st = conn.prepare(
        "SELECT d.id, d.date, IFNULL(f.nom, 'Sans fournisseur'), d.montant_cents, c.nom, p.id, p.chemin
           FROM depenses d JOIN categories c ON c.id = d.categorie_id
           LEFT JOIN fournisseurs f ON f.id = d.fournisseur_id
           JOIN liens_pieces l ON l.depense_id = d.id
           JOIN pieces_jointes p ON p.id = l.piece_id
          WHERE d.supprime_le IS NULL AND d.date BETWEEN ?1 AND ?2
          ORDER BY d.date, d.id, p.nom_origine, p.id",
    )?;
    let lignes = st.query_map([&debut, &fin], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, String>(6)?,
        ))
    })?;
    for l in lignes {
        let (id, date, fournisseur, montant, categorie, piece, chemin) = l?;
        let base = format!(
            "Reçus/{}/{}",
            nom_fichier(&categorie),
            nom_fichier(&format!("{date} {fournisseur} {}", montant_fichier(montant)))
        );
        let nom = unique(&mut pris, &base, &extension(&chemin));
        v.push(ElementDossier { depense_id: Some(id), facture_id: None, piece_id: piece, chemin: nom, source: chemin });
    }
    let mut st = conn.prepare(
        "SELECT f.id, f.type, f.numero, f.date, IFNULL(c.nom, ''), p.id, p.chemin
           FROM factures f LEFT JOIN clients c ON c.id = f.client_id
           JOIN pieces_jointes p ON p.id = (
             SELECT l.piece_id FROM liens_pieces l WHERE l.facture_id = f.id AND l.role IN ('pdf_app','pdf_qb')
              ORDER BY l.role = 'pdf_qb', l.piece_id DESC LIMIT 1)
          WHERE f.supprime_le IS NULL AND f.statut <> 'brouillon' AND f.date BETWEEN ?1 AND ?2
          ORDER BY f.date, f.numero, f.id",
    )?;
    let lignes = st.query_map([&debut, &fin], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<i64>>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, String>(6)?,
        ))
    })?;
    for l in lignes {
        let (id, typ, numero, date, client, piece, chemin) = l?;
        let titre = match (typ.as_str(), numero) {
            ("facture", Some(n)) => format!("Facture {n}"),
            ("remboursement", _) => format!("{date} Remboursement {client}"),
            _ => format!("{date} Reçu de vente {client}"),
        };
        let nom = unique(&mut pris, &format!("Factures/{}", nom_fichier(&titre)), &extension(&chemin));
        v.push(ElementDossier { depense_id: None, facture_id: Some(id), piece_id: piece, chemin: nom, source: chemin });
    }
    Ok(v)
}

fn options_zip(nom: &str) -> zip::write::SimpleFileOptions {
    let deja_compresse = matches!(extension(nom).as_str(), ".jpg" | ".jpeg" | ".png" | ".zip" | ".heic" | ".webp");
    zip::write::SimpleFileOptions::default()
        .compression_method(if deja_compresse { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated })
        .unix_permissions(0o644)
}

fn verifier_nom_genere(nom: &str) -> Resultat<()> {
    let ok = !nom.is_empty()
        && !nom.starts_with('/')
        && !nom.contains('\\')
        && !nom.split('/').any(|p| p.is_empty() || p == "." || p == "..");
    if ok {
        Ok(())
    } else {
        Err(Erreur::msg(format!("Nom de fichier invalide dans le dossier : {nom}")))
    }
}

/// Crée le ZIP du dossier de vérification : les fichiers préparés par l'interface, puis les reçus classés
/// par catégorie et les PDF des factures. Écrit d'abord un fichier temporaire, puis le renomme : un ZIP
/// à moitié écrit ne remplace jamais un dossier existant. Les noms sont en UTF-8 (drapeau posé par la
/// bibliothèque), donc l'Explorateur de Windows affiche bien les accents.
pub fn creer_dossier(
    conn: &Connection,
    dossier: &Path,
    annee: i64,
    destination: &Path,
    fichiers: &[FichierGenere],
) -> Resultat<ResumeDossier> {
    if destination.extension().map(|e| e.to_ascii_lowercase()) != Some("zip".into()) {
        return Err(Erreur::msg("Le dossier de vérification doit être un fichier .zip."));
    }
    if destination.starts_with(dossier) {
        return Err(Erreur::msg("Enregistrez le dossier en dehors du dossier de données de l'app."));
    }
    let racine = format!("Dossier {annee}");
    let plan = plan_dossier(conn, annee)?;
    let temporaire: PathBuf = destination.with_extension("zip.partiel");
    let resultat = (|| -> Resultat<ResumeDossier> {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&temporaire)?);
        let erreur_zip = |e: zip::result::ZipError| Erreur::msg(format!("Création du ZIP : {e}"));
        for f in fichiers {
            verifier_nom_genere(&f.nom)?;
            zip.start_file(format!("{racine}/{}", f.nom), options_zip(&f.nom)).map_err(erreur_zip)?;
            zip.write_all(&f.octets)?;
        }
        let (mut recus, mut factures, mut manquants) = (0, 0, vec![]);
        for e in &plan {
            let source = dossier.join(&e.source);
            match std::fs::read(&source) {
                Ok(octets) => {
                    zip.start_file(format!("{racine}/{}", e.chemin), options_zip(&e.chemin)).map_err(erreur_zip)?;
                    zip.write_all(&octets)?;
                    if e.depense_id.is_some() {
                        recus += 1
                    } else {
                        factures += 1
                    }
                }
                Err(_) => manquants.push(e.chemin.clone()),
            }
        }
        zip.finish().map_err(erreur_zip)?;
        Ok(ResumeDossier { fichier: destination.to_string_lossy().to_string(), recus, factures, manquants })
    })();
    match resultat {
        Ok(r) => {
            std::fs::rename(&temporaire, destination)?;
            Ok(r)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&temporaire);
            Err(e)
        }
    }
}

/// Écrit un export (PDF ou CSV) à l'endroit choisi dans la boîte « Enregistrer sous ».
pub fn ecrire_export(chemin: &Path, octets: &[u8]) -> Resultat<()> {
    let ext = extension(&chemin.to_string_lossy());
    if !matches!(ext.as_str(), ".pdf" | ".csv") {
        return Err(Erreur::msg("Un export doit être un fichier .pdf ou .csv."));
    }
    let temporaire = chemin.with_extension(format!("{}.partiel", &ext[1..]));
    std::fs::write(&temporaire, octets)?;
    std::fs::rename(&temporaire, chemin)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;
    use chrono::NaiveDate;

    fn jour(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn noms_de_fichiers() {
        assert_eq!(nom_fichier("2026-12-03 Hydro: Québec / A?"), "2026-12-03 Hydro- Québec - A-");
        assert_eq!(nom_fichier("  Repas (50 %)  . "), "Repas (50 %)");
        assert_eq!(nom_fichier(""), "Sans nom");
        assert_eq!(montant_fichier(12345), "123,45");
        assert_eq!(montant_fichier(114975), "1149,75");
        assert_eq!(montant_fichier(-1050), "-10,50");
        assert_eq!(montant_fichier(5), "0,05");
    }

    #[test]
    fn acomptes_et_dpa() {
        let c = base_de_test();
        c.execute_batch(
            "INSERT INTO acomptes (annee, organisme, periode, montant_cents, date_paiement, paye) VALUES
               (2026, 'TVQ', 'T1', 90000, '2026-04-07', 1), (2026, 'RQ', 'sept.', 400000, '2026-09-07', 1),
               (2026, 'TVQ', 'T4', NULL, NULL, 0), (2025, 'ARC', '1', 50000, NULL, 1);
             INSERT INTO codes_paiement VALUES (2026, 'TVQ', 'SECRET');",
        )
        .unwrap();
        let a = acomptes(&c, Some(2026)).unwrap();
        assert_eq!(a.iter().map(|x| x.organisme.as_str()).collect::<Vec<_>>(), ["RQ", "TVQ", "TVQ"]);
        assert!(!a[2].paye);
        assert_eq!(acomptes(&c, None).unwrap().len(), 4);

        c.execute("INSERT INTO immobilisations (description, date_achat, cout_cents) VALUES ('Ordinateur', '2019-03-01', 150000)", [])
            .unwrap();
        dpa_enregistrer(&c, 1, 2019, Some(30000)).unwrap();
        dpa_enregistrer(&c, 1, 2019, Some(37500)).unwrap();
        dpa_enregistrer(&c, 1, 2020, Some(45000)).unwrap();
        dpa_enregistrer(&c, 1, 2020, None).unwrap();
        let i = immobilisations(&c).unwrap();
        assert_eq!(i[0].dpa, vec![Dpa { annee: 2019, dpa_cents: 37500 }]);
        assert!(dpa_enregistrer(&c, 1, 2019, Some(-1)).is_err());
        assert!(dpa_enregistrer(&c, 99, 2019, Some(1)).is_err());
    }

    #[test]
    fn points_ignores() {
        let c = base_de_test();
        verification_ignorer(&c, "2026:doublon:3-4", true).unwrap();
        verification_ignorer(&c, "2026:doublon:3-4", true).unwrap();
        verification_ignorer(&c, "2026:sans_recu:f7", true).unwrap();
        assert_eq!(verifications_ignorees(&c).unwrap(), ["2026:doublon:3-4", "2026:sans_recu:f7"]);
        verification_ignorer(&c, "2026:doublon:3-4", false).unwrap();
        assert_eq!(verifications_ignorees(&c).unwrap(), ["2026:sans_recu:f7"]);
        assert!(verification_ignorer(&c, "  ", true).is_err());
    }

    #[test]
    fn archivage_automatique() {
        let c = base_de_test();
        c.execute_batch(
            "INSERT INTO clients (id, nom, qb_ref, cree_le) VALUES
               (1, 'Ancien', 'c1', '2026-12-01T10:00:00'),      -- dernière facture il y a 3 ans
               (2, 'Récent', 'c2', '2026-12-01T10:00:00'),      -- facture il y a 1 an
               (3, 'Importé sans facture', 'c3', '2026-12-01T10:00:00'),
               (4, 'Nouveau sans facture', NULL, '2026-12-10T10:00:00'),
               (5, 'Vieux sans facture', NULL, '2023-01-01T10:00:00');
             INSERT INTO factures (type, numero, date, client_id, statut) VALUES
               ('facture', 1, '2023-11-30', 1, 'payee'), ('facture', 2, '2025-12-01', 2, 'payee');
             INSERT INTO fournisseurs (id, nom) VALUES (1, 'Vieux fournisseur'), (2, 'Fournisseur actuel');
             INSERT INTO depenses (date, fournisseur_id, categorie_id, montant_cents) VALUES
               ('2024-12-14', 1, 1, 1000), ('2024-12-15', 2, 1, 1000);",
        )
        .unwrap();
        let n = archiver_inactifs(&c, jour("2026-12-15")).unwrap();
        let actifs = |t: &str| -> Vec<i64> {
            let mut st = c.prepare(&format!("SELECT id FROM {t} WHERE actif = 1 ORDER BY id")).unwrap();
            st.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        assert_eq!(actifs("clients"), [2, 4]);
        // Limite : le 15 décembre 2024 compte encore (pas plus de 2 ans), le 14 non.
        assert_eq!(actifs("fournisseurs"), [2]);
        assert_eq!(n, 4);
        // Réactivé à la main : réarchivé à l'ouverture suivante.
        c.execute("UPDATE clients SET actif = 1 WHERE id = 1", []).unwrap();
        assert_eq!(archiver_inactifs(&c, jour("2026-12-15")).unwrap(), 1);
        // 0 = jamais.
        c.execute("UPDATE clients SET actif = 1", []).unwrap();
        regler_archivage(&c, 0).unwrap();
        assert_eq!(archiver_inactifs(&c, jour("2026-12-16")).unwrap(), 0);
        assert!(regler_archivage(&c, -1).is_err() && regler_archivage(&c, 51).is_err());
        // Une dépense qui nomme un fournisseur archivé le réactive.
        c.execute("UPDATE fournisseurs SET actif = 0 WHERE id = 1", []).unwrap();
        c.execute("INSERT INTO depenses (id, date, fournisseur_id, categorie_id, montant_cents) VALUES (50, '2026-12-15', 1, 1, 500)", [])
            .unwrap();
        reactiver_fournisseur(&c, 50).unwrap();
        let actif: i64 = c.query_row("SELECT actif FROM fournisseurs WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(actif, 1);
    }

    #[test]
    fn dossier_de_verification() {
        let c = base_de_test();
        let donnees = tempfile::tempdir().unwrap();
        let sortie = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(donnees.path().join("Pièces jointes/2026")).unwrap();
        std::fs::write(donnees.path().join("Pièces jointes/2026/hydro.pdf"), b"%PDF hydro").unwrap();
        std::fs::write(donnees.path().join("Pièces jointes/2026/police.PDF"), b"%PDF police").unwrap();
        std::fs::write(donnees.path().join("Pièces jointes/2026/100002.pdf"), b"%PDF facture").unwrap();
        c.execute_batch(
            "INSERT INTO fournisseurs (id, nom) VALUES (1, 'Hydro-Québec'), (2, 'Assureur: Nord');
             INSERT INTO depenses (id, date, fournisseur_id, categorie_id, montant_cents) VALUES
               (1, '2026-12-03', 1, 5, 12345), (2, '2026-01-15', 2, 6, 4872), (3, '2026-02-15', 2, 6, 4872),
               (4, '2025-12-03', 1, 5, 100), (5, '2026-03-01', 1, 5, 999);
             UPDATE depenses SET supprime_le = '2026-12-01T00:00:00' WHERE id = 5;
             INSERT INTO pieces_jointes (id, chemin, nom_origine, empreinte, taille) VALUES
               (1, 'Pièces jointes/2026/hydro.pdf', 'hydro.pdf', 'a', 1),
               (2, 'Pièces jointes/2026/police.PDF', 'police.PDF', 'b', 1),
               (3, 'Pièces jointes/2026/100002.pdf', '100002.pdf', 'c', 1),
               (4, 'Pièces jointes/2026/absent.jpg', 'absent.jpg', 'd', 1);
             INSERT INTO liens_pieces (piece_id, depense_id) VALUES (1, 1), (2, 2), (2, 3), (1, 4), (4, 1), (1, 5);
             INSERT INTO clients (id, nom) VALUES (1, 'Client');
             INSERT INTO factures (id, type, numero, date, client_id, statut) VALUES (1, 'facture', 100002, '2026-12-01', 1, 'envoyee');
             INSERT INTO liens_pieces (piece_id, facture_id, role) VALUES (3, 1, 'pdf_qb');",
        )
        .unwrap();
        let plan = plan_dossier(&c, 2026).unwrap();
        let chemins: Vec<&str> = plan.iter().map(|e| e.chemin.as_str()).collect();
        assert_eq!(
            chemins,
            [
                "Reçus/Assurances/2026-01-15 Assureur- Nord 48,72.pdf",
                "Reçus/Assurances/2026-02-15 Assureur- Nord 48,72.pdf",
                "Reçus/Électricité/2026-12-03 Hydro-Québec 123,45.jpg",
                "Reçus/Électricité/2026-12-03 Hydro-Québec 123,45.pdf",
                "Factures/Facture 100002.pdf",
            ]
        );
        let dest = sortie.path().join("Dossier 2026.zip");
        let fichiers = vec![FichierGenere { nom: "Sommaire.pdf".into(), octets: b"%PDF sommaire".to_vec() }];
        let r = creer_dossier(&c, donnees.path(), 2026, &dest, &fichiers).unwrap();
        assert_eq!((r.recus, r.factures), (3, 1));
        assert_eq!(r.manquants, ["Reçus/Électricité/2026-12-03 Hydro-Québec 123,45.jpg"]);
        let mut z = zip::ZipArchive::new(std::fs::File::open(&dest).unwrap()).unwrap();
        assert_eq!(z.len(), 5);
        let mut s = String::new();
        std::io::Read::read_to_string(&mut z.by_name("Dossier 2026/Reçus/Électricité/2026-12-03 Hydro-Québec 123,45.pdf").unwrap(), &mut s)
            .unwrap();
        assert_eq!(s, "%PDF hydro");
        assert!(!sortie.path().join("Dossier 2026.zip.partiel").exists());
        // Drapeau UTF-8 (bit 11) sur chaque nom avec accents : sinon l'Explorateur de Windows les déforme.
        let octets = std::fs::read(&dest).unwrap();
        let mut accents = 0;
        for i in 0..octets.len().saturating_sub(46) {
            if octets[i..i + 4] == [0x50, 0x4b, 0x01, 0x02] {
                let drapeaux = u16::from_le_bytes([octets[i + 8], octets[i + 9]]);
                let n = u16::from_le_bytes([octets[i + 28], octets[i + 29]]) as usize;
                if !octets[i + 46..i + 46 + n].is_ascii() {
                    accents += 1;
                    assert_ne!(drapeaux & 0x0800, 0, "drapeau UTF-8 absent");
                }
            }
        }
        assert_eq!(accents, 3);

        // Garde-fous : extension, emplacement, noms préparés par l'interface.
        assert!(creer_dossier(&c, donnees.path(), 2026, &sortie.path().join("x.pdf"), &[]).is_err());
        assert!(creer_dossier(&c, donnees.path(), 2026, &donnees.path().join("x.zip"), &[]).is_err());
        let mauvais = vec![FichierGenere { nom: "../evasion.txt".into(), octets: vec![] }];
        assert!(creer_dossier(&c, donnees.path(), 2026, &sortie.path().join("y.zip"), &mauvais).is_err());
        assert!(!sortie.path().join("y.zip").exists() && !sortie.path().join("y.zip.partiel").exists());
    }

    #[test]
    fn exports() {
        let d = tempfile::tempdir().unwrap();
        ecrire_export(&d.path().join("Rapport 2026.pdf"), b"%PDF").unwrap();
        assert_eq!(std::fs::read(d.path().join("Rapport 2026.pdf")).unwrap(), b"%PDF");
        assert!(ecrire_export(&d.path().join("x.exe"), b"MZ").is_err());
    }
}
