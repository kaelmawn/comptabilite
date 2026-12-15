// Calculs du tableau de bord (sans interface, testés au cent) : total à mettre de côté (réel et projection),
// échéancier des acomptes avec le montant suggéré de la TVQ, revenus par mois, factures impayées,
// liste « À faire » et liste de fin d'année (janvier).
// Mêmes règles que les rapports (src/lib/rapports.ts) : rien n'est recalculé autrement ici.
import type { Acompte, AnneeFiscale, Categorie, Depense, Facture, Fournisseur, Immobilisation, Organisme, SaisieAcompte } from "./api";
import { anneeFiscale, ecartHabituel, etatResultats, methodeRapide, ventes, type EtatResultats, type MethodeRapide, type Ventes } from "./rapports";
import { appliquerPcm, FRAIS_ANNUELS } from "./saisie";

const somme = <T>(l: T[], f: (x: T) => number) => l.reduce((s, x) => s + f(x), 0);
const deux = (n: number) => String(n).padStart(2, "0");
/** Dernier jour d'un mois (1 à 12). */
const finDeMois = (annee: number, mois: number) => `${annee}-${deux(mois)}-${deux(new Date(Date.UTC(annee, mois, 0)).getUTCDate())}`;
/** Jours de `de` à `a` (dates AAAA-MM-JJ), positif si `a` est après. */
export const ecartJours = (de: string, a: string) =>
  Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+de.slice(0, 4), +de.slice(5, 7) - 1, +de.slice(8, 10))) / 86_400_000);

// Acomptes -----------------------------------------------------------------------------------------

export type Periode = "T1" | "T2" | "T3" | "T4";
export type Trimestre = { periode: Periode; fin: string; prevue: string; echeance: string };

/** Trimestres de TVQ d'une année : paiement prévu le 7 du mois qui suit ; l'échéance légale est un mois après
 *  la fin du trimestre (30 avril, 31 juillet, 31 octobre, 31 janvier). */
export function trimestresTvq(annee: number): Trimestre[] {
  return [
    { periode: "T1", fin: `${annee}-03-31`, prevue: `${annee}-04-07`, echeance: `${annee}-04-30` },
    { periode: "T2", fin: `${annee}-06-30`, prevue: `${annee}-07-07`, echeance: `${annee}-07-31` },
    { periode: "T3", fin: `${annee}-09-30`, prevue: `${annee}-10-07`, echeance: `${annee}-10-31` },
    { periode: "T4", fin: `${annee}-12-31`, prevue: `${annee + 1}-01-07`, echeance: `${annee + 1}-01-31` },
  ];
}

/** Échéance légale d'un acompte quand elle n'est pas inscrite : trimestre de TVQ, ou le 15 du mois prévu
 *  pour l'impôt (15 mars, 15 juin, 15 septembre, 15 décembre). */
export function echeanceLegale(a: Pick<Acompte, "annee" | "organisme" | "periode" | "echeance_officielle" | "date_prevue">): string | null {
  if (a.echeance_officielle) return a.echeance_officielle;
  if (a.organisme === "TVQ" || a.organisme === "TPS") {
    const t = trimestresTvq(a.annee).find((x) => x.periode === a.periode);
    if (t) return t.echeance;
  }
  if ((a.organisme === "RQ" || a.organisme === "ARC") && a.date_prevue && ["03", "06", "09", "12"].includes(a.date_prevue.slice(5, 7))) {
    return `${a.date_prevue.slice(0, 8)}15`;
  }
  return null;
}

/** Montant suggéré d'un acompte de TVQ : TVQ nette cumulée à la fin du trimestre (méthode rapide) moins les
 *  acomptes de TVQ déjà versés dans l'année. Jamais négatif (0 = déjà couvert). */
export function suggestionTvq(factures: Facture[], af: AnneeFiscale, acomptes: Acompte[], periode: Periode): number {
  const t = trimestresTvq(af.annee).find((x) => x.periode === periode)!;
  const nette = methodeRapide(ventes(factures, af.annee, t.fin), af).tvq.net;
  const verses = somme(acomptes.filter((a) => a.annee === af.annee && a.organisme === "TVQ" && a.paye && a.periode !== periode), (a) => a.montant_cents ?? 0);
  return Math.max(0, nette - verses);
}

