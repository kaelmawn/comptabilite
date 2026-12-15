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

// Consultation (lot 2) ---------------------------------------------------------------------------

export type TypeFacture = "facture" | "recu_vente" | "remboursement";
export type StatutFacture = "brouillon" | "envoyee" | "payee" | "annulee";
export type Facture = {
  id: number;
  type: TypeFacture;
  numero: number | null;
  date: string;
  echeance: string | null;
  client_id: number | null;
  client: string | null;
  statut: StatutFacture;
  date_paiement: string | null;
  sous_total_cents: number;
  tps_cents: number;
  tvq_cents: number;
  total_cents: number;
  taxes_incluses: boolean;
  note_client: string | null;
  origine: "app" | "qb";
  pdf_id: number | null;
};
export type Piece = { id: number; nom: string; role: string; taille: number; a_confirmer: boolean; present: boolean };
export type LigneFacture = {
  activite: string | null;
  description: string | null;
  quantite_milli: number;
  prix_unitaire_cents: number;
  montant_cents: number;
};
export type DetailFacture = { facture: Facture; conditions: string | null; lignes: LigneFacture[]; pieces: Piece[] };
export type Groupe = "entreprise" | "residence" | "immobilisation" | "non_deductible";
export type Depense = {
  id: number;
  date: string;
  fournisseur_id: number | null;
  fournisseur: string | null;
  categorie_id: number;
  categorie: string;
  groupe: Groupe;
  montant_cents: number;
  menage_pcm: number;
  pro_pcm: number;
  deductible_pcm: number;
  ma_part_cents: number;
  deductible_cents: number;
  note: string | null;
  origine: "app" | "qb";
  recus: number;
  recu_a_confirmer: boolean;
};
export type DetailDepense = { depense: Depense; qb_compte: string | null; pieces: Piece[] };
export type Categorie = {
  id: number;
  nom: string;
  groupe: Groupe;
  archivee: boolean;
  pro_pcm: number;
  menage_pcm: number;
  deductible_pcm: number;
  ligne_t2125: string | null;
};
export type Client = {
  id: number;
  nom: string;
  entreprise: string | null;
  adresse: string | null;
  courriel: string | null;
  telephone: string | null;
  note: string | null;
  actif: boolean;
  documents: number;
  total_cents: number;
  impaye_cents: number;
  derniere_date: string | null;
};
export type Fournisseur = {
  id: number;
  nom: string;
  categorie: string | null;
  categorie_id: number | null;
  menage_pcm: number | null;
  pro_pcm: number | null;
  adresse: string | null;
  courriel: string | null;
  telephone: string | null;
  note: string | null;
  actif: boolean;
  depenses: number;
  total_cents: number;
  derniere_date: string | null;
  mensuel: "auto" | "pas_mensuel" | "termine";
};
export type GenreResultat = "client" | "fournisseur" | "facture" | "depense";
export type ResultatRecherche = {
  genre: GenreResultat;
  id: number;
  titre: string;
  detail: string;
  date: string | null;
  montant_cents: number | null;
};

// Saisie et reçus (lot 3) ------------------------------------------------------------------------

export type SaisieDepense = {
  id: number | null;
  date: string;
  fournisseur_id: number | null;
  fournisseur_nom: string | null;
  categorie_id: number;
  montant_cents: number;
  menage_pcm: number;
  pro_pcm: number;
  note: string | null;
};
export type RecuAValider = {
  id: number;
  nom: string;
  taille: number;
  ajoute_le: string;
  texte: string | null;
  source: string | null;
  proposition: string | null;
  depense_existante: number | null;
};
export type ResultatDepot = { ajoutes: RecuAValider[]; refuses: string[] };
export type TexteFournisseur = { fournisseur_id: number; texte: string };
export type PieceSansTexte = { id: number; nom: string };

// Rapports (lot 4) -------------------------------------------------------------------------------

export type Organisme = "TVQ" | "TPS" | "RQ" | "ARC";
export type Acompte = {
  id: number;
  annee: number;
  organisme: Organisme;
  periode: string | null;
  echeance_officielle: string | null;
  date_prevue: string | null;
  montant_suggere_cents: number | null;
  montant_cents: number | null;
  date_paiement: string | null;
  paye: boolean;
  note: string | null;
};
export type Immobilisation = {
  id: number;
  description: string;
  date_achat: string;
  cout_cents: number;
  categorie_dpa: string | null;
  pro_pcm: number;
  depense_id: number | null;
  note: string | null;
  dpa: { annee: number; dpa_cents: number }[];
};
export type ElementDossier = { depense_id: number | null; facture_id: number | null; piece_id: number; chemin: string };
export type FichierGenere = { nom: string; octets: number[] };
export type ResumeDossier = { fichier: string; recus: number; factures: number; manquants: string[] };

// Tableau de bord et acomptes (lot 5) ---------------------------------------------------------------

export type SaisieAcompte = {
  id: number | null;
  annee: number;
  organisme: Organisme;
  periode: string | null;
  echeance_officielle: string | null;
  date_prevue: string | null;
  montant_suggere_cents: number | null;
  montant_cents: number | null;
  note: string | null;
};
/** État d'un acompte avant « Marquer payé », renvoyé pour pouvoir annuler exactement. */
export type AvantPaiement = { id: number; cree: boolean; montant_cents: number | null; montant_suggere_cents: number | null };
export type CodePaiement = { annee: number; organisme: Organisme; code: string };

