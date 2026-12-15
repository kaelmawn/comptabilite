//! « Reçus à valider » : fichiers déposés dans l'app, en attente. Rien n'est une dépense avant la validation.

use crate::erreur::{Erreur, Resultat};
use crate::saisie::{self, SaisieDepense};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Dossier de dépôt, dans le dossier de données.
pub const DOSSIER_RECUS: &str = "Reçus à valider";
const TAILLE_MAX: i64 = 50 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct RecuAValider {
    pub id: i64,
    pub nom: String,
    pub taille: i64,
    pub ajoute_le: String,
    pub texte: Option<String>,
    pub source: Option<String>,
    pub proposition: Option<String>,
    /// Dépense (non supprimée) qui a déjà ce même fichier en pièce jointe.
    pub depense_existante: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct ResultatDepot {
    pub ajoutes: Vec<RecuAValider>,
    pub refuses: Vec<String>,
}

const SELECT_RECU: &str = "SELECT r.id, r.nom_origine, r.taille, r.ajoute_le, r.texte, r.source, r.proposition,
        (SELECT d.id FROM pieces_jointes p
           JOIN liens_pieces l ON l.piece_id = p.id
           JOIN depenses d ON d.id = l.depense_id AND d.supprime_le IS NULL
          WHERE p.empreinte = r.empreinte ORDER BY d.id LIMIT 1)
   FROM recus_a_valider r";

fn recu_depuis(r: &Row) -> rusqlite::Result<RecuAValider> {
    Ok(RecuAValider {
        id: r.get(0)?,
        nom: r.get(1)?,
        taille: r.get(2)?,
        ajoute_le: r.get(3)?,
        texte: r.get(4)?,
        source: r.get(5)?,
        proposition: r.get(6)?,
        depense_existante: r.get(7)?,
    })
}

fn lire_recu(conn: &Connection, id: i64) -> Resultat<RecuAValider> {
    conn.query_row(&format!("{SELECT_RECU} WHERE r.id = ?"), [id], recu_depuis)
        .optional()?
        .ok_or_else(|| Erreur::msg("Ce reçu n'est plus à valider."))
}

fn extension_ok(p: &Path) -> bool {
    p.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .is_some_and(|e| matches!(e.as_str(), "pdf" | "jpg" | "jpeg" | "png"))
}

pub fn deposer(conn: &mut Connection, dossier: &Path, chemins: &[PathBuf]) -> Resultat<ResultatDepot> {
    let mut res = ResultatDepot { ajoutes: Vec::new(), refuses: Vec::new() };
    let dest_dir = dossier.join(DOSSIER_RECUS);
    for chemin in chemins {
        let nom = chemin.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if !chemin.is_file() || !extension_ok(chemin) {
            res.refuses.push(format!("{nom} : seuls les PDF et les photos JPG ou PNG sont acceptés"));
            continue;
        }
        let (empreinte, taille) = match saisie::empreinte_fichier(chemin) {
            Ok(v) => v,
            Err(e) => {
                res.refuses.push(format!("{nom} : {e}"));
                continue;
            }
        };
        if taille > TAILLE_MAX {
            res.refuses.push(format!("{nom} : fichier trop gros (maximum 50 Mo)"));
            continue;
        }
        let existant: Option<i64> = conn
            .query_row("SELECT id FROM recus_a_valider WHERE empreinte = ?", [&empreinte], |r| r.get(0))
            .optional()?;
        if let Some(id) = existant {
            res.ajoutes.push(lire_recu(conn, id)?);
            continue;
        }
        std::fs::create_dir_all(&dest_dir)?;
        let dest = saisie::nom_libre(&dest_dir, &saisie::nom_sur(&nom));
        std::fs::copy(chemin, &dest)?;
        let rel = format!("{DOSSIER_RECUS}/{}", dest.file_name().unwrap_or_default().to_string_lossy());
        let inserte = conn.execute(
            "INSERT INTO recus_a_valider (chemin, nom_origine, empreinte, taille) VALUES (?1, ?2, ?3, ?4)",
            params![rel, nom, empreinte, taille],
        );
        if let Err(e) = inserte {
            let _ = std::fs::remove_file(&dest);
            return Err(e.into());
        }
        res.ajoutes.push(lire_recu(conn, conn.last_insert_rowid())?);
    }
    Ok(res)
}

pub fn lister(conn: &Connection) -> Resultat<Vec<RecuAValider>> {
    let mut st = conn.prepare(&format!("{SELECT_RECU} ORDER BY r.ajoute_le, r.id"))?;
    let v = st.query_map([], recu_depuis)?.collect::<Result<_, _>>()?;
    Ok(v)
}

fn chemin_recu(conn: &Connection, dossier: &Path, id: i64) -> Resultat<(PathBuf, PathBuf)> {
    let rel: String = conn
        .query_row("SELECT chemin FROM recus_a_valider WHERE id = ?", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Erreur::msg("Ce reçu n'est plus à valider."))?;
    Ok((dossier.join(&rel), PathBuf::from(rel)))
}

pub fn contenu(conn: &Connection, dossier: &Path, id: i64) -> Resultat<Vec<u8>> {
    let (chemin, rel) = chemin_recu(conn, dossier, id)?;
    let reel = chemin
        .canonicalize()
        .map_err(|_| Erreur::msg(format!("Fichier introuvable dans le dossier de données : {}", rel.display())))?;
    if !reel.starts_with(dossier.canonicalize()?) {
        return Err(Erreur::msg("Ce fichier est en dehors du dossier de données."));
    }
    Ok(std::fs::read(reel)?)
}

pub fn memoriser(conn: &Connection, id: i64, texte: &str, source: &str, proposition: &str) -> Resultat<()> {
    if !matches!(source, "pdf" | "ocr" | "vide") {
        return Err(Erreur::msg(format!("Source de texte inconnue : {source}")));
    }
    let n = conn.execute(
        "UPDATE recus_a_valider SET texte = ?1, source = ?2, proposition = ?3 WHERE id = ?4",
        params![texte, source, proposition, id],
    )?;
    if n == 0 {
        return Err(Erreur::msg("Ce reçu n'est plus à valider."));
    }
    Ok(())
}

/// Déplace un fichier (renommage, sinon copie puis suppression).
fn deplacer(de: &Path, vers: &Path) -> Resultat<()> {
    if std::fs::rename(de, vers).is_ok() {
        return Ok(());
    }
    std::fs::copy(de, vers)?;
    if let Err(e) = std::fs::remove_file(de) {
        let _ = std::fs::remove_file(vers);
        return Err(e.into());
    }
    Ok(())
}

/// Crée la dépense, range le reçu dans les pièces jointes et retire le reçu de la liste, en une seule fois.
pub fn valider(conn: &mut Connection, dossier: &Path, id: i64, s: &SaisieDepense) -> Resultat<i64> {
    if s.id.is_some() {
        return Err(Erreur::msg("La validation d'un reçu crée toujours une nouvelle dépense."));
    }
    let (source, nom_origine, empreinte, taille, texte, src_texte): (
        PathBuf,
        String,
        String,
        i64,
        Option<String>,
        Option<String>,
    ) = {
        let (chemin, _) = chemin_recu(conn, dossier, id)?;
        conn.query_row(
            "SELECT nom_origine, empreinte, taille, texte, source FROM recus_a_valider WHERE id = ?",
            [id],
            |r| Ok((chemin.clone(), r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?
    };
    if !source.is_file() {
        return Err(Erreur::msg("Le fichier de ce reçu est introuvable dans « Reçus à valider »."));
    }
    let tx = conn.transaction()?;
    // La création est déjà versionnée par enregistrer_tx (« creation »).
    let depense_id = saisie::enregistrer_tx(&tx, s, true)?;
    let annee = saisie::annee_de_depense(&tx, depense_id)?;
    let mut deplace: Option<PathBuf> = None;
    let piece_id = match saisie::piece_par_empreinte(&tx, &empreinte)? {
        Some(p) => p,
        None => {
            let rel = saisie::dossier_relatif(&annee);
            let dest_dir = dossier.join(&rel);
            std::fs::create_dir_all(&dest_dir)?;
            let dest = saisie::nom_libre(&dest_dir, &saisie::nom_sur(&nom_origine));
            deplacer(&source, &dest)?;
            deplace = Some(dest.clone());
            let nom_final = dest.file_name().unwrap_or_default().to_string_lossy().to_string();
            saisie::inserer_piece(&tx, &format!("{rel}/{nom_final}"), &nom_origine, &empreinte, taille)
                .inspect_err(|_| annule_deplacement(&source, &dest))?
        }
    };
    let suite = (|| -> Resultat<()> {
        saisie::lier_recu(&tx, piece_id, depense_id)?;
        if let Some(t) = &texte {
            let src = src_texte.as_deref().unwrap_or("vide");
            if matches!(src, "pdf" | "ocr" | "vide") {
                tx.execute(
                    "INSERT OR IGNORE INTO textes_pieces (piece_id, texte, source) VALUES (?1, ?2, ?3)",
                    params![piece_id, t, src],
                )?;
            }
        }
        tx.execute("DELETE FROM recus_a_valider WHERE id = ?", [id])?;
        Ok(())
    })();
    let fin = suite.and_then(|_| Ok(tx.commit()?));
    match (fin, deplace) {
        (Ok(()), None) => {
            // Fichier déjà connu : le dépôt est devenu inutile.
            let _ = std::fs::remove_file(&source);
        }
        (Ok(()), Some(_)) => {}
        (Err(e), Some(dest)) => {
            annule_deplacement(&source, &dest);
            return Err(e);
        }
        (Err(e), None) => return Err(e),
    }
    Ok(depense_id)
}

fn annule_deplacement(origine: &Path, dest: &Path) {
    if deplacer(dest, origine).is_err() {
        let _ = std::fs::copy(dest, origine);
    }
}

pub fn retirer(conn: &Connection, dossier: &Path, id: i64) -> Resultat<()> {
    let (chemin, _) = chemin_recu(conn, dossier, id)?;
    conn.execute("DELETE FROM recus_a_valider WHERE id = ?", [id])?;
    match std::fs::remove_file(&chemin) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub fn nombre(conn: &Connection) -> Resultat<i64> {
    Ok(conn.query_row("SELECT count(*) FROM recus_a_valider", [], |r| r.get(0))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;
    use crate::historique::{self, Entite};

    fn saisie(nom: &str) -> SaisieDepense {
        SaisieDepense {
            id: None,
            date: "2026-10-05".into(),
            fournisseur_id: None,
            fournisseur_nom: Some(nom.into()),
            categorie_id: 5,
            montant_cents: 4321,
            menage_pcm: 50000,
            pro_pcm: 12500,
            note: None,
        }
    }

    fn fichier(dir: &Path, nom: &str, contenu: &str) -> PathBuf {
        let p = dir.join(nom);
        std::fs::write(&p, contenu).unwrap();
        p
    }

    #[test]
    fn depot_refus_et_doublons() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let pdf = fichier(src.path(), "Reçu A.PDF", "pdf fictif");
        let docx = fichier(src.path(), "fichier.docx", "x");
        let copie = fichier(src.path(), "autre nom.pdf", "pdf fictif");
        let r = deposer(&mut conn, dossier.path(), &[pdf.clone(), docx, src.path().to_path_buf()]).unwrap();
        assert_eq!(r.ajoutes.len(), 1);
        assert_eq!(r.refuses.len(), 2);
        assert_eq!(r.refuses[0], "fichier.docx : seuls les PDF et les photos JPG ou PNG sont acceptés");
        assert!(dossier.path().join(DOSSIER_RECUS).join("Reçu A.PDF").is_file());
        // Même contenu sous un autre nom : pas de recopie, même reçu renvoyé.
        let r2 = deposer(&mut conn, dossier.path(), &[copie]).unwrap();
        assert_eq!(r2.ajoutes[0].id, r.ajoutes[0].id);
        assert_eq!(std::fs::read_dir(dossier.path().join(DOSSIER_RECUS)).unwrap().count(), 1);
        assert_eq!(nombre(&conn).unwrap(), 1);
        assert_eq!(lister(&conn).unwrap().len(), 1);
        assert_eq!(contenu(&conn, dossier.path(), r.ajoutes[0].id).unwrap(), b"pdf fictif");
        // Même nom, autre contenu : « (2) ».
        let autre = tempfile::tempdir().unwrap();
        let p2 = fichier(autre.path(), "Reçu A.PDF", "contenu différent");
        deposer(&mut conn, dossier.path(), &[p2]).unwrap();
        assert!(dossier.path().join(DOSSIER_RECUS).join("Reçu A (2).PDF").is_file());
    }

    #[test]
    fn depense_existante_renseignee() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = fichier(src.path(), "facture.pdf", "contenu fictif");
        let dep = saisie::enregistrer(&mut conn, &saisie("Fournisseur Test"), false).unwrap();
        saisie::joindre(&mut conn, dossier.path(), dep, &f).unwrap();
        let r = deposer(&mut conn, dossier.path(), &[f]).unwrap();
        assert_eq!(r.ajoutes[0].depense_existante, Some(dep));
        crate::corbeille::supprimer(&mut conn, Entite::Depense, dep).unwrap();
        assert_eq!(lister(&conn).unwrap()[0].depense_existante, None);
    }

    #[test]
    fn valider_deplace_le_fichier() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = fichier(src.path(), "reçu.pdf", "contenu fictif");
        let id = deposer(&mut conn, dossier.path(), &[f]).unwrap().ajoutes[0].id;
        memoriser(&conn, id, "Hydro Fictif 43,21", "pdf", "{}").unwrap();
        assert!(memoriser(&conn, id, "x", "bizarre", "{}").is_err());
        let dep = valider(&mut conn, dossier.path(), id, &saisie("Hydro Fictif")).unwrap();
        assert!(!dossier.path().join(DOSSIER_RECUS).join("reçu.pdf").exists());
        assert!(dossier.path().join("Pièces jointes/2026/reçu.pdf").is_file());
        assert_eq!(nombre(&conn).unwrap(), 0);
        let (piece, texte, source): (i64, String, String) = conn
            .query_row(
                "SELECT l.piece_id, t.texte, t.source FROM liens_pieces l JOIN textes_pieces t ON t.piece_id = l.piece_id
                  WHERE l.depense_id = ? AND l.role = 'recu'",
                [dep],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((texte.as_str(), source.as_str()), ("Hydro Fictif 43,21", "pdf"));
        assert_eq!(saisie::lire_piece(&conn, dossier.path(), piece).unwrap(), b"contenu fictif");
        assert_eq!(historique::versions(&conn, Entite::Depense, dep).unwrap().len(), 1);
        assert!(valider(&mut conn, dossier.path(), id, &saisie("Hydro Fictif")).is_err());
    }

    #[test]
    fn valider_invalide_ne_touche_a_rien() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = fichier(src.path(), "reçu.pdf", "contenu fictif");
        let id = deposer(&mut conn, dossier.path(), &[f]).unwrap().ajoutes[0].id;
        let mut s = saisie("Fournisseur Test");
        s.montant_cents = 0;
        assert!(valider(&mut conn, dossier.path(), id, &s).is_err());
        assert!(dossier.path().join(DOSSIER_RECUS).join("reçu.pdf").is_file());
        assert_eq!(nombre(&conn).unwrap(), 1);
        let n: i64 = conn.query_row("SELECT count(*) FROM depenses", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn valider_un_fichier_deja_joint() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = fichier(src.path(), "reçu.pdf", "contenu fictif");
        let dep1 = saisie::enregistrer(&mut conn, &saisie("Fournisseur Test"), false).unwrap();
        let piece = saisie::joindre(&mut conn, dossier.path(), dep1, &f).unwrap();
        let id = deposer(&mut conn, dossier.path(), &[f]).unwrap().ajoutes[0].id;
        let dep2 = valider(&mut conn, dossier.path(), id, &saisie("Fournisseur Test")).unwrap();
        let p: i64 =
            conn.query_row("SELECT piece_id FROM liens_pieces WHERE depense_id = ?", [dep2], |r| r.get(0)).unwrap();
        assert_eq!(p, piece);
        let n: i64 = conn.query_row("SELECT count(*) FROM pieces_jointes", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert!(!dossier.path().join(DOSSIER_RECUS).join("reçu.pdf").exists());
    }

    #[test]
    fn retirer_supprime_le_fichier() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = fichier(src.path(), "reçu.png", "image fictive");
        let id = deposer(&mut conn, dossier.path(), &[f]).unwrap().ajoutes[0].id;
        let chemin = dossier.path().join(DOSSIER_RECUS).join("reçu.png");
        assert!(chemin.is_file());
        retirer(&conn, dossier.path(), id).unwrap();
        assert!(!chemin.exists());
        assert_eq!(nombre(&conn).unwrap(), 0);
        assert!(retirer(&conn, dossier.path(), id).is_err());
    }
}
