// Petite mise en page PDF pour les rapports et le dossier de vérification : titres, paragraphes et tableaux,
// sur des pages Lettre, avec le numéro de page. Polices standard (Helvetica) : rien à embarquer, et le
// fichier s'ouvre partout. Les caractères absents de ces polices sont remplacés (espace fine → espace).
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from "pdf-lib";

const LARGEUR = 612;
const HAUTEUR = 792;
const MARGE = 54;
const UTILE = LARGEUR - 2 * MARGE;
const NOIR = rgb(0.094, 0.094, 0.106);
const DOUX = rgb(0.443, 0.443, 0.478);
const ACCENT = rgb(0.31, 0.275, 0.898);
const TRAIT = rgb(0.925, 0.925, 0.937);
const FOND = rgb(0.969, 0.969, 0.973);

export type Colonne = { titre: string; largeur: number; droite?: boolean };
export type Cellule = string | { texte: string; gras?: boolean; doux?: boolean };
export type LigneTableau = Cellule[] | { groupe: string } | { total: Cellule[] };

// Codes plutôt que caractères : les espaces insécables ne survivent pas à tous les outils d'envoi.
const c = (n: number) => String.fromCharCode(n);
const NBSP = c(0xa0);
const REMPLACEMENTS: Record<string, string> = {
  [c(0x202f)]: NBSP, [c(0x2009)]: " ", [c(0x2212)]: "-", [c(0x2010)]: "-", [c(0x2011)]: "-", [c(0x2248)]: "~", [c(0x2192)]: "->", [c(0x2713)]: "x",
};

export class DocumentPdf {
  private constructor(
    private doc: PDFDocument,
    private normal: PDFFont,
    private gras: PDFFont,
    private pied: string,
  ) {}
  private page!: PDFPage;
  private y = 0;
  private jeu!: Set<number>;