/** Un acompte de l'échéancier : inscrit dans la base, ou trimestre de TVQ proposé (acompte = null). */
export type Echeance = {
  cle: string;
  acompte: Acompte | null;
  annee: number;
  organisme: Organisme;
  periode: string | null;
  prevue: string | null;
  echeance: string | null;
  /** À verser : versé si payé ; sinon fixé (avis ou montant inscrit) ou suggéré (TVQ). null = montant à inscrire. */
  montant: number | null;
  suggere: boolean;
  paye: boolean;
  datePaiement: string | null;
  note: string | null;
};

export type DonneesAcomptes = { annee: number; acomptes: Acompte[]; factures: Facture[]; annees: AnneeFiscale[]; aujourdhui: string };

/** Acomptes d'une année, avec les trimestres de TVQ pas encore inscrits (proposés pour l'année en cours et la
 *  précédente seulement : les années plus anciennes n'ont que ce qui a été inscrit). */
export function echeancier(d: DonneesAcomptes): Echeance[] {
  const { annee } = d;
  const af = anneeFiscale(d.annees, annee);
  const inscrits = d.acomptes.filter((a) => a.annee === annee);
  const l: Echeance[] = inscrits.map((a) => {
    const tvq = a.organisme === "TVQ" && /^T[1-4]$/.test(a.periode ?? "");
    const suggere = !a.paye && a.montant_cents === null && tvq;
    return {
      cle: `a${a.id}`, acompte: a, annee, organisme: a.organisme, periode: a.periode, prevue: a.paye ? a.date_paiement ?? a.date_prevue : a.date_prevue,
      echeance: echeanceLegale(a),
      montant: a.paye ? a.montant_cents ?? 0 : suggere ? suggestionTvq(d.factures, af, d.acomptes, a.periode as Periode) : a.montant_cents ?? a.montant_suggere_cents,
      suggere, paye: a.paye, datePaiement: a.date_paiement, note: a.note,
    };
  });
  const anneeCourante = Number(d.aujourdhui.slice(0, 4));
  if (annee === anneeCourante || annee === anneeCourante - 1) {
    for (const t of trimestresTvq(annee)) {
      if (inscrits.some((a) => a.organisme === "TVQ" && a.periode === t.periode)) continue;
      l.push({
        cle: `tvq-${annee}-${t.periode}`, acompte: null, annee, organisme: "TVQ", periode: t.periode, prevue: t.prevue, echeance: t.echeance,
        montant: suggestionTvq(d.factures, af, d.acomptes, t.periode), suggere: true, paye: false, datePaiement: null, note: null,
      });
    }
  }
  const ordre: Record<Organisme, number> = { RQ: 1, ARC: 2, TVQ: 3, TPS: 4 };
  return l.sort((a, b) => ordre[a.organisme] - ordre[b.organisme] || (a.prevue ?? "9999").localeCompare(b.prevue ?? "9999") || (a.periode ?? "").localeCompare(b.periode ?? ""));
}

export const NOM_ORGANISME: Record<Organisme, string> = { RQ: "Impôt du Québec", ARC: "Impôt fédéral", TVQ: "TVQ", TPS: "TPS" };

/** Ce qu'il faut envoyer au cœur pour créer ou payer cet acompte. */
export function saisieDe(e: Echeance): SaisieAcompte {
  const a = e.acompte;
  return {
    id: a?.id ?? null, annee: e.annee, organisme: e.organisme, periode: e.periode,
    echeance_officielle: a ? a.echeance_officielle : e.echeance, date_prevue: a ? a.date_prevue : e.prevue,
    montant_suggere_cents: e.suggere ? e.montant : a?.montant_suggere_cents ?? null,
    montant_cents: a?.montant_cents ?? null, note: a?.note ?? null,
  };
}

/** Acomptes à payer, du plus proche au plus lointain, sur l'année en cours et la précédente (le T4 de TVQ se paie
 *  en janvier). Un trimestre de TVQ déjà couvert (suggestion à 0) n'est pas à payer. */
export function aPayer(d: Omit<DonneesAcomptes, "annee">): Echeance[] {
  const an = Number(d.aujourdhui.slice(0, 4));
  return [...echeancier({ ...d, annee: an - 1 }), ...echeancier({ ...d, annee: an })]
    .filter((e) => !e.paye && !(e.suggere && e.montant === 0) && e.prevue)
    .sort((a, b) => a.prevue!.localeCompare(b.prevue!));
}

