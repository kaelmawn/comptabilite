//! Saisie des dépenses (lot 3) : création et modification, enregistrement en cours, pièces jointes.
//!
//! Une dépense est créée par l'app avec l'origine « app ». L'historique garde une version à la création,
//! puis à chaque « Enregistrer les modifications » (jamais à l'enregistrement automatique).

use crate::consultation::{self, normaliser};
use crate::erreur::{Erreur, Resultat};
use crate::historique::{self, Entite};
use crate::sauvegarde::DOSSIER_PJ;
use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct SaisieDepense {
    pub id: Option<i64>,
    pub date: String,
    pub fournisseur_id: Option<i64>,
    pub fournisseur_nom: Option<String>,
    pub categorie_id: i64,
    pub montant_cents: i64,
    pub menage_pcm: i64,
    pub pro_pcm: i64,
    pub note: Option<String>,
}

const CENT_POUR_CENT: i64 = 100_000;

fn valider(tx: &Connection, s: &SaisieDepense) -> Resultat<()> {
    let date_ok = s.date.len() == 10
        && NaiveDate::parse_from_str(&s.date, "%Y-%m-%d").map(|d| d.format("%Y-%m-%d").to_string() == s.date)
            == Ok(true);
    if !date_ok {
        return Err(Erreur::msg("Date invalide (AAAA-MM-JJ)."));
    }
    if s.montant_cents == 0 {
        return Err(Erreur::msg("Le montant ne peut pas être 0."));
    }
    let existe: i64 = tx.query_row("SELECT count(*) FROM categories WHERE id = ?", [s.categorie_id], |r| r.get(0))?;
    if existe == 0 {
        return Err(Erreur::msg("Catégorie inconnue."));
    }
    if !(1..=CENT_POUR_CENT).contains(&s.menage_pcm) {
        return Err(Erreur::msg("La part du ménage doit être entre 0,001 % et 100 %."));
    }
    if !(0..=CENT_POUR_CENT).contains(&s.pro_pcm) {
        return Err(Erreur::msg("La part professionnelle doit être entre 0 % et 100 %."));
    }
    Ok(())
}

