import { describe, expect, it } from "vitest";
import type { Acompte, AnneeFiscale, Categorie, Depense, Facture, Fournisseur } from "./api";
import { anneeFiscale } from "./rapports";
import {
  aPayer, dernieresDepenses, echeanceLegale, echeancier, finAnnee, impayees, miseDeCote, projection, recurrentesAVenir, resteAnneePrecedente,
  revenusParMois, suggestionTvq, trimestresTvq, type DonneesTableau,
} from "./tableau";

const annees: AnneeFiscale[] = [{ ...anneeFiscale([], 2026), taux_confirmes: true }];
const cat = (id: number, nom: string, groupe: Categorie["groupe"]): Categorie => ({
  id, nom, groupe, archivee: false, pro_pcm: groupe === "residence" ? 12500 : 100000, menage_pcm: 100000, deductible_pcm: 100000, ligne_t2125: null,
});
const categories = [cat(1, "Fournitures", "entreprise"), cat(7, "Intérêts hypothécaires", "residence"), cat(8, "Impôts fonciers", "residence")];
let n = 0;
function fac(date: string, st: number, tps: number, tvq: number, o: Partial<Facture> = {}): Facture {
  return {
    id: ++n, type: "facture", numero: 234000 + n, date, echeance: null, client_id: 1, client: "Client", statut: "payee", date_paiement: date,
    sous_total_cents: st, tps_cents: tps, tvq_cents: tvq, total_cents: st + tps + tvq, taxes_incluses: false, note_client: null,
    origine: "qb", pdf_id: null, ...o,
  };
}
function dep(date: string, categorie_id: number, deductible: number, o: Partial<Depense> = {}): Depense {
  const c = categories.find((x) => x.id === categorie_id)!;
  return {
    id: ++n, date, fournisseur_id: null, fournisseur: null, categorie_id, categorie: c.nom, groupe: c.groupe, montant_cents: deductible,
    menage_pcm: 100000, pro_pcm: 100000, deductible_pcm: 100000, ma_part_cents: deductible, deductible_cents: deductible,
    note: null, origine: "app", recus: 1, recu_a_confirmer: false, ...o,
  };
}
let idA = 0;
function acompte(annee: number, organisme: Acompte["organisme"], periode: string, montant: number | null, date: string | null, paye = true, o: Partial<Acompte> = {}): Acompte {
  return {
    id: ++idA, annee, organisme, periode, echeance_officielle: null, date_prevue: date, montant_suggere_cents: null, montant_cents: montant,
    date_paiement: paye ? date : null, paye, note: null, ...o,
  };
}

// Année fictive : une seule facture, datée de décembre (TPS nette 1 519,07 $, TVQ nette 3 178,76 $, gain 2 508,65 $).
const ventes2026 = fac("2026-12-01", 4_812_345, 240_617, 480_031);
const acomptes2026 = [
  acompte(2026, "TVQ", "T1", 90_000, "2026-04-07"), acompte(2026, "TVQ", "T2", 110_000, "2026-07-07"), acompte(2026, "TVQ", "T3", 30_000, "2026-10-07"),
  acompte(2026, "TVQ", "T4", null, "2027-01-07", false, { montant_suggere_cents: 87_000 }),
  acompte(2026, "RQ", "sept.", 400_000, "2026-09-07"), acompte(2026, "RQ", "déc.", 400_000, "2026-12-07"),
  acompte(2026, "ARC", "sept.", 120_000, "2026-09-07"), acompte(2026, "ARC", "déc.", 120_000, "2026-12-07"),
];
// Bénéfice de 45 000 $ = ventes + gain de la méthode rapide − dépenses.
const depenses2026 = [dep("2026-06-01", 1, 4_812_345 + 250_865 - 4_500_000)];
const donnees = (o: Partial<DonneesTableau> = {}): DonneesTableau => ({
  annee: 2026, annees, factures: [ventes2026], depenses: depenses2026, categories, immobilisations: [], acomptes: acomptes2026,
  aujourdhui: "2026-12-07", ...o,
});

