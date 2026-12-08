//! Erreur commune : affichée telle quelle à l'utilisateur, donc rédigée en français.

#[derive(Debug, thiserror::Error)]
pub enum Erreur {
    #[error("Base de données : {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("Fichier : {0}")]
    Io(#[from] std::io::Error),
    #[error("Données : {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Message(String),
}

impl Erreur {
    pub fn msg(s: impl Into<String>) -> Self {
        Erreur::Message(s.into())
    }
}

impl serde::Serialize for Erreur {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Resultat<T> = Result<T, Erreur>;
