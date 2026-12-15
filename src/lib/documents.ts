// Documents produits par Rapports : exports PDF et CSV, et fichiers du dossier de vérification (sommaire,
// état des résultats, TPS/TVQ, acomptes, listes des factures et des dépenses). Jamais de code de paiement.
import type { Acompte, Depense, ElementDossier, Facture, Immobilisation } from "./api";
import { argent, date, pourcent } from "./format";
import { DocumentPdf, type LigneTableau } from "./pdf";
import { csv, nombreCsv, ORGANISMES, pourcentEffectif, type Cellule, type EtatResultats } from "./rapports";

/** Montant sans le signe $ (colonnes de tableau). */
const m = (c: number) => argent(c).replace(/\s\$$/, "");
const pct = (pcm: number | null) => (pcm === null ? "" : pourcent(pcm).replace(/\s%$/, ""));
const STATUTS: Record<string, string> = { brouillon: "Brouillon", envoyee: "Impayée", payee: "Payée", annulee: "Annulée" };
const TYPES: Record<string, string> = { facture: "Facture", recu_vente: "Reçu de vente", remboursement: "Remboursement" };

export type Contexte = {
  annee: number;
  entreprise: string;
  etat: EtatResultats;
  acomptes: Acompte[]; // de l'année
  immobilisations: Immobilisation[];
  factures: Facture[]; // de l'année
  depenses: Depense[]; // de l'année
  aujourdhui: string;
};

const pied = (c: Contexte, quoi: string) => `${c.entreprise ? `${c.entreprise} · ` : ""}${quoi} ${c.annee} · produit le ${date(c.aujourdhui)}`;

// Sections réutilisées ------------------------------------------------------------------------------

function sectionEtat(d: DocumentPdf, c: Contexte) {
  const e = c.etat;
  const lignes: LigneTableau[] = [
    { groupe: "Revenus" },
    ["8000", "Revenus bruts, hors taxes", "", "", m(e.revenus)],
    ["", "Gain de la méthode rapide (TPS/TVQ perçues non remises)", "", "", m(e.gain)],
    { groupe: "Dépenses d'entreprise" },
    ...e.entreprise.map((l) => [l.ligne ?? "", l.poste + (l.estimeDe ? ` (estimé d'après ${l.estimeDe})` : ""), m(l.maPart), pct(pourcentEffectif(l)), m(l.part)]),
  ];
  if (e.dpa) lignes.push(["9936", "Déduction pour amortissement (DPA)", "", "", m(e.dpa)]);
  lignes.push({ groupe: "Frais d'utilisation de la résidence (9945)" });
  lignes.push(...e.residence.map((l) => ["", l.poste + (l.estimeDe ? ` (estimé d'après ${l.estimeDe})` : ""), m(l.maPart), pct(pourcentEffectif(l)), m(l.part)]));
  if (e.residenceReportee) {
    lignes.push(["", { texte: "Excédent reporté à l'année suivante (la déduction ne peut pas créer de perte)", doux: true }, "", "", `-${m(e.residenceReportee)}`]);
  }
  lignes.push({ total: ["", "Bénéfice net", "", "", m(e.benefice)] });
  d.tableau(
    [
      { titre: "Ligne", largeur: 0.09 }, { titre: "Poste", largeur: 0.47 }, { titre: "Ma part", largeur: 0.16, droite: true },
      { titre: "% pro", largeur: 0.1, droite: true }, { titre: "Part pro", largeur: 0.18, droite: true },
    ],
    lignes,
  );
}

function sectionTaxes(d: DocumentPdf, c: Contexte) {
  const { tps, tvq } = c.etat.taxes;
  const v = versesParOrganisme(c);
  d.tableau(
    [{ titre: "", largeur: 0.52 }, { titre: "TPS", largeur: 0.24, droite: true }, { titre: "TVQ", largeur: 0.24, droite: true }],
    [
      ["Ventes de l'année, hors taxes", m(c.etat.ventes.ventes), m(c.etat.ventes.ventes)],
      ["Taxes perçues des clients", m(tps.percue), m(tvq.percue)],
      ["Base : ventes + cette taxe", m(tps.base), m(tvq.base)],
      ["× taux de la méthode rapide", m(tps.brut), m(tvq.brut)],
      ["− crédit de 1 % (jusqu'au plafond)", m(tps.credit), m(tvq.credit)],
      { total: ["Taxe nette de l'année", m(tps.net), m(tvq.net)] },
      ["− acomptes versés", m(v.TPS), m(v.TVQ)],
      { total: ["Reste à verser", m(tps.net - v.TPS), m(tvq.net - v.TVQ)] },
      ["Gain (perçue − nette) : revenu imposable", m(tps.gain), m(tvq.gain)],
    ],
  );
}

