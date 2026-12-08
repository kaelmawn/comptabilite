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

/** Octets → « 3,4 Mo ». */
export function taille(octets: number): string {
  if (octets < 1024) return `${octets}${NBSP}o`;
  if (octets < 1024 ** 2) return `${(octets / 1024).toLocaleString("fr-CA", { maximumFractionDigits: 0 })}${NBSP}ko`;
  return `${(octets / 1024 ** 2).toLocaleString("fr-CA", { maximumFractionDigits: 1 })}${NBSP}Mo`;
}

export { NBSP, FINE };
