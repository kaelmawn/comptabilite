//! Lot 2 — consultation : listes des factures, des dépenses et des contacts, détail d'un élément,
//! recherche globale (Ctrl+K), « Marquer payée », archivage d'un contact, pièces jointes à ouvrir.
//!
//! Les listes sont renvoyées entières pour une année (ou toutes) : quelques centaines de lignes au plus.
//! L'interface filtre et cherche dedans sans revenir au cœur, ce qui garde l'écran instantané.

use crate::erreur::{Erreur, Resultat};
use crate::historique::{self, Entite};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::path::{Path, PathBuf};

// Calculs ------------------------------------------------------------------------------------------

/// Produit d'un montant (cents) par des proportions en pcm, arrondi au cent (moitié : loin de zéro).
pub fn appliquer_pcm(cents: i64, proportions: &[i64]) -> i64 {
    let mut num: i128 = cents as i128;
    let mut den: i128 = 1;
    for p in proportions {
        num *= *p as i128;
        den *= 100_000;
    }
    let q = num / den;
    let r = num % den;
    if 2 * r.abs() >= den {
        (q + num.signum()) as i64
    } else {
        q as i64
    }
}

/// Texte ramené à une forme simple pour chercher : minuscules, sans accents, tirets ordinaires.
pub fn normaliser(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars().flat_map(|c| c.to_lowercase()) {
        let r = match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' | 'í' | 'ì' => 'i',
            'ô' | 'ö' | 'ó' | 'ò' | 'õ' => 'o',
            'ù' | 'û' | 'ü' | 'ú' => 'u',
            'ç' => 'c',
            'ÿ' => 'y',
            'ñ' => 'n',
            '\u{2010}' | '\u{2011}' | '\u{2012}' | '\u{2013}' | '\u{2014}' | '\u{2212}' => '-',
            '\u{a0}' | '\u{202f}' => ' ',
            '’' => '\'',
            autre => autre,
        };
        out.push(r);
    }
    out
}

/// « 98,45 », « 98.45 $ », « 1 234 » → cents. None si ce n'est pas un montant.
pub fn lire_montant(s: &str) -> Option<i64> {
    let net: String = s.chars().filter(|c| !matches!(c, ' ' | '$' | '\u{a0}' | '\u{202f}')).collect();
    let net = net.replace(',', ".");
    let (ent, dec) = match net.split_once('.') {
        Some((e, d)) => (e, d),
        None => (net.as_str(), ""),
    };
    if ent.is_empty() || !ent.chars().all(|c| c.is_ascii_digit()) || dec.len() > 2 || !dec.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let e: i64 = ent.parse().ok()?;
    let d: i64 = if dec.is_empty() { 0 } else { format!("{dec:0<2}").parse().ok()? };
    Some(e.checked_mul(100)? + d)
}

/// Un élément correspond si chaque mot de la recherche se trouve dans son texte, ou (pour un mot
/// qui se lit comme un montant) égale l'un de ses montants.
pub fn correspond(recherche: &str, texte: &str, montants: &[i64]) -> bool {
    let texte = normaliser(texte);
    joindre_milliers(&normaliser(recherche)).split_whitespace().all(|mot| {
        texte.contains(mot) || lire_montant(mot).is_some_and(|m| montants.iter().any(|x| x.abs() == m))
    })
}

/// « 1 149,75 » → « 1149,75 » : une espace entre des chiffres suivie de trois chiffres est un séparateur
/// de milliers, pas une séparation entre deux mots.
pub fn joindre_milliers(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    for (i, &ch) in c.iter().enumerate() {
        let milliers = ch == ' '
            && i > 0
            && c[i - 1].is_ascii_digit()
            && c.len() >= i + 4
            && c[i + 1..i + 4].iter().all(|x| x.is_ascii_digit())
            && !c.get(i + 4).is_some_and(|x| x.is_ascii_digit());
        if !milliers {
            out.push(ch);
        }
    }
    out
}

fn filtre_annee(colonne: &str, annee: Option<i64>) -> String {
    match annee {
        Some(a) => format!(" AND {colonne} >= '{a}-01-01' AND {colonne} <= '{a}-12-31'"),
        None => String::new(),
    }
}

// Factures -----------------------------------------------------------------------------------------

