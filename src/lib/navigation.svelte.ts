// État de navigation partagé : écran affiché, année choisie (commune à tous les écrans) et élément à
// ouvrir (depuis la recherche Ctrl+K ou la fiche d'un contact).

export type Ecran = "accueil" | "factures" | "depenses" | "recus" | "rapports" | "contacts" | "parametres";
export type Cible = { genre: "facture" | "depense" | "client" | "fournisseur"; id: number };
/** Action demandée par un autre écran (le tableau de bord surtout), prise une seule fois par l'écran visé. */
export type Action =
  | { genre: "nouvelle-depense" }
  | { genre: "dupliquer-depense"; id: number }
  | { genre: "frais-annuels"; categorieId: number; annee: number }
  | { genre: "rapport"; onglet: "etat" | "taxes" | "acomptes" | "immobilisations" | "verification"; annee?: number }
  | { genre: "parametres"; section: string };

export const nav = $state<{ ecran: Ecran; annee: number | null; cible: Cible | null; action: Action | null; recherche: boolean }>({
  ecran: "accueil",
  annee: new Date().getFullYear(), // null = toutes les années
  cible: null,
  action: null,
  recherche: false,
});

const ECRAN_ACTION: Record<Action["genre"], Ecran> = {
  "nouvelle-depense": "depenses",
  "dupliquer-depense": "depenses",
  "frais-annuels": "depenses",
  rapport: "rapports",
  parametres: "parametres",
};

/** Va à l'écran qui fait l'action. Une année précisée devient l'année affichée. */
export function demander(action: Action) {
  if (action.genre === "rapport" && action.annee) nav.annee = action.annee;
  if (action.genre === "frais-annuels") nav.annee = action.annee;
  nav.action = action;
  nav.ecran = ECRAN_ACTION[action.genre];
}

/** Prend l'action destinée à cet écran (une seule fois). */
export function prendreAction<G extends Action["genre"]>(genres: G[]): Extract<Action, { genre: G }> | null {
  const a = nav.action;
  if (a && (genres as string[]).includes(a.genre)) {
    nav.action = null;
    return a as Extract<Action, { genre: G }>;
  }
  return null;
}

const ECRAN_DE: Record<Cible["genre"], Ecran> = {
  facture: "factures",
  depense: "depenses",
  client: "contacts",
  fournisseur: "contacts",
};

/** Ouvre un élément dans son écran. Si sa date tombe hors de l'année affichée, l'année suit. */
export function ouvrir(cible: Cible, date?: string | null) {
  if (date && nav.annee !== null && Number(date.slice(0, 4)) !== nav.annee) nav.annee = Number(date.slice(0, 4));
  nav.cible = cible;
  nav.ecran = ECRAN_DE[cible.genre];
}

/** Prend la cible destinée à cet écran (une seule fois). */
export function prendreCible(genres: Cible["genre"][]): Cible | null {
  const c = nav.cible;
  if (c && genres.includes(c.genre)) {
    nav.cible = null;
    return c;
  }
  return null;
}
