// « Reçus à valider » : file des reçus déposés, lecture une à une en arrière-plan, proposition de dépense.
// Rien n'est une dépense avant la validation.
import { api, messageErreur, type Categorie, type Depense, type Fournisseur, type RecuAValider } from "./api";
import { aujourdhuiIso } from "./format";
import { datePlausible, dejaInscrite, lireMontant, Reconnaisseur, texteDe, type Boite } from "./lecture/analyse";
import { afficher } from "./messages.svelte";
import { nav } from "./navigation.svelte";

/** Ce que l'app a lu sur le reçu (gardé en base pour ne pas relire). */
export type Proposition = {
  v: 1;
  fournisseur_id: number | null;
  fournisseur_nom: string;
  fournisseur_sur: boolean;
  date: string | null;
  montant_cents: number | null;
  montant_calcule: number | null;
  montant_sur: boolean;
  raison: string | null;
  boite: Boite | null;
};
export type Etat = "lecture" | "pret" | "montant" | "fournisseur" | "deja" | "erreur";
export type Recu = RecuAValider & {
  lu: Proposition | null;
  erreur: string | null;
  /** Valeurs modifiées à la main avant validation. */
  choix: { fournisseur_id: number | null; fournisseur_nom: string; categorie_id: number | null; date: string; montant: string };
  coche: boolean;
};

export const file = $state<{ recus: Recu[]; charge: boolean; enLecture: number | null; apprentissage: string | null }>({
  recus: [],
  charge: false,
  enLecture: null,
  apprentissage: null,
});

let reconnaisseur: Promise<Reconnaisseur> | null = null;
let fournisseurs: Fournisseur[] = [];
let depenses: Depense[] = [];
export let categories: Categorie[] = [];

/** Réinitialise ce qui dépend des données (après une validation : nouveaux fournisseurs et dépenses). */
export function oublierIndex() {
  reconnaisseur = null;
}

async function index(): Promise<Reconnaisseur> {
  reconnaisseur ??= (async () => {
    const [f, t, p, d, c] = await Promise.all([
      api.fournisseurs(), api.textesFournisseurs(), api.parametres(), api.depenses(null), api.categories(),
    ]);
    fournisseurs = f;
    depenses = d;
    categories = c;
    const r = new Reconnaisseur(f, [p["entreprise.tps"] ?? "", p["entreprise.tvq"] ?? ""].filter(Boolean));
    for (const x of t) r.apprendre(x.fournisseur_id, x.texte);
    return r;
  })();
  reconnaisseur.catch(() => (reconnaisseur = null));
  return reconnaisseur;
}

export const fournisseurDe = (id: number | null) => fournisseurs.find((f) => f.id === id) ?? null;
export const listeFournisseurs = () => fournisseurs;

function choixDe(r: RecuAValider, lu: Proposition | null, ancien?: Recu["choix"]): Recu["choix"] {
  if (ancien && (ancien.date || ancien.montant || ancien.fournisseur_nom)) return ancien;
  return {
    fournisseur_id: lu?.fournisseur_sur ? lu.fournisseur_id : null,
    fournisseur_nom: lu?.fournisseur_nom ?? "",
    categorie_id: fournisseurDe(lu?.fournisseur_sur ? lu.fournisseur_id : null)?.categorie_id ?? null,
    date: lu?.date ?? "",
    montant: lu?.montant_cents != null ? (lu.montant_cents / 100).toFixed(2).replace(".", ",") : "",
  };
}

function proposition(r: RecuAValider): Proposition | null {
  try {
    const p = r.proposition ? JSON.parse(r.proposition) : null;
    return p?.v === 1 ? p : null;
  } catch {
    return null;
  }
}

export function etat(r: Recu): Etat {
  if (r.erreur) return "erreur";
  if (!r.lu) return "lecture";
  const montant = lireCents(r.choix.montant);
  if (r.depense_existante !== null || dejaInscrite(depenses, r.choix.fournisseur_id, montant, r.choix.date)) return "deja";
  // Un fournisseur nouveau (ou incertain) devient « connu » dès que sa catégorie est choisie.
  if (r.choix.categorie_id === null || (r.choix.fournisseur_id === null && !r.choix.fournisseur_nom.trim())) return "fournisseur";
  if (!r.choix.date || montant === null) return "montant";
  const modifie = montant !== r.lu.montant_cents || r.choix.date !== r.lu.date;
  if (!r.lu.montant_sur && !modifie) return "montant";
  return "pret";
}

export function dejaInscriteId(r: Recu): number | null {
  return r.depense_existante ?? dejaInscrite(depenses, r.choix.fournisseur_id, lireCents(r.choix.montant), r.choix.date)?.id ?? null;
}

export function lireCents(s: string): number | null {
  const net = s.replace(/[\s  $]/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(net)) return null;
  const c = Math.round(Number(net) * 100);
  return c === 0 ? null : c;
}

