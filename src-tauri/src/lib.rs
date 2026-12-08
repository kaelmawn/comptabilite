//! App de comptabilité — cœur Rust (Tauri 2).
//!
//! Lot 1 : base SQLite et migrations, paramètres et années fiscales, sauvegardes automatiques,
//! historique par transaction, corbeille. Les écrans viennent dans les lots suivants.

pub mod corbeille;
pub mod db;
pub mod erreur;
pub mod historique;
pub mod maj;
pub mod parametres;
pub mod sauvegarde;

use chrono::Datelike;
use erreur::{Erreur, Resultat};
use historique::Entite;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, State};

// Configuration hors base : seulement l'emplacement du dossier de données. --------------------------

#[derive(Debug, Default, Serialize, Deserialize)]
struct Config {
    dossier_donnees: Option<PathBuf>,
}

fn chemin_config(app: &tauri::AppHandle) -> Resultat<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|e| Erreur::msg(e.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("config.json"))
}

fn lire_config(app: &tauri::AppHandle) -> Config {
    chemin_config(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn ecrire_config(app: &tauri::AppHandle, c: &Config) -> Resultat<()> {
    std::fs::write(chemin_config(app)?, serde_json::to_string_pretty(c)?)?;
    Ok(())
}

// État partagé -------------------------------------------------------------------------------------

pub struct Session {
    pub conn: Connection,
    pub dossier: PathBuf,
}

#[derive(Default)]
pub struct Etat(pub Mutex<Option<Session>>);

impl Etat {
    fn avec<T>(&self, f: impl FnOnce(&mut Session) -> Resultat<T>) -> Resultat<T> {
        let mut g = self.0.lock().map_err(|_| Erreur::msg("Base verrouillée."))?;
        let s = g.as_mut().ok_or_else(|| Erreur::msg("Aucun dossier de données n'est ouvert."))?;
        f(s)
    }
}

fn ouvrir_session(dossier: &Path) -> Resultat<Session> {
    if let Some(service) = sauvegarde::dossier_synchronise(dossier) {
        return Err(Erreur::msg(format!(
            "Ce dossier est synchronisé par {service}. La base de travail doit rester dans un dossier local \
             (ex. C:\\Users\\Nom\\Compta) ; les sauvegardes, elles, vont dans Google Drive."
        )));
    }
    std::fs::create_dir_all(dossier.join(sauvegarde::DOSSIER_PJ))?;
    let mut conn = db::ouvrir(&dossier.join(db::NOM_BASE))?;
    corbeille::purger(&mut conn)?;
    parametres::assurer_annee_courante(&conn, chrono::Local::now().year() as i64)?;
    Ok(Session { conn, dossier: dossier.to_path_buf() })
}

fn sauvegarder_session(s: &Session, raison: &str) -> Resultat<Option<sauvegarde::Resume>> {
    let dest = parametres::lire(&s.conn, "sauvegarde.dossier")?.unwrap_or_default();
    if dest.trim().is_empty() {
        return Ok(None);
    }
    sauvegarde::sauvegarder(&s.conn, &s.dossier, Path::new(&dest), raison).map(Some)
}

// Commandes ----------------------------------------------------------------------------------------

#[derive(Serialize)]
struct EtatApp {
    dossier: Option<String>,
    dossier_propose: String,
    erreur: Option<String>,
    annee_courante: i64,
}

#[tauri::command]
fn etat_app(app: tauri::AppHandle, etat: State<Etat>) -> EtatApp {
    let propose = app
        .path()
        .home_dir()
        .map(|h| h.join("Compta").to_string_lossy().to_string())
        .unwrap_or_else(|_| "C:\\Compta".into());
    let mut erreur = None;
    let ouvert = etat.0.lock().map(|g| g.as_ref().map(|s| s.dossier.clone())).ok().flatten();
    let dossier = match ouvert {
        Some(d) => Some(d),
        None => match lire_config(&app).dossier_donnees {
            Some(d) => match ouvrir_session(&d) {
                Ok(s) => {
                    *etat.0.lock().unwrap() = Some(s);
                    Some(d)
                }
                Err(e) => {
                    erreur = Some(e.to_string());
                    None
                }
            },
            None => None,
        },
    };
    EtatApp {
        dossier: dossier.map(|d| d.to_string_lossy().to_string()),
        dossier_propose: propose,
        erreur,
        annee_courante: chrono::Local::now().year() as i64,
    }
}

#[tauri::command]
fn choisir_dossier_donnees(app: tauri::AppHandle, etat: State<Etat>, chemin: String) -> Resultat<()> {
    let dossier = PathBuf::from(chemin.trim());
    if !dossier.is_absolute() {
        return Err(Erreur::msg("Choisissez un chemin complet (ex. C:\\Users\\Nom\\Compta)."));
    }
    let s = ouvrir_session(&dossier)?;
    *etat.0.lock().unwrap() = Some(s);
    ecrire_config(&app, &Config { dossier_donnees: Some(dossier) })
}

#[tauri::command]
fn parametres_lire(etat: State<Etat>) -> Resultat<BTreeMap<String, String>> {
    etat.avec(|s| parametres::lire_tous(&s.conn))
}

#[tauri::command]
fn parametre_ecrire(etat: State<Etat>, cle: String, valeur: String) -> Resultat<()> {
    etat.avec(|s| {
        if cle == "sauvegarde.dossier" && !valeur.trim().is_empty() {
            let p = Path::new(valeur.trim());
            if p.starts_with(&s.dossier) {
                return Err(Erreur::msg("Le dossier de sauvegarde doit être en dehors du dossier de données."));
            }
        }
        parametres::ecrire(&s.conn, &cle, valeur.trim())
    })
}

#[tauri::command]
fn annees_lister(etat: State<Etat>) -> Resultat<Vec<parametres::AnneeFiscale>> {
    etat.avec(|s| parametres::annees(&s.conn))
}

#[tauri::command]
fn annee_modifier(etat: State<Etat>, annee: parametres::AnneeFiscale) -> Resultat<()> {
    etat.avec(|s| parametres::modifier_annee(&s.conn, &annee))
}

#[tauri::command]
fn annee_creer(etat: State<Etat>, annee: i64) -> Resultat<parametres::AnneeFiscale> {
    etat.avec(|s| parametres::creer_annee(&s.conn, annee))
}

#[tauri::command]
fn sauvegarde_maintenant(etat: State<Etat>) -> Resultat<sauvegarde::Resume> {
    etat.avec(|s| {
        sauvegarder_session(s, "manuelle")?
            .ok_or_else(|| Erreur::msg("Choisissez d'abord le dossier de sauvegarde (Google Drive)."))
    })
}

#[tauri::command]
fn sauvegarde_etat(etat: State<Etat>) -> Resultat<sauvegarde::Etat> {
    etat.avec(|s| sauvegarde::etat(&s.conn))
}

#[tauri::command]
fn sauvegarde_copies(etat: State<Etat>) -> Resultat<Vec<sauvegarde::Copie>> {
    etat.avec(|s| {
        let dest = parametres::lire(&s.conn, "sauvegarde.dossier")?.unwrap_or_default();
        sauvegarde::copies(Path::new(&dest))
    })
}

#[tauri::command]
fn sauvegarde_restaurer(etat: State<Etat>, fichier: String) -> Resultat<String> {
    let mut g = etat.0.lock().map_err(|_| Erreur::msg("Base verrouillée."))?;
    let session = g.take().ok_or_else(|| Erreur::msg("Aucun dossier de données n'est ouvert."))?;
    let dest = parametres::lire(&session.conn, "sauvegarde.dossier")?.unwrap_or_default();
    let copie = Path::new(&dest).join(Path::new(&fichier).file_name().unwrap_or_default());
    let dossier = session.dossier.clone();
    drop(session); // ferme la base avant de la remplacer
    let resultat = sauvegarde::remplacer_base(&dossier, &copie);
    *g = Some(ouvrir_session(&dossier)?);
    resultat.map(|p| p.file_name().unwrap_or_default().to_string_lossy().to_string())
}

#[tauri::command]
fn versions_lister(etat: State<Etat>, entite: String, id: i64) -> Resultat<Vec<historique::Version>> {
    etat.avec(|s| historique::versions(&s.conn, Entite::depuis(&entite)?, id))
}

#[tauri::command]
fn version_restaurer(etat: State<Etat>, version_id: i64) -> Resultat<()> {
    etat.avec(|s| historique::restaurer(&mut s.conn, version_id))
}

#[tauri::command]
fn corbeille_lister(etat: State<Etat>) -> Resultat<Vec<corbeille::ElementCorbeille>> {
    etat.avec(|s| corbeille::contenu(&s.conn))
}

#[tauri::command]
fn corbeille_supprimer(etat: State<Etat>, entite: String, id: i64) -> Resultat<()> {
    etat.avec(|s| corbeille::supprimer(&mut s.conn, Entite::depuis(&entite)?, id))
}

#[tauri::command]
fn corbeille_restaurer(etat: State<Etat>, entite: String, id: i64) -> Resultat<()> {
    etat.avec(|s| corbeille::restaurer(&mut s.conn, Entite::depuis(&entite)?, id))
}

#[derive(Serialize)]
struct Apercu {
    factures: i64,
    depenses: i64,
    pieces: i64,
    clients: i64,
    fournisseurs: i64,
    premiere_date: Option<String>,
    derniere_facture: Option<i64>,
}

/// Petit résumé du contenu de la base (affiché tant que les écrans des lots suivants n'existent pas).
#[tauri::command]
fn apercu(etat: State<Etat>) -> Resultat<Apercu> {
    etat.avec(|s| {
        let c = &s.conn;
        let n = |sql: &str| -> Resultat<i64> { Ok(c.query_row(sql, [], |r| r.get(0))?) };
        Ok(Apercu {
            factures: n("SELECT count(*) FROM factures WHERE supprime_le IS NULL")?,
            depenses: n("SELECT count(*) FROM depenses WHERE supprime_le IS NULL")?,
            pieces: n("SELECT count(*) FROM pieces_jointes")?,
            clients: n("SELECT count(*) FROM clients")?,
            fournisseurs: n("SELECT count(*) FROM fournisseurs")?,
            premiere_date: c.query_row(
                "SELECT min(d) FROM (SELECT min(date) d FROM factures UNION SELECT min(date) FROM depenses)",
                [],
                |r| r.get(0),
            )?,
            derniere_facture: c.query_row("SELECT max(numero) FROM factures", [], |r| r.get(0))?,
        })
    })
}

// Démarrage ----------------------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Etat::default())
        .setup(|app| {
            // Sauvegarde quotidienne si l'app reste ouverte : vérifiée toutes les 30 minutes.
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(30 * 60));
                let etat = handle.state::<Etat>();
                let Ok(g) = etat.0.lock() else { continue };
                if let Some(s) = g.as_ref() {
                    if sauvegarde::quotidienne_due(&s.conn).unwrap_or(false) {
                        let _ = sauvegarder_session(s, "quotidienne");
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let etat = window.state::<Etat>();
                let g = etat.0.lock();
                if let Ok(g) = g {
                    if let Some(s) = g.as_ref() {
                        let _ = sauvegarder_session(s, "fermeture");
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            etat_app,
            choisir_dossier_donnees,
            parametres_lire,
            parametre_ecrire,
            annees_lister,
            annee_modifier,
            annee_creer,
            sauvegarde_maintenant,
            sauvegarde_etat,
            sauvegarde_copies,
            sauvegarde_restaurer,
            versions_lister,
            version_restaurer,
            corbeille_lister,
            corbeille_supprimer,
            corbeille_restaurer,
            apercu,
            maj::maj_verifier,
            maj::maj_installer,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de l'app");
}
