//! App de comptabilité — cœur Rust (Tauri 2).
//!
//! Lot 1 : base SQLite et migrations, paramètres et années fiscales, sauvegardes automatiques,
//! historique par transaction, corbeille. Lot 2 : consultation (listes, détail, recherche, pièces jointes).
//! Lot 3 : saisie des dépenses, pièces jointes, reçus à valider. Lot 4 : rapports, « Vérifier l'année »,
//! dossier de vérification, archivage automatique des contacts. Lot 5 : tableau de bord, acomptes (« Marquer
//! payé », codes de paiement), liste de fin d'année.

pub mod consultation;
pub mod corbeille;
pub mod db;
pub mod erreur;
pub mod historique;
pub mod maj;
pub mod parametres;
pub mod rapports;
pub mod recus;
pub mod saisie;
pub mod sauvegarde;
pub mod tableau;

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
    rapports::archiver_inactifs(&conn, chrono::Local::now().date_naive())?;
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

// Consultation (lot 2) ------------------------------------------------------------------------------

#[tauri::command]
fn factures_lister(
    etat: State<Etat>,
    annee: Option<i64>,
    client_id: Option<i64>,
) -> Resultat<Vec<consultation::Facture>> {
    etat.avec(|s| consultation::factures(&s.conn, annee, client_id))
}

#[tauri::command]
fn facture_detail(etat: State<Etat>, id: i64) -> Resultat<consultation::DetailFacture> {
    etat.avec(|s| consultation::facture(&s.conn, &s.dossier, id))
}

#[tauri::command]
fn facture_marquer_payee(etat: State<Etat>, id: i64, payee: bool, date: Option<String>) -> Resultat<()> {
    etat.avec(|s| consultation::marquer_payee(&mut s.conn, id, payee, date.as_deref()))
}

#[tauri::command]
fn depenses_lister(
    etat: State<Etat>,
    annee: Option<i64>,
    fournisseur_id: Option<i64>,
) -> Resultat<Vec<consultation::Depense>> {
    etat.avec(|s| consultation::depenses(&s.conn, annee, fournisseur_id))
}

#[tauri::command]
fn depense_detail(etat: State<Etat>, id: i64) -> Resultat<consultation::DetailDepense> {
    etat.avec(|s| consultation::depense(&s.conn, &s.dossier, id))
}

#[tauri::command]
fn categories_lister(etat: State<Etat>) -> Resultat<Vec<consultation::Categorie>> {
    etat.avec(|s| consultation::categories(&s.conn))
}

#[tauri::command]
fn clients_lister(etat: State<Etat>) -> Resultat<Vec<consultation::Client>> {
    etat.avec(|s| consultation::clients(&s.conn))
}

#[tauri::command]
fn fournisseurs_lister(etat: State<Etat>) -> Resultat<Vec<consultation::Fournisseur>> {
    etat.avec(|s| consultation::fournisseurs(&s.conn))
}

#[tauri::command]
fn contact_archiver(etat: State<Etat>, genre: String, id: i64, actif: bool) -> Resultat<()> {
    etat.avec(|s| consultation::archiver_contact(&s.conn, &genre, id, actif))
}

#[tauri::command]
fn rechercher(etat: State<Etat>, texte: String) -> Resultat<Vec<consultation::ResultatRecherche>> {
    etat.avec(|s| consultation::rechercher(&s.conn, &texte))
}

/// Ouvre une pièce jointe (reçu, PDF de facture) avec l'application par défaut de Windows.
#[tauri::command]
fn piece_ouvrir(app: tauri::AppHandle, etat: State<Etat>, id: i64) -> Resultat<()> {
    use tauri_plugin_opener::OpenerExt;
    let chemin = etat.avec(|s| consultation::chemin_piece(&s.conn, &s.dossier, id))?;
    app.opener()
        .open_path(chemin.to_string_lossy(), None::<&str>)
        .map_err(|e| Erreur::msg(format!("Impossible d'ouvrir le fichier : {e}")))
}

/// Montre la pièce jointe dans l'Explorateur de fichiers.
#[tauri::command]
fn piece_montrer(app: tauri::AppHandle, etat: State<Etat>, id: i64) -> Resultat<()> {
    use tauri_plugin_opener::OpenerExt;
    let chemin = etat.avec(|s| consultation::chemin_piece(&s.conn, &s.dossier, id))?;
    app.opener()
        .reveal_item_in_dir(&chemin)
        .map_err(|e| Erreur::msg(format!("Impossible d'ouvrir l'Explorateur : {e}")))
}

// Saisie des dépenses, pièces jointes, reçus à valider (lot 3) ---------------------------------------

#[tauri::command]
fn depense_enregistrer(etat: State<Etat>, saisie: saisie::SaisieDepense, versionner: bool) -> Resultat<i64> {
    etat.avec(|s| {
        let id = saisie::enregistrer(&mut s.conn, &saisie, versionner)?;
        rapports::reactiver_fournisseur(&s.conn, id)?;
        Ok(id)
    })
}

