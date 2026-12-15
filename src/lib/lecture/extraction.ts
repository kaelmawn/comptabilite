// Lecture d'un reçu, partie « navigateur » : texte d'un PDF (pdf.js), OCR d'une photo ou d'un PDF image
// (Tesseract, français et anglais), aperçu de la première page. Tout se fait sur l'ordinateur : les moteurs
// et les langues sont servis par l'app (voir vite.config.ts), rien n'est envoyé ni téléchargé.
import type { Boite, Ligne, Lu } from "./analyse";

export type Sorte = "pdf" | "image";
export const sorteDe = (nom: string): Sorte | null =>
  /\.pdf$/i.test(nom) ? "pdf" : /\.(jpe?g|png)$/i.test(nom) ? "image" : null;

const ORIGINE = () => location.origin;

// pdf.js -----------------------------------------------------------------------------------------

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: Promise<PdfJs> | null = null;
function chargerPdfJs(): Promise<PdfJs> {
  pdfjs ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([p, w]) => {
    p.GlobalWorkerOptions.workerSrc = w.default;
    return p;
  });
  return pdfjs;
}

async function ouvrirPdf(octets: Uint8Array) {
  const p = await chargerPdfJs();
  return p.getDocument({
    data: octets.slice(), // pdf.js garde le tableau : on lui en donne une copie
    cMapUrl: `${ORIGINE()}/pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ORIGINE()}/pdfjs/standard_fonts/`,
    wasmUrl: `${ORIGINE()}/pdfjs/wasm/`,
  }).promise;
}

/** Texte des deux premières pages, regroupé en lignes (même hauteur sur la page), avec leur zone. */
async function textePdf(doc: Awaited<ReturnType<typeof ouvrirPdf>>): Promise<Ligne[]> {
  const lignes: Ligne[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, 2); n++) {
    const page = await doc.getPage(n);
    const vue = page.getViewport({ scale: 1 });
    const contenu = await page.getTextContent();
    type Morceau = { x: number; y: number; l: number; h: number; t: string };
    const morceaux: Morceau[] = [];
    for (const it of contenu.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      const [x, y] = vue.convertToViewportPoint(it.transform[4], it.transform[5]);
      const h = Math.abs(it.transform[3]) || it.height || 10;
      morceaux.push({ x, y: y - h, l: it.width, h, t: it.str });
    }
    morceaux.sort((a, b) => a.y - b.y || a.x - b.x);
    const groupes: Morceau[][] = [];
    for (const m of morceaux) {
      const g = groupes[groupes.length - 1];
      if (g && Math.abs(g[0].y - m.y) < Math.max(3, m.h * 0.5)) g.push(m);
      else groupes.push([m]);
    }
    for (const g of groupes) {
      g.sort((a, b) => a.x - b.x);
      const x0 = Math.min(...g.map((m) => m.x)), x1 = Math.max(...g.map((m) => m.x + m.l));
      const y0 = Math.min(...g.map((m) => m.y)), y1 = Math.max(...g.map((m) => m.y + m.h));
      const boite: Boite = { page: n, x: x0 / vue.width, y: y0 / vue.height, l: (x1 - x0) / vue.width, h: (y1 - y0) / vue.height };
      lignes.push({ texte: g.map((m) => m.t).join("  ").replace(/\s{3,}/g, "  "), boite });
    }
  }
  return lignes;
}

/** Dessine une page de PDF dans un canevas (aperçu, ou image à passer à l'OCR). */
export async function dessinerPagePdf(octets: Uint8Array, toile: HTMLCanvasElement, largeur: number, page = 1) {
  const doc = await ouvrirPdf(octets);
  try {
    const p = await doc.getPage(Math.min(page, doc.numPages));
    const base = p.getViewport({ scale: 1 });
    const vue = p.getViewport({ scale: largeur / base.width });
    toile.width = Math.round(vue.width);
    toile.height = Math.round(vue.height);
    await p.render({ canvas: toile, viewport: vue }).promise;
    return { pages: doc.numPages };
  } finally {
    await doc.destroy();
  }
}