describe("acomptes", () => {
  it("trimestres et échéances légales", () => {
    expect(trimestresTvq(2026).map((t) => [t.periode, t.prevue, t.echeance])).toEqual([
      ["T1", "2026-04-07", "2026-04-30"], ["T2", "2026-07-07", "2026-07-31"], ["T3", "2026-10-07", "2026-10-31"], ["T4", "2027-01-07", "2027-01-31"],
    ]);
    expect(echeanceLegale(acomptes2026[3])).toBe("2027-01-31");
    expect(echeanceLegale(acomptes2026[4])).toBe("2026-09-15");
    expect(echeanceLegale({ ...acomptes2026[4], echeance_officielle: "2026-09-16" })).toBe("2026-09-16");
    expect(echeanceLegale({ ...acomptes2026[4], date_prevue: "2026-10-01" })).toBeNull();
  });

  it("TVQ suggérée du T4 : 3 178,76 − 2 300 = 878,76 $", () => {
    expect(suggestionTvq([ventes2026], annees[0], acomptes2026, "T4")).toBe(87_876);
    // En cours d'année : seulement les ventes jusqu'à la fin du trimestre.
    const f = [fac("2026-02-10", 1_000_000, 50_000, 99_750), fac("2026-04-02", 500_000, 25_000, 49_875)];
    // T1 : base 1 099 750 × 6,6 % = 72 583,50 → 72 584 − crédit 10 998 = 61 586.
    expect(suggestionTvq(f, annees[0], [], "T1")).toBe(61_586);
    // Déjà couvert : jamais négatif.
    expect(suggestionTvq(f, annees[0], [acompte(2026, "TVQ", "T1", 900_000, "2026-04-07")], "T2")).toBe(0);
  });

  it("échéancier : trimestres de TVQ proposés pour l'année en cours seulement", () => {
    const e = echeancier({ annee: 2026, acomptes: acomptes2026, factures: [ventes2026], annees, aujourdhui: "2026-12-15" });
    expect(e.map((x) => `${x.organisme} ${x.periode}`)).toEqual([
      "RQ sept.", "RQ déc.", "ARC sept.", "ARC déc.", "TVQ T1", "TVQ T2", "TVQ T3", "TVQ T4",
    ]);
    const t4 = e[7];
    expect([t4.paye, t4.suggere, t4.montant, t4.echeance]).toEqual([false, true, 87_876, "2027-01-31"]);
    const vide = echeancier({ annee: 2027, acomptes: acomptes2026, factures: [], annees, aujourdhui: "2027-01-03" });
    expect(vide.map((x) => [x.periode, x.acompte, x.montant])).toEqual([["T1", null, 0], ["T2", null, 0], ["T3", null, 0], ["T4", null, 0]]);
    expect(echeancier({ annee: 2023, acomptes: [], factures: [], annees, aujourdhui: "2026-12-15" })).toEqual([]);
  });

  it("à payer : le T4 de l'an dernier en janvier, un montant d'impôt à inscrire, rien quand c'est couvert", () => {
    const l = aPayer({
      acomptes: [...acomptes2026, acompte(2027, "RQ", "mars", null, "2027-03-07", false)],
      factures: [ventes2026], annees, aujourdhui: "2027-01-03",
    });
    expect(l.map((x) => [x.annee, x.organisme, x.periode, x.prevue, x.montant])).toEqual([
      [2026, "TVQ", "T4", "2027-01-07", 87_876],
      [2027, "RQ", "mars", "2027-03-07", null],
    ]);
  });
});