function versesParOrganisme(c: Contexte) {
  const t = { RQ: 0, ARC: 0, TVQ: 0, TPS: 0 };
  for (const a of c.acomptes) if (a.paye) t[a.organisme] += a.montant_cents ?? 0;
  return t;
}

function sectionAcomptes(d: DocumentPdf, c: Contexte) {
  const lignes: LigneTableau[] = [];
  for (const o of ORGANISMES) {
    const l = c.acomptes.filter((a) => a.organisme === o.id);
    if (!l.length) continue;
    lignes.push({ groupe: o.nom });
    for (const a of l) {
      lignes.push([
        a.periode ?? "",
        a.paye ? date(a.date_paiement) : `À venir${a.date_prevue ? ` (${date(a.date_prevue)})` : ""}`,
        a.paye ? m(a.montant_cents ?? 0) : { texte: a.montant_cents ?? a.montant_suggere_cents ? m((a.montant_cents ?? a.montant_suggere_cents)!) : "", doux: true },
      ]);
    }
    lignes.push({ total: [`Total versé · ${o.nom}`, "", m(l.filter((a) => a.paye).reduce((s, a) => s + (a.montant_cents ?? 0), 0))] });
  }
  if (!lignes.length) {
    d.paragraphe("Aucun acompte inscrit pour cette année.", { doux: true });
    return;
  }
  d.tableau([{ titre: "Période", largeur: 0.4 }, { titre: "Payé le", largeur: 0.32 }, { titre: "Montant", largeur: 0.28, droite: true }], lignes);
}

function sectionImmobilisations(d: DocumentPdf, c: Contexte) {
  const l = c.immobilisations.filter((i) => i.date_achat.slice(0, 4) <= String(c.annee));
  if (!l.length) {
    d.paragraphe("Aucune immobilisation.", { doux: true });
    return;
  }
  d.tableau(
    [{ titre: "Description", largeur: 0.4 }, { titre: "Achat", largeur: 0.2 }, { titre: "Coût", largeur: 0.2, droite: true }, { titre: `DPA ${c.annee}`, largeur: 0.2, droite: true }],
    l.map((i) => [i.description, date(i.date_achat), m(i.cout_cents), m(i.dpa.find((x) => x.annee === c.annee)?.dpa_cents ?? 0)]),
  );
}

// Export PDF de l'écran Rapports --------------------------------------------------------------------

export async function rapportPdf(c: Contexte): Promise<Uint8Array> {
  const d = await DocumentPdf.creer(`Rapports ${c.annee}`, pied(c, "Rapports"));
  d.titre(`Rapports ${c.annee}`, c.entreprise || undefined);
  d.section("État des résultats (lignes du T2125, ordre de Wealthsimple)");
  if (c.etat.estimations) d.paragraphe("Les lignes « estimé » reprennent l'an dernier en attendant les montants de cette année.", { doux: true });
  sectionEtat(d, c);
  d.section("TPS/TVQ à remettre, méthode rapide");
  sectionTaxes(d, c);
  d.section("Acomptes");
  sectionAcomptes(d, c);
  if (c.immobilisations.length) {
    d.section("Immobilisations");
    sectionImmobilisations(d, c);
  }
  return d.octets();
}

// Export CSV d'un onglet --------------------------------------------------------------------------

