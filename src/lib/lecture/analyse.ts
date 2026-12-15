// Lecture d'un reçu, partie « règles » (sans navigateur, testée) : date, total, contrôle par le
// sous-total et les taxes, reconnaissance du fournisseur apprise sur les reçus déjà classés, doublons.
// Ce ne sont pas des devinettes d'IA : des règles simples, apprises sur les reçus déjà classés.

/** Zone d'une ligne sur la page, en fractions de la page (0 à 1), pour l'encadrer sur l'aperçu. */
export type Boite = { page: number; x: number; y: number; l: number; h: number };
export type Ligne = { texte: string; boite?: Boite; confiance?: number };
export type Lu = { source: "pdf" | "ocr" | "vide"; lignes: Ligne[] };

export const texteDe = (lu: Lu) => lu.lignes.map((l) => l.texte).join("\n");

/** Minuscules, sans accents, espaces simples. */
export function normaliser(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[   ]/g, " ")
    .replace(/[‐-―−]/g, "-")
    .replace(/’/g, "'");
}

// Dates ------------------------------------------------------------------------------------------
// Mêmes motifs que le rattachement des pièces jointes QuickBooks (outils/import-qb/recus.py).

const MOIS: [string, number][] = [
  ["janv", 1], ["jan", 1], ["fevr", 2], ["feb", 2], ["fev", 2], ["mars", 3], ["mar", 3], ["avr", 4], ["apr", 4],
  ["mai", 5], ["may", 5], ["juin", 6], ["jun", 6], ["juil", 7], ["jul", 7], ["aout", 8], ["aug", 8],
  ["sept", 9], ["sep", 9], ["oct", 10], ["nov", 11], ["dec", 12],
];
const mois = (mot: string) => MOIS.find(([m]) => normaliser(mot).startsWith(m))?.[1] ?? null;

const MOTIFS: [RegExp, "ymd" | "dmy" | "mdy" | "dMy" | "Mdy"][] = [
  [/(20[1-3]\d)[-/.](\d{1,2})[-/.](\d{1,2})/g, "ymd"],
  [/\b(\d{1,2})[/.](\d{1,2})[/.](20[1-3]\d)/g, "dmy"],
  [/\b(\d{1,2})(?:er)? ([A-Za-zéûÉÛ]{3,9})\.? (20[1-3]\d)/g, "dMy"],
  [/\b([A-Z][a-zéû]{2,8})\.? (\d{1,2}),? (20[1-3]\d)/g, "Mdy"],
  [/\b(\d{1,2})-([A-Za-z]{3})-(20[1-3]\d)/g, "dMy"],
  [/\b(\d{1,2})_(\d{1,2})_(20[1-3]\d)/g, "mdy"],
];

const iso = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** Toutes les dates valides du texte, dans l'ordre où elles apparaissent. */
export function dates(texte: string): string[] {
  const trouvees: [number, string][] = [];
  for (const [motif, sorte] of MOTIFS) {
    for (const m of texte.matchAll(motif)) {
      const [, a, b, c] = m;
      let r: string | null = null;
      if (sorte === "ymd") r = iso(+a, +b, +c);
      else if (sorte === "dmy") r = iso(+c, +b, +a);
      else if (sorte === "mdy") r = iso(+c, +a, +b);
      else if (sorte === "dMy") { const mo = mois(b); r = mo ? iso(+c, mo, +a) : null; }
      else { const mo = mois(a); r = mo ? iso(+c, mo, +b) : null; }
      if (r) trouvees.push([m.index ?? 0, r]);
    }
  }
  return trouvees.sort((x, y) => x[0] - y[0]).map(([, d]) => d);
}

/** Première date plausible (entre 2018 et un an après aujourd'hui). */
export function datePlausible(texte: string, aujourdhui: string): string | null {
  const max = `${Number(aujourdhui.slice(0, 4)) + 1}${aujourdhui.slice(4)}`;
  return dates(texte).find((d) => d >= "2018-01-01" && d <= max) ?? null;
}

// Montants ---------------------------------------------------------------------------------------

const MONTANT = /(-?)(\d{1,3}(?:[ .,]\d{3})+|\d+)[.,](\d{2})(?!\d)/g;

/** Montants (cents) d'une ligne, dans l'ordre. « 1 234,56 », « 1,234.56 », « 46.87 $ ». */
export function montants(ligne: string): number[] {
  const net = normaliser(ligne).replace(/\$\s*/g, " ");
  return [...net.matchAll(MONTANT)].map((m) => {
    const c = Number(m[2].replace(/[ .,]/g, "")) * 100 + Number(m[3]);
    return m[1] ? -c : c;
  });
}

const RE_SOUS_TOTAL = /sous[- ]?total|subtotal|total partiel|avant taxes|before tax/;
const RE_TOTAL = /\b(total|montant (total|du|a payer|facture|exigible)|a payer|amount due|balance due|grand total|solde du)\b/;
const RE_PAS_TOTAL = /\b(payee?|paid|versee?|versement|recue?)\b|\b(solde (anterieur|precedent)|previous|rabais|economi|escompte|points|total (des )?(taxes|tps|tvq)|tax total)/;
const RE_TPS = /\b(tps|gst|tph|hst)\b/;
const RE_TVQ = /\b(tvq|qst)\b/;

