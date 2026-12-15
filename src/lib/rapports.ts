// Calculs des rapports (sans interface, testés au cent) : état des résultats dans l'ordre de Wealthsimple,
// TPS/TVQ selon la méthode rapide, bureau à domicile, acomptes, revenus par année, « Vérifier l'année ».
// Toutes les règles se calculent par année civile, à la date de la facture ou de la dépense.
import type { Acompte, AnneeFiscale, Categorie, Depense, Facture, Fournisseur, Immobilisation, Organisme } from "./api";
import { argent, date as dateLongue, joursDepuis } from "./format";
import { appliquerPcm } from "./saisie";

const dansAnnee = (iso: string, annee: number) => iso.startsWith(`${annee}-`);
const somme = <T>(l: T[], f: (x: T) => number) => l.reduce((s, x) => s + f(x), 0);

// Revenus ------------------------------------------------------------------------------------------

/** Factures qui comptent : ni brouillon, ni annulée, ni à la corbeille (reçus de vente et remboursements compris). */
export const compte = (f: Facture) => f.statut !== "brouillon" && f.statut !== "annulee";

export type Ventes = { ventes: number; tps: number; tvq: number };
export function ventes(factures: Facture[], annee: number, jusquau?: string): Ventes {
  const l = factures.filter((f) => compte(f) && dansAnnee(f.date, annee) && (!jusquau || f.date <= jusquau));
  return { ventes: somme(l, (f) => f.sous_total_cents), tps: somme(l, (f) => f.tps_cents), tvq: somme(l, (f) => f.tvq_cents) };
}

// Méthode rapide -----------------------------------------------------------------------------------

export type CalculTaxe = {
  percue: number; // taxe facturée aux clients
  base: number; // ventes + cette taxe
  brut: number; // base × taux de la méthode rapide
  credit: number; // 1 % sur la base jusqu'au plafond
  net: number; // à remettre pour l'année
  gain: number; // perçue − nette : revenu imposable
};
export type MethodeRapide = { tps: CalculTaxe; tvq: CalculTaxe; gain: number };

function taxe(ventesHt: number, percue: number, taux: number, creditPcm: number, plafond: number): CalculTaxe {
  const base = ventesHt + percue;
  const brut = appliquerPcm(base, [taux]);
  const credit = appliquerPcm(Math.max(0, Math.min(base, plafond)), [creditPcm]);
  const net = Math.max(0, brut - credit);
  return { percue, base, brut, credit, net, gain: percue - net };
}

/** TPS sur les ventes TPS comprise, TVQ sur les ventes TVQ comprise ; crédit de 1 % jusqu'aux plafonds de l'année. */
export function methodeRapide(v: Ventes, af: AnneeFiscale): MethodeRapide {
  const tps = taxe(v.ventes, v.tps, af.rapide_tps_pcm, af.credit_pcm, af.plafond_tps_cents);
  const tvq = taxe(v.ventes, v.tvq, af.rapide_tvq_pcm, af.credit_pcm, af.plafond_tvq_cents);
  return { tps, tvq, gain: tps.gain + tvq.gain };
}

// Acomptes -----------------------------------------------------------------------------------------

export const ORGANISMES: { id: Organisme; nom: string }[] = [
  { id: "RQ", nom: "Impôt du Québec" },
  { id: "ARC", nom: "Impôt fédéral" },
  { id: "TVQ", nom: "TVQ" },
  { id: "TPS", nom: "TPS" },
];

/** Total versé à chaque organisme pour l'année (acomptes marqués payés seulement). */
export function acomptesVerses(acomptes: Acompte[], annee: number): Record<Organisme, number> {
  const t: Record<Organisme, number> = { RQ: 0, ARC: 0, TVQ: 0, TPS: 0 };
  for (const a of acomptes) if (a.annee === annee && a.paye) t[a.organisme] += a.montant_cents ?? 0;
  return t;
}

// Immobilisations ----------------------------------------------------------------------------------

/** Immobilisations à montrer pour une année : achetées cette année-là, ou avec une DPA inscrite pour cette
 *  année ou la précédente. Un bien entièrement déduit depuis longtemps ne revient pas chaque année. */
export function immobilisationsDeLAnnee(immobilisations: Immobilisation[], annee: number): Immobilisation[] {
  return immobilisations.filter(
    (i) => Number(i.date_achat.slice(0, 4)) === annee || i.dpa.some((x) => (x.annee === annee || x.annee === annee - 1) && x.dpa_cents > 0),
  );
}

