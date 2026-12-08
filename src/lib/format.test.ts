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
