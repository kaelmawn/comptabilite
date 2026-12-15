//! Ouverture de la base SQLite et migrations numérotées.
//!
//! Les fichiers `migrations/NNNN_nom.sql` sont la seule définition du schéma : ils sont aussi appliqués
//! par le script d'import (`outils/import-qb`). La version courante est dans `PRAGMA user_version`.

use crate::erreur::Resultat;
use rusqlite::Connection;
use std::path::Path;

pub const NOM_BASE: &str = "compta.sqlite";

/// (numéro, SQL) de chaque migration, dans l'ordre. Ajouter les suivantes ici.
pub const MIGRATIONS: &[(i64, &str)] = &[
    (1, include_str!("../migrations/0001_initial.sql")),
    (2, include_str!("../migrations/0002_saisie.sql")),
    (3, include_str!("../migrations/0003_rapports.sql")),
];

pub fn ouvrir(chemin: &Path) -> Resultat<Connection> {
    let conn = Connection::open(chemin)?;
    configurer(&conn)?;
    migrer(&conn)?;
    Ok(conn)
}

pub fn configurer(conn: &Connection) -> Resultat<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

pub fn version(conn: &Connection) -> Resultat<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

/// Applique les migrations manquantes, chacune dans une transaction : tout passe ou rien ne passe.
pub fn migrer(conn: &Connection) -> Resultat<i64> {
    let mut v = version(conn)?;
    for (n, sql) in MIGRATIONS {
        if *n > v {
            conn.execute_batch(&format!("BEGIN;\n{sql}\nPRAGMA user_version = {n};\nCOMMIT;"))
                .inspect_err(|_| {
                    let _ = conn.execute_batch("ROLLBACK;");
                })?;
            v = *n;
        }
    }
    Ok(v)
}

#[cfg(test)]
pub fn base_de_test() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    migrer(&conn).unwrap();
    conn
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_appliquees_une_seule_fois() {
        let conn = base_de_test();
        assert_eq!(version(&conn).unwrap(), MIGRATIONS.last().unwrap().0);
        // Relancer ne change rien et n'échoue pas.
        migrer(&conn).unwrap();
        let n: i64 = conn.query_row("SELECT count(*) FROM categories", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 14);
        let prochain: String = conn
            .query_row("SELECT valeur FROM parametres WHERE cle='factures.prochain_numero'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(prochain, "234721");
    }
}
