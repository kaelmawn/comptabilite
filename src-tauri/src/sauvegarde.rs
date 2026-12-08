//! Sauvegardes : copies complètes et cohérentes de la base (VACUUM INTO) dans le dossier choisi
//! (Google Drive), plus une copie en miroir des pièces jointes (copiées une seule fois, jamais effacées).
//!
//! Quand : à la fermeture, une fois par jour si l'app reste ouverte, avant un import, sur demande.
//! Rotation : les 30 dernières copies, la dernière de chacun des 12 derniers mois, la dernière de chaque année.

use crate::erreur::{Erreur, Resultat};
use chrono::{Datelike, Local, NaiveDateTime};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const PREFIXE: &str = "compta ";
pub const GARDER_DERNIERES: usize = 30;
pub const GARDER_MOIS: u32 = 12;
pub const DOSSIER_PJ: &str = "Pièces jointes";

/// Un dossier synchronisé (OneDrive, Google Drive, Dropbox…) ne doit jamais contenir la base de travail :
/// la synchronisation peut la copier en pleine écriture et la corrompre.
pub fn dossier_synchronise(chemin: &Path) -> Option<&'static str> {
    let s = chemin.to_string_lossy().to_lowercase();
    [
        ("onedrive", "OneDrive"),
        ("google drive", "Google Drive"),
        ("googledrive", "Google Drive"),
        ("mon disque", "Google Drive"),
        ("my drive", "Google Drive"),
        ("dropbox", "Dropbox"),
        ("icloud", "iCloud"),
    ]
    .into_iter()
    .find(|(motif, _)| s.contains(motif))
    .map(|(_, nom)| nom)
}

pub fn nom_fichier(quand: NaiveDateTime) -> String {
    format!("{PREFIXE}{}.sqlite", quand.format("%Y-%m-%d %Hh%M"))
}

pub fn date_du_nom(nom: &str) -> Option<NaiveDateTime> {
    let milieu = nom.strip_prefix(PREFIXE)?.strip_suffix(".sqlite")?;
    // « 2026-12-08 13h25 » ou « 2026-12-08 13h25-2 » (deux copies dans la même minute)
    let base = milieu.split('-').take(3).collect::<Vec<_>>().join("-");
    NaiveDateTime::parse_from_str(&base, "%Y-%m-%d %Hh%M").ok()
}

/// Choisit les copies à garder. `copies` = (nom, date) ; renvoie les noms à supprimer.
pub fn a_supprimer(copies: &[(String, NaiveDateTime)], maintenant: NaiveDateTime) -> Vec<String> {
    let mut triees: Vec<&(String, NaiveDateTime)> = copies.iter().collect();
    triees.sort_by(|a, b| b.1.cmp(&a.1).then(b.0.cmp(&a.0)));
    let mut garder: BTreeSet<&str> = triees.iter().take(GARDER_DERNIERES).map(|c| c.0.as_str()).collect();
    let mois_courant = maintenant.year() * 12 + maintenant.month0() as i32;
    let mut mois_vus = BTreeSet::new();
    let mut annees_vues = BTreeSet::new();
    for (nom, quand) in &triees {
        let m = quand.year() * 12 + quand.month0() as i32;
        if mois_courant - m < GARDER_MOIS as i32 && mois_vus.insert(m) {
            garder.insert(nom);
        }
        if annees_vues.insert(quand.year()) {
            garder.insert(nom);
        }
    }
    triees.iter().filter(|c| !garder.contains(c.0.as_str())).map(|c| c.0.clone()).collect()
}

#[derive(Debug, Serialize)]
pub struct Resume {
    pub fichier: String,
    pub taille: u64,
    pub pieces_copiees: usize,
    /// Fichiers joints inscrits dans la base mais absents du dossier de données (non sauvegardés).
    pub pieces_manquantes: usize,
    pub copies_supprimees: usize,
}

