import { describe, expect, it } from "vitest";
import type { Categorie, Depense, Facture, Fournisseur } from "./api";
import {
  acomptesVerses, anneeFiscale, csv, etatResultats, memeDate, methodeRapide, nombreCsv, pourcentEffectif,
  revenusParAnnee, verifierAnnee,
} from "./rapports";
import { calcul } from "./saisie";

const af = anneeFiscale([], 2026);
const cat = (id: number, nom: string, groupe: Categorie["groupe"], ligne: string, archivee = false, ded = 100000): Categorie => ({
  id, nom, groupe, archivee, pro_pcm: groupe === "residence" ? 12500 : 100000, menage_pcm: groupe === "residence" ? 50000 : 100000,
  deductible_pcm: ded, ligne_t2125: ligne,
});
const categories = [
  cat(1, "Publicité", "entreprise", "8521"), cat(2, "Fournitures", "entreprise", "8811"), cat(3, "Téléphone", "entreprise", "9220"),
  cat(4, "Autres (Formation)", "entreprise", "9270"), cat(5, "Électricité", "residence", "9945"), cat(6, "Assurances", "residence", "9945"),
  cat(7, "Intérêts hypothécaires", "residence", "9945"), cat(8, "Impôts fonciers", "residence", "9945"),
  cat(9, "Autres - Résidence (Internet)", "residence", "9945"), cat(12, "Repas (50 %)", "entreprise", "8523", true, 50000),
];
let n = 0;
function dep(date: string, categorie_id: number, montant: number, o: Partial<Depense> = {}): Depense {
  const c = categories.find((x) => x.id === categorie_id)!;
  const menage = o.menage_pcm ?? 100000;
  const pro = o.pro_pcm ?? c.pro_pcm;
  const k = calcul(montant, menage, pro, c.deductible_pcm);
  return {
    id: ++n, date, fournisseur_id: null, fournisseur: null, categorie_id, categorie: c.nom, groupe: c.groupe, montant_cents: montant,
    menage_pcm: menage, pro_pcm: pro, deductible_pcm: c.deductible_pcm, ma_part_cents: k.maPart, deductible_cents: k.deductible,
    note: null, origine: "qb", recus: 1, recu_a_confirmer: false, ...o,
  };
}
function fac(date: string, st: number, tps: number, tvq: number, o: Partial<Facture> = {}): Facture {
  return {
    id: ++n, type: "facture", numero: n, date, echeance: null, client_id: 1, client: "Client", statut: "payee", date_paiement: date,
    sous_total_cents: st, tps_cents: tps, tvq_cents: tvq, total_cents: st + tps + tvq, taxes_incluses: false, note_client: null,
    origine: "qb", pdf_id: null, ...o,
  };
}

describe("méthode rapide", () => {
  it("exemple du cahier : V = 60 000 $", () => {
    const r = methodeRapide({ ventes: 6_000_000, tps: 300_000, tvq: 598_500 }, af);
    expect(r.tps).toEqual({ percue: 300_000, base: 6_300_000, brut: 226_800, credit: 30_000, net: 196_800, gain: 103_200 });
    expect(r.tvq).toEqual({ percue: 598_500, base: 6_598_500, brut: 435_501, credit: 31_421, net: 404_080, gain: 194_420 });
  });
  it("au-dessus du plafond, arrondi au cent à chaque étape", () => {
    const r = methodeRapide({ ventes: 4_812_345, tps: 240_617, tvq: 480_031 }, af);
    expect([r.tps.base, r.tps.brut, r.tps.credit, r.tps.net]).toEqual([5_052_962, 181_907, 30_000, 151_907]);
    expect([r.tvq.base, r.tvq.brut, r.tvq.credit, r.tvq.net]).toEqual([5_292_376, 349_297, 31_421, 317_876]);
    expect(r.gain).toBe(250_865);
  });
  it("sous le plafond, le crédit porte sur toute la base", () => {
    const r = methodeRapide({ ventes: 1_000_000, tps: 50_000, tvq: 99_750 }, af);
    expect(r.tps.credit).toBe(10_500);
    expect(r.tvq.credit).toBe(10_998);
  });
});