/// Fournisseur de la saisie : celui indiqué, sinon un fournisseur de même nom, sinon un nouveau.
fn resoudre_fournisseur(tx: &Connection, s: &SaisieDepense) -> Resultat<Option<i64>> {
    if let Some(id) = s.fournisseur_id {
        let ok: i64 =
            tx.query_row("SELECT count(*) FROM fournisseurs WHERE id = ? AND supprime_le IS NULL", [id], |r| r.get(0))?;
        if ok == 0 {
            return Err(Erreur::msg("Fournisseur inconnu."));
        }
        return Ok(Some(id));
    }
    let nom = s.fournisseur_nom.as_deref().map(str::trim).unwrap_or("");
    if nom.is_empty() {
        return Ok(None);
    }
    let cherche = normaliser(nom);
    let mut st = tx.prepare("SELECT id, nom FROM fournisseurs WHERE supprime_le IS NULL ORDER BY id")?;
    let lignes: Vec<(i64, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    if let Some((id, _)) = lignes.into_iter().find(|(_, n)| normaliser(n.trim()) == cherche) {
        return Ok(Some(id));
    }
    tx.execute("INSERT INTO fournisseurs (nom) VALUES (?)", [nom])?;
    Ok(Some(tx.last_insert_rowid()))
}

/// Cœur de l'enregistrement, dans une transaction déjà ouverte (utilisé aussi par la validation d'un reçu).
pub(crate) fn enregistrer_tx(tx: &Connection, s: &SaisieDepense, versionner: bool) -> Resultat<i64> {
    valider(tx, s)?;
    let fournisseur = resoudre_fournisseur(tx, s)?;
    if let Some(f) = fournisseur {
        // L'app s'en souvient : la première catégorie choisie devient celle du fournisseur.
        tx.execute(
            "UPDATE fournisseurs SET categorie_id = ?1 WHERE id = ?2 AND categorie_id IS NULL",
            params![s.categorie_id, f],
        )?;
    }
    let note = s.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
    match s.id {
        None => {
            tx.execute(
                "INSERT INTO depenses (date, fournisseur_id, categorie_id, montant_cents, menage_pcm, pro_pcm, note, origine)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'app')",
                params![s.date, fournisseur, s.categorie_id, s.montant_cents, s.menage_pcm, s.pro_pcm, note],
            )?;
            let id = tx.last_insert_rowid();
            historique::enregistrer(tx, Entite::Depense, id, "creation")?;
            Ok(id)
        }
        Some(id) => {
            let n = tx.execute(
                "UPDATE depenses SET date = ?1, fournisseur_id = ?2, categorie_id = ?3, montant_cents = ?4,
                        menage_pcm = ?5, pro_pcm = ?6, note = ?7, en_cours = NULL,
                        modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime')
                  WHERE id = ?8 AND supprime_le IS NULL",
                params![s.date, fournisseur, s.categorie_id, s.montant_cents, s.menage_pcm, s.pro_pcm, note, id],
            )?;
            if n == 0 {
                return Err(Erreur::msg("Cette dépense n'existe plus ou est dans la corbeille."));
            }
            if versionner {
                historique::enregistrer(tx, Entite::Depense, id, "modification")?;
            }
            Ok(id)
        }
    }
}

pub fn enregistrer(conn: &mut Connection, s: &SaisieDepense, versionner: bool) -> Resultat<i64> {
    let tx = conn.transaction()?;
    let id = enregistrer_tx(&tx, s, versionner)?;
    tx.commit()?;
    Ok(id)
}

/// Modifications pas encore appliquées d'une dépense existante (JSON écrit par l'interface) ; None efface.
pub fn en_cours(conn: &Connection, id: i64, donnees: Option<&str>) -> Resultat<()> {
    let n = conn.execute("UPDATE depenses SET en_cours = ?1 WHERE id = ?2", params![donnees, id])?;
    if n == 0 {
        return Err(Erreur::msg("Cette dépense n'existe plus."));
    }
    Ok(())
}

pub fn lire_en_cours(conn: &Connection, id: i64) -> Resultat<Option<String>> {
    conn.query_row("SELECT en_cours FROM depenses WHERE id = ?", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Erreur::msg("Cette dépense n'existe plus."))
}

// Pièces jointes -----------------------------------------------------------------------------------

/// SHA-256 (hexadécimal minuscule) et taille d'un fichier.
pub fn empreinte_fichier(chemin: &Path) -> Resultat<(String, i64)> {
    let mut f = std::fs::File::open(chemin)?;
    let mut h = Sha256::new();
    let mut tampon = vec![0u8; 64 * 1024];
    let mut taille = 0i64;
    loop {
        let n = f.read(&mut tampon)?;
        if n == 0 {
            break;
        }
        h.update(&tampon[..n]);
        taille += n as i64;
    }
    let hex = h.finalize().iter().map(|o| format!("{o:02x}")).collect();
    Ok((hex, taille))
}

/// Nom de fichier sûr : le nom d'origine, sans les caractères interdits sous Windows.
pub fn nom_sur(nom: &str) -> String {
    let base = nom.rsplit(['/', '\\']).next().unwrap_or(nom);
    let propre: String =
        base.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '-' } else { c }).collect();
    let propre = propre.trim().trim_end_matches('.').trim().to_string();
    if propre.is_empty() {
        "fichier".into()
    } else {
        propre
    }
}

/// Chemin libre dans `dossier` : « nom.pdf », puis « nom (2).pdf », « nom (3).pdf »…
pub fn nom_libre(dossier: &Path, nom: &str) -> PathBuf {
    let premier = dossier.join(nom);
    if !premier.exists() {
        return premier;
    }
    let p = Path::new(nom);
    let radical = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| nom.to_string());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..)
        .map(|n| dossier.join(format!("{radical} ({n}){ext}")))
        .find(|c| !c.exists())
        .expect("une infinité de noms possibles")
}