describe("à mettre de côté", () => {
  it("TPS + TVQ + impôt restants : 4 597,83 $", () => {
    const m = miseDeCote(donnees());
    expect(m.taxes.tps.net).toBe(151_907);
    expect(m.taxes.tvq.net).toBe(317_876);
    expect(m.taxes.gain).toBe(250_865);
    expect(m.benefice).toBe(4_500_000);
    expect(m.impot).toBe(1_260_000);
    expect(m.versesImpot).toBe(1_040_000);
    expect(m.restants).toEqual({ tps: 151_907, tvq: 87_876, impot: 220_000 });
    expect([m.total, m.excedent]).toEqual([459_783, 0]);
  });

  it("un impôt payé en trop n'est pas déduit des taxes", () => {
    const m = miseDeCote(donnees({ acomptes: [...acomptes2026, acompte(2026, "RQ", "extra", 300_000, "2026-12-10")] }));
    expect(m.restants.impot).toBe(-80_000);
    expect([m.total, m.excedent]).toEqual([151_907 + 87_876, 80_000]);
  });

  it("projection : mois terminés ÷ mois × 12, jamais sous le réel", () => {
    const f = [1, 2, 3, 4, 5, 6].map((m) => fac(`2026-0${m}-15`, 100_000, 5_000, 9_975)).concat(fac("2026-07-02", 50_000, 2_500, 4_988));
    const d = donnees({ factures: f, depenses: [], acomptes: [], aujourdhui: "2026-07-15" });
    const reel = miseDeCote(d);
    const p = projection(d, reel)!;
    expect([p.moisTermines, p.revenusMois, p.revenus, p.auDessus]).toEqual([6, 600_000, 1_200_000, true]);
    expect(p.miseDeCote.ventes).toEqual({ ventes: 1_200_000, tps: Math.round(32_500 * (1_200_000 / 650_000)), tvq: Math.round(64_838 * (1_200_000 / 650_000)) });
    expect(p.miseDeCote.benefice).toBe(reel.benefice + 550_000 + (p.miseDeCote.taxes.gain - reel.taxes.gain));
    // Décembre : les mois terminés donnent moins que le réel → projection = réel.
    const dec = donnees();
    const pd = projection(dec, miseDeCote(dec))!;
    expect([pd.moisTermines, pd.revenus, pd.auDessus]).toEqual([11, 4_812_345, false]);
    expect(pd.miseDeCote.total).toBe(459_783);
    // Janvier : aucun mois terminé.
    expect(projection(donnees({ aujourdhui: "2026-01-20" }), miseDeCote(donnees({ aujourdhui: "2026-01-20" })))).toBeNull();
  });

  it("projection : les paiements récurrents à venir s'ajoutent, pas les achats ponctuels", () => {
    const fournisseurs = [1, 2, 3, 4].map((id) => ({
      id, nom: `F${id}`, categorie_id: 1, menage_pcm: null, pro_pcm: null, adresse: null, courriel: null, telephone: null, note: null,
      actif: true, mensuel: id === 3 ? "termine" : "auto", categorie: null, depenses: 0, total_cents: 0, derniere_date: null,
    })) as unknown as Fournisseur[];
    const mois = (f: number, jour: string, montants: number[]) =>
      montants.map((m, i) => dep(`2026-${String(i + 1).padStart(2, "0")}-${jour}`, 1, m, { fournisseur_id: f }));
    const l = [
      ...mois(1, "02", [5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 6_000]), // mensuel, dernier le 2 juillet : 5 à venir
      ...[1, 3, 5].map((m) => dep(`2026-0${m}-10`, 1, 20_000, { fournisseur_id: 2 })), // aux deux mois : 3 à venir (sept., nov.)
      ...mois(3, "05", [3_000, 3_000, 3_000, 3_000, 3_000, 3_000, 3_000]), // « terminé » : rien
      ...mois(4, "08", [1_000, 1_000, 1_000]), // a cessé en mars : rien
      dep("2026-06-20", 1, 99_999), // achat ponctuel : rien
    ];
    const r = recurrentesAVenir(l, fournisseurs, 2026, "2026-07-15");
    // F1 : moyenne des trois derniers (5 000, 5 000, 6 000) = 5 333 × 5 ; F2 : écart 60 j, du 10 mai au 31 déc. = 235 j → 3.
    expect(r.map((x) => [x.nom, x.nombre, x.deductible])).toEqual([["F2", 3, 60_000], ["F1", 5, 26_665]]);
    const f = [1, 2, 3, 4, 5, 6].map((m) => fac(`2026-0${m}-15`, 100_000, 5_000, 9_975));
    const d = donnees({ factures: f, depenses: l, acomptes: [], aujourdhui: "2026-07-15", fournisseurs });
    const reel = miseDeCote(d);
    const p = projection(d, reel)!;
    expect(p.depensesAjoutees).toBe(86_665);
    expect(p.miseDeCote.benefice).toBe(reel.benefice + 600_000 + (p.miseDeCote.taxes.gain - reel.taxes.gain) - 86_665);
    // Décembre : plus rien à venir après le dernier paiement de l'année.
    expect(recurrentesAVenir(l, fournisseurs, 2026, "2026-12-31")).toEqual([]);
  });

  it("de janvier au 30 avril, le reste de l'année précédente", () => {
    const d = { ...donnees(), annees: [...annees, { ...annees[0], annee: 2027, taux_confirmes: false }] };
    expect(resteAnneePrecedente({ ...d, aujourdhui: "2027-02-01" })?.total).toBe(459_783);
    expect(resteAnneePrecedente({ ...d, aujourdhui: "2027-05-01" })).toBeNull();
  });
});