// État des résultats ------------------------------------------------------------------------------

export type LigneEtat = {
  categorie_id: number;
  ligne: string | null;
  poste: string;
  /** Montant × part du ménage (ce que le travailleur a payé lui-même). */
  maPart: number;
  /** Part déductible (× % pro × règle de la catégorie). */
  part: number;
  depenses: number;
  /** Année d'où vient l'estimation, si la catégorie est encore vide cette année. */
  estimeDe: number | null;
};

export type EtatResultats = {
  annee: number;
  ventes: Ventes;
  taxes: MethodeRapide;
  revenus: number; // ligne 8000 : ventes hors taxes
  gain: number; // gain de la méthode rapide
  entreprise: LigneEtat[];
  totalEntreprise: number;
  dpa: number; // ligne 9936
  residence: LigneEtat[];
  totalResidence: number;
  /** Frais de résidence déduits cette année : ils ne peuvent pas créer ni augmenter une perte. */
  residenceDeduite: number;
  residenceReportee: number;
  benefice: number;
  estimations: boolean;
};

export type DonneesEtat = {
  annee: number;
  annees: AnneeFiscale[];
  factures: Facture[];
  depenses: Depense[]; // toutes les années (l'année précédente sert aux estimations)
  categories: Categorie[];
  immobilisations: Immobilisation[];
  /** Estimer d'après l'année précédente les catégories encore vides (année en cours seulement). */
  estimer: boolean;
};

/** Valeurs par défaut d'une année absente de la base (ne devrait pas arriver : l'app crée l'année courante). */
export function anneeFiscale(annees: AnneeFiscale[], annee: number): AnneeFiscale {
  return (
    annees.find((a) => a.annee === annee) ?? {
      annee, tps_pcm: 5000, tvq_pcm: 9975, rapide_tps_pcm: 3600, rapide_tvq_pcm: 6600, credit_pcm: 1000,
      plafond_tps_cents: 3_000_000, plafond_tvq_cents: 3_142_100, bureau_pcm: 12500, menage_pcm: 50000,
      taux_global_pcm: 28000, taux_confirmes: false, verrouillee: false,
    }
  );
}

export function etatResultats(d: DonneesEtat): EtatResultats {
  const { annee } = d;
  const v = ventes(d.factures, annee);
  const taxes = methodeRapide(v, anneeFiscale(d.annees, annee));
  const deLAnnee = d.depenses.filter((x) => dansAnnee(x.date, annee));
  const avant = d.depenses.filter((x) => dansAnnee(x.date, annee - 1));
  const lignes = (groupe: "entreprise" | "residence") =>
    d.categories
      .filter((c) => c.groupe === groupe)
      .map((c): LigneEtat | null => {
        const l = deLAnnee.filter((x) => x.categorie_id === c.id);
        if (l.length) {
          return {
            categorie_id: c.id, ligne: c.ligne_t2125, poste: c.nom, depenses: l.length, estimeDe: null,
            maPart: somme(l, (x) => x.ma_part_cents), part: somme(l, (x) => x.deductible_cents),
          };
        }
        if (c.archivee) return null; // une catégorie archivée n'apparaît que si l'année en contient
        const p = d.estimer ? avant.filter((x) => x.categorie_id === c.id) : [];
        if (p.length) {
          return {
            categorie_id: c.id, ligne: c.ligne_t2125, poste: c.nom, depenses: 0, estimeDe: annee - 1,
            maPart: somme(p, (x) => x.ma_part_cents), part: somme(p, (x) => x.deductible_cents),
          };
        }
        return { categorie_id: c.id, ligne: c.ligne_t2125, poste: c.nom, depenses: 0, estimeDe: null, maPart: 0, part: 0 };
      })
      .filter((x): x is LigneEtat => x !== null);
  const entreprise = lignes("entreprise");
  const residence = lignes("residence");
  const totalEntreprise = somme(entreprise, (x) => x.part);
  const totalResidence = somme(residence, (x) => x.part);
  const dpa = somme(d.immobilisations, (i) => i.dpa.find((x) => x.annee === annee)?.dpa_cents ?? 0);
  const avantResidence = v.ventes + taxes.gain - totalEntreprise - dpa;
  const residenceDeduite = Math.min(totalResidence, Math.max(0, avantResidence));
  return {
    annee, ventes: v, taxes, revenus: v.ventes, gain: taxes.gain, entreprise, totalEntreprise, dpa, residence,
    totalResidence, residenceDeduite, residenceReportee: totalResidence - residenceDeduite,
    benefice: avantResidence - residenceDeduite,
    estimations: [...entreprise, ...residence].some((x) => x.estimeDe !== null),
  };
}