export type Onglet = "etat" | "taxes" | "acomptes" | "immobilisations";
export function csvOnglet(o: Onglet, c: Contexte): Uint8Array {
  const e = c.etat;
  if (o === "etat") {
    const l = (x: { ligne: string | null; poste: string; maPart: number; part: number; estimeDe: number | null }, groupe: string): Cellule[] => [
      groupe, x.ligne ?? "", x.poste, nombreCsv(x.maPart), pct(pourcentEffectif(x)), nombreCsv(x.part), x.estimeDe ? `estimé d'après ${x.estimeDe}` : "",
    ];
    return csv([
      ["Groupe", "Ligne", "Poste", "Ma part", "% pro", "Part pro", "Note"],
      ["Revenus", "8000", "Revenus bruts, hors taxes", "", "", nombreCsv(e.revenus), ""],
      ["Revenus", "", "Gain de la méthode rapide", "", "", nombreCsv(e.gain), ""],
      ...e.entreprise.map((x) => l(x, "Dépenses d'entreprise")),
      ...(e.dpa ? [["Dépenses d'entreprise", "9936", "DPA", "", "", nombreCsv(e.dpa), ""]] : []),
      ...e.residence.map((x) => l(x, "Résidence (9945)")),
      ...(e.residenceReportee ? [["Résidence (9945)", "", "Excédent reporté", "", "", nombreCsv(-e.residenceReportee), ""]] : []),
      ["Total", "", "Bénéfice net", "", "", nombreCsv(e.benefice), ""],
    ]);
  }
  if (o === "taxes") {
    const { tps, tvq } = e.taxes;
    const v = versesParOrganisme(c);
    return csv([
      ["", "TPS", "TVQ"],
      ["Ventes hors taxes", nombreCsv(e.ventes.ventes), nombreCsv(e.ventes.ventes)],
      ["Taxes perçues", nombreCsv(tps.percue), nombreCsv(tvq.percue)],
      ["Base", nombreCsv(tps.base), nombreCsv(tvq.base)],
      ["Méthode rapide", nombreCsv(tps.brut), nombreCsv(tvq.brut)],
      ["Crédit de 1 %", nombreCsv(tps.credit), nombreCsv(tvq.credit)],
      ["Taxe nette", nombreCsv(tps.net), nombreCsv(tvq.net)],
      ["Acomptes versés", nombreCsv(v.TPS), nombreCsv(v.TVQ)],
      ["Reste à verser", nombreCsv(tps.net - v.TPS), nombreCsv(tvq.net - v.TVQ)],
      ["Gain", nombreCsv(tps.gain), nombreCsv(tvq.gain)],
    ]);
  }
  if (o === "acomptes") {
    const nom = (id: string) => ORGANISMES.find((x) => x.id === id)?.nom ?? id;
    return csv([
      ["Organisme", "Période", "Date prévue", "Payé le", "Montant", "Payé"],
      ...c.acomptes.map((a) => [nom(a.organisme), a.periode, a.date_prevue, a.date_paiement,
        a.montant_cents !== null ? nombreCsv(a.montant_cents) : a.montant_suggere_cents !== null ? nombreCsv(a.montant_suggere_cents) : "", a.paye ? "oui" : "non"]),
    ]);
  }
  return csv([
    ["Description", "Date d'achat", "Coût", "Catégorie DPA", `DPA ${c.annee}`],
    ...c.immobilisations.map((i) => [i.description, i.date_achat, nombreCsv(i.cout_cents), i.categorie_dpa, nombreCsv(i.dpa.find((x) => x.annee === c.annee)?.dpa_cents ?? 0)]),
  ]);
}

// Dossier de vérification -----------------------------------------------------------------------------