  static async creer(titreDocument: string, pied: string): Promise<DocumentPdf> {
    const doc = await PDFDocument.create();
    doc.setTitle(titreDocument);
    doc.setCreator("Comptabilité");
    doc.setProducer("Comptabilité");
    const d = new DocumentPdf(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), pied);
    d.jeu = new Set(d.normal.getCharacterSet());
    d.nouvellePage();
    return d;
  }

  /** Remplace les caractères que la police standard ne sait pas écrire. */
  propre(t: string): string {
    return [...t.normalize("NFC")].map((c) => (c === "\n" || this.jeu.has(c.codePointAt(0)!) ? c : (REMPLACEMENTS[c] ?? "?"))).join("");
  }

  private nouvellePage() {
    this.page = this.doc.addPage([LARGEUR, HAUTEUR]);
    this.y = HAUTEUR - MARGE;
  }

  /** Garde `h` points libres, sinon passe à la page suivante. */
  private place(h: number): boolean {
    if (this.y - h < MARGE + 20) {
      this.nouvellePage();
      return true;
    }
    return false;
  }

  private ecrire(t: string, x: number, taille: number, { gras = false, couleur = NOIR, droite = false } = {}) {
    const f = gras ? this.gras : this.normal;
    const s = this.propre(t);
    const w = f.widthOfTextAtSize(s, taille);
    this.page.drawText(s, { x: droite ? x - w : x, y: this.y, size: taille, font: f, color: couleur });
  }

  /** Coupe un texte en lignes de largeur `max`. */
  private couper(t: string, taille: number, max: number, gras = false): string[] {
    const f = gras ? this.gras : this.normal;
    const lignes: string[] = [];
    for (const para of this.propre(t).split("\n")) {
      let l = "";
      for (const mot of para.split(" ")) {
        const essai = l ? `${l} ${mot}` : mot;
        if (f.widthOfTextAtSize(essai, taille) <= max || !l) l = essai;
        else {
          lignes.push(l);
          l = mot;
        }
      }
      lignes.push(l);
    }
    return lignes;
  }

  titre(t: string, sousTitre?: string) {
    this.place(50);
    this.ecrire(t, MARGE, 20, { gras: true });
    this.y -= 18;
    if (sousTitre) {
      this.ecrire(sousTitre, MARGE, 10, { couleur: DOUX });
      this.y -= 14;
    }
    this.y -= 8;
  }

  section(t: string) {
    this.place(44);
    this.y -= 8;
    this.ecrire(t, MARGE, 13, { gras: true });
    this.y -= 16;
  }

  paragraphe(t: string, { taille = 10, doux = false, gras = false } = {}) {
    for (const l of this.couper(t, taille, UTILE, gras)) {
      this.place(taille + 4);
      this.ecrire(l, MARGE, taille, { couleur: doux ? DOUX : NOIR, gras });
      this.y -= taille + 4;
    }
    this.y -= 4;
  }

  /** Encadré gris d'une ligne ou deux (ex. résultat d'un calcul). */
  encadre(t: string) {
    const lignes = this.couper(t, 10.5, UTILE - 20, true);
    const h = lignes.length * 15 + 12;
    this.place(h + 6);
    this.page.drawRectangle({ x: MARGE, y: this.y - h + 12, width: UTILE, height: h, color: FOND });
    this.y -= 4;
    for (const l of lignes) {
      this.ecrire(l, MARGE + 10, 10.5, { gras: true, couleur: ACCENT });
      this.y -= 15;
    }
    this.y -= 10;
  }

  /** Tableau : la somme des largeurs (en fractions) vaut 1. Les en-têtes se répètent à chaque page. */
  tableau(colonnes: Colonne[], lignes: LigneTableau[]) {
    const xs: number[] = [];
    let x = MARGE;
    for (const c of colonnes) {
      xs.push(x);
      x += c.largeur * UTILE;
    }
    const entete = () => {
      this.place(22);
      colonnes.forEach((c, i) => this.ecrire(c.titre, c.droite ? xs[i] + c.largeur * UTILE - 4 : xs[i] + 4, 8.5, { gras: true, couleur: DOUX, droite: c.droite }));
      this.y -= 6;
      this.page.drawLine({ start: { x: MARGE, y: this.y }, end: { x: MARGE + UTILE, y: this.y }, thickness: 0.8, color: TRAIT });
      this.y -= 12;
    };
    entete();
    for (const l of lignes) {
      if ("groupe" in l) {
        if (this.place(36)) entete();
        this.y -= 2;
        this.page.drawRectangle({ x: MARGE, y: this.y - 4, width: UTILE, height: 15, color: FOND });
        this.ecrire(l.groupe.toUpperCase(), MARGE + 4, 8, { gras: true, couleur: DOUX });
        this.y -= 16;
        continue;
      }
      const cellules = "total" in l ? l.total : l;
      const total = "total" in l;
      const textes = cellules.map((c, i) => {
        const t = typeof c === "string" ? c : c.texte;
        return colonnes[i].droite ? [this.propre(t)] : this.couper(t, 9, colonnes[i].largeur * UTILE - 8, total || (typeof c !== "string" && !!c.gras));
      });
      const h = Math.max(...textes.map((t) => t.length)) * 12;
      if (this.place(h + 6)) entete();
      if (total) {
        this.page.drawLine({ start: { x: MARGE, y: this.y + 10 }, end: { x: MARGE + UTILE, y: this.y + 10 }, thickness: 0.8, color: NOIR });
      }
      cellules.forEach((c, i) => {
        const gras = total || (typeof c !== "string" && !!c.gras);
        const couleur = typeof c !== "string" && c.doux ? DOUX : NOIR;
        const col = colonnes[i];
        textes[i].forEach((t, k) => {
          const y = this.y;
          this.y -= k * 12;
          this.ecrire(t, col.droite ? xs[i] + col.largeur * UTILE - 4 : xs[i] + 4, 9, { gras, couleur, droite: col.droite });
          this.y = y;
        });
      });
      this.y -= h;
      this.page.drawLine({ start: { x: MARGE, y: this.y + 8 }, end: { x: MARGE + UTILE, y: this.y + 8 }, thickness: 0.4, color: TRAIT });
      this.y -= 3;
    }
    this.y -= 8;
  }

  async octets(): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => {
      const t = this.propre(`${this.pied} · page ${i + 1} sur ${pages.length}`);
      p.drawText(t, { x: MARGE, y: MARGE - 22, size: 8, font: this.normal, color: DOUX });
    });
    return this.doc.save();
  }
}
