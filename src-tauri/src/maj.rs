//! Mises à jour automatiques (module de mise à jour de Tauri).
//!
//! L'adresse du fichier `latest.json` et la clé publique de signature sont fournies au moment de la
//! compilation par les variables `COMPTA_MAJ_URL` et `COMPTA_MAJ_CLE` (secrets de la compilation
//! GitHub). Le dépôt n'en contient donc aucune ; une compilation sans elles ne cherche jamais de
//! mise à jour. Une mise à jour n'est installée que si sa signature correspond à la clé publique.

use crate::erreur::{Erreur, Resultat};
use crate::Etat;
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Updater, UpdaterExt};

const URL: Option<&str> = option_env!("COMPTA_MAJ_URL");
const CLE: Option<&str> = option_env!("COMPTA_MAJ_CLE");

/// Message complet : l'erreur et ses causes (ex. « erreur d'envoi … : certificat invalide »).
fn erreur<E: std::error::Error>(e: E) -> Erreur {
    let mut texte = e.to_string();
    let mut cause = e.source();
    while let Some(c) = cause {
        let c_texte = c.to_string();
        if !texte.contains(&c_texte) {
            texte.push_str(" : ");
            texte.push_str(&c_texte);
        }
        cause = c.source();
    }
    Erreur::msg(format!("Mise à jour : {texte}"))
}

fn configuree() -> Option<(&'static str, &'static str)> {
    match (URL.map(str::trim), CLE.map(str::trim)) {
        (Some(u), Some(c)) if !u.is_empty() && !c.is_empty() => Some((u, c)),
        _ => None,
    }
}

fn verificateur(app: &AppHandle) -> Resultat<Option<Updater>> {
    let Some((url, cle)) = configuree() else { return Ok(None) };
    let url = url.parse().map_err(erreur)?;
    // Certains hébergeurs refusent les requêtes sans « User-Agent ».
    let agent = format!("Comptabilite/{} (Windows)", app.package_info().version);
    let u = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(erreur)?
        .header("User-Agent", agent)
        .map_err(erreur)?
        .pubkey(cle)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(erreur)?;
    Ok(Some(u))
}

#[derive(Serialize)]
pub struct InfoMaj {
    /// Version installée.
    actuelle: String,
    /// Faux pour une compilation sans adresse de mise à jour (développement).
    active: bool,
    /// Nouvelle version offerte, s'il y en a une.
    disponible: Option<String>,
    notes: Option<String>,
}

#[tauri::command]
pub async fn maj_verifier(app: AppHandle) -> Resultat<InfoMaj> {
    let actuelle = app.package_info().version.to_string();
    let Some(u) = verificateur(&app)? else {
        return Ok(InfoMaj { actuelle, active: false, disponible: None, notes: None });
    };
    let offre = u.check().await.map_err(erreur)?;
    Ok(InfoMaj {
        actuelle,
        active: true,
        disponible: offre.as_ref().map(|o| o.version.clone()),
        notes: offre.and_then(|o| o.body).filter(|b| !b.trim().is_empty()),
    })
}

/// Sauvegarde la base, télécharge la mise à jour, vérifie sa signature puis lance l'installateur.
/// Sous Windows, l'app se ferme pendant l'installation et se relance ensuite.
#[tauri::command]
pub async fn maj_installer(app: AppHandle, etat: State<'_, Etat>) -> Resultat<()> {
    let Some(u) = verificateur(&app)? else { return Err(Erreur::msg("Mises à jour non configurées.")) };
    let Some(offre) = u.check().await.map_err(erreur)? else {
        return Err(Erreur::msg("Aucune nouvelle version disponible."));
    };
    // L'installateur ferme l'app sans passer par la fermeture normale : on sauvegarde d'abord.
    {
        let g = etat.0.lock().map_err(|_| Erreur::msg("État de l'app indisponible."))?;
        if let Some(s) = g.as_ref() {
            crate::sauvegarder_session(s, "mise_a_jour")?;
        }
    }
    offre.download_and_install(|_, _| {}, || {}).await.map_err(erreur)?;
    app.restart();
}