// Tesseract --------------------------------------------------------------------------------------

type Travailleur = import("tesseract.js").Worker;
let travailleur: Promise<Travailleur> | null = null;
function ocr(): Promise<Travailleur> {
  travailleur ??= import("tesseract.js").then((t) =>
    t.createWorker(["fra", "eng"], t.OEM.LSTM_ONLY, {
      workerPath: `${ORIGINE()}/ocr/worker.min.js`,
      corePath: `${ORIGINE()}/ocr/tesseract-core-simd-lstm.wasm.js`,
      langPath: `${ORIGINE()}/ocr/langues`,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: "none",
    }),
  );
  travailleur.catch(() => (travailleur = null));
  return travailleur;
}

/** Lignes reconnues dans une image (canevas), avec leur zone et la confiance de Tesseract (0–100). */
async function lignesOcr(image: HTMLCanvasElement, page: number): Promise<Ligne[]> {
  const w = await ocr();
  const { data } = await w.recognize(image, {}, { text: true, blocks: true });
  const lignes: Ligne[] = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const t = l.text.trim();
        if (!t) continue;
        lignes.push({
          texte: t,
          confiance: l.confidence,
          boite: {
            page,
            x: l.bbox.x0 / image.width,
            y: l.bbox.y0 / image.height,
            l: (l.bbox.x1 - l.bbox.x0) / image.width,
            h: (l.bbox.y1 - l.bbox.y0) / image.height,
          },
        });
      }
  return lignes;
}

/** Une photo, redressée selon son orientation, réduite à 2 400 px de large au plus (assez pour l'OCR). */
async function toileImage(octets: Uint8Array, nom: string): Promise<HTMLCanvasElement> {
  const type = /\.png$/i.test(nom) ? "image/png" : "image/jpeg";
  const bmp = await createImageBitmap(new Blob([octets.slice()], { type }), { imageOrientation: "from-image" });
  const r = Math.min(1, 2400 / bmp.width);
  const toile = document.createElement("canvas");
  toile.width = Math.round(bmp.width * r);
  toile.height = Math.round(bmp.height * r);
  toile.getContext("2d")!.drawImage(bmp, 0, 0, toile.width, toile.height);
  bmp.close();
  return toile;
}

/** Lit un reçu : texte du PDF, sinon OCR (PDF image ou photo). */
export async function lire(octets: Uint8Array, nom: string): Promise<Lu> {
  const sorte = sorteDe(nom);
  if (sorte === "image") {
    const lignes = await lignesOcr(await toileImage(octets, nom), 1);
    return { source: lignes.length ? "ocr" : "vide", lignes };
  }
  if (sorte !== "pdf") return { source: "vide", lignes: [] };
  const doc = await ouvrirPdf(octets);
  let lignes: Ligne[];
  let pages = 1;
  try {
    lignes = await textePdf(doc);
    pages = doc.numPages;
  } finally {
    await doc.destroy();
  }
  if (lignes.map((l) => l.texte).join("").replace(/\s/g, "").length >= 40) return { source: "pdf", lignes };
  // PDF image (scan) : OCR de la première page (et de la deuxième s'il y en a une).
  const tout: Ligne[] = [];
  for (let n = 1; n <= Math.min(pages, 2); n++) {
    const toile = document.createElement("canvas");
    await dessinerPagePdf(octets, toile, 2000, n);
    tout.push(...(await lignesOcr(toile, n)));
  }
  return { source: tout.length ? "ocr" : "vide", lignes: tout };
}

/** Texte seul d'un PDF (apprentissage des fournisseurs sur les reçus déjà classés : rapide, sans OCR). */
export async function textePdfSeul(octets: Uint8Array): Promise<string> {
  const doc = await ouvrirPdf(octets);
  try {
    return (await textePdf(doc)).map((l) => l.texte).join("\n");
  } finally {
    await doc.destroy();
  }
}