#[derive(Debug, Serialize, Clone)]
pub struct Facture {
    pub id: i64,
    pub r#type: String,
    pub numero: Option<i64>,
    pub date: String,
    pub echeance: Option<String>,
    pub client_id: Option<i64>,
    pub client: Option<String>,
    pub statut: String,
    pub date_paiement: Option<String>,
    pub sous_total_cents: i64,
    pub tps_cents: i64,
    pub tvq_cents: i64,
    pub total_cents: i64,
    pub taxes_incluses: bool,
    pub note_client: Option<String>,
    pub origine: String,
    /// Pièce jointe du PDF de la facture (celui de l'app d'abord, sinon celui de QuickBooks).
    pub pdf_id: Option<i64>,
}

const SELECT_FACTURE: &str = "
  SELECT f.id, f.type, f.numero, f.date, f.echeance, f.client_id, c.nom, f.statut, f.date_paiement,
         f.sous_total_cents, f.tps_cents, f.tvq_cents, f.total_cents, f.taxes_incluses, f.note_client, f.origine,
         (SELECT l.piece_id FROM liens_pieces l WHERE l.facture_id = f.id AND l.role IN ('pdf_app','pdf_qb')
           ORDER BY l.role = 'pdf_qb', l.piece_id DESC LIMIT 1)
    FROM factures f LEFT JOIN clients c ON c.id = f.client_id
   WHERE f.supprime_le IS NULL";

fn facture_de(r: &Row) -> rusqlite::Result<Facture> {
    Ok(Facture {
        id: r.get(0)?,
        r#type: r.get(1)?,
        numero: r.get(2)?,
        date: r.get(3)?,
        echeance: r.get(4)?,
        client_id: r.get(5)?,
        client: r.get(6)?,
        statut: r.get(7)?,
        date_paiement: r.get(8)?,
        sous_total_cents: r.get(9)?,
        tps_cents: r.get(10)?,
        tvq_cents: r.get(11)?,
        total_cents: r.get(12)?,
        taxes_incluses: r.get::<_, i64>(13)? != 0,
        note_client: r.get(14)?,
        origine: r.get(15)?,
        pdf_id: r.get(16)?,
    })
}

/// Factures, reçus de vente et remboursements d'une année (ou de toutes), les plus récents d'abord.
pub fn factures(conn: &Connection, annee: Option<i64>, client_id: Option<i64>) -> Resultat<Vec<Facture>> {
    let mut sql = format!("{SELECT_FACTURE}{}", filtre_annee("f.date", annee));
    if client_id.is_some() {
        sql.push_str(" AND f.client_id = ?1");
    }
    sql.push_str(" ORDER BY f.date DESC, f.numero DESC, f.id DESC");
    let mut st = conn.prepare(&sql)?;
    let v = match client_id {
        Some(c) => st.query_map([c], facture_de)?.collect::<Result<_, _>>()?,
        None => st.query_map([], facture_de)?.collect::<Result<_, _>>()?,
    };
    Ok(v)
}