#[tauri::command]
fn depense_en_cours(etat: State<Etat>, id: i64, donnees: Option<String>) -> Resultat<()> {
    etat.avec(|s| saisie::en_cours(&s.conn, id, donnees.as_deref()))
}

#[tauri::command]
fn depense_lire_en_cours(etat: State<Etat>, id: i64) -> Resultat<Option<String>> {
    etat.avec(|s| saisie::lire_en_cours(&s.conn, id))
}

#[tauri::command]
fn piece_joindre(etat: State<Etat>, depense_id: i64, chemin: String) -> Resultat<i64> {
    etat.avec(|s| saisie::joindre(&mut s.conn, &s.dossier, depense_id, Path::new(&chemin)))
}

#[tauri::command]
fn piece_detacher(etat: State<Etat>, depense_id: i64, piece_id: i64) -> Resultat<()> {
    etat.avec(|s| saisie::detacher(&s.conn, depense_id, piece_id))
}

#[tauri::command]
fn piece_contenu(etat: State<Etat>, id: i64) -> Resultat<tauri::ipc::Response> {
    etat.avec(|s| saisie::lire_piece(&s.conn, &s.dossier, id)).map(tauri::ipc::Response::new)
}

#[tauri::command]
fn textes_fournisseurs(etat: State<Etat>) -> Resultat<Vec<saisie::TexteFournisseur>> {
    etat.avec(|s| saisie::textes_fournisseurs(&s.conn))
}

#[tauri::command]
fn pieces_sans_texte(etat: State<Etat>, limite: i64) -> Resultat<Vec<saisie::PieceSansTexte>> {
    etat.avec(|s| saisie::pieces_sans_texte(&s.conn, limite))
}

#[tauri::command]
fn texte_piece_enregistrer(etat: State<Etat>, piece_id: i64, texte: String, source: String) -> Resultat<()> {
    etat.avec(|s| saisie::texte_piece_enregistrer(&s.conn, piece_id, &texte, &source))
}

#[tauri::command]
fn recus_deposer(etat: State<Etat>, chemins: Vec<String>) -> Resultat<recus::ResultatDepot> {
    let chemins: Vec<PathBuf> = chemins.into_iter().map(PathBuf::from).collect();
    etat.avec(|s| recus::deposer(&mut s.conn, &s.dossier, &chemins))
}

#[tauri::command]
fn recus_lister(etat: State<Etat>) -> Resultat<Vec<recus::RecuAValider>> {
    etat.avec(|s| recus::lister(&s.conn))
}

#[tauri::command]
fn recu_contenu(etat: State<Etat>, id: i64) -> Resultat<tauri::ipc::Response> {
    etat.avec(|s| recus::contenu(&s.conn, &s.dossier, id)).map(tauri::ipc::Response::new)
}

#[tauri::command]
fn recu_memoriser(etat: State<Etat>, id: i64, texte: String, source: String, proposition: String) -> Resultat<()> {
    etat.avec(|s| recus::memoriser(&s.conn, id, &texte, &source, &proposition))
}

#[tauri::command]
fn recu_valider(etat: State<Etat>, id: i64, saisie: saisie::SaisieDepense) -> Resultat<i64> {
    etat.avec(|s| {
        let depense = recus::valider(&mut s.conn, &s.dossier, id, &saisie)?;
        rapports::reactiver_fournisseur(&s.conn, depense)?;
        Ok(depense)
    })
}

#[tauri::command]
fn recu_retirer(etat: State<Etat>, id: i64) -> Resultat<()> {
    etat.avec(|s| recus::retirer(&s.conn, &s.dossier, id))
}

#[tauri::command]
fn recus_nombre(etat: State<Etat>) -> Resultat<i64> {
    etat.avec(|s| recus::nombre(&s.conn))
}

// Rapports (lot 4) ---------------------------------------------------------------------------------

#[tauri::command]
fn acomptes_lister(etat: State<Etat>, annee: Option<i64>) -> Resultat<Vec<rapports::Acompte>> {
    etat.avec(|s| rapports::acomptes(&s.conn, annee))
}

#[tauri::command]
fn immobilisations_lister(etat: State<Etat>) -> Resultat<Vec<rapports::Immobilisation>> {
    etat.avec(|s| rapports::immobilisations(&s.conn))
}

#[tauri::command]
fn dpa_enregistrer(etat: State<Etat>, immobilisation_id: i64, annee: i64, dpa_cents: Option<i64>) -> Resultat<()> {
    etat.avec(|s| rapports::dpa_enregistrer(&s.conn, immobilisation_id, annee, dpa_cents))
}

#[tauri::command]
fn verifications_ignorees(etat: State<Etat>) -> Resultat<Vec<String>> {
    etat.avec(|s| rapports::verifications_ignorees(&s.conn))
}

#[tauri::command]
fn verification_ignorer(etat: State<Etat>, cle: String, ignorer: bool) -> Resultat<()> {
    etat.avec(|s| rapports::verification_ignorer(&s.conn, &cle, ignorer))
}