/// Fait une sauvegarde complète. Consigne le résultat (réussi ou non) dans la table `sauvegardes`.
pub fn sauvegarder(conn: &Connection, donnees: &Path, destination: &Path, raison: &str) -> Resultat<Resume> {
    let resultat = faire(conn, donnees, destination);
    let (fichier, taille, ok, message) = match &resultat {
        Ok(r) => {
            let avertissement = (r.pieces_manquantes > 0).then(|| message_manquantes(r.pieces_manquantes));
            (Some(r.fichier.clone()), Some(r.taille as i64), 1, avertissement)
        }
        Err(e) => (None, None, 0, Some(e.to_string())),
    };
    conn.execute(
        "INSERT INTO sauvegardes (raison, fichier, taille, ok, message) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![raison, fichier, taille, ok, message],
    )?;
    resultat
}

fn faire(conn: &Connection, donnees: &Path, destination: &Path) -> Resultat<Resume> {
    if destination.as_os_str().is_empty() {
        return Err(Erreur::msg("Aucun dossier de sauvegarde choisi (Paramètres → Sauvegarde)."));
    }
    if destination.starts_with(donnees) {
        return Err(Erreur::msg("Le dossier de sauvegarde doit être en dehors du dossier de données."));
    }
    fs::create_dir_all(destination)?;
    let maintenant = Local::now().naive_local();
    let mut cible = destination.join(nom_fichier(maintenant));
    let mut n = 2;
    while cible.exists() {
        cible = destination.join(format!("{PREFIXE}{}-{n}.sqlite", maintenant.format("%Y-%m-%d %Hh%M")));
        n += 1;
    }
    // Copie cohérente dans un fichier temporaire, renommé seulement une fois complet.
    let partiel = cible.with_extension("partiel");
    let _ = fs::remove_file(&partiel);
    conn.execute("VACUUM INTO ?1", [partiel.to_string_lossy()])?;
    fs::rename(&partiel, &cible)?;
    let taille = fs::metadata(&cible)?.len();

    let (pieces_copiees, pieces_manquantes) = copier_pieces(conn, donnees, destination)?;

    let copies: Vec<(String, NaiveDateTime)> = fs::read_dir(destination)?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let nom = e.file_name().to_string_lossy().to_string();
            date_du_nom(&nom).map(|d| (nom, d))
        })
        .collect();
    let vieilles = a_supprimer(&copies, maintenant);
    for nom in &vieilles {
        let _ = fs::remove_file(destination.join(nom));
    }
    Ok(Resume {
        fichier: cible.file_name().unwrap().to_string_lossy().to_string(),
        taille,
        pieces_copiees,
        pieces_manquantes,
        copies_supprimees: vieilles.len(),
    })
}

pub fn message_manquantes(n: usize) -> String {
    format!(
        "{n} fichier(s) joint(s) introuvable(s) dans le dossier de données : non sauvegardé(s). \
         Vérifiez que le dossier « {DOSSIER_PJ} » n'a pas été renommé ou déplacé."
    )
}

/// Copie en miroir les pièces jointes pas encore sauvegardées (chemin relatif identique). N'efface jamais rien.
/// Renvoie (fichiers copiés, fichiers introuvables). Un fichier introuvable reste à copier à la prochaine fois.
fn copier_pieces(conn: &Connection, donnees: &Path, destination: &Path) -> Resultat<(usize, usize)> {
    let a_copier: Vec<(i64, String)> = conn
        .prepare("SELECT id, chemin FROM pieces_jointes WHERE sauvegarde = 0")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let (mut n, mut manquantes) = (0, 0);
    for (id, chemin) in a_copier {
        let source = donnees.join(&chemin);
        let cible = destination.join(&chemin);
        if !source.exists() {
            manquantes += 1; // signalé dans l'état de la sauvegarde ; la sauvegarde de la base, elle, est faite
            continue;
        }
        let deja = fs::metadata(&cible).map(|m| m.len()).ok() == fs::metadata(&source).map(|m| m.len()).ok();
        if !deja {
            if let Some(p) = cible.parent() {
                fs::create_dir_all(p)?;
            }
            fs::copy(&source, &cible)?;
            n += 1;
        }
        conn.execute("UPDATE pieces_jointes SET sauvegarde = 1 WHERE id = ?", [id])?;
    }
    Ok((n, manquantes))
}

#[derive(Debug, Serialize)]
pub struct Etat {
    pub derniere_reussie: Option<String>,
    pub derniere_erreur: Option<String>,
    /// Avertissement de la dernière sauvegarde réussie (ex. fichiers joints introuvables).
    pub avertissement: Option<String>,
    pub jours_depuis: Option<i64>,
}