#[derive(Debug, Serialize)]
pub struct LigneFacture {
    pub activite: Option<String>,
    pub description: Option<String>,
    pub quantite_milli: i64,
    pub prix_unitaire_cents: i64,
    pub montant_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct Piece {
    pub id: i64,
    pub nom: String,
    pub role: String,
    pub taille: i64,
    pub a_confirmer: bool,
    /// Le fichier est-il bien dans le dossier de données ?
    pub present: bool,
}

#[derive(Debug, Serialize)]
pub struct DetailFacture {
    pub facture: Facture,
    pub conditions: Option<String>,
    pub lignes: Vec<LigneFacture>,
    pub pieces: Vec<Piece>,
}

fn pieces(conn: &Connection, dossier: &Path, colonne: &str, id: i64) -> Resultat<Vec<Piece>> {
    let mut st = conn.prepare(&format!(
        "SELECT p.id, p.nom_origine, l.role, p.taille, l.a_confirmer, p.chemin
           FROM liens_pieces l JOIN pieces_jointes p ON p.id = l.piece_id
          WHERE l.{colonne} = ?1 ORDER BY l.role <> 'pdf_app', l.role <> 'pdf_qb', p.nom_origine"
    ))?;
    let v = st
        .query_map([id], |r| {
            let chemin: String = r.get(5)?;
            Ok(Piece {
                id: r.get(0)?,
                nom: r.get(1)?,
                role: r.get(2)?,
                taille: r.get(3)?,
                a_confirmer: r.get::<_, i64>(4)? != 0,
                present: dossier.join(&chemin).is_file(),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn facture(conn: &Connection, dossier: &Path, id: i64) -> Resultat<DetailFacture> {
    let facture = conn
        .query_row(&format!("{SELECT_FACTURE} AND f.id = ?1"), [id], facture_de)
        .optional()?
        .ok_or_else(|| Erreur::msg("Cette facture n'existe plus."))?;
    let conditions = conn.query_row("SELECT conditions FROM factures WHERE id = ?1", [id], |r| r.get(0))?;
    let mut st = conn.prepare(
        "SELECT activite, description, quantite_milli, prix_unitaire_cents, montant_cents
           FROM lignes_facture WHERE facture_id = ?1 ORDER BY ordre, id",
    )?;
    let lignes = st
        .query_map([id], |r| {
            Ok(LigneFacture {
                activite: r.get(0)?,
                description: r.get(1)?,
                quantite_milli: r.get(2)?,
                prix_unitaire_cents: r.get(3)?,
                montant_cents: r.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(DetailFacture { facture, conditions, lignes, pieces: pieces(conn, dossier, "facture_id", id)? })
}

/// Marque une facture payée (date du jour par défaut) ou la remet impayée. Garde une version.
pub fn marquer_payee(conn: &mut Connection, id: i64, payee: bool, date: Option<&str>) -> Resultat<()> {
    let tx = conn.transaction()?;
    let (typ, statut): (String, String) = tx
        .query_row("SELECT type, statut FROM factures WHERE id = ?1 AND supprime_le IS NULL", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?
        .ok_or_else(|| Erreur::msg("Cette facture n'existe plus."))?;
    if typ != "facture" {
        return Err(Erreur::msg("Seule une facture peut changer de statut de paiement."));
    }
    match (payee, statut.as_str()) {
        (true, "envoyee") => {
            let jour = match date {
                Some(d) if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok() => d.to_string(),
                Some(_) => return Err(Erreur::msg("Date de paiement invalide (AAAA-MM-JJ).")),
                None => chrono::Local::now().format("%Y-%m-%d").to_string(),
            };
            tx.execute(
                "UPDATE factures SET statut = 'payee', date_paiement = ?2,
                   modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime') WHERE id = ?1",
                params![id, jour],
            )?;
        }
        (false, "payee") => {
            tx.execute(
                "UPDATE factures SET statut = 'envoyee', date_paiement = NULL,
                   modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime') WHERE id = ?1",
                [id],
            )?;
        }
        (true, "payee") | (false, "envoyee") => return Ok(()),
        (_, "brouillon") => return Err(Erreur::msg("Un brouillon doit d'abord être finalisé.")),
        _ => return Err(Erreur::msg("Une facture annulée ne change plus de statut.")),
    }
    historique::enregistrer(&tx, Entite::Facture, id, "modification")?;
    tx.commit()?;
    Ok(())
}

// Dépenses -----------------------------------------------------------------------------------------

#[derive(Debug, Serialize, Clone)]
pub struct Depense {
    pub id: i64,
    pub date: String,
    pub fournisseur_id: Option<i64>,
    pub fournisseur: Option<String>,
    pub categorie_id: i64,
    pub categorie: String,
    pub groupe: String,
    pub montant_cents: i64,
    pub menage_pcm: i64,
    pub pro_pcm: i64,
    pub deductible_pcm: i64,
    /// Montant × part du ménage.
    pub ma_part_cents: i64,
    /// Montant × ménage × % pro × règle de la catégorie (repas 50 %).
    pub deductible_cents: i64,
    pub note: Option<String>,
    pub origine: String,
    pub recus: i64,
    pub recu_a_confirmer: bool,
}

const SELECT_DEPENSE: &str = "
  SELECT d.id, d.date, d.fournisseur_id, f.nom, d.categorie_id, c.nom, c.groupe, d.montant_cents,
         d.menage_pcm, d.pro_pcm, c.deductible_pcm, d.note, d.origine,
         (SELECT count(*) FROM liens_pieces l WHERE l.depense_id = d.id),
         EXISTS (SELECT 1 FROM liens_pieces l WHERE l.depense_id = d.id AND l.a_confirmer = 1)
    FROM depenses d JOIN categories c ON c.id = d.categorie_id
    LEFT JOIN fournisseurs f ON f.id = d.fournisseur_id
   WHERE d.supprime_le IS NULL";

fn depense_de(r: &Row) -> rusqlite::Result<Depense> {
    let montant: i64 = r.get(7)?;
    let menage: i64 = r.get(8)?;
    let pro: i64 = r.get(9)?;
    let ded: i64 = r.get(10)?;
    Ok(Depense {
        id: r.get(0)?,
        date: r.get(1)?,
        fournisseur_id: r.get(2)?,
        fournisseur: r.get(3)?,
        categorie_id: r.get(4)?,
        categorie: r.get(5)?,
        groupe: r.get(6)?,
        montant_cents: montant,
        menage_pcm: menage,
        pro_pcm: pro,
        deductible_pcm: ded,
        ma_part_cents: appliquer_pcm(montant, &[menage]),
        deductible_cents: appliquer_pcm(montant, &[menage, pro, ded]),
        note: r.get(11)?,
        origine: r.get(12)?,
        recus: r.get(13)?,
        recu_a_confirmer: r.get::<_, i64>(14)? != 0,
    })
}

pub fn depenses(conn: &Connection, annee: Option<i64>, fournisseur_id: Option<i64>) -> Resultat<Vec<Depense>> {
    let mut sql = format!("{SELECT_DEPENSE}{}", filtre_annee("d.date", annee));
    if fournisseur_id.is_some() {
        sql.push_str(" AND d.fournisseur_id = ?1");
    }
    sql.push_str(" ORDER BY d.date DESC, d.id DESC");
    let mut st = conn.prepare(&sql)?;
    let v = match fournisseur_id {
        Some(f) => st.query_map([f], depense_de)?.collect::<Result<_, _>>()?,
        None => st.query_map([], depense_de)?.collect::<Result<_, _>>()?,
    };
    Ok(v)
}

#[derive(Debug, Serialize)]
pub struct DetailDepense {
    pub depense: Depense,
    pub qb_compte: Option<String>,
    pub pieces: Vec<Piece>,
}

pub fn depense(conn: &Connection, dossier: &Path, id: i64) -> Resultat<DetailDepense> {
    let depense = conn
        .query_row(&format!("{SELECT_DEPENSE} AND d.id = ?1"), [id], depense_de)
        .optional()?
        .ok_or_else(|| Erreur::msg("Cette dépense n'existe plus."))?;
    let qb_compte = conn.query_row("SELECT qb_compte FROM depenses WHERE id = ?1", [id], |r| r.get(0))?;
    Ok(DetailDepense { depense, qb_compte, pieces: pieces(conn, dossier, "depense_id", id)? })
}

#[derive(Debug, Serialize)]
pub struct Categorie {
    pub id: i64,
    pub nom: String,
    pub groupe: String,
    pub archivee: bool,
    pub pro_pcm: i64,
    pub menage_pcm: i64,
    pub deductible_pcm: i64,
    pub ligne_t2125: Option<String>,
}

pub fn categories(conn: &Connection) -> Resultat<Vec<Categorie>> {
    let mut st = conn.prepare(
        "SELECT id, nom, groupe, archivee, pro_pcm, menage_pcm, deductible_pcm, ligne_t2125
           FROM categories ORDER BY archivee, ordre, nom",
    )?;
    let v = st
        .query_map([], |r| {
            Ok(Categorie {
                id: r.get(0)?,
                nom: r.get(1)?,
                groupe: r.get(2)?,
                archivee: r.get::<_, i64>(3)? != 0,
                pro_pcm: r.get(4)?,
                menage_pcm: r.get(5)?,
                deductible_pcm: r.get(6)?,
                ligne_t2125: r.get(7)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

// Contacts -----------------------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct Client {
    pub id: i64,
    pub nom: String,
    pub entreprise: Option<String>,
    pub adresse: Option<String>,
    pub courriel: Option<String>,
    pub telephone: Option<String>,
    pub note: Option<String>,
    pub actif: bool,
    /// Documents de vente (factures, reçus de vente, remboursements) non annulés.
    pub documents: i64,
    /// Total facturé, taxes comprises (remboursements déduits).
    pub total_cents: i64,
    pub impaye_cents: i64,
    pub derniere_date: Option<String>,
}

pub fn clients(conn: &Connection) -> Resultat<Vec<Client>> {
    let mut st = conn.prepare(
        "SELECT c.id, c.nom, c.entreprise, c.adresse, c.courriel, c.telephone, c.note, c.actif,
                count(f.id), IFNULL(sum(f.total_cents), 0),
                IFNULL(sum(CASE WHEN f.statut = 'envoyee' THEN f.total_cents END), 0), max(f.date)
           FROM clients c
           LEFT JOIN factures f ON f.client_id = c.id AND f.supprime_le IS NULL
                                AND f.statut NOT IN ('annulee', 'brouillon')
          WHERE c.supprime_le IS NULL
          GROUP BY c.id ORDER BY max(f.date) IS NULL, c.nom COLLATE NOCASE",
    )?;
    let v = st
        .query_map([], |r| {
            Ok(Client {
                id: r.get(0)?,
                nom: r.get(1)?,
                entreprise: r.get(2)?,
                adresse: r.get(3)?,
                courriel: r.get(4)?,
                telephone: r.get(5)?,
                note: r.get(6)?,
                actif: r.get::<_, i64>(7)? != 0,
                documents: r.get(8)?,
                total_cents: r.get(9)?,
                impaye_cents: r.get(10)?,
                derniere_date: r.get(11)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

#[derive(Debug, Serialize)]
pub struct Fournisseur {
    pub id: i64,
    pub nom: String,
    pub categorie: Option<String>,
    pub categorie_id: Option<i64>,
    pub menage_pcm: Option<i64>,
    pub pro_pcm: Option<i64>,
    pub adresse: Option<String>,
    pub courriel: Option<String>,
    pub telephone: Option<String>,
    pub note: Option<String>,
    pub actif: bool,
    pub depenses: i64,
    pub total_cents: i64,
    pub derniere_date: Option<String>,
    /// « auto », « pas_mensuel » ou « termine » (avertissement des dépenses mensuelles manquantes).
    pub mensuel: String,
}

pub fn fournisseurs(conn: &Connection) -> Resultat<Vec<Fournisseur>> {
    let mut st = conn.prepare(
        "SELECT f.id, f.nom, c.nom, f.adresse, f.courriel, f.telephone, f.note, f.actif,
                count(d.id), IFNULL(sum(d.montant_cents), 0), max(d.date),
                f.categorie_id, f.menage_pcm, f.pro_pcm, f.mensuel
           FROM fournisseurs f
           LEFT JOIN categories c ON c.id = f.categorie_id
           LEFT JOIN depenses d ON d.fournisseur_id = f.id AND d.supprime_le IS NULL
          WHERE f.supprime_le IS NULL
          GROUP BY f.id ORDER BY max(d.date) IS NULL, f.nom COLLATE NOCASE",
    )?;
    let v = st
        .query_map([], |r| {
            Ok(Fournisseur {
                id: r.get(0)?,
                nom: r.get(1)?,
                categorie: r.get(2)?,
                adresse: r.get(3)?,
                courriel: r.get(4)?,
                telephone: r.get(5)?,
                note: r.get(6)?,
                actif: r.get::<_, i64>(7)? != 0,
                depenses: r.get(8)?,
                total_cents: r.get(9)?,
                derniere_date: r.get(10)?,
                categorie_id: r.get(11)?,
                menage_pcm: r.get(12)?,
                pro_pcm: r.get(13)?,
                mensuel: r.get(14)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Archive (actif = false) ou réactive un client ou un fournisseur. Son historique reste intact.
pub fn archiver_contact(conn: &Connection, genre: &str, id: i64, actif: bool) -> Resultat<()> {
    let table = match genre {
        "client" => "clients",
        "fournisseur" => "fournisseurs",
        _ => return Err(Erreur::msg(format!("Type de contact inconnu : {genre}"))),
    };
    let n = conn.execute(
        &format!(
            "UPDATE {table} SET actif = ?2, modifie_le = strftime('%Y-%m-%dT%H:%M:%S','now','localtime') WHERE id = ?1"
        ),
        params![id, actif as i64],
    )?;
    if n == 0 {
        return Err(Erreur::msg("Ce contact n'existe plus."));
    }
    Ok(())
}

// Recherche globale --------------------------------------------------------------------------------

#[derive(Debug, Serialize, PartialEq)]
pub struct ResultatRecherche {
    pub genre: String,
    pub id: i64,
    pub titre: String,
    pub detail: String,
    pub date: Option<String>,
    pub montant_cents: Option<i64>,
}

fn libelle_type(t: &str) -> &'static str {
    match t {
        "recu_vente" => "Reçu de vente",
        "remboursement" => "Remboursement",
        _ => "Facture",
    }
}

/// Cherche un client, un fournisseur, une facture ou une dépense par nom, numéro ou montant.
pub fn rechercher(conn: &Connection, texte: &str) -> Resultat<Vec<ResultatRecherche>> {
    let texte = texte.trim();
    if texte.is_empty() {
        return Ok(Vec::new());
    }
    let mut res = Vec::new();
    for c in clients(conn)?.into_iter().filter(|c| {
        correspond(texte, &format!("{} {}", c.nom, c.entreprise.as_deref().unwrap_or("")), &[])
    }).take(5)
    {
        res.push(ResultatRecherche {
            genre: "client".into(),
            id: c.id,
            detail: format!("Client · {} document{}", c.documents, if c.documents > 1 { "s" } else { "" }),
            titre: c.nom,
            date: c.derniere_date,
            montant_cents: None,
        });
    }
    for f in fournisseurs(conn)?.into_iter().filter(|f| correspond(texte, &f.nom, &[])).take(5) {
        res.push(ResultatRecherche {
            genre: "fournisseur".into(),
            id: f.id,
            detail: format!(
                "Fournisseur{}",
                f.categorie.as_deref().map(|c| format!(" · {c}")).unwrap_or_default()
            ),
            titre: f.nom,
            date: f.derniere_date,
            montant_cents: None,
        });
    }
    for f in factures(conn, None, None)?
        .into_iter()
        .filter(|f| {
            let t = format!(
                "{} {} {} {}",
                f.numero.map(|n| n.to_string()).unwrap_or_default(),
                f.client.as_deref().unwrap_or(""),
                libelle_type(&f.r#type),
                f.note_client.as_deref().unwrap_or("")
            );
            correspond(texte, &t, &[f.total_cents, f.sous_total_cents])
        })
        .take(8)
    {
        let titre = match f.numero {
            Some(n) => format!("Facture {n}"),
            None => libelle_type(&f.r#type).to_string(),
        };
        res.push(ResultatRecherche {
            genre: "facture".into(),
            id: f.id,
            titre,
            detail: f.client.unwrap_or_else(|| "Sans client".into()),
            date: Some(f.date),
            montant_cents: Some(f.total_cents),
        });
    }
    for d in depenses(conn, None, None)?
        .into_iter()
        .filter(|d| {
            let t = format!(
                "{} {} {}",
                d.fournisseur.as_deref().unwrap_or(""),
                d.categorie,
                d.note.as_deref().unwrap_or("")
            );
            correspond(texte, &t, &[d.montant_cents, d.ma_part_cents])
        })
        .take(8)
    {
        res.push(ResultatRecherche {
            genre: "depense".into(),
            id: d.id,
            titre: d.fournisseur.clone().unwrap_or_else(|| d.categorie.clone()),
            detail: format!("Dépense · {}", d.categorie),
            date: Some(d.date),
            montant_cents: Some(d.montant_cents),
        });
    }
    Ok(res)
}

// Pièces jointes -----------------------------------------------------------------------------------

/// Chemin complet d'une pièce jointe, vérifié : il doit rester dans le dossier de données.
pub fn chemin_piece(conn: &Connection, dossier: &Path, id: i64) -> Resultat<PathBuf> {
    let rel: String = conn
        .query_row("SELECT chemin FROM pieces_jointes WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Erreur::msg("Ce fichier n'est plus dans la base."))?;
    let chemin = dossier.join(&rel);
    let reel = chemin
        .canonicalize()
        .map_err(|_| Erreur::msg(format!("Fichier introuvable dans le dossier de données : {rel}")))?;
    let base = dossier.canonicalize()?;
    if !reel.starts_with(&base) {
        return Err(Erreur::msg("Ce fichier est en dehors du dossier de données."));
    }
    Ok(reel)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::base_de_test;

    #[test]
    fn calcul_de_la_part_deductible() {
        // Facture d'électricité complète : 200,00 $ × 50 % × 1/8 = 12,50 $.
        assert_eq!(appliquer_pcm(20000, &[50000]), 10000);
        assert_eq!(appliquer_pcm(20000, &[50000, 12500, 100000]), 1250);
        // Arrondi une seule fois, à la fin : 12 345,67 × 50 % × 1/8 = 771,604… → 771,60 $.
        assert_eq!(appliquer_pcm(1234567, &[50000, 12500]), 77160);
        assert_eq!(appliquer_pcm(25877, &[50000]), 12939);
        // Repas 50 % et arrondi « loin de zéro », aussi pour un crédit.
        assert_eq!(appliquer_pcm(1001, &[50000]), 501);
        assert_eq!(appliquer_pcm(-1001, &[50000]), -501);
        assert_eq!(appliquer_pcm(2299, &[]), 2299);
    }

    #[test]
    fn recherche_sans_accents_et_par_montant() {
        assert_eq!(normaliser("Élodie Hydro‑Québec"), "elodie hydro-quebec");
        assert_eq!(lire_montant("98,45"), Some(9845));
        assert_eq!(lire_montant("1 234 $"), Some(123400));
        assert_eq!(lire_montant("12,345"), None);
        assert_eq!(lire_montant("bell"), None);
        assert!(correspond("elodie", "Élodie Exemple", &[]));
        assert!(correspond("exemple 432,08", "Élodie Exemple", &[43208]));
        assert!(!correspond("exemple 432,09", "Élodie Exemple", &[43208]));
        assert!(correspond("100", "1004 Gîte Test", &[9845]));
        assert!(correspond("98.45", "Gîte Test", &[-9845]));
        assert_eq!(joindre_milliers("1 149,75 et 12 345"), "1149,75 et 12345");
        assert_eq!(joindre_milliers("facture 1003 1 2"), "facture 1003 1 2");
        assert!(correspond("1 149,75", "Studio Fictif", &[114975]));
        assert!(correspond("studio 1 149,75", "Studio Fictif", &[114975]));
    }

    fn donnees(conn: &Connection) {
        conn.execute_batch(
            "INSERT INTO clients (id, nom) VALUES (1, 'Élodie Exemple'), (2, 'Studio Fictif');
             INSERT INTO fournisseurs (id, nom, categorie_id) VALUES (1, 'Hydro-Québec', 5), (2, 'Réseau Test', 9);
             INSERT INTO factures (id, numero, date, client_id, statut, sous_total_cents, tps_cents, tvq_cents, total_cents)
               VALUES (1, 1003, '2026-12-01', 1, 'envoyee', 200000, 10000, 19950, 229950),
                      (2, 1002, '2026-10-02', 1, 'payee', 37580, 1879, 3749, 43208),
                      (3, 1001, '2019-03-01', 2, 'payee', 100000, 5000, 9975, 114975);
             INSERT INTO factures (id, type, date, client_id, statut, total_cents)
               VALUES (4, 'remboursement', '2019-04-01', 2, 'payee', -11498);
             INSERT INTO depenses (id, date, fournisseur_id, categorie_id, montant_cents, menage_pcm, pro_pcm)
               VALUES (1, '2026-12-03', 1, 5, 20000, 50000, 12500),
                      (2, '2026-12-02', 2, 9, 9999, 100000, 12500),
                      (3, '2025-06-01', 2, 9, 9999, 100000, 12500);
             INSERT INTO pieces_jointes (id, chemin, nom_origine, empreinte, taille)
               VALUES (1, 'Pièces jointes/2026/hydro.pdf', 'hydro.pdf', 'e1', 10);
             INSERT INTO liens_pieces (piece_id, depense_id, a_confirmer) VALUES (1, 1, 1);
             INSERT INTO liens_pieces (piece_id, facture_id, role) VALUES (1, 1, 'pdf_qb');",
        )
        .unwrap();
    }

    #[test]
    fn listes_par_annee_et_par_contact() {
        let conn = base_de_test();
        donnees(&conn);
        let f = factures(&conn, Some(2026), None).unwrap();
        assert_eq!(f.iter().map(|f| f.numero).collect::<Vec<_>>(), vec![Some(1003), Some(1002)]);
        assert_eq!(f[0].client.as_deref(), Some("Élodie Exemple"));
        assert_eq!(f[0].pdf_id, Some(1));
        assert_eq!(factures(&conn, None, None).unwrap().len(), 4);
        assert_eq!(factures(&conn, None, Some(2)).unwrap().len(), 2);

        let d = depenses(&conn, Some(2026), None).unwrap();
        assert_eq!(d.len(), 2);
        assert_eq!((d[0].ma_part_cents, d[0].deductible_cents), (10000, 1250));
        assert_eq!((d[0].recus, d[0].recu_a_confirmer), (1, true));
        assert_eq!(d[1].recus, 0);
        assert_eq!(depenses(&conn, None, Some(2)).unwrap().len(), 2);

        let c = clients(&conn).unwrap();
        let elodie = c.iter().find(|c| c.id == 1).unwrap();
        assert_eq!((elodie.documents, elodie.total_cents, elodie.impaye_cents), (2, 273158, 229950));
        assert_eq!(elodie.derniere_date.as_deref(), Some("2026-12-01"));
        let studio = c.iter().find(|c| c.id == 2).unwrap();
        assert_eq!(studio.total_cents, 114975 - 11498);
        let reseau = fournisseurs(&conn).unwrap().into_iter().find(|f| f.id == 2).unwrap();
        assert_eq!((reseau.depenses, reseau.total_cents), (2, 19998));
        assert_eq!(reseau.categorie.as_deref(), Some("Autres - Résidence (Internet)"));
    }

    #[test]
    fn marquer_payee_puis_impayee() {
        let mut conn = base_de_test();
        donnees(&conn);
        marquer_payee(&mut conn, 1, true, Some("2026-12-09")).unwrap();
        let (s, d): (String, Option<String>) = conn
            .query_row("SELECT statut, date_paiement FROM factures WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((s.as_str(), d.as_deref()), ("payee", Some("2026-12-09")));
        marquer_payee(&mut conn, 1, false, None).unwrap();
        let s: String = conn.query_row("SELECT statut FROM factures WHERE id=1", [], |r| r.get(0)).unwrap();
        assert_eq!(s, "envoyee");
        assert_eq!(historique::versions(&conn, Entite::Facture, 1).unwrap().len(), 2);
        assert!(marquer_payee(&mut conn, 4, true, None).is_err()); // remboursement
        assert!(marquer_payee(&mut conn, 1, true, Some("9 déc.")).is_err());
    }

    #[test]
    fn recherche_globale() {
        let conn = base_de_test();
        donnees(&conn);
        let genres = |t: &str| rechercher(&conn, t).unwrap().into_iter().map(|r| (r.genre, r.id)).collect::<Vec<_>>();
        assert_eq!(genres("elodie"), vec![("client".into(), 1), ("facture".into(), 1), ("facture".into(), 2)]);
        assert_eq!(genres("1003"), vec![("facture".into(), 1)]);
        assert_eq!(genres("432,08"), vec![("facture".into(), 2)]);
        assert_eq!(genres("hydro"), vec![("fournisseur".into(), 1), ("depense".into(), 1)]);
        assert_eq!(genres("114,98"), vec![("facture".into(), 4)]);
        assert!(genres("   ").is_empty());
    }

    #[test]
    fn archiver_un_contact() {
        let conn = base_de_test();
        donnees(&conn);
        archiver_contact(&conn, "fournisseur", 2, false).unwrap();
        assert!(!fournisseurs(&conn).unwrap().iter().find(|f| f.id == 2).unwrap().actif);
        archiver_contact(&conn, "client", 1, true).unwrap();
        assert!(archiver_contact(&conn, "client", 99, false).is_err());
        assert!(archiver_contact(&conn, "autre", 1, false).is_err());
    }

    #[test]
    fn piece_jointe_dans_le_dossier_seulement() {
        let conn = base_de_test();
        donnees(&conn);
        let dossier = tempfile::tempdir().unwrap();
        assert!(chemin_piece(&conn, dossier.path(), 1).is_err()); // pas encore là
        let det = depense(&conn, dossier.path(), 1).unwrap();
        assert_eq!(det.pieces.len(), 1);
        assert!(!det.pieces[0].present);
        std::fs::create_dir_all(dossier.path().join("Pièces jointes/2026")).unwrap();
        std::fs::write(dossier.path().join("Pièces jointes/2026/hydro.pdf"), b"%PDF").unwrap();
        assert!(chemin_piece(&conn, dossier.path(), 1).unwrap().ends_with("hydro.pdf"));
        conn.execute("UPDATE pieces_jointes SET chemin = '../ailleurs.pdf' WHERE id = 1", []).unwrap();
        std::fs::write(dossier.path().parent().unwrap().join("ailleurs.pdf"), b"x").ok();
        assert!(chemin_piece(&conn, dossier.path(), 1).is_err());
    }
}