/** % pro effectif d'une ligne (part ÷ ma part), en pcm arrondi au dixième de % (les arrondis au cent de chaque
 *  dépense donneraient sinon 12,49 au lieu de 12,5) ; null si la ligne est vide. */
export const pourcentEffectif = (l: Pick<LigneEtat, "maPart" | "part">) =>
  l.maPart ? Math.round((l.part / l.maPart) * 1_000) * 100 : null;

// Revenus par année --------------------------------------------------------------------------------

export type RevenuAnnee = { annee: number; total: number };

export function revenusParAnnee(factures: Facture[]): RevenuAnnee[] {
  const m = new Map<number, number>();
  for (const f of factures) if (compte(f)) m.set(Number(f.date.slice(0, 4)), (m.get(Number(f.date.slice(0, 4))) ?? 0) + f.sous_total_cents);
  if (!m.size) return [];
  const annees = [...m.keys()];
  const r: RevenuAnnee[] = [];
  for (let a = Math.min(...annees); a <= Math.max(...annees); a++) r.push({ annee: a, total: m.get(a) ?? 0 });
  return r;
}

/** Revenus de l'année jusqu'à aujourd'hui, comparés à la même date l'an dernier (29 févr. → 28 févr.). */
export function memeDate(factures: Facture[], annee: number, aujourdhui: string) {
  const mmjj = aujourdhui.slice(5, 10) === "02-29" ? "02-28" : aujourdhui.slice(5, 10);
  const actuel = ventes(factures, annee, `${annee}-${aujourdhui.slice(5, 10)}`).ventes;
  const precedent = ventes(factures, annee - 1, `${annee - 1}-${mmjj}`).ventes;
  return { actuel, precedent, ecart: precedent ? (actuel - precedent) / precedent : null };
}

// Vérifier l'année ---------------------------------------------------------------------------------

export type GenrePoint = "sans_recu" | "doublon" | "mensuel" | "categorie" | "impayee" | "absente";
export type Point = {
  cle: string;
  genre: GenrePoint;
  titre: string;
  detail: string;
  cible: { genre: "facture" | "depense"; id: number; date: string } | null;
  /** Dépenses mensuelles manquantes : le fournisseur, et vrai si rien n'est inscrit depuis la dernière dépense. */
  fournisseurId?: number;
  ouvert?: boolean;
};

export const GENRES_POINTS: { id: GenrePoint; titre: string; aide: string }[] = [
  { id: "sans_recu", titre: "Dépenses sans reçu", aide: "À compléter avant de remettre le dossier." },
  { id: "doublon", titre: "Doublons probables", aide: "Même fournisseur, même montant, à 7 jours ou moins." },
  { id: "mensuel", titre: "Dépenses mensuelles manquantes", aide: "Un mois qui semble oublié chez un fournisseur régulier." },
  { id: "absente", titre: "Catégories vides cette année", aide: "Il y en avait l'an dernier." },
  { id: "categorie", titre: "Catégorie inhabituelle", aide: "Pas la catégorie habituelle de ce fournisseur." },
  { id: "impayee", titre: "Factures impayées depuis plus de 90 jours", aide: "" },
];

const jours = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const ajouterJours = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);
const mediane = (l: number[]) => {
  const t = [...l].sort((a, b) => a - b);
  return t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2;
};
const nomF = (d: Depense) => d.fournisseur ?? "Sans fournisseur";
const pluriel = (n: number, s: string, p = `${s}s`) => `${n} ${n > 1 ? p : s}`;

/** Écart habituel (en jours) entre deux dépenses d'un fournisseur régulier : au moins 3 dépenses sur les 12 mois
 *  qui finissent à `fin`, écart médian de 25 à 70 jours (mensuel ou aux deux mois), et au moins 3 écarts sur 4
 *  proches de cet écart (écarte les achats ponctuels rapprochés). null si le fournisseur n'est pas régulier. */