describe("revenus, impayées, dépenses", () => {
  it("revenus par mois (brouillons et annulées exclus)", () => {
    const f = [fac("2026-01-05", 1000, 0, 0), fac("2026-01-20", 500, 0, 0), fac("2026-03-01", 700, 0, 0, { statut: "annulee" }), fac("2025-03-01", 9, 0, 0)];
    expect(revenusParMois(f, 2026)).toEqual([1500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  it("impayées, la plus vieille d'abord, en retard après 30 jours", () => {
    const a = fac("2026-05-07", 100, 0, 0, { statut: "envoyee" });
    const b = fac("2026-12-01", 100, 0, 0, { statut: "envoyee" });
    const r = impayees([b, a, fac("2026-01-01", 1, 0, 0)], "2026-12-07");
    expect(r.map((x) => [x.facture.id, x.jours, x.enRetard])).toEqual([[a.id, 214, true], [b.id, 6, false]]);
  });
  it("dernières dépenses : pas celles saisies d'avance", () => {
    const l = [dep("2026-12-19", 1, 10), dep("2026-12-03", 1, 10), dep("2026-12-02", 1, 10)];
    expect(dernieresDepenses(l, "2026-12-15", 2).map((x) => x.date)).toEqual(["2026-12-03", "2026-12-02"]);
  });
});

describe("liste de fin d'année", () => {
  const base = {
    aujourdhui: "2027-01-03", annees: [...annees, { ...annees[0], annee: 2027, taux_confirmes: false }], factures: [ventes2026],
    depenses: depenses2026, categories, acomptes: acomptes2026, coches: [] as string[], pointsActifs: 3,
  };
  it("tout à faire au 3 janvier", () => {
    const l = finAnnee(base)!;
    expect(l.annee).toBe(2026);
    expect(l.lignes.map((x) => [x.id, x.fait])).toEqual([["tvq", false], ["frais", false], ["taux", false], ["verifier", false], ["dossier", false]]);
    expect(l.lignes[1].detail).toBe("À inscrire : intérêts hypothécaires, impôts fonciers");
    expect(l.lignes[3].detail).toBe("3 points à regarder");
  });
  it("se coche d'après les données, ou à la main, puis disparaît", () => {
    const d = {
      ...base,
      acomptes: acomptes2026.map((a) => (a.periode === "T4" ? { ...a, paye: true, montant_cents: 87_876, date_paiement: "2027-01-07" } : a)),
      depenses: [...depenses2026, dep("2026-12-31", 7, 90_000), dep("2026-12-31", 8, 15_000)],
      annees: [annees[0], { ...annees[0], annee: 2027, taux_confirmes: true }],
      pointsActifs: 0,
    };
    const l = finAnnee(d)!;
    expect(l.lignes.filter((x) => !x.fait).map((x) => x.id)).toEqual(["dossier"]);
    expect(l.lignes.find((x) => x.id === "tvq")!.auto).toBe(true);
    expect(finAnnee({ ...d, coches: ["dossier"] })).toBeNull();
    expect(finAnnee({ ...base, coches: ["verifier"] })!.lignes[3].fait).toBe(true);
  });
  it("plus de liste après le 30 avril", () => {
    expect(finAnnee({ ...base, aujourdhui: "2027-04-30" })).not.toBeNull();
    expect(finAnnee({ ...base, aujourdhui: "2027-05-01" })).toBeNull();
  });
  it("rien à clôturer sans activité l'an dernier", () => {
    expect(finAnnee({ ...base, factures: [], depenses: [] })).toBeNull();
  });
});

describe("immobilisations de l'année", () => {
  it("achat de l'année, ou DPA cette année ou la précédente", async () => {
    const { immobilisationsDeLAnnee } = await import("./rapports");
    const immo = (id: number, achat: string, dpa: [number, number][]) => ({
      id, description: `Bien ${id}`, date_achat: achat, cout_cents: 100_000, categorie_dpa: "50", pro_pcm: 100_000, depense_id: null, note: null,
      dpa: dpa.map(([annee, dpa_cents]) => ({ annee, dpa_cents })),
    });
    const l = [immo(1, "2019-05-01", [[2019, 50_000], [2020, 50_000]]), immo(2, "2026-03-01", []), immo(3, "2024-01-10", [[2025, 20_000]])];
    expect(immobilisationsDeLAnnee(l, 2026).map((i) => i.id)).toEqual([2, 3]);
    expect(immobilisationsDeLAnnee(l, 2021).map((i) => i.id)).toEqual([1]);
    expect(immobilisationsDeLAnnee(l, 2022).map((i) => i.id)).toEqual([]);
  });
});
