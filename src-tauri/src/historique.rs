//! Historique par transaction : chaque facture et dépense garde ses versions passées (JSON complet),
//! créées aux moments importants seulement (création, finalisation, « Enregistrer les modifications »,
//! annulation, suppression, restauration) — jamais à chaque enregistrement automatique d'un brouillon.

use crate::erreur::{Erreur, Resultat};
use rusqlite::types::Value;
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::{Map, Value as Json};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Entite {
    Facture,
    Depense,
}

impl Entite {
    pub fn depuis(s: &str) -> Resultat<Self> {
        match s {
            "facture" => Ok(Entite::Facture),
            "depense" => Ok(Entite::Depense),
            _ => Err(Erreur::msg(format!("Type d'élément inconnu : {s}"))),
        }
    }
    pub fn nom(self) -> &'static str {
        match self {
            Entite::Facture => "facture",
            Entite::Depense => "depense",
        }
    }
    pub fn table(self) -> &'static str {
        match self {
            Entite::Facture => "factures",
            Entite::Depense => "depenses",
        }
    }
}

fn valeur_json(v: Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Integer(i) => Json::from(i),
        Value::Real(f) => Json::from(f),
        Value::Text(t) => Json::from(t),
        Value::Blob(_) => Json::Null,
    }
}

fn json_valeur(v: &Json) -> Value {
    match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(*b as i64),
        Json::Number(n) => n.as_i64().map(Value::Integer).unwrap_or_else(|| Value::Real(n.as_f64().unwrap_or(0.0))),
        Json::String(s) => Value::Text(s.clone()),
        autre => Value::Text(autre.to_string()),
    }
}

fn lignes_en_json(conn: &Connection, sql: &str, id: i64) -> Resultat<Vec<Map<String, Json>>> {
    let mut st = conn.prepare(sql)?;
    let noms: Vec<String> = st.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = st.query([id])?;
    let mut res = Vec::new();
    while let Some(r) = rows.next()? {
        let mut m = Map::new();
        for (i, n) in noms.iter().enumerate() {
            m.insert(n.clone(), valeur_json(r.get::<_, Value>(i)?));
        }
        res.push(m);
    }
    Ok(res)
}

/// Photo complète de l'élément (et des lignes d'une facture).
pub fn photo(conn: &Connection, entite: Entite, id: i64) -> Resultat<Json> {
    let mut lignes = lignes_en_json(conn, &format!("SELECT * FROM {} WHERE id = ?", entite.table()), id)?;
    let mut m = lignes.pop().ok_or_else(|| Erreur::msg("Élément introuvable."))?;
    if entite == Entite::Facture {
        let l = lignes_en_json(conn, "SELECT * FROM lignes_facture WHERE facture_id = ? ORDER BY ordre", id)?;
        m.insert("lignes".into(), Json::Array(l.into_iter().map(Json::Object).collect()));
    }
    Ok(Json::Object(m))
}

pub fn enregistrer(conn: &Connection, entite: Entite, id: i64, motif: &str) -> Resultat<i64> {
    let donnees = photo(conn, entite, id)?;
    conn.execute(
        "INSERT INTO versions (entite, entite_id, motif, donnees) VALUES (?1, ?2, ?3, ?4)",
        params![entite.nom(), id, motif, donnees.to_string()],
    )?;
    Ok(conn.last_insert_rowid())
}

#[derive(Debug, Serialize)]
pub struct Version {
    pub id: i64,
    pub motif: String,
    pub cree_le: String,
    /// Champs qui diffèrent de la version précédente (vide pour la première).
    pub changements: Vec<String>,
}

