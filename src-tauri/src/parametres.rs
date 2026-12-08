//! Paramètres (entreprise, factures, sauvegarde, apparence) et années fiscales.

use crate::erreur::{Erreur, Resultat};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Clés modifiables depuis l'interface. Les autres (ex. dossier de données) sont gérées ailleurs.
const CLES_PERMISES: &[&str] = &[
    "entreprise.nom",
    "entreprise.adresse",
    "entreprise.courriel",
    "entreprise.telephone",
    "entreprise.tps",
    "entreprise.tvq",
    "factures.prochain_numero",
    "factures.activite_defaut",
    "factures.taux_defaut_cents",
    "factures.conditions",
    "sauvegarde.dossier",
    "apparence.theme",
    "apparence.animations_reduites",
];

pub fn lire_tous(conn: &Connection) -> Resultat<BTreeMap<String, String>> {
    let mut st = conn.prepare("SELECT cle, IFNULL(valeur,'') FROM parametres")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn lire(conn: &Connection, cle: &str) -> Resultat<Option<String>> {
    Ok(conn
        .query_row("SELECT valeur FROM parametres WHERE cle=?", [cle], |r| r.get::<_, Option<String>>(0))
        .optional()?
        .flatten())
}

pub fn ecrire(conn: &Connection, cle: &str, valeur: &str) -> Resultat<()> {
    if !CLES_PERMISES.contains(&cle) {
        return Err(Erreur::msg(format!("Paramètre inconnu : {cle}")));
    }
    if cle == "factures.prochain_numero" {
        let n: i64 = valeur.trim().parse().map_err(|_| Erreur::msg("Le prochain numéro doit être un nombre entier."))?;
        let maxi: Option<i64> = conn.query_row("SELECT max(numero) FROM factures", [], |r| r.get(0))?;
        if let Some(m) = maxi {
            if n <= m {
                return Err(Erreur::msg(format!(
                    "Le prochain numéro doit dépasser le dernier numéro utilisé ({m})."
                )));
            }
        }
    }
    conn.execute(
        "INSERT INTO parametres (cle, valeur) VALUES (?1, ?2)
         ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
        params![cle, valeur],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnneeFiscale {
    pub annee: i64,
    pub tps_pcm: i64,
    pub tvq_pcm: i64,
    pub rapide_tps_pcm: i64,
    pub rapide_tvq_pcm: i64,
    pub credit_pcm: i64,
    pub plafond_tps_cents: i64,
    pub plafond_tvq_cents: i64,
    pub bureau_pcm: i64,
    pub menage_pcm: i64,
    pub taux_global_pcm: i64,
    pub taux_confirmes: bool,
    pub verrouillee: bool,
}

const COLONNES: &str = "annee, tps_pcm, tvq_pcm, rapide_tps_pcm, rapide_tvq_pcm, credit_pcm, plafond_tps_cents,
    plafond_tvq_cents, bureau_pcm, menage_pcm, taux_global_pcm, taux_confirmes, verrouillee";

fn depuis_ligne(r: &rusqlite::Row) -> rusqlite::Result<AnneeFiscale> {
    Ok(AnneeFiscale {
        annee: r.get(0)?,
        tps_pcm: r.get(1)?,
        tvq_pcm: r.get(2)?,
        rapide_tps_pcm: r.get(3)?,
        rapide_tvq_pcm: r.get(4)?,
        credit_pcm: r.get(5)?,
        plafond_tps_cents: r.get(6)?,
        plafond_tvq_cents: r.get(7)?,
        bureau_pcm: r.get(8)?,
        menage_pcm: r.get(9)?,
        taux_global_pcm: r.get(10)?,
        taux_confirmes: r.get(11)?,
        verrouillee: r.get(12)?,
    })
}

pub fn annees(conn: &Connection) -> Resultat<Vec<AnneeFiscale>> {
    let mut st = conn.prepare(&format!("SELECT {COLONNES} FROM annees_fiscales ORDER BY annee DESC"))?;
    let v = st.query_map([], depuis_ligne)?.collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn annee(conn: &Connection, annee: i64) -> Resultat<Option<AnneeFiscale>> {
    Ok(conn
        .query_row(&format!("SELECT {COLONNES} FROM annees_fiscales WHERE annee=?"), [annee], depuis_ligne)
        .optional()?)
}

fn valider(a: &AnneeFiscale) -> Resultat<()> {
    let pourcentages = [
        a.tps_pcm, a.tvq_pcm, a.rapide_tps_pcm, a.rapide_tvq_pcm, a.credit_pcm, a.bureau_pcm, a.menage_pcm,
        a.taux_global_pcm,
    ];
    if pourcentages.iter().any(|p| !(0..=100_000).contains(p)) {
        return Err(Erreur::msg("Un taux doit être entre 0 % et 100 %."));
    }
    if a.plafond_tps_cents < 0 || a.plafond_tvq_cents < 0 {
        return Err(Erreur::msg("Un plafond ne peut pas être négatif."));
    }
    Ok(())
}

pub fn modifier_annee(conn: &Connection, a: &AnneeFiscale) -> Resultat<()> {
    valider(a)?;
    let n = conn.execute(
        "UPDATE annees_fiscales SET tps_pcm=?2, tvq_pcm=?3, rapide_tps_pcm=?4, rapide_tvq_pcm=?5, credit_pcm=?6,
           plafond_tps_cents=?7, plafond_tvq_cents=?8, bureau_pcm=?9, menage_pcm=?10, taux_global_pcm=?11,
           taux_confirmes=?12
         WHERE annee=?1",
        params![
            a.annee, a.tps_pcm, a.tvq_pcm, a.rapide_tps_pcm, a.rapide_tvq_pcm, a.credit_pcm, a.plafond_tps_cents,
            a.plafond_tvq_cents, a.bureau_pcm, a.menage_pcm, a.taux_global_pcm, a.taux_confirmes
        ],
    )?;
    if n == 0 {
        return Err(Erreur::msg(format!("L'année {} n'existe pas.", a.annee)));
    }
    Ok(())
}

/// Crée une année en copiant la précédente ; elle reste « taux à confirmer » tant qu'ils ne sont pas vérifiés.
pub fn creer_annee(conn: &Connection, annee: i64) -> Resultat<AnneeFiscale> {
    if self::annee(conn, annee)?.is_some() {
        return Err(Erreur::msg(format!("L'année {annee} existe déjà.")));
    }
    let source: Option<i64> =
        conn.query_row("SELECT max(annee) FROM annees_fiscales WHERE annee < ?", [annee], |r| r.get(0))?;
    match source {
        Some(s) => conn.execute(
            &format!(
                "INSERT INTO annees_fiscales ({COLONNES})
                 SELECT ?1, tps_pcm, tvq_pcm, rapide_tps_pcm, rapide_tvq_pcm, credit_pcm, plafond_tps_cents,
                        plafond_tvq_cents, bureau_pcm, menage_pcm, taux_global_pcm, 0, 0
                 FROM annees_fiscales WHERE annee = ?2"
            ),
            params![annee, s],
        )?,
        None => conn.execute("INSERT INTO annees_fiscales (annee, taux_confirmes) VALUES (?, 0)", [annee])?,
    };
    Ok(self::annee(conn, annee)?.expect("année créée"))
}

/// Au lancement : l'année civile en cours existe toujours (copiée de la précédente, taux à confirmer).
pub fn assurer_annee_courante(conn: &Connection, annee_courante: i64) -> Resultat<bool> {
    if annee(conn, annee_courante)?.is_none() {
        creer_annee(conn, annee_courante)?;
        return Ok(true);
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;

    #[test]
    fn nouvelle_annee_copiee_et_a_confirmer() {
        let conn = base_de_test();
        let mut a2026 = annee(&conn, 2026).unwrap().unwrap();
        assert_eq!(a2026.taux_global_pcm, 28_000);
        a2026.plafond_tvq_cents = 3_200_000;
        modifier_annee(&conn, &a2026).unwrap();
        let a2027 = creer_annee(&conn, 2027).unwrap();
        assert_eq!(a2027.plafond_tvq_cents, 3_200_000);
        assert!(!a2027.taux_confirmes);
        assert!(creer_annee(&conn, 2027).is_err());
        assert!(!assurer_annee_courante(&conn, 2027).unwrap());
    }

    #[test]
    fn taux_invalide_refuse() {
        let conn = base_de_test();
        let mut a = annee(&conn, 2026).unwrap().unwrap();
        a.taux_global_pcm = 150_000;
        assert!(modifier_annee(&conn, &a).is_err());
    }

    #[test]
    fn prochain_numero_controle() {
        let conn = base_de_test();
        conn.execute(
            "INSERT INTO factures (numero, date, statut) VALUES (234720, '2026-12-01', 'envoyee')",
            [],
        )
        .unwrap();
        assert!(ecrire(&conn, "factures.prochain_numero", "234700").is_err());
        assert!(ecrire(&conn, "factures.prochain_numero", "abc").is_err());
        ecrire(&conn, "factures.prochain_numero", "234721").unwrap();
        assert!(ecrire(&conn, "cle.inconnue", "x").is_err());
    }
}