// Total à mettre de côté ------------------------------------------------------------------------------

export type Restants = { tps: number; tvq: number; impot: number };
export type MiseDeCote = {
  annee: number;
  ventes: Ventes;
  taxes: MethodeRapide;
  benefice: number;
  tauxPcm: number;
  impot: number;
  verses: Record<Organisme, number>;
  versesImpot: number;
  restants: Restants;
  /** Somme des restants positifs : le chiffre principal. */
  total: number;
  /** Acomptes versés en trop (restants négatifs), affichés à part. */
  excedent: number;
};

function calculer(annee: number, v: Ventes, taxes: MethodeRapide, benefice: number, af: AnneeFiscale, acomptes: Acompte[]): MiseDeCote {
  const verses: Record<Organisme, number> = { RQ: 0, ARC: 0, TVQ: 0, TPS: 0 };
  for (const a of acomptes) if (a.annee === annee && a.paye) verses[a.organisme] += a.montant_cents ?? 0;
  const impot = appliquerPcm(Math.max(0, benefice), [af.taux_global_pcm]);
  const versesImpot = verses.RQ + verses.ARC;
  const restants = { tps: taxes.tps.net - verses.TPS, tvq: taxes.tvq.net - verses.TVQ, impot: impot - versesImpot };
  const r = Object.values(restants);
  return {
    annee, ventes: v, taxes, benefice, tauxPcm: af.taux_global_pcm, impot, verses, versesImpot, restants,
    total: somme(r.filter((x) => x > 0), (x) => x), excedent: somme(r.filter((x) => x < 0), (x) => -x),
  };
}

export type DonneesTableau = {
  annee: number;
  annees: AnneeFiscale[];
  factures: Facture[];
  depenses: Depense[];
  categories: Categorie[];
  immobilisations: Immobilisation[];
  acomptes: Acompte[];
  aujourdhui: string;
  /** Pour reconnaître les dépenses récurrentes de la projection (« pas mensuel » et « terminé » exclus). */
  fournisseurs?: Fournisseur[];
};

/** Mise de côté réelle à ce jour. Pour l'année en cours, les catégories encore vides sont estimées d'après
 *  l'an dernier (comme dans les rapports). */
export function miseDeCote(d: DonneesTableau): MiseDeCote & { etat: EtatResultats } {
  const enCours = d.annee === Number(d.aujourdhui.slice(0, 4));
  const etat = etatResultats({ ...d, estimer: enCours });
  const af = anneeFiscale(d.annees, d.annee);
  return { ...calculer(d.annee, etat.ventes, etat.taxes, etat.benefice, af, d.acomptes), etat };
}

export type Recurrente = { fournisseurId: number; nom: string; nombre: number; deductible: number };

/** Dépenses récurrentes encore à venir d'ici le 31 décembre : pour chaque fournisseur régulier (mensuel ou aux deux
 *  mois, comme pour l'avertissement des dépenses mensuelles), le nombre de paiements attendus après le dernier
 *  inscrit, à la part déductible moyenne des trois derniers. Un fournisseur qui semble avoir cessé n'est pas
 *  prolongé ; une dépense saisie d'avance (assurance) compte déjà. Les frais annuels (intérêts hypothécaires,
 *  impôts fonciers) ne sont pas ici : tant qu'ils manquent, l'état des résultats les estime d'après l'an dernier. */
export function recurrentesAVenir(depenses: Depense[], fournisseurs: Fournisseur[], annee: number, aujourdhui: string): Recurrente[] {
  const fin = `${annee}-12-31`;
  if (aujourdhui >= fin || !aujourdhui.startsWith(`${annee}-`)) return [];
  const r: Recurrente[] = [];
  for (const f of fournisseurs.filter((f) => f.mensuel === "auto")) {
    const l = depenses.filter((x) => x.fournisseur_id === f.id && x.date.slice(0, 4) >= `${annee - 1}`).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    if (!l.length) continue;
    const habituel = ecartHabituel(l.map((x) => x.date), aujourdhui);
    if (habituel === null) continue;
    const derniere = l[l.length - 1].date;
    if (ecartJours(derniere, aujourdhui) > habituel * 1.5 + 10) continue; // semble avoir cessé
    const nombre = Math.floor(ecartJours(derniere, fin) / habituel);
    if (nombre <= 0) continue;
    const trois = l.slice(-3);
    const moyenne = Math.round(somme(trois, (x) => x.deductible_cents) / trois.length);
    if (moyenne <= 0) continue;
    r.push({ fournisseurId: f.id, nom: f.nom, nombre, deductible: moyenne * nombre });
  }
  return r.sort((a, b) => b.deductible - a.deductible);
}