pub(crate) fn annee_de_depense(conn: &Connection, depense_id: i64) -> Resultat<String> {
    let date: String = conn
        .query_row("SELECT date FROM depenses WHERE id = ?", [depense_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Erreur::msg("Cette dépense n'existe plus."))?;
    Ok(date.chars().take(4).collect())
}

pub(crate) fn piece_par_empreinte(conn: &Connection, empreinte: &str) -> Resultat<Option<i64>> {
    Ok(conn.query_row("SELECT id FROM pieces_jointes WHERE empreinte = ?", [empreinte], |r| r.get(0)).optional()?)
}

pub(crate) fn inserer_piece(
    conn: &Connection,
    chemin_relatif: &str,
    nom_origine: &str,
    empreinte: &str,
    taille: i64,
) -> Resultat<i64> {
    conn.execute(
        "INSERT INTO pieces_jointes (chemin, nom_origine, empreinte, taille) VALUES (?1, ?2, ?3, ?4)",
        params![chemin_relatif, nom_origine, empreinte, taille],
    )?;
    Ok(conn.last_insert_rowid())
}

pub(crate) fn lier_recu(conn: &Connection, piece_id: i64, depense_id: i64) -> Resultat<()> {
    conn.execute(
        "INSERT OR IGNORE INTO liens_pieces (piece_id, depense_id, role) VALUES (?1, ?2, 'recu')",
        params![piece_id, depense_id],
    )?;
    Ok(())
}

/// Dossier de destination (relatif, avec « / ») des pièces d'une année.
pub(crate) fn dossier_relatif(annee: &str) -> String {
    format!("{DOSSIER_PJ}/{annee}")
}

/// Joint un fichier à une dépense. Un fichier déjà connu (même empreinte) n'est pas recopié.
pub fn joindre(conn: &mut Connection, dossier: &Path, depense_id: i64, source: &Path) -> Resultat<i64> {
    if !source.is_file() {
        return Err(Erreur::msg("Fichier introuvable."));
    }
    let (empreinte, taille) = empreinte_fichier(source)?;
    let tx = conn.transaction()?;
    let annee = annee_de_depense(&tx, depense_id)?;
    let mut copie: Option<PathBuf> = None;
    let piece_id = match piece_par_empreinte(&tx, &empreinte)? {
        Some(id) => id,
        None => {
            let nom_origine =
                source.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "fichier".into());
            let nom = nom_sur(&nom_origine);
            let rel = dossier_relatif(&annee);
            let dest_dir = dossier.join(&rel);
            std::fs::create_dir_all(&dest_dir)?;
            let dest = nom_libre(&dest_dir, &nom);
            std::fs::copy(source, &dest)?;
            copie = Some(dest.clone());
            let nom_final = dest.file_name().unwrap_or_default().to_string_lossy().to_string();
            match inserer_piece(&tx, &format!("{rel}/{nom_final}"), &nom_origine, &empreinte, taille) {
                Ok(id) => id,
                Err(e) => {
                    let _ = std::fs::remove_file(&dest);
                    return Err(e);
                }
            }
        }
    };
    let resultat = lier_recu(&tx, piece_id, depense_id).and_then(|_| Ok(tx.commit()?));
    if let Err(e) = resultat {
        if let Some(c) = copie {
            let _ = std::fs::remove_file(c);
        }
        return Err(e);
    }
    Ok(piece_id)
}

/// Retire le lien entre la dépense et la pièce ; le fichier reste en place.
pub fn detacher(conn: &Connection, depense_id: i64, piece_id: i64) -> Resultat<()> {
    conn.execute("DELETE FROM liens_pieces WHERE depense_id = ?1 AND piece_id = ?2", params![depense_id, piece_id])?;
    Ok(())
}

pub fn lire_piece(conn: &Connection, dossier: &Path, piece_id: i64) -> Resultat<Vec<u8>> {
    let chemin = consultation::chemin_piece(conn, dossier, piece_id)?;
    Ok(std::fs::read(chemin)?)
}

#[derive(Debug, Serialize)]
pub struct TexteFournisseur {
    pub fournisseur_id: i64,
    pub texte: String,
}