/** Recharge la file depuis la base et lance la lecture de ce qui n'a pas encore été lu. */
export async function charger() {
  try {
    await index();
    const liste = await api.recus();
    const anciens = new Map(file.recus.map((r) => [r.id, r]));
    file.recus = liste.map((r) => {
      const a = anciens.get(r.id);
      const lu = proposition(r);
      const recu: Recu = { ...r, lu, erreur: a?.erreur ?? null, choix: choixDe(r, lu, a?.choix), coche: a?.coche ?? false };
      if (!a) recu.coche = etat(recu) === "pret";
      return recu;
    });
    file.charge = true;
    lireLaFile();
  } catch (e) {
    afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
  }
}

let lectureEnCours = false;
async function lireLaFile() {
  if (lectureEnCours) return;
  lectureEnCours = true;
  try {
    const { lire } = await import("./lecture/extraction");
    for (;;) {
      const r = file.recus.find((x) => !x.lu && !x.erreur);
      if (!r) break;
      file.enLecture = r.id;
      try {
        const octets = await api.contenuRecu(r.id);
        const lu = await lire(octets, r.nom);
        const texte = texteDe(lu);
        const rec = (await index()).reconnaitre(`${texte}\n${r.nom}`);
        const m = lireMontant(lu);
        const p: Proposition = {
          v: 1,
          fournisseur_id: rec.id,
          fournisseur_nom: rec.nom,
          fournisseur_sur: rec.sur,
          date: datePlausible(`${r.nom}\n${texte}`, aujourdhuiIso()),
          montant_cents: m.total,
          montant_calcule: m.calcule,
          montant_sur: m.sur,
          raison: lu.source === "vide" ? "Aucun texte lisible sur ce fichier : remplis les champs à la main." : m.raison,
          boite: m.ligne !== null ? (lu.lignes[m.ligne].boite ?? null) : null,
        };
        await api.memoriserRecu(r.id, texte, lu.source, JSON.stringify(p));
        const x = file.recus.find((y) => y.id === r.id);
        if (x) {
          x.lu = p;
          x.texte = texte;
          x.choix = choixDe(x, p);
          x.coche = etat(x) === "pret";
        }
      } catch (e) {
        const x = file.recus.find((y) => y.id === r.id);
        if (x) x.erreur = `Lecture impossible : ${messageErreur(e)}`;
      }
    }
  } finally {
    file.enLecture = null;
    lectureEnCours = false;
  }
}

/** Relire un reçu (après une erreur, ou pour repartir de la lecture de l'app). */
export async function relire(id: number) {
  const r = file.recus.find((x) => x.id === id);
  if (!r) return;
  r.erreur = null;
  r.lu = null;
  r.choix = { fournisseur_id: null, fournisseur_nom: "", categorie_id: null, date: "", montant: "" };
  lireLaFile();
}

/** Dépose des fichiers dans « Reçus à valider » (glisser-déposer n'importe où, ou « Choisir des fichiers »). */
export async function deposer(chemins: string[], { ouvrir = false } = {}) {
  if (!chemins.length) return;
  try {
    const res = await api.deposerRecus(chemins);
    for (const r of res.refuses) afficher(r, { ton: "erreur", duree: 7000 });
    if (res.ajoutes.length) {
      const n = res.ajoutes.length;
      const texte = `${n} reçu${n > 1 ? "s" : ""} dans « Reçus à valider »`;
      if (ouvrir || nav.ecran === "recus") nav.ecran = "recus";
      else afficher(texte, { action: { libelle: "Ouvrir", faire: () => (nav.ecran = "recus") } });
    }
    await charger();
  } catch (e) {
    afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
  }
}

/** Apprend des reçus déjà classés qui n'ont pas encore de texte en base (PDF seulement : rapide, sans OCR). */
export async function apprendreDesPieces() {
  if (file.apprentissage !== null) return;
  try {
    const { textePdfSeul } = await import("./lecture/extraction");
    let total = 0;
    for (;;) {
      const lot = await api.piecesSansTexte(25);
      if (!lot.length) break;
      for (const p of lot) {
        total++;
        file.apprentissage = `Apprentissage des fournisseurs sur tes reçus classés… (${total})`;
        let texte = "";
        let source = "vide";
        if (/\.pdf$/i.test(p.nom)) {
          try {
            texte = await textePdfSeul(await api.contenuPiece(p.id));
            if (texte.replace(/\s/g, "").length >= 40) source = "pdf";
          } catch {
            /* fichier introuvable ou illisible : noté « vide » pour ne pas le relire */
          }
        }
        await api.enregistrerTextePiece(p.id, source === "pdf" ? texte : "", source);
      }
    }
    if (total) {
      oublierIndex();
      // Relire les reçus de la file qui n'avaient pas trouvé leur fournisseur.
      for (const r of file.recus) if (r.lu && !r.lu.fournisseur_sur && r.choix.fournisseur_id === null) relire(r.id);
    }
  } catch {
    /* l'apprentissage reprendra à la prochaine ouverture */
  } finally {
    file.apprentissage = null;
  }
}

/** Nombre de reçus en attente (pastille de la barre latérale). */
export const nombre = () => file.recus.length;