describe("état des résultats", () => {
  const factures = [
    fac("2026-03-01", 4_000_000, 200_000, 399_000),
    fac("2026-11-01", 812_345, 40_617, 81_031),
    fac("2026-12-01", 100_000, 5_000, 9_975, { statut: "annulee" }),
    fac("2026-12-02", 100_000, 5_000, 9_975, { statut: "brouillon" }),
  ];
  const depenses = [
    dep("2026-02-01", 1, 61_234), dep("2026-02-01", 2, 43_210), dep("2026-03-01", 4, 15_000),
    dep("2026-04-01", 5, 80_000), dep("2026-04-01", 6, 50_000), dep("2026-04-01", 9, 60_008),
    // 2025 : téléphone, hypothèque et impôts fonciers (montants complets, part du ménage 50 %).
    dep("2025-06-01", 3, 30_000), dep("2025-12-31", 7, 1_200_000, { menage_pcm: 50000 }), dep("2025-12-31", 8, 300_000, { menage_pcm: 50000 }),
  ];
  const base = { annee: 2026, annees: [af], factures, depenses, categories, immobilisations: [] };

  it("bénéfice estimé : revenus + gain − entreprise − résidence, catégories vides estimées d'après l'an dernier", () => {
    const e = etatResultats({ ...base, estimer: true });
    expect(e.revenus).toBe(4_812_345);
    expect(e.gain).toBe(250_865);
    expect(e.totalEntreprise).toBe(149_444);
    expect(e.residence.map((l) => l.part)).toEqual([10_000, 6_250, 75_000, 18_750, 7_501]);
    expect(e.benefice).toBe(4_796_265);
    expect(e.estimations).toBe(true);
    const tel = e.entreprise.find((l) => l.poste === "Téléphone")!;
    expect([tel.estimeDe, tel.part]).toEqual([2025, 30_000]);
    const hyp = e.residence.find((l) => l.poste === "Intérêts hypothécaires")!;
    expect([hyp.maPart, pourcentEffectif(hyp)]).toEqual([600_000, 12_500]);
    // Catégorie archivée sans dépense cette année : absente.
    expect(e.entreprise.some((l) => l.poste === "Repas (50 %)")).toBe(false);
  });

  it("sans estimation, les catégories vides restent à 0", () => {
    const e = etatResultats({ ...base, estimer: false });
    expect(e.entreprise.find((l) => l.poste === "Téléphone")!.part).toBe(0);
    expect(e.benefice).toBe(4_796_265 + 30_000 + 75_000 + 18_750);
    expect(e.estimations).toBe(false);
  });

  it("repas à 50 %, DPA à la ligne 9936", () => {
    const e = etatResultats({
      ...base, estimer: false, depenses: [dep("2026-05-05", 12, 6_000)],
      immobilisations: [{ id: 1, description: "Ordinateur", date_achat: "2025-01-01", cout_cents: 200_000, categorie_dpa: "50", pro_pcm: 100000, depense_id: null, note: null, dpa: [{ annee: 2026, dpa_cents: 55_000 }, { annee: 2025, dpa_cents: 1 }] }],
    });
    const repas = e.entreprise.find((l) => l.poste === "Repas (50 %)")!;
    expect([repas.maPart, repas.part, pourcentEffectif(repas)]).toEqual([6_000, 3_000, 50_000]);
    expect(e.dpa).toBe(55_000);
  });

  it("le bureau à domicile ne crée pas de perte : l'excédent est reporté", () => {
    const e = etatResultats({
      ...base, estimer: false, factures: [fac("2026-01-10", 100_000, 5_000, 9_975)],
      depenses: [dep("2026-01-10", 2, 90_000), dep("2026-02-01", 7, 1_000_000, { menage_pcm: 50000 })],
    });
    const avant = 100_000 + e.gain - 90_000;
    expect(e.residenceDeduite).toBe(avant);
    expect(e.residenceReportee).toBe(62_500 - avant);
    expect(e.benefice).toBe(0);
  });
});

