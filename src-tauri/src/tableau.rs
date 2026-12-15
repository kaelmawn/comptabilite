//! Lot 5 — tableau de bord : acomptes (« Marquer payé », ajout d'un acompte d'impôt d'après l'avis),
//! codes de paiement, liste de fin d'année (janvier) et réglage « pas mensuel » / « terminé » d'un fournisseur.
//!
//! Les calculs (à mettre de côté, projection, montant suggéré de la TVQ, prochain acompte, « À faire »)
//! se font dans l'interface (`src/lib/tableau.ts`), testés au cent. Le cœur enregistre seulement.

use crate::erreur::{Erreur, Resultat};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

const ORGANISMES: [&str; 4] = ["TVQ", "TPS", "RQ", "ARC"];

fn verifier_organisme(o: &str) -> Resultat<()> {
    if ORGANISMES.contains(&o) {
        Ok(())
    } else {
        Err(Erreur::msg(format!("Organisme inconnu : {o}")))
    }
}

fn verifier_annee(a: i64) -> Resultat<()> {
    if (2000..=2100).contains(&a) {
        Ok(())
    } else {
        Err(Erreur::msg("Année invalide."))
    }
}

fn verifier_date(d: &Option<String>, quoi: &str) -> Resultat<()> {
    match d {
        Some(t) if chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d").is_err() => {
            Err(Erreur::msg(format!("{quoi} : date invalide ({t}).")))
        }
        _ => Ok(()),
    }
}

fn verifier_montant(m: Option<i64>) -> Resultat<()> {
    match m {
        Some(c) if c < 0 => Err(Erreur::msg("Le montant ne peut pas être négatif.")),
        Some(c) if c > 100_000_000 => Err(Erreur::msg("Ce montant semble trop élevé.")),
        _ => Ok(()),
    }
}