export type Projection = {
  moisTermines: number;
  /** Revenus hors taxes des mois terminés. */
  revenusMois: number;
  /** Revenus projetés : revenus des mois terminés ÷ mois × 12, jamais sous le réel. */
  revenus: number;
  /** Vrai si les revenus projetés dépassent le réel (sinon ils l'égalent). */
  auDessus: boolean;
  /** Dépenses récurrentes encore à venir, ajoutées aux dépenses inscrites (part déductible). */
  recurrentes: Recurrente[];
  depensesAjoutees: number;
  miseDeCote: MiseDeCote;
};

/** Projection de fin d'année (méthode du tableau de suivi tenu avant l'app). Les taxes perçues suivent les revenus.
 *  Dépenses : celles inscrites (frais annuels estimés d'après l'an dernier tant qu'ils manquent), plus les paiements
 *  récurrents encore à venir ; les achats ponctuels ne sont pas extrapolés.
 *  null si aucun mois n'est terminé ou si l'année n'a pas encore de revenus. */
export function projection(d: DonneesTableau, reel: MiseDeCote & { etat: EtatResultats }): Projection | null {
  const an = Number(d.aujourdhui.slice(0, 4));
  const moisTermines = d.annee < an ? 12 : d.annee > an ? 0 : Number(d.aujourdhui.slice(5, 7)) - 1;
  if (!moisTermines || reel.ventes.ventes <= 0) return null;
  const revenusMois = ventes(d.factures, d.annee, finDeMois(d.annee, moisTermines)).ventes;
  const projete = Math.max(reel.ventes.ventes, Math.round((revenusMois / moisTermines) * 12));
  const r = projete / reel.ventes.ventes;
  const v: Ventes = { ventes: projete, tps: Math.round(reel.ventes.tps * r), tvq: Math.round(reel.ventes.tvq * r) };
  const af = anneeFiscale(d.annees, d.annee);
  const taxes = methodeRapide(v, af);
  const recurrentes = recurrentesAVenir(d.depenses, d.fournisseurs ?? [], d.annee, d.aujourdhui);
  const depensesAjoutees = somme(recurrentes, (x) => x.deductible);
  const benefice = reel.benefice + (v.ventes - reel.ventes.ventes) + (taxes.gain - reel.taxes.gain) - depensesAjoutees;
  return {
    moisTermines, revenusMois, revenus: projete, auDessus: projete > reel.ventes.ventes, recurrentes, depensesAjoutees,
    miseDeCote: calculer(d.annee, v, taxes, benefice, af, d.acomptes),
  };
}

/** De janvier au 30 avril, ce qui reste à remettre pour l'année précédente (déclaration et solde d'impôt). */
export function resteAnneePrecedente(d: Omit<DonneesTableau, "annee">): MiseDeCote | null {
  const an = Number(d.aujourdhui.slice(0, 4));
  if (d.aujourdhui > `${an}-04-30`) return null;
  if (!d.factures.some((f) => f.date.startsWith(`${an - 1}-`))) return null;
  const m = miseDeCote({ ...d, annee: an - 1 });
  return m.total > 0 ? m : null;
}

// Revenus par mois, impayées, dernières dépenses -------------------------------------------------------

export function revenusParMois(factures: Facture[], annee: number): number[] {
  const m = Array<number>(12).fill(0);
  for (const f of factures) {
    if (f.statut === "brouillon" || f.statut === "annulee" || !f.date.startsWith(`${annee}-`)) continue;
    m[Number(f.date.slice(5, 7)) - 1] += f.sous_total_cents;
  }
  return m;
}

export type Impayee = { facture: Facture; jours: number; enRetard: boolean };
/** Factures envoyées et pas encore payées (toutes années), la plus vieille d'abord. En retard après 30 jours. */
export function impayees(factures: Facture[], aujourdhui: string): Impayee[] {
  return factures
    .filter((f) => f.type === "facture" && f.statut === "envoyee")
    .map((f) => {
      const jours = ecartJours(f.date, aujourdhui);
      return { facture: f, jours, enRetard: jours > 30 };
    })
    .sort((a, b) => b.jours - a.jours || (a.facture.numero ?? 0) - (b.facture.numero ?? 0));
}