describe("acomptes et revenus par année", () => {
  it("additionne seulement les acomptes payés de l'année", () => {
    const a = (organisme: "TVQ" | "RQ" | "ARC", montant: number | null, paye: boolean, annee = 2026) => ({
      id: ++n, annee, organisme, periode: null, echeance_officielle: null, date_prevue: null, montant_suggere_cents: null,
      montant_cents: montant, date_paiement: null, paye, note: null,
    });
    const t = acomptesVerses([a("TVQ", 90_000, true), a("TVQ", 110_000, true), a("TVQ", 30_000, true), a("TVQ", null, false),
      a("RQ", 400_000, true), a("RQ", 400_000, true), a("ARC", 120_000, true), a("ARC", 120_000, true), a("ARC", 50_000, true, 2025)], 2026);
    expect(t).toEqual({ TVQ: 230_000, RQ: 800_000, ARC: 240_000, TPS: 0 });
  });
  it("revenus par année (années vides comprises) et même date l'an dernier", () => {
    const f = [fac("2024-02-01", 1_000, 0, 0), fac("2026-01-05", 3_000, 0, 0), fac("2026-12-20", 5_000, 0, 0),
      fac("2025-12-15", 2_000, 0, 0), fac("2025-12-16", 7_000, 0, 0), fac("2026-06-01", 100, 0, 0, { statut: "annulee" })];
    expect(revenusParAnnee(f)).toEqual([{ annee: 2024, total: 1_000 }, { annee: 2025, total: 9_000 }, { annee: 2026, total: 8_000 }]);
    expect(memeDate(f, 2026, "2026-12-15")).toEqual({ actuel: 3_000, precedent: 2_000, ecart: 0.5 });
    expect(memeDate(f, 2024, "2024-02-29").precedent).toBe(0);
  });
});