pub fn etat(conn: &Connection) -> Resultat<Etat> {
    let derniere: Option<String> =
        conn.query_row("SELECT max(quand) FROM sauvegardes WHERE ok = 1", [], |r| r.get(0))?;
    let erreur: Option<String> = conn
        .query_row(
            "SELECT quand || ' — ' || IFNULL(message,'') FROM sauvegardes
             WHERE ok = 0 AND quand > IFNULL((SELECT max(quand) FROM sauvegardes WHERE ok = 1), '')
             ORDER BY quand DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let avertissement: Option<String> = conn
        .query_row(
            "SELECT message FROM sauvegardes WHERE ok = 1 ORDER BY quand DESC, id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let jours = derniere.as_deref().and_then(|d| NaiveDateTime::parse_from_str(d, "%Y-%m-%dT%H:%M:%S").ok()).map(
        |d| (Local::now().naive_local() - d).num_days(),
    );
    Ok(Etat { derniere_reussie: derniere, derniere_erreur: erreur, avertissement, jours_depuis: jours })
}

/// Vrai si la dernière sauvegarde réussie date de plus de 24 heures (ou s'il n'y en a jamais eu).
pub fn quotidienne_due(conn: &Connection) -> Resultat<bool> {
    let n: i64 = conn.query_row(
        "SELECT count(*) FROM sauvegardes WHERE ok = 1 AND datetime(quand) > datetime('now','localtime','-1 day')",
        [],
        |r| r.get(0),
    )?;
    Ok(n == 0)
}

#[derive(Debug, Serialize)]
pub struct Copie {
    pub fichier: String,
    pub quand: String,
    pub taille: u64,
}

pub fn copies(destination: &Path) -> Resultat<Vec<Copie>> {
    let mut v: Vec<(NaiveDateTime, Copie)> = match fs::read_dir(destination) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let nom = e.file_name().to_string_lossy().to_string();
                let d = date_du_nom(&nom)?;
                let taille = e.metadata().ok()?.len();
                Some((d, Copie { fichier: nom, quand: d.format("%Y-%m-%dT%H:%M").to_string(), taille }))
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    v.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(v.into_iter().map(|(_, c)| c).collect())
}

/// Remplace la base par une copie. La connexion doit être fermée avant l'appel.
/// La base actuelle est d'abord mise de côté (« compta avant restauration … .sqlite »).
pub fn remplacer_base(donnees: &Path, copie: &Path) -> Resultat<PathBuf> {
    // La copie doit s'ouvrir et avoir un schéma que l'app connaît.
    {
        let c = Connection::open_with_flags(copie, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        let ok: String = c.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
        if v == 0 || v > crate::db::MIGRATIONS.last().unwrap().0 || ok != "ok" {
            return Err(Erreur::msg("Cette copie n'est pas une sauvegarde valide de l'app."));
        }
    }
    let base = donnees.join(crate::db::NOM_BASE);
    let de_cote = donnees.join(format!(
        "compta avant restauration {}.sqlite",
        Local::now().naive_local().format("%Y-%m-%d %Hh%M%S")
    ));
    if base.exists() {
        fs::rename(&base, &de_cote)?;
    }
    for ext in ["sqlite-wal", "sqlite-shm"] {
        let _ = fs::remove_file(base.with_extension(ext));
    }
    fs::copy(copie, &base)?;
    Ok(de_cote)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn d(y: i32, m: u32, j: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(y, m, j).unwrap().and_hms_opt(18, 0, 0).unwrap()
    }

    #[test]
    fn noms_lus_et_ecrits() {
        let q = d(2026, 12, 8);
        assert_eq!(nom_fichier(q), "compta 2026-12-08 18h00.sqlite");
        assert_eq!(date_du_nom("compta 2026-12-08 18h00.sqlite"), Some(q));
        assert_eq!(date_du_nom("compta 2026-12-08 18h00-2.sqlite"), Some(q));
        assert_eq!(date_du_nom("compta avant import 2026-12-08.sqlite"), None);
    }

    #[test]
    fn rotation() {
        // Une copie par semaine pendant 3 ans : on garde les 30 dernières + 1 par mois (12) + 1 par an.
        let maintenant = d(2026, 12, 8);
        let mut copies = Vec::new();
        let mut q = d(2024, 1, 1);
        while q <= maintenant {
            copies.push((nom_fichier(q), q));
            q += chrono::Duration::days(7);
        }
        let sup: BTreeSet<String> = a_supprimer(&copies, maintenant).into_iter().collect();
        let gardees: Vec<&(String, NaiveDateTime)> = copies.iter().filter(|c| !sup.contains(&c.0)).collect();
        // Les 30 plus récentes sont toutes gardées.
        let mut recents = copies.clone();
        recents.sort_by(|a, b| b.1.cmp(&a.1));
        assert!(recents.iter().take(30).all(|c| !sup.contains(&c.0)));
        // Une copie de 2024 survit (la dernière de l'année).
        assert_eq!(gardees.iter().filter(|c| c.1.year() == 2024).count(), 1);
        assert!(gardees.len() < copies.len());
    }

    #[test]
    fn sauvegarde_complete() {
        let tmp = tempfile::tempdir().unwrap();
        let donnees = tmp.path().join("Compta");
        let drive = tmp.path().join("Drive").join("Compta - sauvegardes");
        fs::create_dir_all(donnees.join("Pièces jointes/2026")).unwrap();
        fs::write(donnees.join("Pièces jointes/2026/recu.pdf"), b"%PDF").unwrap();
        let conn = crate::db::ouvrir(&donnees.join(crate::db::NOM_BASE)).unwrap();
        conn.execute(
            "INSERT INTO pieces_jointes (chemin, nom_origine, empreinte, taille) VALUES ('Pièces jointes/2026/recu.pdf','recu.pdf','x',4)",
            [],
        )
        .unwrap();
        assert!(quotidienne_due(&conn).unwrap());
        let r = sauvegarder(&conn, &donnees, &drive, "manuelle").unwrap();
        assert_eq!(r.pieces_copiees, 1);
        assert!(drive.join("Pièces jointes/2026/recu.pdf").exists());
        assert!(!quotidienne_due(&conn).unwrap());
        assert_eq!(copies(&drive).unwrap().len(), 1);
        assert_eq!(r.pieces_manquantes, 0);
        assert!(etat(&conn).unwrap().avertissement.is_none());
        // Une deuxième sauvegarde ne recopie pas la pièce.
        let r2 = sauvegarder(&conn, &donnees, &drive, "manuelle").unwrap();
        assert_eq!(r2.pieces_copiees, 0);
        // Un fichier joint introuvable est signalé (et reste à copier la prochaine fois).
        conn.execute(
            "INSERT INTO pieces_jointes (chemin, nom_origine, empreinte, taille) VALUES ('Pièces jointes/2026/absent.pdf','absent.pdf','y',4)",
            [],
        )
        .unwrap();
        let r3 = sauvegarder(&conn, &donnees, &drive, "manuelle").unwrap();
        assert_eq!(r3.pieces_manquantes, 1);
        assert!(etat(&conn).unwrap().avertissement.unwrap().starts_with("1 fichier"));
        fs::write(donnees.join("Pièces jointes/2026/absent.pdf"), b"%PDF").unwrap();
        let r4 = sauvegarder(&conn, &donnees, &drive, "manuelle").unwrap();
        assert_eq!((r4.pieces_copiees, r4.pieces_manquantes), (1, 0));
        assert!(etat(&conn).unwrap().avertissement.is_none());
        assert!(etat(&conn).unwrap().derniere_reussie.is_some());
        // Dossier refusé : à l'intérieur du dossier de données.
        assert!(sauvegarder(&conn, &donnees, &donnees.join("x"), "manuelle").is_err());
        drop(conn);
        let copie = drive.join(&r.fichier);
        let de_cote = remplacer_base(&donnees, &copie).unwrap();
        assert!(de_cote.exists());
        assert!(donnees.join(crate::db::NOM_BASE).exists());
    }

    #[test]
    fn detecte_dossier_synchronise() {
        assert_eq!(dossier_synchronise(Path::new("C:\\Users\\Nom\\OneDrive\\Documents\\Compta")), Some("OneDrive"));
        assert_eq!(dossier_synchronise(Path::new("G:\\Mon disque\\Compta")), Some("Google Drive"));
        assert_eq!(dossier_synchronise(Path::new("C:\\Users\\Nom\\Compta")), None);
    }
}
