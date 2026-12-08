//! Corbeille : une facture (brouillon) ou une dépense supprimée y reste 30 jours, restaurable.
//! Une facture finalisée ne se supprime pas : elle s'annule et garde son numéro.

use crate::erreur::{Erreur, Resultat};
use crate::historique::{self, Entite};
use rusqlite::{params, Connection};
use serde::Serialize;

pub const JOURS_CORBEILLE: i64 = 30;

pub fn supprimer(conn: &mut Connection, entite: Entite, id: i64) -> Resultat<()> {
    let tx = conn.transaction()?;
    if entite == Entite::Facture {
        let (numero, statut): (Option<i64>, String) =
            tx.query_row("SELECT numero, statut FROM factures WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if numero.is_some() || statut != "brouillon" {
            return Err(Erreur::msg(
                "Une facture finalisée ne se supprime pas : annulez-la (elle garde son numéro).",
            ));
        }
    }
    let n = tx.execute(
        &format!(
            "UPDATE {} SET supprime_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime')
             WHERE id = ? AND supprime_le IS NULL",
            entite.table()
        ),
        [id],
    )?;
    if n == 0 {
        return Err(Erreur::msg("Élément introuvable ou déjà dans la corbeille."));
    }
    historique::enregistrer(&tx, entite, id, "suppression")?;
    tx.commit()?;
    Ok(())
}

pub fn restaurer(conn: &mut Connection, entite: Entite, id: i64) -> Resultat<()> {
    let tx = conn.transaction()?;
    let n = tx.execute(
        &format!("UPDATE {} SET supprime_le = NULL WHERE id = ? AND supprime_le IS NOT NULL", entite.table()),
        [id],
    )?;
    if n == 0 {
        return Err(Erreur::msg("Cet élément n'est plus dans la corbeille."));
    }
    historique::enregistrer(&tx, entite, id, "restauration")?;
    tx.commit()?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct ElementCorbeille {
    pub entite: String,
    pub id: i64,
    pub date: String,
    pub libelle: String,
    pub montant_cents: i64,
    pub supprime_le: String,
}

pub fn contenu(conn: &Connection) -> Resultat<Vec<ElementCorbeille>> {
    let mut st = conn.prepare(
        "SELECT 'depense', d.id, d.date, IFNULL(f.nom, c.nom), d.montant_cents, d.supprime_le
           FROM depenses d LEFT JOIN fournisseurs f ON f.id = d.fournisseur_id
           JOIN categories c ON c.id = d.categorie_id
          WHERE d.supprime_le IS NOT NULL
         UNION ALL
         SELECT 'facture', fa.id, fa.date, 'Brouillon de facture' || IFNULL(' — ' || cl.nom, ''), fa.total_cents,
                fa.supprime_le
           FROM factures fa LEFT JOIN clients cl ON cl.id = fa.client_id
          WHERE fa.supprime_le IS NOT NULL
         ORDER BY 6 DESC",
    )?;
    let v = st
        .query_map([], |r| {
            Ok(ElementCorbeille {
                entite: r.get(0)?,
                id: r.get(1)?,
                date: r.get(2)?,
                libelle: r.get(3)?,
                montant_cents: r.get(4)?,
                supprime_le: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Efface pour de bon ce qui est dans la corbeille depuis plus de 30 jours (appelé au lancement).
/// L'historique des versions est gardé : il reste dans les sauvegardes.
pub fn purger(conn: &mut Connection) -> Resultat<usize> {
    let tx = conn.transaction()?;
    let limite = format!("-{JOURS_CORBEILLE} days");
    let mut n = 0;
    for table in ["depenses", "factures"] {
        n += tx.execute(
            &format!("DELETE FROM {table} WHERE supprime_le IS NOT NULL AND datetime(supprime_le) < datetime('now','localtime', ?1)"),
            params![limite],
        )?;
    }
    tx.commit()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;

    fn depense(conn: &Connection) -> i64 {
        conn.execute("INSERT INTO depenses (date, categorie_id, montant_cents) VALUES ('2026-12-01', 1, 2299)", [])
            .unwrap();
        conn.last_insert_rowid()
    }

    #[test]
    fn supprimer_puis_restaurer() {
        let mut conn = base_de_test();
        let id = depense(&conn);
        supprimer(&mut conn, Entite::Depense, id).unwrap();
        assert_eq!(contenu(&conn).unwrap().len(), 1);
        assert!(supprimer(&mut conn, Entite::Depense, id).is_err());
        restaurer(&mut conn, Entite::Depense, id).unwrap();
        assert!(contenu(&conn).unwrap().is_empty());
        let motifs: Vec<String> = historique::versions(&conn, Entite::Depense, id)
            .unwrap()
            .into_iter()
            .map(|v| v.motif)
            .collect();
        assert_eq!(motifs, vec!["restauration", "suppression"]);
    }

    #[test]
    fn facture_finalisee_non_supprimable() {
        let mut conn = base_de_test();
        conn.execute("INSERT INTO factures (id, numero, date, statut) VALUES (1, 234721, '2027-01-05', 'envoyee')", [])
            .unwrap();
        assert!(supprimer(&mut conn, Entite::Facture, 1).is_err());
        conn.execute("INSERT INTO factures (id, date, statut) VALUES (2, '2027-01-05', 'brouillon')", []).unwrap();
        supprimer(&mut conn, Entite::Facture, 2).unwrap();
    }

    #[test]
    fn purge_apres_30_jours() {
        let mut conn = base_de_test();
        let vieux = depense(&conn);
        let recent = depense(&conn);
        conn.execute("UPDATE depenses SET supprime_le = datetime('now','localtime','-31 days') WHERE id = ?", [vieux])
            .unwrap();
        conn.execute("UPDATE depenses SET supprime_le = datetime('now','localtime','-2 days') WHERE id = ?", [recent])
            .unwrap();
        assert_eq!(purger(&mut conn).unwrap(), 1);
        assert_eq!(contenu(&conn).unwrap().len(), 1);
    }
}