type Trouve = { cents: number; ligne: number };

/** Montant d'une ligne-étiquette : sur la même ligne, sinon sur la suivante (PDF qui sépare les colonnes). */
function valeur(lignes: Ligne[], i: number): Trouve | null {
  const ici = montants(lignes[i].texte);
  if (ici.length) return { cents: ici[ici.length - 1], ligne: i };
  const suivante = lignes[i + 1] ? montants(lignes[i + 1].texte) : [];
  return suivante.length === 1 ? { cents: suivante[0], ligne: i + 1 } : null;
}

export type Montant = {
  /** Total lu (taxes comprises), en cents. */
  total: number | null;
  /** Ligne du total (pour l'encadrer sur l'aperçu). */
  ligne: number | null;
  /** Sous-total + taxes, quand le reçu les détaille. */
  calcule: number | null;
  /** Le total est lu sans doute (texte sûr, et le contrôle passe s'il est possible). */
  sur: boolean;
  /** Pourquoi le montant est à vérifier (phrase affichée). */
  raison: string | null;
};

export function lireMontant(lu: Lu): Montant {
  const l = lu.lignes;
  const totaux: Trouve[] = [];
  let sousTotal: Trouve | null = null;
  let tps: Trouve | null = null;
  let tvq: Trouve | null = null;
  l.forEach((ligne, i) => {
    const t = normaliser(ligne.texte);
    if (RE_SOUS_TOTAL.test(t)) { sousTotal ??= valeur(l, i); return; }
    if (RE_TOTAL.test(t) && !RE_PAS_TOTAL.test(t)) { const v = valeur(l, i); if (v && v.cents > 0) totaux.push(v); return; }
    if (RE_TPS.test(t) && !RE_TVQ.test(t)) tps ??= valeur(l, i);
    else if (RE_TVQ.test(t) && !RE_TPS.test(t)) tvq ??= valeur(l, i);
  });
  const st = sousTotal as Trouve | null, a = tps as Trouve | null, b = tvq as Trouve | null;
  const calcule = st && (a || b) ? st.cents + (a?.cents ?? 0) + (b?.cents ?? 0) : null;
  // Le total : le plus grand montant étiqueté « total » (un total est au moins égal au sous-total).
  const total = totaux.length ? totaux.reduce((x, y) => (y.cents > x.cents ? y : x)) : null;

  if (!total) {
    if (calcule !== null) return { total: calcule, ligne: st!.ligne, calcule, sur: false, raison: "Total introuvable : montant calculé avec le sous-total et les taxes." };
    const tous = l.flatMap((x, i) => montants(x.texte).filter((c) => c > 0).map((c) => ({ cents: c, ligne: i })));
    const max = tous.length ? tous.reduce((x, y) => (y.cents > x.cents ? y : x)) : null;
    return { total: max?.cents ?? null, ligne: max?.ligne ?? null, calcule: null, sur: false, raison: max ? "Aucun « Total » sur le reçu : c'est le plus grand montant lu." : "Aucun montant lu sur ce reçu." };
  }
  if (calcule !== null && Math.abs(calcule - total.cents) > 1) {
    return { total: total.cents, ligne: total.ligne, calcule, sur: false, raison: "Le total lu ne correspond pas au sous-total plus les taxes." };
  }
  const conf = l[total.ligne].confiance;
  if (lu.source === "ocr" && calcule === null && conf !== undefined && conf < 80) {
    return { total: total.cents, ligne: total.ligne, calcule: null, sur: false, raison: "Photo peu lisible : vérifie le montant encadré." };
  }
  return { total: total.cents, ligne: total.ligne, calcule, sur: true, raison: null };
}

// Fournisseur ------------------------------------------------------------------------------------

const MOTS_VIDES = new Set(
  ("facture invoice recu receipt client date total montant taxes taxe numero compte page merci thank paiement payment " +
    "adresse address courriel email telephone phone sous description quantite prix unitaire article articles " +
    "avec pour dans votre vous nous sont from this that your with have will must the and des les une sur par " +
    "qc quebec canada rue avenue boul boulevard suite bureau janvier fevrier mars avril juin juillet aout " +
    "septembre octobre novembre decembre january february march april june july august september october " +
    "november december tps tvq gst qst hst periode period solde balance payer payable due").split(" "),
);

