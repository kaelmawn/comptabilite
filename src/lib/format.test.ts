import { describe, expect, it } from "vitest";
import { argent, date, lireArgent, lirePourcent, pourcent, pourcentChamp } from "./format";

const n = (s: string) => s.replace(/ /g, " ");

describe("argent", () => {
  it("formate en dollars québécois", () => {
    expect(n(argent(554386))).toBe("5 543,86 $");
    expect(n(argent(5))).toBe("0,05 $");
    expect(n(argent(-709))).toBe("−7,09 $");
    expect(n(argent(1683576))).toBe("16 835,76 $");
  });
  it("lit les saisies courantes", () => {
    expect(lireArgent("31 421")).toBe(3142100);
    expect(lireArgent("1 304,46 $")).toBe(130446);
    expect(lireArgent("55.5")).toBe(5550);
    expect(lireArgent("abc")).toBeNull();
    expect(lireArgent("1,234,5")).toBeNull();
  });
});

describe("pourcentages", () => {
  it("affiche et relit", () => {
    expect(n(pourcent(9975))).toBe("9,975 %");
    expect(n(pourcent(12500))).toBe("12,5 %");
    expect(pourcentChamp(28000)).toBe("28");
    expect(lirePourcent("9,975")).toBe(9975);
    expect(lirePourcent("28 %")).toBe(28000);
    expect(lirePourcent("1/8")).toBe(12500);
    expect(lirePourcent("150")).toBeNull();
    expect(lirePourcent("x")).toBeNull();
  });
});

describe("date", () => {
  it("écrit les dates en français", () => {
    expect(n(date("2026-12-08"))).toBe("8 déc. 2026");
    expect(n(date("2027-01-01"))).toBe("1er janv. 2027");
    expect(n(date("2026-12-08T13:25:00", { heure: true }))).toBe("8 déc. 2026, 13 h 25");
  });
});

import { correspond, dateCourte, initiales, joursDepuis, normaliser, quantite } from "./format";

describe("consultation", () => {
  it("cherche sans accents, par numéro ou par montant", () => {
    expect(normaliser("Élodie Hydro‑Québec")).toBe("elodie hydro-quebec");
    expect(correspond("elodie", "Élodie Exemple")).toBe(true);
    expect(correspond("exemple 432,08", "Élodie Exemple", [43208])).toBe(true);
    expect(correspond("exemple 432,09", "Élodie Exemple", [43208])).toBe(false);
    expect(correspond("100", "1004 Gîte Test", [9845])).toBe(true);
    expect(correspond("98.45", "Gîte Test", [-9845])).toBe(true);
    expect(correspond("", "n'importe quoi")).toBe(true);
    expect(correspond("1 149,75", "Studio Fictif", [114975])).toBe(true);
    expect(correspond("studio 1 149,75", "Studio Fictif", [114975])).toBe(true);
  });
  it("formate les dates de liste et les petits nombres", () => {
    expect(n(dateCourte("2026-12-01", 2026))).toBe("1er déc.");
    expect(n(dateCourte("2025-09-28", 2026))).toBe("28 sept. 2025");
    expect(n(dateCourte("2025-09-28", null))).toBe("28 sept. 2025");
    expect(joursDepuis("2026-12-01", new Date(2026, 11, 10))).toBe(9);
    expect(n(quantite(1250))).toBe("1,25");
    expect(initiales("Élodie Exemple")).toBe("ÉE");
    expect(initiales("Studio Fictif")).toBe("SF");
    expect(initiales("Bernard")).toBe("BE");
  });
});