/// Textes lus dans les pièces des dépenses (non supprimées) d'un fournisseur : sert à reconnaître un nouveau reçu.
pub fn textes_fournisseurs(conn: &Connection) -> Resultat<Vec<TexteFournisseur>> {
    let mut st = conn.prepare(
        "SELECT d.fournisseur_id, t.texte
           FROM textes_pieces t
           JOIN liens_pieces l ON l.piece_id = t.piece_id AND l.depense_id IS NOT NULL
           JOIN depenses d ON d.id = l.depense_id AND d.supprime_le IS NULL AND d.fournisseur_id IS NOT NULL
          WHERE t.source <> 'vide'
          GROUP BY t.piece_id, d.fournisseur_id
          ORDER BY d.fournisseur_id, t.piece_id",
    )?;
    let v = st
        .query_map([], |r| Ok(TexteFournisseur { fournisseur_id: r.get(0)?, texte: r.get(1)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

#[derive(Debug, Serialize)]
pub struct PieceSansTexte {
    pub id: i64,
    pub nom: String,
}

/// Pièces de dépenses avec fournisseur dont le texte n'a pas encore été lu, les plus récentes d'abord.
pub fn pieces_sans_texte(conn: &Connection, limite: i64) -> Resultat<Vec<PieceSansTexte>> {
    let mut st = conn.prepare(
        "SELECT p.id, p.nom_origine
           FROM pieces_jointes p
           JOIN liens_pieces l ON l.piece_id = p.id AND l.depense_id IS NOT NULL
           JOIN depenses d ON d.id = l.depense_id AND d.supprime_le IS NULL AND d.fournisseur_id IS NOT NULL
          WHERE NOT EXISTS (SELECT 1 FROM textes_pieces t WHERE t.piece_id = p.id)
          GROUP BY p.id
          ORDER BY max(d.date) DESC, p.id DESC
          LIMIT ?",
    )?;
    let v = st
        .query_map([limite.max(0)], |r| Ok(PieceSansTexte { id: r.get(0)?, nom: r.get(1)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn texte_piece_enregistrer(conn: &Connection, piece_id: i64, texte: &str, source: &str) -> Resultat<()> {
    if !matches!(source, "pdf" | "ocr" | "vide") {
        return Err(Erreur::msg(format!("Source de texte inconnue : {source}")));
    }
    conn.execute(
        "INSERT OR REPLACE INTO textes_pieces (piece_id, texte, source) VALUES (?1, ?2, ?3)",
        params![piece_id, texte, source],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(_, _) => Erreur::msg("Cette pièce jointe n'existe plus."),
        autre => autre.into(),
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::corbeille;
    use crate::db::base_de_test;

    pub fn saisie(nom: Option<&str>, categorie: i64) -> SaisieDepense {
        SaisieDepense {
            id: None,
            date: "2026-11-15".into(),
            fournisseur_id: None,
            fournisseur_nom: nom.map(String::from),
            categorie_id: categorie,
            montant_cents: 12345,
            menage_pcm: 50000,
            pro_pcm: 12500,
            note: Some("  ".into()),
        }
    }

    fn nb_versions(conn: &Connection, id: i64) -> usize {
        historique::versions(conn, Entite::Depense, id).unwrap().len()
    }

    #[test]
    fn creation_avec_version() {
        let mut conn = base_de_test();
        let id = enregistrer(&mut conn, &saisie(Some("Hydro Fictif"), 5), false).unwrap();
        let (origine, note): (String, Option<String>) = conn
            .query_row("SELECT origine, note FROM depenses WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((origine.as_str(), note), ("app", None));
        let v = historique::versions(&conn, Entite::Depense, id).unwrap();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].motif, "creation");
    }

    #[test]
    fn mise_a_jour_avec_ou_sans_version() {
        let mut conn = base_de_test();
        let id = enregistrer(&mut conn, &saisie(None, 5), false).unwrap();
        en_cours(&conn, id, Some("{\"montant\":1}")).unwrap();
        assert_eq!(lire_en_cours(&conn, id).unwrap().as_deref(), Some("{\"montant\":1}"));
        let mut s = saisie(None, 5);
        s.id = Some(id);
        s.montant_cents = 999;
        assert_eq!(enregistrer(&mut conn, &s, false).unwrap(), id);
        assert_eq!(nb_versions(&conn, id), 1);
        assert_eq!(lire_en_cours(&conn, id).unwrap(), None);
        en_cours(&conn, id, Some("x")).unwrap();
        s.montant_cents = 1000;
        enregistrer(&mut conn, &s, true).unwrap();
        let v = historique::versions(&conn, Entite::Depense, id).unwrap();
        assert_eq!(v.len(), 2);
        assert_eq!((v[0].motif.as_str(), v[1].motif.as_str()), ("modification", "creation")); // plus récente d'abord
        assert_eq!(lire_en_cours(&conn, id).unwrap(), None);
        let m: i64 = conn.query_row("SELECT montant_cents FROM depenses WHERE id = ?", [id], |r| r.get(0)).unwrap();
        assert_eq!(m, 1000);
        en_cours(&conn, id, None).unwrap();
        assert!(en_cours(&conn, 999, None).is_err());
    }

    #[test]
    fn modifier_une_depense_absente_ou_supprimee() {
        let mut conn = base_de_test();
        let mut s = saisie(None, 5);
        s.id = Some(42);
        assert!(enregistrer(&mut conn, &s, true).is_err());
        let id = enregistrer(&mut conn, &saisie(None, 5), false).unwrap();
        corbeille::supprimer(&mut conn, Entite::Depense, id).unwrap();
        s.id = Some(id);
        assert!(enregistrer(&mut conn, &s, true).unwrap_err().to_string().contains("corbeille"));
    }

    #[test]
    fn fournisseur_cree_puis_reutilise() {
        let mut conn = base_de_test();
        conn.execute("INSERT INTO fournisseurs (id, nom) VALUES (7, 'Hydro-Québec Fictif')", []).unwrap();
        let a = enregistrer(&mut conn, &saisie(Some("Nouveau Fournisseur Test"), 5), false).unwrap();
        let b = enregistrer(&mut conn, &saisie(Some("  nouveau fournisseur TEST "), 5), false).unwrap();
        let c = enregistrer(&mut conn, &saisie(Some("hydro-quebec fictif"), 5), false).unwrap();
        let f = |id: i64| -> Option<i64> {
            conn.query_row("SELECT fournisseur_id FROM depenses WHERE id = ?", [id], |r| r.get(0)).unwrap()
        };
        assert_eq!(f(a), f(b));
        assert_eq!(f(c), Some(7));
        let n: i64 = conn.query_row("SELECT count(*) FROM fournisseurs", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        let mut s = saisie(Some("   "), 5);
        s.fournisseur_id = Some(999);
        assert!(enregistrer(&mut conn, &s, false).is_err());
    }

    #[test]
    fn categorie_memorisee_sans_ecraser() {
        let mut conn = base_de_test();
        let a = enregistrer(&mut conn, &saisie(Some("Fournisseur Test"), 5), false).unwrap();
        let fid: i64 = conn.query_row("SELECT fournisseur_id FROM depenses WHERE id = ?", [a], |r| r.get(0)).unwrap();
        let cat = |conn: &Connection| -> Option<i64> {
            conn.query_row("SELECT categorie_id FROM fournisseurs WHERE id = ?", [fid], |r| r.get(0)).unwrap()
        };
        assert_eq!(cat(&conn), Some(5));
        enregistrer(&mut conn, &saisie(Some("Fournisseur Test"), 9), false).unwrap();
        assert_eq!(cat(&conn), Some(5));
    }

    #[test]
    fn validations() {
        let mut conn = base_de_test();
        let msg = |conn: &mut Connection, s: SaisieDepense| enregistrer(conn, &s, false).unwrap_err().to_string();
        let mut s = saisie(None, 5);
        s.montant_cents = 0;
        assert_eq!(msg(&mut conn, s), "Le montant ne peut pas être 0.");
        for d in ["2026-02-30", "15/11/2026", "2026-1-5", ""] {
            let mut s = saisie(None, 5);
            s.date = d.into();
            assert_eq!(msg(&mut conn, s), "Date invalide (AAAA-MM-JJ).");
        }
        assert_eq!(msg(&mut conn, saisie(None, 999)), "Catégorie inconnue.");
        let mut s = saisie(None, 5);
        s.menage_pcm = 0;
        assert!(msg(&mut conn, s).contains("ménage"));
        let mut s = saisie(None, 5);
        s.pro_pcm = 100_001;
        assert!(msg(&mut conn, s).contains("professionnelle"));
        let mut s = saisie(None, 5);
        s.montant_cents = -500; // crédit permis
        assert!(enregistrer(&mut conn, &s, false).is_ok());
        let n: i64 = conn.query_row("SELECT count(*) FROM depenses", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn noms_de_fichiers() {
        assert_eq!(nom_sur("a<b>c:d\"e|f?g*h.pdf"), "a-b-c-d-e-f-g-h.pdf");
        assert_eq!(nom_sur("../../secret.pdf"), "secret.pdf");
        assert_eq!(nom_sur("  "), "fichier");
        let d = tempfile::tempdir().unwrap();
        assert_eq!(nom_libre(d.path(), "reçu.pdf"), d.path().join("reçu.pdf"));
        std::fs::write(d.path().join("reçu.pdf"), b"1").unwrap();
        assert_eq!(nom_libre(d.path(), "reçu.pdf"), d.path().join("reçu (2).pdf"));
        std::fs::write(d.path().join("reçu (2).pdf"), b"1").unwrap();
        assert_eq!(nom_libre(d.path(), "reçu.pdf"), d.path().join("reçu (3).pdf"));
    }

    #[test]
    fn empreinte_connue() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("a.txt");
        std::fs::write(&f, b"abc").unwrap();
        let (h, t) = empreinte_fichier(&f).unwrap();
        assert_eq!(h, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(t, 3);
    }

    #[test]
    fn joindre_deux_fois_une_seule_piece() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let a = enregistrer(&mut conn, &saisie(Some("Fournisseur Test"), 5), false).unwrap();
        let b = enregistrer(&mut conn, &saisie(Some("Fournisseur Test"), 5), false).unwrap();
        let src = tempfile::tempdir().unwrap();
        let f = src.path().join("re:çu.pdf");
        std::fs::write(&f, b"%PDF contenu fictif").unwrap();
        let p1 = joindre(&mut conn, dossier.path(), a, &f).unwrap();
        let p2 = joindre(&mut conn, dossier.path(), a, &f).unwrap();
        let p3 = joindre(&mut conn, dossier.path(), b, &f).unwrap();
        assert_eq!((p1, p2, p3), (p1, p1, p1));
        let (n, chemin): (i64, String) = conn
            .query_row("SELECT count(*), max(chemin) FROM pieces_jointes", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(n, 1);
        assert_eq!(chemin, "Pièces jointes/2026/re-çu.pdf");
        assert!(dossier.path().join(&chemin).is_file());
        let liens: i64 = conn.query_row("SELECT count(*) FROM liens_pieces", [], |r| r.get(0)).unwrap();
        assert_eq!(liens, 2);
        assert_eq!(lire_piece(&conn, dossier.path(), p1).unwrap(), b"%PDF contenu fictif");
        assert_eq!(nb_versions(&conn, a), 1); // les pièces ne créent pas de version
        detacher(&conn, a, p1).unwrap();
        let liens: i64 = conn.query_row("SELECT count(*) FROM liens_pieces", [], |r| r.get(0)).unwrap();
        assert_eq!(liens, 1);
        assert!(dossier.path().join(&chemin).is_file());
        assert!(joindre(&mut conn, dossier.path(), 999, &f).is_err());
        assert!(joindre(&mut conn, dossier.path(), a, &src.path().join("absent.pdf")).is_err());
    }

    #[test]
    fn textes_et_pieces_sans_texte() {
        let mut conn = base_de_test();
        let dossier = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let a = enregistrer(&mut conn, &saisie(Some("Fournisseur Test"), 5), false).unwrap();
        let mut s = saisie(Some("Hydro Fictif"), 5);
        s.date = "2026-12-01".into();
        let b = enregistrer(&mut conn, &s, false).unwrap();
        let sans = enregistrer(&mut conn, &saisie(None, 5), false).unwrap();
        let mut pieces = Vec::new();
        for (i, d) in [a, b, sans].into_iter().enumerate() {
            let f = src.path().join(format!("p{i}.pdf"));
            std::fs::write(&f, format!("contenu {i}")).unwrap();
            pieces.push(joindre(&mut conn, dossier.path(), d, &f).unwrap());
        }
        // La pièce de la dépense sans fournisseur n'est pas proposée ; la plus récente passe d'abord.
        let ps = pieces_sans_texte(&conn, 10).unwrap();
        assert_eq!(ps.iter().map(|p| p.id).collect::<Vec<_>>(), vec![pieces[1], pieces[0]]);
        assert_eq!(pieces_sans_texte(&conn, 1).unwrap().len(), 1);
        texte_piece_enregistrer(&conn, pieces[0], "facture Fournisseur Test", "pdf").unwrap();
        texte_piece_enregistrer(&conn, pieces[0], "facture Fournisseur Test 2", "pdf").unwrap();
        texte_piece_enregistrer(&conn, pieces[1], "", "vide").unwrap();
        texte_piece_enregistrer(&conn, pieces[2], "texte sans fournisseur", "ocr").unwrap();
        assert!(texte_piece_enregistrer(&conn, pieces[0], "x", "autre").is_err());
        assert!(texte_piece_enregistrer(&conn, 999, "x", "pdf").is_err());
        assert!(pieces_sans_texte(&conn, 10).unwrap().is_empty());
        let t = textes_fournisseurs(&conn).unwrap();
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].texte, "facture Fournisseur Test 2");
        corbeille::supprimer(&mut conn, Entite::Depense, a).unwrap();
        assert!(textes_fournisseurs(&conn).unwrap().is_empty());
    }
}