/** Indices d'un reçu : sites web, numéros de taxes du vendeur et mots (sauf ceux de l'entreprise de l'utilisateur). */
export function jetons(texte: string, exclus: string[] = []): Set<string> {
  const t = normaliser(texte);
  const s = new Set<string>();
  for (const m of t.matchAll(/\b(?:www\.)?([a-z0-9-]{2,}\.(?:com|ca|net|org|io|co|qc\.ca|gouv\.qc\.ca))\b/g)) s.add(`web:${m[1]}`);
  for (const m of t.matchAll(/\b(\d{9})\s*rt\s*\d{4}\b/g)) s.add(`tps:${m[1]}`);
  for (const m of t.matchAll(/\b(\d{10})\s*tq\s*\d{4}\b/g)) s.add(`tvq:${m[1]}`);
  for (const m of t.matchAll(/[a-z][a-z'-]{3,}/g)) {
    const mot = m[0].replace(/^['-]+|['-]+$/g, "");
    if (mot.length >= 4 && !MOTS_VIDES.has(mot)) s.add(mot);
  }
  for (const e of exclus) {
    const n = normaliser(e).replace(/\s/g, "");
    if (n) for (const j of [...s]) if (j.endsWith(`:${n}`) || j === n) s.delete(j);
  }
  return s;
}

export type FournisseurConnu = { id: number; nom: string; actif?: boolean };
export type Reconnaissance = { id: number | null; nom: string; sur: boolean; candidats: number[] };

/**
 * Index des fournisseurs appris sur les reçus déjà classés (texte de chaque reçu → son fournisseur).
 * Un indice compte d'autant plus qu'il est propre à un seul fournisseur (fréquence inverse).
 */
export class Reconnaisseur {
  private parFournisseur = new Map<number, { docs: number; freq: Map<string, number> }>();
  private fournisseursAvec = new Map<string, number>();
  constructor(private fournisseurs: FournisseurConnu[], private exclus: string[] = []) {}

  apprendre(fournisseurId: number, texte: string) {
    let f = this.parFournisseur.get(fournisseurId);
    if (!f) this.parFournisseur.set(fournisseurId, (f = { docs: 0, freq: new Map() }));
    f.docs++;
    for (const j of jetons(texte, this.exclus)) {
      const n = f.freq.get(j) ?? 0;
      if (n === 0) this.fournisseursAvec.set(j, (this.fournisseursAvec.get(j) ?? 0) + 1);
      f.freq.set(j, n + 1);
    }
  }

  reconnaitre(texte: string): Reconnaissance {
    const js = jetons(texte, this.exclus);
    const n = Math.max(this.parFournisseur.size, 2);
    const scores = new Map<number, number>();
    for (const [id, f] of this.parFournisseur) {
      let s = 0;
      for (const j of js) {
        const k = f.freq.get(j);
        if (!k) continue;
        const idf = Math.log(n / (this.fournisseursAvec.get(j) ?? 1));
        const fort = j.includes(":") ? 3 : 1;
        s += fort * idf * (k / f.docs);
      }
      if (s > 0) scores.set(id, s);
    }
    // Le nom du fournisseur écrit sur le reçu compte beaucoup (ex. « Hydro Fictif »).
    const tn = ` ${normaliser(texte).replace(/[^a-z0-9]+/g, " ")} `;
    for (const f of this.fournisseurs) {
      const nom = normaliser(f.nom).replace(/[^a-z0-9]+/g, " ").trim();
      if (nom.length >= 4 && tn.includes(` ${nom} `)) scores.set(f.id, (scores.get(f.id) ?? 0) + 6);
    }
    const classes = [...scores].sort((a, b) => b[1] - a[1]);
    const [premier, second] = classes;
    if (!premier) return { id: null, nom: nomProbable(texte), sur: false, candidats: [] };
    const sur = premier[1] >= 4 && (!second || premier[1] >= 1.6 * second[1]);
    const f = this.fournisseurs.find((x) => x.id === premier[0]);
    // Pas sûr : on ne met pas le nom d'un autre fournisseur dans la case ; on propose le nom lu en haut du reçu.
    const nom = sur ? (f?.nom ?? "") : nomProbable(texte) || (f?.nom ?? "");
    return { id: premier[0], nom, sur, candidats: classes.slice(0, 4).map(([id]) => id) };
  }
}

/** Nom proposé pour un fournisseur inconnu : première ligne du haut qui ressemble à un nom. */
export function nomProbable(texte: string): string {
  for (const ligne of texte.split("\n").slice(0, 12)) {
    const l = ligne.trim();
    const n = normaliser(l);
    if (l.length < 3 || l.length > 40 || !/[a-z]{3}/.test(n)) continue;
    if (/^(facture|invoice|recu|receipt|page|date|client|bonjour|merci)\b/.test(n) || /\d{3}/.test(n)) continue;
    return l.replace(/\s+/g, " ");
  }
  return "";
}

// Doublons ---------------------------------------------------------------------------------------

export type DepenseConnue = { id: number; date: string; fournisseur_id: number | null; montant_cents: number };

const jours = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** Dépense déjà inscrite : même fournisseur, même montant, date à 7 jours près. */
export function dejaInscrite(depenses: DepenseConnue[], fournisseurId: number | null, montant: number | null, date: string | null) {
  if (fournisseurId === null || montant === null || !date) return null;
  return depenses.find((d) => d.fournisseur_id === fournisseurId && d.montant_cents === montant && jours(d.date, date) <= 7) ?? null;
}