export function ecartHabituel(dates: string[], fin: string): number | null {
  const recentes = [...new Set(dates)].sort().filter((x) => x <= fin && x > ajouterJours(fin, -365));
  if (recentes.length < 3) return null;
  const ecarts = recentes.slice(1).map((x, i) => jours(recentes[i], x));
  const habituel = mediane(ecarts);
  if (habituel < 25 || habituel > 70) return null;
  if (ecarts.filter((e) => e >= habituel * 0.6 && e <= habituel * 1.4).length < ecarts.length * 0.75) return null;
  return habituel;
}

export type DonneesVerification = {
  annee: number;
  depenses: Depense[]; // toutes les années
  factures: Facture[]; // toutes les années
  fournisseurs: Fournisseur[];
  categories: Categorie[];
  aujourdhui: string;
};

export function verifierAnnee(d: DonneesVerification): Point[] {
  const { annee, aujourdhui } = d;
  const points: Point[] = [];
  const deLAnnee = d.depenses.filter((x) => dansAnnee(x.date, annee)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const cible = (x: Depense) => ({ genre: "depense" as const, id: x.id, date: x.date });

  // Sans reçu : un point par fournisseur (le nombre fait partie de la clé : une nouvelle dépense le refait apparaître).
  const sansRecu = new Map<string, Depense[]>();
  for (const x of deLAnnee.filter((x) => x.recus === 0)) {
    const k = x.fournisseur_id === null ? "aucun" : `f${x.fournisseur_id}`;
    sansRecu.set(k, [...(sansRecu.get(k) ?? []), x]);
  }
  for (const [k, l] of sansRecu) {
    const dates = l.slice(0, 4).map((x) => dateLongue(x.date).replace(/\s\d{4}$/, "")).join(", ") + (l.length > 4 ? "…" : "");
    points.push({
      cle: `${annee}:sans_recu:${k}:${l.length}`, genre: "sans_recu",
      titre: `${nomF(l[0])} : ${pluriel(l.length, "dépense")} sans reçu`,
      detail: `${argent(somme(l, (x) => x.montant_cents))} · ${dates}`, cible: cible(l[0]),
    });
  }

  // Doublons probables : même fournisseur, même montant, dates à 7 jours ou moins.
  for (let i = 0; i < deLAnnee.length; i++) {
    for (let j = i + 1; j < deLAnnee.length && jours(deLAnnee[i].date, deLAnnee[j].date) <= 7; j++) {
      const [a, b] = [deLAnnee[i], deLAnnee[j]];
      if (a.fournisseur_id !== null && a.fournisseur_id === b.fournisseur_id && a.montant_cents === b.montant_cents) {
        points.push({
          cle: `${annee}:doublon:${a.id}-${b.id}`, genre: "doublon",
          titre: `${nomF(a)} : ${argent(a.montant_cents)} deux fois`,
          detail: a.date === b.date ? `Le ${dateLongue(a.date)}` : `Le ${dateLongue(a.date)} et le ${dateLongue(b.date)}`,
          cible: cible(b),
        });
      }
    }
  }

  // Dépenses mensuelles manquantes : fournisseur régulier (au moins 3 dépenses sur les 12 mois qui finissent
  // l'année, écarts réguliers d'environ 25 à 70 jours : mensuel ou aux deux mois), écart anormal dans l'année.
  const finAnnee = `${annee}-12-31`;
  const limite = aujourdhui < finAnnee ? ajouterJours(aujourdhui, -10) : finAnnee;
  for (const f of d.fournisseurs.filter((f) => f.mensuel === "auto")) {
    const dates = [...new Set(d.depenses.filter((x) => x.fournisseur_id === f.id).map((x) => x.date))].sort();
    const habituel = ecartHabituel(dates, finAnnee);
    if (habituel === null) continue;
    const seuil = habituel * 1.5 + 10;
    const signaler = (depuis: string, jusqua: string | null) => {
      const derniere = d.depenses.filter((x) => x.fournisseur_id === f.id && x.date === depuis).sort((a, b) => b.id - a.id)[0];
      const rythme = habituel > 45 ? "aux deux mois" : "tous les mois";
      points.push({
        cle: `${annee}:mensuel:f${f.id}:${depuis}`, genre: "mensuel",
        titre: `${f.nom} : rien d'inscrit ${jusqua ? `entre le ${dateLongue(depuis)} et le ${dateLongue(jusqua)}` : `depuis le ${dateLongue(depuis)}`}`,
        detail: `D'habitude ${rythme}. Dupliquer la dernière dépense ?`, cible: derniere ? cible(derniere) : null,
        fournisseurId: f.id, ouvert: jusqua === null,
      });
    };
    const dansLAnnee = dates.filter((x) => dansAnnee(x, annee));
    const precedente = dates.filter((x) => x < `${annee}-01-01`).pop();
    const suite = [...(precedente ? [precedente] : []), ...dansLAnnee];
    for (let i = 1; i < suite.length; i++) if (jours(suite[i - 1], suite[i]) > seuil) signaler(suite[i - 1], suite[i]);
    // Après la dernière : seulement si le fournisseur continue après (sinon il a sans doute pris fin) ou si
    // c'est l'année en cours. Les dépenses saisies d'avance (assurance) comptent comme inscrites.
    const derniere = suite[suite.length - 1];
    const suivante = dates.find((x) => x > finAnnee) ?? null;
    if (derniere && derniere >= `${annee - 1}-01-01` && (suivante || aujourdhui <= finAnnee) && jours(derniere, limite) > seuil) {
      signaler(derniere, suivante);
    }
  }

  // Catégorie inhabituelle : le fournisseur a au moins 4 dépenses, dont au moins 75 % dans une même catégorie.
  const parFournisseur = new Map<number, Depense[]>();
  for (const x of d.depenses) if (x.fournisseur_id !== null) parFournisseur.set(x.fournisseur_id, [...(parFournisseur.get(x.fournisseur_id) ?? []), x]);
  for (const [, l] of parFournisseur) {
    if (l.length < 4) continue;
    const n = new Map<number, number>();
    for (const x of l) n.set(x.categorie_id, (n.get(x.categorie_id) ?? 0) + 1);
    const [habituelle, nb] = [...n].sort((a, b) => b[1] - a[1])[0];
    if (nb / l.length < 0.75) continue;
    const nomCat = d.categories.find((c) => c.id === habituelle)?.nom ?? "";
    for (const x of l.filter((x) => x.categorie_id !== habituelle && dansAnnee(x.date, annee))) {
      points.push({
        cle: `${annee}:categorie:d${x.id}`, genre: "categorie",
        titre: `${nomF(x)} : ${x.categorie} le ${dateLongue(x.date)}`,
        detail: `D'habitude ${nomCat} (${nb} dépenses sur ${l.length}) · ${argent(x.montant_cents)}`, cible: cible(x),
      });
    }
  }

  // Catégories vides cette année alors qu'il y en avait l'an dernier (frais annuels, reçus pas encore saisis).
  for (const c of d.categories.filter((c) => !c.archivee && (c.groupe === "entreprise" || c.groupe === "residence"))) {
    if (deLAnnee.some((x) => x.categorie_id === c.id)) continue;
    const avant = d.depenses.filter((x) => x.categorie_id === c.id && dansAnnee(x.date, annee - 1));
    if (!avant.length) continue;
    points.push({
      cle: `${annee}:absente:c${c.id}`, genre: "absente",
      titre: `${c.nom} : aucune dépense en ${annee}`,
      detail: `${argent(somme(avant, (x) => x.montant_cents))} en ${annee - 1} (${pluriel(avant.length, "dépense")})`, cible: null,
    });
  }

  // Factures impayées depuis plus de 90 jours.
  for (const f of d.factures.filter((f) => f.type === "facture" && f.statut === "envoyee" && dansAnnee(f.date, annee))) {
    const j = joursDepuis(f.date, new Date(`${aujourdhui}T12:00:00`));
    if (j <= 90) continue;
    points.push({
      cle: `${annee}:impayee:f${f.id}`, genre: "impayee",
      titre: `Facture ${f.numero ?? ""} · ${f.client ?? "sans client"}`.replace("  ", " "),
      detail: `${argent(f.total_cents)} · datée du ${dateLongue(f.date)}, il y a ${j} jours`,
      cible: { genre: "facture", id: f.id, date: f.date },
    });
  }
  return points;
}

// CSV (Excel en français : point-virgule, virgule décimale, UTF-8 avec BOM) ---------------------------

export type Cellule = string | number | null | undefined;
/** Montant en cents → « 1234,56 » (sans séparateur de milliers, pour que le tableur le lise comme un nombre). */
export const nombreCsv = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, "0")}`;
export function csv(lignes: Cellule[][]): Uint8Array {
  const cellule = (c: Cellule) => {
    const t = c === null || c === undefined ? "" : String(c);
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return new TextEncoder().encode(String.fromCharCode(0xfeff) + lignes.map((l) => l.map(cellule).join(";")).join("\r\n") + "\r\n");
}