const octets = (b: ArrayBuffer | number[]) => (b instanceof ArrayBuffer ? new Uint8Array(b) : Uint8Array.from(b));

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
  factures: (annee: number | null, clientId: number | null = null) =>
    invoke<Facture[]>("factures_lister", { annee, clientId }),
  facture: (id: number) => invoke<DetailFacture>("facture_detail", { id }),
  marquerPayee: (id: number, payee: boolean, date: string | null = null) =>
    invoke<void>("facture_marquer_payee", { id, payee, date }),
  depenses: (annee: number | null, fournisseurId: number | null = null) =>
    invoke<Depense[]>("depenses_lister", { annee, fournisseurId }),
  depense: (id: number) => invoke<DetailDepense>("depense_detail", { id }),
  categories: () => invoke<Categorie[]>("categories_lister"),
  clients: () => invoke<Client[]>("clients_lister"),
  fournisseurs: () => invoke<Fournisseur[]>("fournisseurs_lister"),
  archiverContact: (genre: "client" | "fournisseur", id: number, actif: boolean) =>
    invoke<void>("contact_archiver", { genre, id, actif }),
  rechercher: (texte: string) => invoke<ResultatRecherche[]>("rechercher", { texte }),
  ouvrirPiece: (id: number) => invoke<void>("piece_ouvrir", { id }),
  montrerPiece: (id: number) => invoke<void>("piece_montrer", { id }),
  // Lot 3
  enregistrerDepense: (saisie: SaisieDepense, versionner: boolean) =>
    invoke<number>("depense_enregistrer", { saisie, versionner }),
  ecrireEnCours: (id: number, donnees: string | null) => invoke<void>("depense_en_cours", { id, donnees }),
  lireEnCours: (id: number) => invoke<string | null>("depense_lire_en_cours", { id }),
  joindrePiece: (depenseId: number, chemin: string) => invoke<number>("piece_joindre", { depenseId, chemin }),
  detacherPiece: (depenseId: number, pieceId: number) => invoke<void>("piece_detacher", { depenseId, pieceId }),
  contenuPiece: async (id: number) => octets(await invoke<ArrayBuffer>("piece_contenu", { id })),
  textesFournisseurs: () => invoke<TexteFournisseur[]>("textes_fournisseurs"),
  piecesSansTexte: (limite: number) => invoke<PieceSansTexte[]>("pieces_sans_texte", { limite }),
  enregistrerTextePiece: (pieceId: number, texte: string, source: string) =>
    invoke<void>("texte_piece_enregistrer", { pieceId, texte, source }),
  deposerRecus: (chemins: string[]) => invoke<ResultatDepot>("recus_deposer", { chemins }),
  recus: () => invoke<RecuAValider[]>("recus_lister"),
  contenuRecu: async (id: number) => octets(await invoke<ArrayBuffer>("recu_contenu", { id })),
  memoriserRecu: (id: number, texte: string, source: string, proposition: string) =>
    invoke<void>("recu_memoriser", { id, texte, source, proposition }),
  validerRecu: (id: number, saisie: SaisieDepense) => invoke<number>("recu_valider", { id, saisie }),
  retirerRecu: (id: number) => invoke<void>("recu_retirer", { id }),
  nombreRecus: () => invoke<number>("recus_nombre"),
  // Lot 4
  acomptes: (annee: number | null) => invoke<Acompte[]>("acomptes_lister", { annee }),
  immobilisations: () => invoke<Immobilisation[]>("immobilisations_lister"),
  enregistrerDpa: (immobilisationId: number, annee: number, dpaCents: number | null) =>
    invoke<void>("dpa_enregistrer", { immobilisationId, annee, dpaCents }),
  verificationsIgnorees: () => invoke<string[]>("verifications_ignorees"),
  ignorerVerification: (cle: string, ignorer: boolean) => invoke<void>("verification_ignorer", { cle, ignorer }),
  reglerArchivage: (annees: number) => invoke<void>("archivage_regler", { annees }),
  planDossier: (annee: number) => invoke<ElementDossier[]>("dossier_plan", { annee }),
  creerDossier: (annee: number, destination: string, fichiers: { nom: string; octets: Uint8Array }[]) =>
    invoke<ResumeDossier>("dossier_creer", {
      annee, destination, fichiers: fichiers.map((f) => ({ nom: f.nom, octets: Array.from(f.octets) })),
    }),
  ecrireExport: (chemin: string, contenu: Uint8Array) => invoke<void>("export_ecrire", { chemin, octets: Array.from(contenu) }),
  // Lot 5
  enregistrerAcompte: (saisie: SaisieAcompte) => invoke<number>("acompte_enregistrer", { saisie }),
  payerAcompte: (saisie: SaisieAcompte, montantCents: number, date: string) =>
    invoke<AvantPaiement>("acompte_payer", { saisie, montantCents, date }),
  annulerPaiement: (avant: AvantPaiement) => invoke<void>("acompte_annuler_paiement", { avant }),
  remettreAPayer: (id: number) => invoke<void>("acompte_remettre_a_payer", { id }),
  supprimerAcompte: (id: number) => invoke<void>("acompte_supprimer", { id }),
  codes: () => invoke<CodePaiement[]>("codes_lister"),
  enregistrerCode: (annee: number, organisme: Organisme, code: string | null) =>
    invoke<void>("code_enregistrer", { annee, organisme, code }),
  finAnnee: (annee: number) => invoke<string[]>("fin_annee_lire", { annee }),
  cocherFinAnnee: (annee: number, element: string, coche: boolean) => invoke<void>("fin_annee_cocher", { annee, element, coche }),
  reglerMensuel: (id: number, mensuel: "auto" | "pas_mensuel" | "termine") => invoke<void>("fournisseur_mensuel", { id, mensuel }),
};
