import { describe, expect, it } from "vitest";
import type { AnneeFiscale, Categorie } from "./api";
import { appliquerPcm, calcul, dupliquer, fournisseurNomme, moisSuivant, proposition } from "./saisie";

const cat = (c: Partial<Categorie>): Categorie => ({
  id: 1, nom: "X", groupe: "entreprise", archivee: false, pro_pcm: 100000, menage_pcm: 100000, deductible_pcm: 100000, ligne_t2125: null, ...c,
});

describe("calcul de la part déductible", () => {
  it("exemples du cahier des charges", () => {
    expect(calcul(2299, 100000, 100000, 100000)).toEqual({ maPart: 2299, deductible: 2299 });
    expect(calcul(18000, 50000, 12500, 100000)).toEqual({ maPart: 9000, deductible: 1125 });
    expect(calcul(6000, 100000, 100000, 50000).deductible).toBe(3000);
  });
  it("arrondi unique, moitié loin de zéro", () => {
    expect(calcul(31450, 50000, 12500, 100000)).toEqual({ maPart: 15725, deductible: 1966 });
    expect(appliquerPcm(5, [50000])).toBe(3);
    expect(appliquerPcm(-5, [50000])).toBe(-3);
    expect(appliquerPcm(1234567, [50000, 12500])).toBe(77160);
  });
});

describe("proposition du fournisseur et de la catégorie", () => {
  const annee = { bureau_pcm: 12500 } as AnneeFiscale;
  const elec = cat({ id: 5, groupe: "residence", pro_pcm: 12500, menage_pcm: 50000 });
  it("résidence : part du ménage de la catégorie, bureau de l'année", () => {
    expect(proposition(elec, null, { bureau_pcm: 10000 } as AnneeFiscale)).toEqual({ menage_pcm: 50000, pro_pcm: 10000 });
  });
  it("les valeurs du fournisseur l'emportent pour sa catégorie seulement", () => {
    const f = { categorie_id: 5, menage_pcm: 100000, pro_pcm: null };
    expect(proposition(elec, f, annee)).toEqual({ menage_pcm: 100000, pro_pcm: 12500 });
    expect(proposition(cat({ id: 2 }), f, annee)).toEqual({ menage_pcm: 100000, pro_pcm: 100000 });
  });
});

describe("divers", () => {
  it("fournisseur par son nom, sans accents ni majuscules", () => {
    expect(fournisseurNomme([{ nom: "Hydro-Québec" }], " hydro-quebec ")?.nom).toBe("Hydro-Québec");
    expect(fournisseurNomme([{ nom: "Hydro-Québec" }], "Hydro")).toBeNull();
  });
  it("mois suivant", () => {
    expect(moisSuivant("2026-01-31")).toBe("2026-02-28");
    expect(moisSuivant("2026-12-15")).toBe("2027-01-15");
  });
  it("dupliquer : nouvelle saisie sans id, datée du mois suivant", () => {
    const d = dupliquer({ id: 7, date: "2026-11-15", fournisseur_id: 3, fournisseur: "Mobile Démo", categorie_id: 3, montant_cents: 2345, menage_pcm: 100000, pro_pcm: 100000, note: null });
    expect(d).toMatchObject({ id: null, date: "2026-12-15", fournisseur_nom: "Mobile Démo", montant_cents: 2345 });
  });
});