/** Dernières dépenses déjà passées (une assurance saisie d'avance n'est pas « dernière »). */
export const dernieresDepenses = (depenses: Depense[], aujourdhui: string, n = 4) =>
  depenses.filter((x) => x.date <= aujourdhui).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, n);

// Liste de fin d'année ---------------------------------------------------------------------------------

export type ElementFinAnnee = "tvq" | "frais" | "taux" | "verifier" | "dossier";
export type LigneFinAnnee = { id: ElementFinAnnee; titre: string; detail: string; fait: boolean; auto: boolean };

export type DonneesFinAnnee = {
  aujourdhui: string;
  annees: AnneeFiscale[];
  factures: Facture[];
  depenses: Depense[];
  categories: Categorie[];
  acomptes: Acompte[];
  /** Éléments cochés à la main pour l'année qui se clôture. */
  coches: string[];
  /** Points de « Vérifier l'année » encore à regarder pour l'année qui se clôture. */
  pointsActifs: number;
};

/** Liste pour clôturer l'année précédente, du 1er janvier jusqu'à ce que tout soit fait (au plus tard le 30 avril,
 *  date du paiement de la déclaration). Chaque élément se coche seul quand les données le montrent, ou à la main.
 *  null s'il n'y a rien à clôturer. */
export function finAnnee(d: DonneesFinAnnee): { annee: number; lignes: LigneFinAnnee[] } | null {
  const an = Number(d.aujourdhui.slice(0, 4));
  const annee = an - 1;
  if (d.aujourdhui > `${an}-04-30`) return null;
  if (!d.factures.some((f) => f.date.startsWith(`${annee}-`)) && !d.depenses.some((x) => x.date.startsWith(`${annee}-`))) return null;
  const coche = (id: ElementFinAnnee) => d.coches.includes(id);

  const t4 = echeancier({ annee, acomptes: d.acomptes, factures: d.factures, annees: d.annees, aujourdhui: d.aujourdhui }).find(
    (e) => e.organisme === "TVQ" && e.periode === "T4",
  );
  const tvqAuto = !!t4 && (t4.paye || (t4.suggere && t4.montant === 0));
  const frais = d.categories.filter((c) => FRAIS_ANNUELS.includes(c.nom));
  const fraisManquants = frais.filter((c) => !d.depenses.some((x) => x.categorie_id === c.id && x.date.startsWith(`${annee}-`)));
  const tauxAuto = !!d.annees.find((a) => a.annee === an)?.taux_confirmes;

  const lignes: LigneFinAnnee[] = [
    {
      id: "tvq", titre: `Acompte TVQ du 7 janvier (${annee}, T4)`, auto: tvqAuto, fait: tvqAuto || coche("tvq"),
      detail: t4?.paye ? "Payé" : t4 && t4.montant !== null ? (t4.montant === 0 ? "Rien à verser" : "À marquer payé une fois versé") : "",
    },
    {
      id: "frais", titre: `Frais annuels ${annee}`, auto: frais.length > 0 && !fraisManquants.length, fait: (frais.length > 0 && !fraisManquants.length) || coche("frais"),
      detail: fraisManquants.length ? `À inscrire : ${fraisManquants.map((c) => c.nom.toLowerCase()).join(", ")}` : "Intérêts hypothécaires et impôts fonciers inscrits",
    },
    {
      id: "taux", titre: `Taux ${an}`, auto: tauxAuto, fait: tauxAuto || coche("taux"),
      detail: tauxAuto ? "Confirmés" : "Plafonds, méthode rapide, taux global, bureau",
    },
    {
      id: "verifier", titre: `Vérifier l'année ${annee}`, auto: d.pointsActifs === 0, fait: d.pointsActifs === 0 || coche("verifier"),
      detail: d.pointsActifs ? `${d.pointsActifs} point${d.pointsActifs > 1 ? "s" : ""} à regarder` : "Rien à signaler",
    },
    { id: "dossier", titre: `Dossier de vérification ${annee}`, auto: false, fait: coche("dossier"), detail: "ZIP de l'année, à conserver 6 ans" },
  ];
  return lignes.every((l) => l.fait) ? null : { annee, lignes };
}