pub fn versions(conn: &Connection, entite: Entite, id: i64) -> Resultat<Vec<Version>> {
    let mut st = conn.prepare(
        "SELECT id, motif, cree_le, donnees FROM versions WHERE entite = ?1 AND entite_id = ?2 ORDER BY id",
    )?;
    let rows: Vec<(i64, String, String, String)> = st
        .query_map(params![entite.nom(), id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<_, _>>()?;
    let mut res = Vec::new();
    let mut precedente: Option<Json> = None;
    for (vid, motif, cree_le, donnees) in rows {
        let d: Json = serde_json::from_str(&donnees)?;
        let changements = match (&precedente, &d) {
            (Some(Json::Object(a)), Json::Object(b)) => b
                .iter()
                .filter(|(k, v)| !matches!(k.as_str(), "modifie_le" | "en_cours") && a.get(*k) != Some(*v))
                .map(|(k, _)| k.clone())
                .collect(),
            _ => Vec::new(),
        };
        precedente = Some(d);
        res.push(Version { id: vid, motif, cree_le, changements });
    }
    res.reverse(); // plus récente d'abord
    Ok(res)
}

const NON_RESTAURABLES: &[&str] = &["id", "cree_le", "lignes", "numero", "qb_ref"];

/// Remet l'élément dans l'état d'une version (sans toucher au reste), puis enregistre une version « restauration ».
/// Le numéro d'une facture n'est jamais changé par une restauration (pas de trou ni de doublon).
pub fn restaurer(conn: &mut Connection, version_id: i64) -> Resultat<()> {
    let (entite, id, donnees): (String, i64, String) = conn.query_row(
        "SELECT entite, entite_id, donnees FROM versions WHERE id = ?",
        [version_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let entite = Entite::depuis(&entite)?;
    let d: Json = serde_json::from_str(&donnees)?;
    let obj = d.as_object().ok_or_else(|| Erreur::msg("Version illisible."))?;
    let tx = conn.transaction()?;
    let colonnes: Vec<String> = {
        let st = tx.prepare(&format!("SELECT * FROM {} LIMIT 0", entite.table()))?;
        st.column_names().iter().map(|s| s.to_string()).collect()
    };
    let champs: Vec<(&String, &Json)> = obj
        .iter()
        .filter(|(k, _)| colonnes.contains(k) && !NON_RESTAURABLES.contains(&k.as_str()))
        .collect();
    let set = champs.iter().map(|(k, _)| format!("{k} = ?")).collect::<Vec<_>>().join(", ");
    let mut valeurs: Vec<Value> = champs.iter().map(|(_, v)| json_valeur(v)).collect();
    valeurs.push(Value::Integer(id));
    tx.execute(
        &format!(
            "UPDATE {} SET {set}, modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime') WHERE id = ?",
            entite.table()
        ),
        rusqlite::params_from_iter(valeurs),
    )?;
    if entite == Entite::Facture {
        tx.execute("DELETE FROM lignes_facture WHERE facture_id = ?", [id])?;
        for l in obj.get("lignes").and_then(|l| l.as_array()).into_iter().flatten() {
            let g = |k: &str| json_valeur(l.get(k).unwrap_or(&Json::Null));
            tx.execute(
                "INSERT INTO lignes_facture (facture_id, ordre, activite, description, quantite_milli,
                   prix_unitaire_cents, taxable, montant_cents) VALUES (?,?,?,?,?,?,?,?)",
                rusqlite::params_from_iter([
                    Value::Integer(id),
                    g("ordre"),
                    g("activite"),
                    g("description"),
                    g("quantite_milli"),
                    g("prix_unitaire_cents"),
                    g("taxable"),
                    g("montant_cents"),
                ]),
            )?;
        }
    }
    enregistrer(&tx, entite, id, "restauration")?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;

    #[test]
    fn restaurer_une_facture_et_ses_lignes() {
        let mut conn = base_de_test();
        conn.execute(
            "INSERT INTO factures (id, numero, date, statut, sous_total_cents, total_cents)
             VALUES (1, 234721, '2027-01-05', 'envoyee', 10000, 11498)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO lignes_facture (facture_id, ordre, description, quantite_milli, prix_unitaire_cents, montant_cents)
             VALUES (1, 0, 'Site A', 2000, 5000, 10000)",
            [],
        )
        .unwrap();
        let v1 = enregistrer(&conn, Entite::Facture, 1, "finalisation").unwrap();
        conn.execute("UPDATE factures SET sous_total_cents = 20000, note_client = 'merci' WHERE id = 1", []).unwrap();
        conn.execute("UPDATE lignes_facture SET description = 'Site B', montant_cents = 20000", []).unwrap();
        enregistrer(&conn, Entite::Facture, 1, "modification").unwrap();

        let vs = versions(&conn, Entite::Facture, 1).unwrap();
        assert_eq!(vs.len(), 2);
        assert!(vs[0].changements.contains(&"sous_total_cents".to_string()));
        assert!(vs[0].changements.contains(&"lignes".to_string()));

        restaurer(&mut conn, v1).unwrap();
        let (st, note): (i64, Option<String>) = conn
            .query_row("SELECT sous_total_cents, note_client FROM factures WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((st, note), (10000, None));
        let desc: String = conn.query_row("SELECT description FROM lignes_facture", [], |r| r.get(0)).unwrap();
        assert_eq!(desc, "Site A");
        assert_eq!(versions(&conn, Entite::Facture, 1).unwrap()[0].motif, "restauration");
    }
}
