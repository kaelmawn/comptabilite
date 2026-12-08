// Appels au cœur Rust (commandes Tauri). Les erreurs arrivent en français, prêtes à afficher.
import { invoke } from "@tauri-apps/api/core";

export type EtatApp = {
  dossier: string | null;
  dossier_propose: string;
  erreur: string | null;
  annee_courante: number;
};

export type AnneeFiscale = {
  annee: number;
  tps_pcm: number;
  tvq_pcm: number;
  rapide_tps_pcm: number;
  rapide_tvq_pcm: number;
  credit_pcm: number;
  plafond_tps_cents: number;
  plafond_tvq_cents: number;
  bureau_pcm: number;
  menage_pcm: number;
  taux_global_pcm: number;
  taux_confirmes: boolean;
  verrouillee: boolean;
};

export type EtatSauvegarde = {
  derniere_reussie: string | null;
  derniere_erreur: string | null;
  avertissement: string | null;
  jours_depuis: number | null;
};
export type InfoMaj = { actuelle: string; active: boolean; disponible: string | null; notes: string | null };
export type Copie = { fichier: string; quand: string; taille: number };
export type ResumeSauvegarde = {
  fichier: string;
  taille: number;
  pieces_copiees: number;
  pieces_manquantes: number;
  copies_supprimees: number;
};
export type ElementCorbeille = {
  entite: "facture" | "depense";
  id: number;
  date: string;
  libelle: string;
  montant_cents: number;
  supprime_le: string;
};
export type Version = { id: number; motif: string; cree_le: string; changements: string[] };
export type Apercu = {
  factures: number;
  depenses: number;
  pieces: number;
  clients: number;
  fournisseurs: number;
  premiere_date: string | null;
  derniere_facture: number | null;
};

/** Message lisible à partir d'une erreur de commande. */
export function messageErreur(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.";
}

export const api = {
  etatApp: () => invoke<EtatApp>("etat_app"),
  choisirDossierDonnees: (chemin: string) => invoke<void>("choisir_dossier_donnees", { chemin }),
  parametres: () => invoke<Record<string, string>>("parametres_lire"),
  ecrireParametre: (cle: string, valeur: string) => invoke<void>("parametre_ecrire", { cle, valeur }),
  annees: () => invoke<AnneeFiscale[]>("annees_lister"),
  modifierAnnee: (annee: AnneeFiscale) => invoke<void>("annee_modifier", { annee }),
  creerAnnee: (annee: number) => invoke<AnneeFiscale>("annee_creer", { annee }),
  sauvegarder: () => invoke<ResumeSauvegarde>("sauvegarde_maintenant"),
  etatSauvegarde: () => invoke<EtatSauvegarde>("sauvegarde_etat"),
  verifierMaj: () => invoke<InfoMaj>("maj_verifier"),
  installerMaj: () => invoke<void>("maj_installer"),
  copies: () => invoke<Copie[]>("sauvegarde_copies"),
  restaurerCopie: (fichier: string) => invoke<string>("sauvegarde_restaurer", { fichier }),
  versions: (entite: "facture" | "depense", id: number) => invoke<Version[]>("versions_lister", { entite, id }),
  restaurerVersion: (versionId: number) => invoke<void>("version_restaurer", { versionId }),
  corbeille: () => invoke<ElementCorbeille[]>("corbeille_lister"),
  supprimer: (entite: "facture" | "depense", id: number) => invoke<void>("corbeille_supprimer", { entite, id }),
  restaurer: (entite: "facture" | "depense", id: number) => invoke<void>("corbeille_restaurer", { entite, id }),
  apercu: () => invoke<Apercu>("apercu"),
};