describe("vérifier l'année", () => {
  const four = (id: number, nom: string, mensuel: Fournisseur["mensuel"] = "auto"): Fournisseur => ({
    id, nom, categorie: null, categorie_id: null, menage_pcm: null, pro_pcm: null, adresse: null, courriel: null, telephone: null,
    note: null, actif: true, depenses: 0, total_cents: 0, derniere_date: null, mensuel,
  });
  const fournisseurs = [four(1, "Mobile"), four(2, "Hydro"), four(3, "Papeterie"), four(4, "Ancien loyer"), four(5, "Arrêté", "termine")];
  const f = (id: number) => ({ fournisseur_id: id, fournisseur: fournisseurs[id - 1].nom });
  const mois = (a: number, m: number, j = 2) => `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
  const depenses: Depense[] = [
    // Mobile : tous les mois sauf mai 2026 ; dernière le 2 nov. (on est le 15 déc. : décembre pas encore en retard).
    ...[...Array(12).keys()].map((i) => dep(mois(2025, i + 1), 3, 2_299, f(1))),
    ...[1, 2, 3, 4, 6, 7, 8, 9, 10, 11].map((m) => dep(mois(2026, m), 3, 2_299, f(1))),
    // Hydro aux deux mois, complet.
    ...[1, 3, 5, 7, 9, 11].flatMap((m) => [dep(mois(2025, m, 10), 5, 15_000, f(2)), dep(mois(2026, m, 10), 5, 15_000, f(2))]),
    // Papeterie : doublon, une dépense en Publicité (inhabituelle), sans reçus.
    dep("2026-03-03", 2, 4_887, { ...f(3), recus: 0 }), dep("2026-03-06", 2, 4_887, { ...f(3), recus: 0 }),
    dep("2026-05-01", 2, 1_000, f(3)), dep("2026-06-01", 2, 1_000, f(3)), dep("2026-07-01", 1, 9_900, f(3)),
    // Loyer arrêté en 2024 : rien à signaler en 2026.
    ...[...Array(12).keys()].map((i) => dep(mois(2024, i + 1), 5, 80_000, f(4))),
    // Fournisseur « terminé » : ignoré même s'il manque des mois.
    ...[1, 2, 3, 8].map((m) => dep(mois(2026, m), 2, 500, f(5))),
    // Catégorie vide en 2026 : impôts fonciers 2025.
    dep("2025-12-31", 8, 300_000, { menage_pcm: 50000 }),
  ];
  const factures = [
    fac("2026-05-07", 100_000, 5_000, 9_975, { statut: "envoyee", numero: 100001 }),
    fac("2026-12-01", 100_000, 5_000, 9_975, { statut: "envoyee", numero: 100002 }),
  ];
  const points = verifierAnnee({ annee: 2026, depenses, factures, fournisseurs, categories, aujourdhui: "2026-12-15" });
  const titres = (g: string) => points.filter((p) => p.genre === g).map((p) => p.titre.replace(/\s/g, " "));

  it("trouve chaque genre de point, une seule fois", () => {
    expect(titres("sans_recu")).toEqual(["Papeterie : 2 dépenses sans reçu"]);
    expect(points.find((p) => p.genre === "sans_recu")!.cle).toBe("2026:sans_recu:f3:2");
    expect(titres("doublon")).toEqual(["Papeterie : 48,87 $ deux fois"]);
    expect(titres("mensuel")).toEqual(["Mobile : rien d'inscrit entre le 2 avr. 2026 et le 2 juin 2026"]);
    expect(titres("categorie")).toEqual(["Papeterie : Publicité le 1er juil. 2026"]);
    expect(titres("absente")).toEqual(["Impôts fonciers : aucune dépense en 2026"]);
    expect(titres("impayee")).toEqual(["Facture 100001 · Client"]);
    expect(new Set(points.map((p) => p.cle)).size).toBe(points.length);
  });

  it("année terminée : signale le mois manquant à la fin seulement si le fournisseur continue", () => {
    const d = [...depenses.filter((x) => !(x.fournisseur_id === 1 && x.date >= "2025-11-01")), dep("2026-01-02", 3, 2_299, f(1))];
    const p = verifierAnnee({ annee: 2025, depenses: d, factures: [], fournisseurs, categories, aujourdhui: "2026-12-15" });
    expect(p.filter((x) => x.genre === "mensuel").map((x) => x.titre.replace(/\s/g, " "))).toEqual([
      "Mobile : rien d'inscrit entre le 2 oct. 2025 et le 2 janv. 2026",
    ]);
  });
});

describe("CSV", () => {
  it("point-virgule, virgule décimale, BOM, guillemets au besoin", () => {
    expect(nombreCsv(114_975)).toBe("1149,75");
    expect(nombreCsv(-5)).toBe("-0,05");
    const t = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csv([["Poste", "Montant"], ['Repas "affaires"; client', nombreCsv(6_000)]]));
    expect(t).toBe(String.fromCharCode(0xfeff) + 'Poste;Montant\r\n"Repas ""affaires""; client";60,00\r\n');
  });
});

describe("documents", () => {
  it("produit le rapport PDF et les fichiers du dossier", async () => {
    const { rapportPdf, fichiersDossier, csvOnglet } = await import("./documents");
    const { PDFDocument } = await import("pdf-lib");
    const factures = [fac("2026-03-01", 100_000, 5_000, 9_975), fac("2026-12-01", 50_000, 2_500, 4_988, { statut: "envoyee" })];
    const depenses = [dep("2026-02-01", 2, 4_887, { fournisseur: `Papeterie ${String.fromCharCode(0x2212)} fine${String.fromCharCode(0x202f)}espace ${String.fromCharCode(0x2248)}` }), dep("2026-04-01", 7, 900_000, { menage_pcm: 50000, recus: 0 })];
    const etat = etatResultats({ annee: 2026, annees: [af], factures, depenses, categories, immobilisations: [], estimer: false });
    const acomptes = [{ id: 1, annee: 2026, organisme: "TVQ" as const, periode: "T1", echeance_officielle: null, date_prevue: "2026-04-07", montant_suggere_cents: null, montant_cents: 1_000, date_paiement: "2026-04-07", paye: true, note: null }];
    const c = { annee: 2026, entreprise: "", etat, acomptes, immobilisations: [], factures, depenses, aujourdhui: "2026-12-15" };
    const pdf = await rapportPdf(c);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const plan = [{ depense_id: depenses[0].id, facture_id: null, piece_id: 1, chemin: "Reçus/Fournitures/2026-02-01 Papeterie 48,87.pdf" }];
    const f = await fichiersDossier(c, plan);
    expect(f.map((x) => x.nom)).toEqual(["Sommaire.pdf", "État des résultats.pdf", "TPS-TVQ méthode rapide.pdf", "Acomptes.pdf", "Factures.csv", "Dépenses.csv", "Dépenses.pdf"]);
    for (const x of f.filter((x) => x.nom.endsWith(".pdf"))) expect((await PDFDocument.load(x.octets)).getPageCount()).toBeGreaterThan(0);
    const dcsv = new TextDecoder().decode(f.find((x) => x.nom === "Dépenses.csv")!.octets);
    expect(dcsv).toContain("Reçus/Fournitures/2026-02-01 Papeterie 48,87.pdf");
    expect(new TextDecoder().decode(csvOnglet("etat", c))).toContain("Bénéfice net");
  });
});