#[tauri::command]
fn archivage_regler(etat: State<Etat>, annees: i64) -> Resultat<()> {
    etat.avec(|s| rapports::regler_archivage(&s.conn, annees))
}

#[tauri::command]
fn dossier_plan(etat: State<Etat>, annee: i64) -> Resultat<Vec<rapports::ElementDossier>> {
    etat.avec(|s| rapports::plan_dossier(&s.conn, annee))
}

#[tauri::command]
fn dossier_creer(
    etat: State<Etat>,
    annee: i64,
    destination: String,
    fichiers: Vec<rapports::FichierGenere>,
) -> Resultat<rapports::ResumeDossier> {
    etat.avec(|s| {
        let r = rapports::creer_dossier(&s.conn, &s.dossier, annee, Path::new(&destination), &fichiers)?;
        // Coche « dossier de vérification » dans la liste de fin d'année.
        tableau::fin_annee_cocher(&s.conn, annee, "dossier", true)?;
        Ok(r)
    })
}

#[tauri::command]
fn export_ecrire(chemin: String, octets: Vec<u8>) -> Resultat<()> {
    rapports::ecrire_export(Path::new(&chemin), &octets)
}

// Tableau de bord et acomptes (lot 5) -------------------------------------------------------------------

#[tauri::command]
fn acompte_enregistrer(etat: State<Etat>, saisie: tableau::SaisieAcompte) -> Resultat<i64> {
    etat.avec(|s| tableau::enregistrer(&s.conn, &saisie))
}

#[tauri::command]
fn acompte_payer(etat: State<Etat>, saisie: tableau::SaisieAcompte, montant_cents: i64, date: String) -> Resultat<tableau::AvantPaiement> {
    etat.avec(|s| tableau::payer(&mut s.conn, &saisie, montant_cents, &date))
}

#[tauri::command]
fn acompte_annuler_paiement(etat: State<Etat>, avant: tableau::AvantPaiement) -> Resultat<()> {
    etat.avec(|s| tableau::annuler_paiement(&s.conn, &avant))
}

#[tauri::command]
fn acompte_remettre_a_payer(etat: State<Etat>, id: i64) -> Resultat<()> {
    etat.avec(|s| tableau::remettre_a_payer(&s.conn, id))
}

#[tauri::command]
fn acompte_supprimer(etat: State<Etat>, id: i64) -> Resultat<()> {
    etat.avec(|s| tableau::supprimer(&s.conn, id))
}

#[tauri::command]
fn codes_lister(etat: State<Etat>) -> Resultat<Vec<tableau::CodePaiement>> {
    etat.avec(|s| tableau::codes(&s.conn))
}

#[tauri::command]
fn code_enregistrer(etat: State<Etat>, annee: i64, organisme: String, code: Option<String>) -> Resultat<()> {
    etat.avec(|s| tableau::code_enregistrer(&s.conn, annee, &organisme, code))
}

#[tauri::command]
fn fin_annee_lire(etat: State<Etat>, annee: i64) -> Resultat<Vec<String>> {
    etat.avec(|s| tableau::fin_annee(&s.conn, annee))
}

#[tauri::command]
fn fin_annee_cocher(etat: State<Etat>, annee: i64, element: String, coche: bool) -> Resultat<()> {
    etat.avec(|s| tableau::fin_annee_cocher(&s.conn, annee, &element, coche))
}

#[tauri::command]
fn fournisseur_mensuel(etat: State<Etat>, id: i64, mensuel: String) -> Resultat<()> {
    etat.avec(|s| tableau::regler_mensuel(&s.conn, id, &mensuel))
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
            factures_lister,
            facture_detail,
            facture_marquer_payee,
            depenses_lister,
            depense_detail,
            categories_lister,
            clients_lister,
            fournisseurs_lister,
            contact_archiver,
            rechercher,
            piece_ouvrir,
            piece_montrer,
            depense_enregistrer,
            depense_en_cours,
            depense_lire_en_cours,
            piece_joindre,
            piece_detacher,
            piece_contenu,
            textes_fournisseurs,
            pieces_sans_texte,
            texte_piece_enregistrer,
            recus_deposer,
            recus_lister,
            recu_contenu,
            recu_memoriser,
            recu_valider,
            recu_retirer,
            recus_nombre,
            acomptes_lister,
            immobilisations_lister,
            dpa_enregistrer,
            verifications_ignorees,
            verification_ignorer,
            archivage_regler,
            dossier_plan,
            dossier_creer,
            export_ecrire,
            acompte_enregistrer,
            acompte_payer,
            acompte_annuler_paiement,
            acompte_remettre_a_payer,
            acompte_supprimer,
            codes_lister,
            code_enregistrer,
            fin_annee_lire,
            fin_annee_cocher,
            fournisseur_mensuel,
            maj::maj_verifier,
            maj::maj_installer,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de l'app");
}
