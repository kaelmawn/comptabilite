// État de navigation partagé : écran affiché, année choisie (commune à tous les écrans) et élément à
// ouvrir (depuis la recherche Ctrl+K ou la fiche d'un contact).

export type Ecran = "accueil" | "factures" | "depenses" | "recus" | "rapports" | "contacts" | "parametres";
export type Cible = { genre: "facture" | "depense" | "client" | "fournisseur"; id: number };

export const nav = $state<{ ecran: Ecran; annee: number | null; cible: Cible | null; recherche: boolean }>({
  ecran: "accueil",
  annee: new Date().getFullYear(), // null = toutes les années
  cible: null,
  recherche: false,
});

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
