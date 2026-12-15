import { describe, expect, it } from "vitest";
import { datePlausible, dates, dejaInscrite, jetons, lireMontant, montants, nomProbable, Reconnaisseur, type Lu } from "./analyse";

const lu = (texte: string, source: Lu["source"] = "pdf", confiance?: number): Lu => ({
  source,
  lignes: texte.split("\n").map((t) => ({ texte: t, confiance })),
});

describe("dates", () => {
  it("lit les formats usuels, dans l'ordre du texte", () => {
    expect(dates("Facture du 3 déc. 2026, échéance 2026-12-24")).toEqual(["2026-12-03", "2026-12-24"]);
    expect(dates("Date: 28/11/2026")).toEqual(["2026-11-28"]);
    expect(dates("Nov 15, 2026")).toEqual(["2026-11-15"]);
    expect(dates("le 1er janvier 2027")).toEqual(["2027-01-01"]);
    expect(dates("31/02/2026")).toEqual([]);
  });
  it("ignore les dates invraisemblables", () => {
    expect(datePlausible("Client depuis 2012-05-01\nDate 2026-11-28", "2026-12-15")).toBe("2026-11-28");
  });
});

describe("montants", () => {
  it("lit virgule, point et milliers", () => {
    expect(montants("TOTAL 46,87 $")).toEqual([4687]);
    expect(montants("Total: $1,234.56")).toEqual([123456]);
    expect(montants("Montant 1 149,75")).toEqual([114975]);
    expect(montants("Tél. 819.555.0100")).toEqual([]);
  });
});

describe("lireMontant", () => {
  it("total sûr quand sous-total et taxes concordent", () => {
    const m = lireMontant(lu("Fournitures\nSous-total 40,76\nTPS 2,04\nTVQ 4,07\nTOTAL 46,87"));
    expect(m).toMatchObject({ total: 4687, calcule: 4687, sur: true, ligne: 4 });
  });
  it("propose la valeur calculée quand le total lu ne concorde pas", () => {
    const m = lireMontant(lu("Sous-total 40,76\nTPS 2,04\nTVQ 4,07\nTOTAL 48,87", "ocr", 70));
    expect(m).toMatchObject({ total: 4887, calcule: 4687, sur: false });
    expect(m.raison).toMatch(/ne correspond pas/);
  });
  it("ignore « montant payé » et « sous-total »", () => {
    const m = lireMontant(lu("Sous-total 20,00\nMontant total à payer\n22,99\nMontant payé 22,99"));
    expect(m).toMatchObject({ total: 2299, sur: true });
  });
  it("photo peu sûre sans contrôle possible", () => {
    expect(lireMontant(lu("TOTAL 12,50", "ocr", 60)).sur).toBe(false);
    expect(lireMontant(lu("TOTAL 12,50", "ocr", 92)).sur).toBe(true);
  });
  it("sans « Total » : le plus grand montant, à vérifier", () => {
    expect(lireMontant(lu("Article 3,00\nAutre 9,50"))).toMatchObject({ total: 950, sur: false });
  });
});

describe("Reconnaisseur", () => {
  const fournisseurs = [
    { id: 1, nom: "Hydro Fictif" },
    { id: 2, nom: "Mobile Démo" },
    { id: 3, nom: "Papeterie Exemple" },
  ];
  const r = new Reconnaisseur(fournisseurs, ["111111111"]);
  for (let i = 0; i < 3; i++) {
    r.apprendre(1, `HF énergie\nwww.hydrofictif.ca\nkWh consommation électricité\nTPS 222222222 RT0001\nClient Exemple 111111111 RT0001`);
    r.apprendre(2, `MD télécom\nmobiledemo.com\nForfait mobile données\nClient Exemple 111111111 RT0001`);
  }
  r.apprendre(3, "Cahiers stylos papeterie");

  it("reconnaît par le site web et les mots propres au fournisseur", () => {
    const x = r.reconnaitre("Votre facture\nhydrofictif.ca\nconsommation kWh");
    expect(x).toMatchObject({ id: 1, sur: true });
  });
  it("reconnaît par le nom écrit sur le reçu", () => {
    expect(r.reconnaitre("PAPETERIE EXEMPLE\nmerci")).toMatchObject({ id: 3, sur: true });
  });
  it("le numéro de taxes de l'utilisateur ne désigne aucun fournisseur", () => {
    expect(jetons("111111111 RT0001", ["111111111"]).size).toBe(0);
    expect(r.reconnaitre("Client Exemple 111111111 RT0001").sur).toBe(false);
  });
  it("inconnu : propose un nom tiré du haut du reçu", () => {
    const x = r.reconnaitre("Studio Graphique Nord\nFacture 0193\nTotal 150,00");
    expect(x.id).toBeNull();
    expect(x.nom).toBe("Studio Graphique Nord");
  });
  it("nomProbable saute les en-têtes génériques", () => {
    expect(nomProbable("FACTURE\nPage 1\nAtelier Lumière\n123 rue X")).toBe("Atelier Lumière");
  });
});

describe("dejaInscrite", () => {
  const d = [{ id: 9, date: "2026-12-03", fournisseur_id: 1, montant_cents: 31450 }];
  it("même fournisseur, même montant, à 7 jours près", () => {
    expect(dejaInscrite(d, 1, 31450, "2026-12-08")?.id).toBe(9);
    expect(dejaInscrite(d, 1, 31450, "2026-12-20")).toBeNull();
    expect(dejaInscrite(d, 2, 31450, "2026-12-03")).toBeNull();
  });
});