/** Fichiers produits par l'interface ; le cœur y ajoute les reçus et les PDF des factures (voir `plan`). */
export async function fichiersDossier(c: Contexte, plan: ElementDossier[]): Promise<{ nom: string; octets: Uint8Array }[]> {
  const recusDe = new Map<number, string[]>();
  const pdfDe = new Map<number, string>();
  for (const e of plan) {
    if (e.depense_id !== null) recusDe.set(e.depense_id, [...(recusDe.get(e.depense_id) ?? []), e.chemin]);
    if (e.facture_id !== null) pdfDe.set(e.facture_id, e.chemin);
  }
  const depenses = [...c.depenses].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const factures = [...c.factures].filter((f) => f.statut !== "brouillon").sort((a, b) => a.date.localeCompare(b.date) || (a.numero ?? 0) - (b.numero ?? 0));
  const sansRecu = depenses.filter((x) => !recusDe.has(x.id));
  const e = c.etat;
  const v = versesParOrganisme(c);

  // Sommaire
  const s = await DocumentPdf.creer(`Sommaire ${c.annee}`, pied(c, "Dossier"));
  s.titre(`Dossier de l'année ${c.annee}`, [c.entreprise, `Produit le ${date(c.aujourdhui)}`].filter(Boolean).join(" · "));
  s.paragraphe(
    "Travailleur autonome, inscrit à la TPS et à la TVQ selon la méthode rapide, déclaration annuelle. Ce dossier réunit " +
      "les revenus, les dépenses et leurs reçus, le calcul des taxes et les acomptes versés. Les reçus sont classés par " +
      "catégorie dans le dossier « Reçus », les factures émises dans « Factures ».",
  );
  if (sansRecu.length) {
    s.section(`Dépenses sans reçu (${sansRecu.length})`);
    s.tableau(
      [{ titre: "Date", largeur: 0.18 }, { titre: "Fournisseur", largeur: 0.34 }, { titre: "Catégorie", largeur: 0.32 }, { titre: "Montant", largeur: 0.16, droite: true }],
      sansRecu.map((x) => [date(x.date), x.fournisseur ?? "", x.categorie, m(x.montant_cents)]),
    );
  }
  s.section("Résultat de l'année");
  s.tableau(
    [{ titre: "", largeur: 0.7 }, { titre: "Montant", largeur: 0.3, droite: true }],
    [
      ["Revenus bruts, hors taxes", m(e.revenus)],
      ["Gain de la méthode rapide", m(e.gain)],
      ["Dépenses d'entreprise (part déductible)", `-${m(e.totalEntreprise)}`],
      ...(e.dpa ? [["Déduction pour amortissement", `-${m(e.dpa)}`]] : []),
      ["Frais d'utilisation de la résidence", `-${m(e.residenceDeduite)}`],
      { total: ["Bénéfice net", m(e.benefice)] },
    ],
  );
  s.section("Taxes et acomptes");
  s.tableau(
    [{ titre: "", largeur: 0.52 }, { titre: "Dû pour l'année", largeur: 0.24, droite: true }, { titre: "Acomptes versés", largeur: 0.24, droite: true }],
    [
      ["TPS (méthode rapide)", m(e.taxes.tps.net), m(v.TPS)],
      ["TVQ (méthode rapide)", m(e.taxes.tvq.net), m(v.TVQ)],
      ["Impôt du Québec", "", m(v.RQ)],
      ["Impôt fédéral", "", m(v.ARC)],
    ],
  );
  s.section("Bureau à domicile");
  const bureau = e.residence.filter((l) => l.part);
  s.paragraphe(
    "Le bureau occupe une partie du logement. Pour chaque frais du logement (électricité, assurance, intérêts hypothécaires, " +
      "impôts fonciers, Internet), la part déduite est : montant du document × part payée par le ménage du travailleur × " +
      "proportion du bureau. " +
      (c.depenses.some((x) => x.groupe === "residence" && x.origine === "qb")
        ? "Dans l'historique importé de QuickBooks, la part du ménage était déjà appliquée au montant inscrit. "
        : "") +
      "La déduction ne peut pas créer ni augmenter une perte : l'excédent éventuel est reporté à l'année suivante.",
  );
  if (bureau.length) {
    s.tableau(
      [{ titre: "Frais", largeur: 0.44 }, { titre: "Ma part", largeur: 0.2, droite: true }, { titre: "Proportion", largeur: 0.16, droite: true }, { titre: "Déduit", largeur: 0.2, droite: true }],
      [
        ...bureau.map((l) => [l.poste, m(l.maPart), `${pct(pourcentEffectif(l))} %`, m(l.part)]),
        ...(e.residenceReportee ? [[{ texte: "Excédent reporté", doux: true }, "", "", `-${m(e.residenceReportee)}`]] : []),
        { total: ["Total (ligne 9945)", "", "", m(e.residenceDeduite)] },
      ],
    );
  }
  s.section("Contenu du dossier");
  s.paragraphe(
    [
      "Sommaire.pdf : ce document.",
      "État des résultats.pdf : lignes du T2125.",
      "TPS-TVQ méthode rapide.pdf : calcul détaillé.",
      "Acomptes.pdf : versements à chaque organisme.",
      `Factures.csv et dossier Factures : ${factures.length} factures et reçus de vente.`,
      `Dépenses.csv, Dépenses.pdf et dossier Reçus : ${depenses.length} dépenses, ${plan.filter((p) => p.depense_id !== null).length} reçus.`,
      ...(c.immobilisations.length ? ["Immobilisations.csv : achats et DPA."] : []),
    ].join("\n"),
  );

  // État des résultats, taxes, acomptes
  const er = await DocumentPdf.creer(`État des résultats ${c.annee}`, pied(c, "État des résultats"));
  er.titre(`État des résultats ${c.annee}`, "Lignes du formulaire T2125 · montants en dollars, taxes comprises dans les dépenses");
  sectionEtat(er, c);
  const tx = await DocumentPdf.creer(`TPS-TVQ ${c.annee}`, pied(c, "TPS/TVQ"));
  tx.titre(`TPS et TVQ ${c.annee} : méthode rapide`, "Services : 3,6 % (TPS) et 6,6 % (TVQ) de la base, moins un crédit de 1 % sur la première tranche");
  sectionTaxes(tx, c);
  tx.paragraphe("La base de la TPS est formée des ventes TPS comprise ; celle de la TVQ, des ventes TVQ comprise. Le gain (taxes perçues non remises) est un revenu imposable, inscrit à l'état des résultats.", { doux: true });
  const ac = await DocumentPdf.creer(`Acomptes ${c.annee}`, pied(c, "Acomptes"));
  ac.titre(`Acomptes ${c.annee}`, "Versements provisionnels à chaque organisme");
  sectionAcomptes(ac, c);

  // Dépenses (PDF)
  const dp = await DocumentPdf.creer(`Dépenses ${c.annee}`, pied(c, "Dépenses"));
  dp.titre(`Dépenses ${c.annee}`, `${depenses.length} dépenses · nom du reçu correspondant dans le dossier « Reçus »`);
  dp.tableau(
    [{ titre: "Date", largeur: 0.13 }, { titre: "Fournisseur", largeur: 0.2 }, { titre: "Catégorie", largeur: 0.17 }, { titre: "Montant", largeur: 0.12, droite: true }, { titre: "Déductible", largeur: 0.12, droite: true }, { titre: "Reçu", largeur: 0.26 }],
    depenses.map((x) => [
      x.date, x.fournisseur ?? "", x.categorie, m(x.montant_cents), m(x.deductible_cents),
      recusDe.has(x.id) ? recusDe.get(x.id)!.map((r) => r.split("/").pop()!).join("\n") : { texte: "aucun", doux: true },
    ]),
  );

  const fichiers = [
    { nom: "Sommaire.pdf", octets: await s.octets() },
    { nom: "État des résultats.pdf", octets: await er.octets() },
    { nom: "TPS-TVQ méthode rapide.pdf", octets: await tx.octets() },
    { nom: "Acomptes.pdf", octets: await ac.octets() },
    {
      nom: "Factures.csv",
      octets: csv([
        ["Numéro", "Type", "Date", "Client", "Statut", "Payée le", "Sous-total", "TPS", "TVQ", "Total", "Fichier"],
        ...factures.map((f) => [f.numero, TYPES[f.type], f.date, f.client, STATUTS[f.statut], f.date_paiement,
          nombreCsv(f.sous_total_cents), nombreCsv(f.tps_cents), nombreCsv(f.tvq_cents), nombreCsv(f.total_cents), pdfDe.get(f.id) ?? ""]),
      ]),
    },
    {
      nom: "Dépenses.csv",
      octets: csv([
        ["Date", "Fournisseur", "Catégorie", "Montant", "Part du ménage", "% pro", "Ma part", "Déductible", "Note", "Reçu"],
        ...depenses.map((x) => [x.date, x.fournisseur, x.categorie, nombreCsv(x.montant_cents), pct(x.menage_pcm), pct(x.pro_pcm),
          nombreCsv(x.ma_part_cents), nombreCsv(x.deductible_cents), x.note, (recusDe.get(x.id) ?? []).join(" | ")]),
      ]),
    },
    { nom: "Dépenses.pdf", octets: await dp.octets() },
  ];
  if (c.immobilisations.length) fichiers.push({ nom: "Immobilisations.csv", octets: csvOnglet("immobilisations", c) });
  return fichiers;
}
