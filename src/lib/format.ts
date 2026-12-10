// Formats québécois : 1 234,56 $ · 9,975 % · espaces insécables pour ne jamais couper un montant.

const NBSP = " ";
const FINE = " "; // espace fine insécable (séparateur de milliers de fr-CA)

/** Cents → « 1 234,56 $ ». */
export function argent(cents: number, { signe = false } = {}): string {
  const negatif = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const entier = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const texte = `${entier},${String(abs % 100).padStart(2, "0")}${NBSP}$`;
  if (negatif) return `−${texte}`;
  return signe && cents > 0 ? `+${texte}` : texte;
}

/** « 1 234,56 », « 1234.5 », « 31 421 $ » → cents. null si illisible. */
export function lireArgent(s: string): number | null {
  const net = s.replace(/[\s  $]/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d{0,2})?$/.test(net)) return null;
  const [ent, dec = ""] = net.replace("-", "").split(".");
  const c = Number(ent) * 100 + Number(dec.padEnd(2, "0"));
  return net.startsWith("-") ? -c : c;
}

/** pcm (pour cent mille) → « 9,975 % ». 1/8 (12 500) s'affiche « 12,5 % ». */
export function pourcent(pcm: number): string {
  const v = pcm / 1000;
  const texte = v.toLocaleString("fr-CA", { maximumFractionDigits: 3 }).replace(/[\s ]/g, NBSP);
  return `${texte}${NBSP}%`;
}

/** Texte d'un champ de pourcentage (sans le signe) : 9975 → « 9,975 ». */
export function pourcentChamp(pcm: number): string {
  return (pcm / 1000).toLocaleString("fr-CA", { maximumFractionDigits: 3, useGrouping: false });
}

/** « 9,975 », « 9.975 % », « 1/8 » → pcm. null si illisible ou hors de 0–100 %. */
export function lirePourcent(s: string): number | null {
  const net = s.replace(/[\s  %]/g, "").replace(",", ".");
  const fraction = net.match(/^(\d+)\/(\d+)$/);
  let v: number;
  if (fraction) {
    const d = Number(fraction[2]);
    if (!d) return null;
    v = (Number(fraction[1]) / d) * 100;
  } else if (/^\d+(\.\d{0,3})?$/.test(net)) {
    v = Number(net);
  } else return null;
  const pcm = Math.round(v * 1000);
  return pcm >= 0 && pcm <= 100_000 ? pcm : null;
}

const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « 2026-12-08 » ou « 2026-12-08T13:25:00 » → « 8 déc. 2026 » (ou avec l'heure). */
export function date(iso: string | null | undefined, { heure = false } = {}): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return iso;
  const jour = Number(m[3]);
  const base = `${jour === 1 ? "1er" : jour}${NBSP}${MOIS[Number(m[2]) - 1]}${NBSP}${m[1]}`;
  return heure && m[4] ? `${base}, ${m[4]}${NBSP}h${NBSP}${m[5]}` : base;
}

/** Date courte pour une liste : « 1er déc. » (année masquée si c'est celle affichée), sinon « 1er déc. 2025 ». */
export function dateCourte(iso: string | null | undefined, anneeAffichee: number | null): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const jour = Number(m[3]);
  const base = `${jour === 1 ? "1er" : jour}${NBSP}${MOIS[Number(m[2]) - 1]}`;
  return Number(m[1]) === anneeAffichee ? base : `${base}${NBSP}${m[1]}`;
}

/** Nombre de jours entre une date ISO et aujourd'hui (positif si dans le passé). */
export function joursDepuis(iso: string, aujourdhui = new Date()): number {
  const [a, mo, j] = iso.slice(0, 10).split("-").map(Number);
  const d = Date.UTC(a, mo - 1, j);
  const t = Date.UTC(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate());
  return Math.round((t - d) / 86_400_000);
}

/** Date du jour au format AAAA-MM-JJ (heure locale). */
export function aujourdhuiIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Texte simplifié pour chercher : minuscules, sans accents, tirets et espaces ordinaires. */
export function normaliser(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‐-—−]/g, "-")
    .replace(/[  ]/g, " ");
}

/**
 * Même règle que la recherche du cœur : chaque mot doit être dans le texte, ou (s'il se lit comme un
 * montant, ex. « 98,45 ») égaler l'un des montants en cents.
 */
export function correspond(recherche: string, texte: string, montants: number[] = []): boolean {
  const t = normaliser(texte);
  return normaliser(recherche)
    .replace(/(\d) (?=\d{3}(?!\d))/g, "$1") // « 1 149,75 » : espace des milliers, pas deux mots
    .split(/\s+/)
    .filter(Boolean)
    .every((mot) => {
      if (t.includes(mot)) return true;
      const c = /^\d+([.,]\d{1,2})?$/.test(mot) ? lireArgent(mot) : null;
      return c !== null && montants.some((m) => Math.abs(m) === c);
    });
}

/** Quantité en millièmes → « 1,25 ». */
export function quantite(milli: number): string {
  return (milli / 1000).toLocaleString("fr-CA", { maximumFractionDigits: 3 }).replace(/[\s ]/g, NBSP);
}

/** Initiales d'un nom : « Élodie Exemple » → « ÉE ». */
export function initiales(nom: string): string {
  const mots = nom.replace(/[^\p{L}\p{N}\s-]/gu, "").split(/[\s-]+/).filter(Boolean);
  return ((mots[0]?.[0] ?? "") + (mots.length > 1 ? mots[mots.length - 1][0] : (mots[0]?.[1] ?? ""))).toUpperCase();
}

/** Octets → « 3,4 Mo ». */
export function taille(octets: number): string {
  if (octets < 1024) return `${octets}${NBSP}o`;
  if (octets < 1024 ** 2) return `${(octets / 1024).toLocaleString("fr-CA", { maximumFractionDigits: 0 })}${NBSP}ko`;
  return `${(octets / 1024 ** 2).toLocaleString("fr-CA", { maximumFractionDigits: 1 })}${NBSP}Mo`;
}

export { NBSP, FINE };