fn texte(t: &Option<String>) -> Option<String> {
    t.as_ref().map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

// Acomptes -----------------------------------------------------------------------------------------

/// Un acompte à créer ou à modifier. Sans `id`, un acompte existant de la même année, du même organisme et
/// de la même période est repris (les trimestres de TVQ que l'interface propose avant qu'ils existent).
#[derive(Debug, Deserialize, Clone)]
pub struct SaisieAcompte {
    pub id: Option<i64>,
    pub annee: i64,
    pub organisme: String,
    pub periode: Option<String>,
    pub echeance_officielle: Option<String>,
    pub date_prevue: Option<String>,
    pub montant_suggere_cents: Option<i64>,
    /// Montant fixé par l'avis (impôt), ou versé une fois payé.
    pub montant_cents: Option<i64>,
    pub note: Option<String>,
}

fn verifier_saisie(s: &SaisieAcompte) -> Resultat<()> {
    verifier_annee(s.annee)?;
    verifier_organisme(&s.organisme)?;
    verifier_date(&s.date_prevue, "Date prévue")?;
    verifier_date(&s.echeance_officielle, "Échéance")?;
    verifier_montant(s.montant_suggere_cents)?;
    verifier_montant(s.montant_cents)?;
    if texte(&s.periode).map_or(false, |p| p.chars().count() > 30) {
        return Err(Erreur::msg("La période est trop longue (30 caractères au plus)."));
    }
    Ok(())
}

fn trouver(conn: &Connection, s: &SaisieAcompte) -> Resultat<Option<i64>> {
    if let Some(id) = s.id {
        let existe: Option<i64> = conn.query_row("SELECT id FROM acomptes WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        return existe.map(Some).ok_or_else(|| Erreur::msg("Cet acompte n'existe plus."));
    }
    match texte(&s.periode) {
        Some(p) => Ok(conn
            .query_row(
                "SELECT id FROM acomptes WHERE annee = ?1 AND organisme = ?2 AND periode = ?3 ORDER BY id LIMIT 1",
                params![s.annee, s.organisme, p],
                |r| r.get(0),
            )
            .optional()?),
        None => Ok(None),
    }
}

/// Crée ou modifie un acompte (sans toucher à son état payé). Renvoie son id.
pub fn enregistrer(conn: &Connection, s: &SaisieAcompte) -> Resultat<i64> {
    verifier_saisie(s)?;
    let periode = texte(&s.periode);
    let note = texte(&s.note);
    match trouver(conn, s)? {
        Some(id) => {
            conn.execute(
                "UPDATE acomptes SET annee = ?2, organisme = ?3, periode = ?4, echeance_officielle = ?5, date_prevue = ?6,
                        montant_suggere_cents = ?7, montant_cents = ?8, note = ?9
                  WHERE id = ?1",
                params![id, s.annee, s.organisme, periode, s.echeance_officielle, s.date_prevue,
                        s.montant_suggere_cents, s.montant_cents, note],
            )?;
            Ok(id)
        }
        None => {
            conn.execute(
                "INSERT INTO acomptes (annee, organisme, periode, echeance_officielle, date_prevue, montant_suggere_cents,
                                       montant_cents, note, paye)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0)",
                params![s.annee, s.organisme, periode, s.echeance_officielle, s.date_prevue, s.montant_suggere_cents,
                        s.montant_cents, note],
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

/// État d'un acompte avant un paiement, pour pouvoir l'annuler exactement.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct AvantPaiement {
    pub id: i64,
    /// L'acompte n'existait pas encore (trimestre de TVQ proposé) : l'annulation le retire.
    pub cree: bool,
    pub montant_cents: Option<i64>,
    pub montant_suggere_cents: Option<i64>,
}

/// Marque un acompte payé (créé au besoin), avec le montant réellement versé et la date du paiement,
/// en une seule transaction.
pub fn payer(conn: &mut Connection, s: &SaisieAcompte, montant_cents: i64, date: &str) -> Resultat<AvantPaiement> {
    if montant_cents <= 0 {
        return Err(Erreur::msg("Indiquez le montant versé."));
    }
    verifier_montant(Some(montant_cents))?;
    verifier_date(&Some(date.to_string()), "Date du paiement")?;
    let tx = conn.transaction()?;
    let existant = trouver(&tx, s)?;
    let avant = match existant {
        Some(id) => {
            let (paye, m, sug): (i64, Option<i64>, Option<i64>) = tx.query_row(
                "SELECT paye, montant_cents, montant_suggere_cents FROM acomptes WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if paye != 0 {
                return Err(Erreur::msg("Cet acompte est déjà marqué payé."));
            }
            AvantPaiement { id, cree: false, montant_cents: m, montant_suggere_cents: sug }
        }
        None => AvantPaiement { id: 0, cree: true, montant_cents: None, montant_suggere_cents: None },
    };
    let id = enregistrer(&tx, s)?;
    tx.execute(
        "UPDATE acomptes SET paye = 1, montant_cents = ?2, date_paiement = ?3 WHERE id = ?1",
        params![id, montant_cents, date],
    )?;
    tx.commit()?;
    Ok(AvantPaiement { id, ..avant })
}

/// Annule un paiement qui vient d'être marqué (bouton « Annuler » du message).
pub fn annuler_paiement(conn: &Connection, avant: &AvantPaiement) -> Resultat<()> {
    if avant.cree {
        conn.execute("DELETE FROM acomptes WHERE id = ?1", [avant.id])?;
    } else {
        conn.execute(
            "UPDATE acomptes SET paye = 0, date_paiement = NULL, montant_cents = ?2, montant_suggere_cents = ?3 WHERE id = ?1",
            params![avant.id, avant.montant_cents, avant.montant_suggere_cents],
        )?;
    }
    Ok(())
}

/// Remet à payer un acompte marqué payé par erreur (le montant reste, modifiable).
pub fn remettre_a_payer(conn: &Connection, id: i64) -> Resultat<()> {
    let n = conn.execute("UPDATE acomptes SET paye = 0, date_paiement = NULL WHERE id = ?1", [id])?;
    if n == 0 {
        return Err(Erreur::msg("Cet acompte n'existe plus."));
    }
    Ok(())
}

/// Supprime un acompte pas encore payé (un acompte payé fait partie de l'historique).
pub fn supprimer(conn: &Connection, id: i64) -> Resultat<()> {
    let paye: Option<i64> = conn.query_row("SELECT paye FROM acomptes WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    match paye {
        None => Err(Erreur::msg("Cet acompte n'existe plus.")),
        Some(p) if p != 0 => Err(Erreur::msg("Un acompte payé ne se supprime pas : remets-le d'abord à payer.")),
        Some(_) => {
            conn.execute("DELETE FROM acomptes WHERE id = ?1", [id])?;
            Ok(())
        }
    }
}

// Codes de paiement ----------------------------------------------------------------------------------

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct CodePaiement {
    pub annee: i64,
    pub organisme: String,
    pub code: String,
}

/// Les codes ne sortent que par Paramètres et le bouton « Copier le code » : jamais par un rapport ni un export.
pub fn codes(conn: &Connection) -> Resultat<Vec<CodePaiement>> {
    let mut st = conn.prepare("SELECT annee, organisme, code FROM codes_paiement ORDER BY annee, organisme")?;
    let v = st
        .query_map([], |r| Ok(CodePaiement { annee: r.get(0)?, organisme: r.get(1)?, code: r.get(2)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Enregistre (ou efface, si vide) le code de paiement d'une année et d'un organisme.
pub fn code_enregistrer(conn: &Connection, annee: i64, organisme: &str, code: Option<String>) -> Resultat<()> {
    verifier_annee(annee)?;
    verifier_organisme(organisme)?;
    match texte(&code) {
        Some(c) if c.chars().count() > 60 => Err(Erreur::msg("Ce code est trop long (60 caractères au plus).")),
        Some(c) => {
            conn.execute(
                "INSERT INTO codes_paiement (annee, organisme, code) VALUES (?1, ?2, ?3)
                 ON CONFLICT(annee, organisme) DO UPDATE SET code = excluded.code",
                params![annee, organisme, c],
            )?;
            Ok(())
        }
        None => {
            conn.execute("DELETE FROM codes_paiement WHERE annee = ?1 AND organisme = ?2", params![annee, organisme])?;
            Ok(())
        }
    }
}

// Liste de fin d'année ---------------------------------------------------------------------------------

/// Éléments de la liste de fin d'année. Tous peuvent être cochés à la main ; l'interface coche aussi d'office
/// ceux que les données montrent faits (acompte payé, frais inscrits, taux confirmés, rien à vérifier).
pub const ELEMENTS_FIN_ANNEE: [&str; 5] = ["tvq", "frais", "taux", "verifier", "dossier"];

fn cle_fin_annee(annee: i64, element: &str) -> Resultat<String> {
    verifier_annee(annee)?;
    if !ELEMENTS_FIN_ANNEE.contains(&element) {
        return Err(Erreur::msg(format!("Élément inconnu : {element}")));
    }
    Ok(format!("fin_annee.{annee}.{element}"))
}

/// Éléments cochés à la main pour clôturer `annee`.
pub fn fin_annee(conn: &Connection, annee: i64) -> Resultat<Vec<String>> {
    verifier_annee(annee)?;
    let prefixe = format!("fin_annee.{annee}.");
    let mut st = conn.prepare("SELECT cle FROM parametres WHERE cle LIKE ?1 || '%' AND valeur = '1' ORDER BY cle")?;
    let v: Vec<String> = st
        .query_map([&prefixe], |r| r.get::<_, String>(0))?
        .filter_map(|c| c.ok().map(|c| c[prefixe.len()..].to_string()))
        .collect();
    Ok(v)
}

pub fn fin_annee_cocher(conn: &Connection, annee: i64, element: &str, coche: bool) -> Resultat<()> {
    let cle = cle_fin_annee(annee, element)?;
    if coche {
        conn.execute(
            "INSERT INTO parametres (cle, valeur) VALUES (?1, '1') ON CONFLICT(cle) DO UPDATE SET valeur = '1'",
            [&cle],
        )?;
    } else {
        conn.execute("DELETE FROM parametres WHERE cle = ?1", [&cle])?;
    }
    Ok(())
}

// Dépenses mensuelles : faire taire un avertissement -----------------------------------------------------

/// « auto » (surveillé), « pas_mensuel » ou « termine ».
pub fn regler_mensuel(conn: &Connection, fournisseur_id: i64, mensuel: &str) -> Resultat<()> {
    if !["auto", "pas_mensuel", "termine"].contains(&mensuel) {
        return Err(Erreur::msg("Réglage inconnu."));
    }
    let n = conn.execute(
        "UPDATE fournisseurs SET mensuel = ?2, modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime') WHERE id = ?1",
        params![fournisseur_id, mensuel],
    )?;
    if n == 0 {
        return Err(Erreur::msg("Ce fournisseur n'existe plus."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;
    use crate::rapports::acomptes;

    fn saisie(annee: i64, organisme: &str, periode: Option<&str>) -> SaisieAcompte {
        SaisieAcompte {
            id: None,
            annee,
            organisme: organisme.into(),
            periode: periode.map(Into::into),
            echeance_officielle: None,
            date_prevue: Some(format!("{}-01-07", annee + 1)),
            montant_suggere_cents: Some(87876),
            montant_cents: None,
            note: None,
        }
    }

    #[test]
    fn payer_un_trimestre_propose_puis_annuler() {
        let mut c = base_de_test();
        // Trimestre de TVQ pas encore dans la base : créé au paiement, retiré par « Annuler ».
        let avant = payer(&mut c, &saisie(2026, "TVQ", Some("T4")), 87876, "2027-01-07").unwrap();
        assert!(avant.cree);
        let a = acomptes(&c, Some(2026)).unwrap();
        assert_eq!(a.len(), 1);
        assert!(a[0].paye);
        assert_eq!(a[0].montant_cents, Some(87876));
        assert_eq!(a[0].montant_suggere_cents, Some(87876));
        assert_eq!(a[0].date_paiement.as_deref(), Some("2027-01-07"));
        assert!(payer(&mut c, &saisie(2026, "TVQ", Some("T4")), 100, "2027-01-07").is_err(), "déjà payé");
        annuler_paiement(&c, &avant).unwrap();
        assert!(acomptes(&c, Some(2026)).unwrap().is_empty());
    }

    #[test]
    fn payer_un_acompte_existant_reprend_la_periode() {
        let mut c = base_de_test();
        c.execute(
            "INSERT INTO acomptes (annee, organisme, periode, date_prevue, montant_suggere_cents, paye, note)
             VALUES (2026, 'TVQ', 'T4', '2027-01-07', 87876, 0, 'Suggéré')",
            [],
        )
        .unwrap();
        let mut s = saisie(2026, "TVQ", Some("T4"));
        s.note = Some("Suggéré".into());
        s.montant_suggere_cents = Some(88000);
        let avant = payer(&mut c, &s, 87000, "2027-01-06").unwrap();
        assert_eq!(avant, AvantPaiement { id: 1, cree: false, montant_cents: None, montant_suggere_cents: Some(87876) });
        let a = &acomptes(&c, Some(2026)).unwrap()[0];
        assert_eq!((a.paye, a.montant_cents, a.montant_suggere_cents), (true, Some(87000), Some(88000)));
        annuler_paiement(&c, &avant).unwrap();
        let a = &acomptes(&c, Some(2026)).unwrap()[0];
        assert_eq!((a.paye, a.montant_cents, a.montant_suggere_cents, a.date_paiement.clone()), (false, None, Some(87876), None));
        assert_eq!(a.note.as_deref(), Some("Suggéré"));
    }

    #[test]
    fn impot_d_apres_l_avis() {
        let mut c = base_de_test();
        let mut s = saisie(2027, "RQ", Some("mars"));
        s.montant_suggere_cents = None;
        s.montant_cents = Some(400000);
        s.date_prevue = Some("2027-03-07".into());
        s.echeance_officielle = Some("2027-03-15".into());
        let id = enregistrer(&c, &s).unwrap();
        // Modifier : même période → même ligne.
        s.montant_cents = Some(510000);
        assert_eq!(enregistrer(&c, &s).unwrap(), id);
        assert_eq!(acomptes(&c, Some(2027)).unwrap()[0].montant_cents, Some(510000));
        let avant = payer(&mut c, &SaisieAcompte { id: Some(id), ..s.clone() }, 510000, "2027-03-07").unwrap();
        assert!(!avant.cree);
        assert!(supprimer(&c, id).is_err(), "un acompte payé ne se supprime pas");
        remettre_a_payer(&c, id).unwrap();
        let a = &acomptes(&c, Some(2027)).unwrap()[0];
        assert_eq!((a.paye, a.montant_cents), (false, Some(510000)));
        supprimer(&c, id).unwrap();
        assert!(acomptes(&c, Some(2027)).unwrap().is_empty());
        // Validation.
        assert!(enregistrer(&c, &SaisieAcompte { organisme: "XYZ".into(), ..s.clone() }).is_err());
        assert!(enregistrer(&c, &SaisieAcompte { date_prevue: Some("7 mars".into()), ..s.clone() }).is_err());
        assert!(enregistrer(&c, &SaisieAcompte { montant_cents: Some(-1), ..s.clone() }).is_err());
        assert!(payer(&mut c, &s, 0, "2027-03-07").is_err());
        assert!(enregistrer(&c, &SaisieAcompte { id: Some(99), ..s.clone() }).is_err());
    }

    #[test]
    fn codes_de_paiement() {
        let c = base_de_test();
        code_enregistrer(&c, 2026, "TVQ", Some("  ABC123 ".into())).unwrap();
        code_enregistrer(&c, 2026, "TVQ", Some("ABC124".into())).unwrap();
        code_enregistrer(&c, 2026, "RQ", Some("RQ-1".into())).unwrap();
        assert_eq!(
            codes(&c).unwrap(),
            vec![
                CodePaiement { annee: 2026, organisme: "RQ".into(), code: "RQ-1".into() },
                CodePaiement { annee: 2026, organisme: "TVQ".into(), code: "ABC124".into() },
            ]
        );
        code_enregistrer(&c, 2026, "RQ", Some("   ".into())).unwrap();
        assert_eq!(codes(&c).unwrap().len(), 1);
        assert!(code_enregistrer(&c, 2026, "BANQUE", Some("x".into())).is_err());
        // Les codes ne passent jamais par la liste des acomptes (rapports, exports).
        assert!(!serde_json::to_string(&acomptes(&c, None).unwrap()).unwrap().contains("ABC124"));
    }

    #[test]
    fn liste_de_fin_d_annee() {
        let c = base_de_test();
        fin_annee_cocher(&c, 2026, "verifier", true).unwrap();
        fin_annee_cocher(&c, 2026, "dossier", true).unwrap();
        fin_annee_cocher(&c, 2025, "dossier", true).unwrap();
        assert_eq!(fin_annee(&c, 2026).unwrap(), ["dossier", "verifier"]);
        fin_annee_cocher(&c, 2026, "dossier", false).unwrap();
        assert_eq!(fin_annee(&c, 2026).unwrap(), ["verifier"]);
        assert!(fin_annee_cocher(&c, 2026, "autre", true).is_err());
        // Ces clés ne passent pas par les paramètres modifiables.
        assert!(crate::parametres::ecrire(&c, "fin_annee.2026.tvq", "1").is_err());
    }

    #[test]
    fn fournisseur_pas_mensuel() {
        let c = base_de_test();
        c.execute("INSERT INTO fournisseurs (id, nom) VALUES (1, 'Téléphone')", []).unwrap();
        regler_mensuel(&c, 1, "termine").unwrap();
        let m: String = c.query_row("SELECT mensuel FROM fournisseurs WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(m, "termine");
        assert!(regler_mensuel(&c, 1, "jamais").is_err());
        assert!(regler_mensuel(&c, 9, "auto").is_err());
    }
}
