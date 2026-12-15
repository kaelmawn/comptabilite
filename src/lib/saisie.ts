// Règles de la saisie d'une dépense (sans interface, testées) : valeurs proposées par le fournisseur et
// la catégorie, calcul en direct de la part déductible (même arrondi que le cœur), duplication.
import type { AnneeFiscale, Categorie, Fournisseur, SaisieDepense } from "./api";
import { normaliser } from "./format";

/** Montant (cents) × proportions (pcm), arrondi une seule fois au cent, moitié loin de zéro (comme le cœur). */
export function appliquerPcm(cents: number, proportions: number[]): number {
  let num = BigInt(Math.round(cents));
  let den = 1n;
  for (const p of proportions) {
    num *= BigInt(Math.round(p));
    den *= 100000n;
  }
  const signe = num < 0n ? -1n : 1n;
  const abs = num * signe;
  const q = abs / den;
  const r = abs % den;
  return Number((2n * r >= den ? q + 1n : q) * signe);
}

export type Calcul = { maPart: number; deductible: number };
export function calcul(montant: number, menage: number, pro: number, regle: number): Calcul {
  return { maPart: appliquerPcm(montant, [menage]), deductible: appliquerPcm(montant, [menage, pro, regle]) };
}

/** % pro proposé : celui du fournisseur, sinon (résidence) la proportion du bureau de l'année, sinon celui de la catégorie. */
export function proposition(
  categorie: Categorie,
  fournisseur: Pick<Fournisseur, "menage_pcm" | "pro_pcm" | "categorie_id"> | null,
  annee: AnneeFiscale | undefined,
): { menage_pcm: number; pro_pcm: number } {
  const memeCategorie = fournisseur?.categorie_id === categorie.id;
  const proCategorie = categorie.groupe === "residence" ? (annee?.bureau_pcm ?? categorie.pro_pcm) : categorie.pro_pcm;
  return {
    menage_pcm: (memeCategorie ? fournisseur?.menage_pcm : null) ?? categorie.menage_pcm,
    pro_pcm: (memeCategorie ? fournisseur?.pro_pcm : null) ?? proCategorie,
  };
}

/** Fournisseur existant dont le nom correspond (sans accents ni majuscules), sinon null. */
export function fournisseurNomme<T extends { nom: string }>(liste: T[], nom: string): T | null {
  const n = normaliser(nom.trim()).replace(/\s+/g, " ");
  if (!n) return null;
  return liste.find((f) => normaliser(f.nom).replace(/\s+/g, " ") === n) ?? null;
}

/** Même jour le mois suivant (31 janv. → 28 ou 29 févr.). */
export function moisSuivant(iso: string): string {
  const [a, m, j] = iso.split("-").map(Number);
  const an = m === 12 ? a + 1 : a;
  const mo = m === 12 ? 1 : m + 1;
  const dernier = new Date(Date.UTC(an, mo, 0)).getUTCDate();
  return `${an}-${String(mo).padStart(2, "0")}-${String(Math.min(j, dernier)).padStart(2, "0")}`;
}

/** Copie d'une dépense pour une nouvelle saisie (pas de reçu), datée du mois suivant. */
export function dupliquer(d: Omit<SaisieDepense, "fournisseur_nom"> & { fournisseur: string | null }): SaisieDepense {
  return {
    id: null,
    date: moisSuivant(d.date),
    fournisseur_id: d.fournisseur_id,
    fournisseur_nom: d.fournisseur,
    categorie_id: d.categorie_id,
    montant_cents: d.montant_cents,
    menage_pcm: d.menage_pcm,
    pro_pcm: d.pro_pcm,
    note: d.note,
  };
}

/** Catégories saisies une fois par année au montant complet (relevé hypothécaire, compte de taxes). */
export const FRAIS_ANNUELS = ["Intérêts hypothécaires", "Impôts fonciers"];
