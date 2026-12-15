// Aperçu de l'interface dans un navigateur, sans Tauri, avec des données FICTIVES.
// Sert à vérifier les écrans pendant le développement : `npm run dev`, puis http://localhost:1420/outils/apercu/
// (ajouter ?theme=sombre pour le mode sombre). Rien ici n'est compilé dans l'app.
import { correspond } from "../../src/lib/format";

type Ligne = Record<string, any>;
const jour = (d: Date) => d.toISOString().slice(0, 10);
const pcm = (c: number, ps: number[]) => {
  let v = c;
  for (const p of ps) v = (v * p) / 100000;
  return Math.sign(v) * Math.round(Math.abs(v));
};

// Données fictives -------------------------------------------------------------------------------
const clients: Ligne[] = [
  ["Atelier Boréal", "Atelier Boréal inc."], ["Studio Nordet", null], ["Coop Les Berges", null],
  ["Julie Tremblay", null], ["Gîte du Ruisseau", null], ["Agence Pivot", "Pivot Média"],
].map(([nom, entreprise], i) => ({
  id: i + 1, nom, entreprise, adresse: "123, rue Fictive\nVille, QC  A1A 1A1", courriel: `contact${i + 1}@exemple.com`,
  telephone: "819 555-0100", note: null, actif: i !== 5,
}));
const categories = [
  [1, "Publicité", "entreprise", 0], [2, "Fournitures", "entreprise", 0], [3, "Téléphone", "entreprise", 0],
  [4, "Autres (Formation)", "entreprise", 0], [5, "Électricité", "residence", 0], [6, "Assurances", "residence", 0],
  [7, "Intérêts hypothécaires", "residence", 0], [8, "Impôts fonciers", "residence", 0],
  [9, "Autres - Résidence (Internet)", "residence", 0], [10, "Loyer - Résidence", "residence", 1],
  [11, "Déplacements", "entreprise", 1], [12, "Repas (50 %)", "entreprise", 1],
].map(([id, nom, groupe, archivee]) => ({
  id, nom, groupe, archivee: !!archivee, ligne_t2125: ({ 1: "8521", 2: "8811", 3: "9220", 4: "9270", 11: "9200", 12: "8523" } as Record<number, string>)[id as number] ?? "9945", pro_pcm: groupe === "residence" ? 12500 : 100000,
  menage_pcm: groupe === "residence" ? 50000 : 100000, deductible_pcm: id === 12 ? 50000 : 100000,
}));
const fournisseurs: Ligne[] = [
  [1, "Hydro Fictif", 5], [2, "Réseau Exemple", 9], [3, "Mobile Démo", 3], [4, "Assurances Modèle", 6],
  [5, "Hébergeur Test", 2], [6, "Pub en ligne", 1], [7, "Formation Plus", 4], [8, "Resto Fictif", 12],
].map(([id, nom, cat]) => ({ id, nom, categorie_id: cat, menage_pcm: null, pro_pcm: null, adresse: null, courriel: null, telephone: null, note: null, actif: true, mensuel: "auto" }));

const factures: Ligne[] = [];
const lignes: Record<number, Ligne[]> = {};
let numero = 234600;
const aujourdhui = new Date();
for (let a = 2024; a <= aujourdhui.getFullYear(); a++) {
  for (let m = 0; m < 12; m++) {
    const d = new Date(Date.UTC(a, m, 2 + (m % 3)));
    if (d > aujourdhui) break;
    for (let k = 0; k < 2 + (m % 2); k++) {
      const id = factures.length + 1;
      const cl = clients[(m + k * 2) % clients.length];
      const heures = 4 + ((m * 7 + k * 3) % 30);
      const st = heures * 5500;
      const incl = cl.id === 5;
      const tps = Math.round(st * 0.05), tvq = Math.round(st * 0.09975);
      factures.push({
        id, type: "facture", numero: ++numero, date: jour(d), echeance: jour(d), client_id: cl.id, client: cl.nom,
        statut: "payee", date_paiement: jour(new Date(d.getTime() + 12 * 864e5)), sous_total_cents: st, tps_cents: tps,
        tvq_cents: tvq, total_cents: st + tps + tvq, taxes_incluses: incl, note_client: k === 0 ? "Merci !" : null,
        origine: a < aujourdhui.getFullYear() || m < 11 ? "qb" : "app", pdf_id: id,
      });
      lignes[id] = [
        { activite: "Développement Web", description: `Mandat du mois — ${cl.nom}\nIntégration et corrections`, quantite_milli: heures * 1000, prix_unitaire_cents: 5500, montant_cents: st },
      ];
    }
  }
}
// Trois impayées récentes et une plus vieille, un remboursement, un reçu de vente.
factures.slice(-2).forEach((f) => { f.statut = "envoyee"; f.date_paiement = null; });
factures[factures.length - 9].statut = "envoyee";
factures[factures.length - 9].date_paiement = null;
factures.push({ id: factures.length + 1, type: "recu_vente", numero: null, date: "2024-05-10", echeance: null, client_id: 4, client: "Julie Tremblay", statut: "payee", date_paiement: "2024-05-10", sous_total_cents: 10000, tps_cents: 500, tvq_cents: 998, total_cents: 11498, taxes_incluses: false, note_client: null, origine: "qb", pdf_id: null });
factures.push({ id: factures.length + 1, type: "remboursement", numero: null, date: "2024-06-01", echeance: null, client_id: 4, client: "Julie Tremblay", statut: "payee", date_paiement: "2024-06-01", sous_total_cents: -10000, tps_cents: -500, tvq_cents: -998, total_cents: -11498, taxes_incluses: false, note_client: null, origine: "qb", pdf_id: null });
factures.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));

const depenses: Ligne[] = [];
const ajoute = (date: string, f: number, cat: number, montant: number, menage = 100000, note: string | null = null, recus = 1) => {
  const c = categories.find((x) => x.id === cat)!;
  const pro = c.groupe === "residence" ? 12500 : 100000;
  const ded = cat === 12 ? 50000 : 100000;
  depenses.push({
    id: depenses.length + 1, date, fournisseur_id: f, fournisseur: fournisseurs[f - 1].nom, categorie_id: cat,
    categorie: c.nom, groupe: c.groupe, montant_cents: montant, menage_pcm: menage, pro_pcm: pro, deductible_pcm: ded,
    ma_part_cents: pcm(montant, [menage]), deductible_cents: pcm(montant, [menage, pro, ded]), note,
    origine: date < `${aujourdhui.getFullYear()}-12-01` ? "qb" : "app", recus, recu_a_confirmer: recus > 0 && depenses.length % 37 === 0,
  });
};
for (let a = 2024; a <= aujourdhui.getFullYear(); a++) {
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, "0");
    ajoute(`${a}-${mm}-02`, 2, 9, 10348, a === aujourdhui.getFullYear() ? 50000 : 100000);
    ajoute(`${a}-${mm}-19`, 4, 6, 9750, a === aujourdhui.getFullYear() ? 50000 : 100000);
    ajoute(`${a}-${mm}-08`, 3, 3, 2299, 100000, null, a === aujourdhui.getFullYear() ? 0 : 1);
    if (m % 2 === 0) ajoute(`${a}-${mm}-03`, 1, 5, 21000 + m * 900, a === aujourdhui.getFullYear() ? 50000 : 100000, "Facture complète");
    if (m % 3 === 0) ajoute(`${a}-${mm}-15`, 6, 1, 8900 + m * 100, 100000, "Campagne annonces");
    if (m === 9) ajoute(`${a}-${mm}-30`, 5, 2, 3103);
    if (m === 4) ajoute(`${a}-${mm}-11`, 7, 4, 22650, 100000, "Atelier en ligne");
    if (a === 2024 && m === 5) ajoute(`${a}-${mm}-20`, 8, 12, 4630, 100000, "Dîner client");
  }
}
depenses.filter((d) => d.date > jour(aujourdhui)).forEach((d) => { if (d.fournisseur_id !== 4) d.date = "1999-01-01"; });
for (let i = depenses.length - 1; i >= 0; i--) if (depenses[i].date === "1999-01-01") depenses.splice(i, 1);
depenses.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));

// Lot 3 : saisie et reçus à valider (reçus fictifs fabriqués ici : un PDF texte et une photo dessinée) ----

/** Petit PDF d'une page avec des lignes de texte (Helvetica), pour tester la vraie lecture par pdf.js. */
function pdf(lignes: string[]): Uint8Array {
  const echappe = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const flux = `BT /F1 13 Tf 60 760 Td 18 TL ${lignes.map((l) => `(${echappe(l)}) Tj T*`).join(" ")} ET`;
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let corps = "%PDF-1.4\n";
  const positions: number[] = [];
  objets.forEach((o, i) => { positions.push(corps.length); corps += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = corps.length;
  corps += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n${positions.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  corps += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(corps, (c) => c.charCodeAt(0) & 0xff); // latin-1 (WinAnsi)
}

/** Photo de reçu dessinée (un peu penchée), pour tester l'OCR. */
async function photo(lignes: string[]): Promise<Uint8Array> {
  const c = document.createElement("canvas");
  c.width = 900; c.height = 1100;
  const g = c.getContext("2d")!;
  g.fillStyle = "#d6d3cd"; g.fillRect(0, 0, c.width, c.height);
  g.translate(450, 550); g.rotate(-0.02); g.translate(-450, -550);
  g.fillStyle = "#fbfaf7"; g.fillRect(150, 60, 600, 980);
  g.fillStyle = "#222"; g.font = "34px monospace";
  lignes.forEach((l, i) => g.fillText(l, 190, 140 + i * 56));
  const b: Blob = await new Promise((r) => c.toBlob((x) => r(x!), "image/png"));
  return new Uint8Array(await b.arrayBuffer());
}

const textesAppris = [
  { fournisseur_id: 3, texte: "Mobile Démo\nmobiledemo.com\nForfait mobile données illimitées\nTotal 22,99" },
  { fournisseur_id: 3, texte: "Mobile Démo\nmobiledemo.com\nForfait mobile\nTotal 22,99" },
  { fournisseur_id: 1, texte: "Hydro Fictif\nhydrofictif.ca\nConsommation kWh électricité\nMontant à payer 187,40" },
  { fournisseur_id: 5, texte: "Hébergeur Test\nhebergeurtest.com\nHébergement web annuel" },
];
const annee = aujourdhui.getFullYear();
const derniereHydro = depenses.find((d) => d.fournisseur_id === 1)!;
type RecuFictif = { id: number; nom: string; taille: number; ajoute_le: string; texte: string | null; source: string | null; proposition: string | null; depense_existante: number | null; octets: () => Promise<Uint8Array> };
const recus: RecuFictif[] = [
  { nom: `mobile-demo-${annee}-11.pdf`, octets: async () => pdf(["Mobile Demo", "mobiledemo.com", `Facture du 15 novembre ${annee}`, "Forfait mobile", "Sous-total  20,40", "TPS  1,02", "TVQ  2,03", "Total  23,45 $"]) },
  { nom: "IMG_2041.png", octets: () => photo(["PAPETERIE FICTIVE", `${annee}-11-28 14:12`, "", "Cartouche encre  37,99", "Papier 500 f.     2,77", "Sous-total       40,76", "TPS               2,04", "TVQ               4,07", "TOTAL            48,87"]) },
  { nom: "facture-0193.pdf", octets: async () => pdf(["Studio Graphique Nord", "Facture 0193", `Date : ${annee}-11-24`, "Conception de bannieres", "Total a payer  150,00 $"]) },
  { nom: "hydro-releve.pdf", octets: async () => pdf(["Hydro Fictif", "hydrofictif.ca", `Date de facturation : ${derniereHydro.date}`, "Consommation kWh", `Montant a payer  ${(derniereHydro.montant_cents / 100).toFixed(2).replace(".", ",")} $`]) },
].map((r, i) => ({ id: i + 1, taille: 52_000, ajoute_le: `${annee}-12-15T10:0${i}:00`, texte: null, source: null, proposition: null, depense_existante: null, ...r }));
const enCours = new Map<number, string | null>();

function enregistrer(s: any): number {
  let f = s.fournisseur_id ?? fournisseurs.find((x) => x.nom.toLowerCase() === (s.fournisseur_nom ?? "").toLowerCase())?.id ?? null;
  if (f === null && s.fournisseur_nom) {
    f = fournisseurs.length + 1;
    fournisseurs.push({ id: f, nom: s.fournisseur_nom, categorie_id: s.categorie_id, menage_pcm: null, pro_pcm: null, adresse: null, courriel: null, telephone: null, note: null, actif: true });
  }
  const c = categories.find((x) => x.id === s.categorie_id)!;
  const d = {
    date: s.date, fournisseur_id: f, fournisseur: fournisseurs.find((x) => x.id === f)?.nom ?? null, categorie_id: c.id, categorie: c.nom,
    groupe: c.groupe, montant_cents: s.montant_cents, menage_pcm: s.menage_pcm, pro_pcm: s.pro_pcm, deductible_pcm: c.deductible_pcm,
    ma_part_cents: pcm(s.montant_cents, [s.menage_pcm]), deductible_cents: pcm(s.montant_cents, [s.menage_pcm, s.pro_pcm, c.deductible_pcm]),
    note: s.note, origine: "app",
  };
  if (s.id) { Object.assign(depenses.find((x) => x.id === s.id)!, d); return s.id; }
  const id = Math.max(...depenses.map((x) => x.id)) + 1;
  depenses.unshift({ id, recus: 0, recu_a_confirmer: false, ...d });
  depenses.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  return id;
}

function lot3(): Record<string, (a: any) => any> {
  return {
    depense_enregistrer: ({ saisie }) => enregistrer(saisie),
    depense_en_cours: ({ id, donnees }) => { enCours.set(id, donnees); },
    depense_lire_en_cours: ({ id }) => enCours.get(id) ?? null,
    piece_joindre: ({ depenseId }) => { depenses.find((x) => x.id === depenseId)!.recus++; return 1; },
    piece_detacher: ({ depenseId }) => { depenses.find((x) => x.id === depenseId)!.recus = 0; },
    piece_contenu: ({ id }) => {
      const d = depenses.find((x) => 1000 + x.id === id);
      return pdf([d?.fournisseur ?? "Recu", `Date : ${d?.date ?? ""}`, `Total  ${((d?.montant_cents ?? 0) / 100).toFixed(2).replace(".", ",")} $`]);
    },
    textes_fournisseurs: () => textesAppris,
    pieces_sans_texte: () => [],
    texte_piece_enregistrer: () => undefined,
    recus_deposer: () => ({ ajoutes: [], refuses: ["Le glisser-déposer de fichiers ne fonctionne que dans l'app."] }),
    recus_lister: () => recus.map(({ octets: _o, ...r }) => r),
    recu_contenu: ({ id }) => recus.find((r) => r.id === id)!.octets(),
    recu_memoriser: ({ id, texte, source, proposition }) => { Object.assign(recus.find((r) => r.id === id)!, { texte, source, proposition }); },
    recu_valider: ({ id, saisie }) => {
      const d = enregistrer(saisie);
      depenses.find((x) => x.id === d)!.recus = 1;
      recus.splice(recus.findIndex((r) => r.id === id), 1);
      return d;
    },
    recu_retirer: ({ id }) => { recus.splice(recus.findIndex((r) => r.id === id), 1); },
    recus_nombre: () => recus.length,
  };
}

// Commandes --------------------------------------------------------------------------------------
const piece = (id: number, nom: string, role: string) => ({ id, nom, role, taille: 48213, a_confirmer: false, present: true });
const parAnnee = (l: Ligne[], annee: number | null) => l.filter((x) => annee == null || x.date.startsWith(`${annee}-`));
const commandes: Record<string, (a: any) => any> = {
  etat_app: () => ({ dossier: "C:\\Compta (aperçu)", dossier_propose: "", erreur: null, annee_courante: aujourdhui.getFullYear() }),
  parametres_lire: () => ({ "apparence.theme": new URLSearchParams(location.search).get("theme") === "sombre" ? "sombre" : "clair", "apparence.animations_reduites": "0", "factures.prochain_numero": String(numero + 1) }),
  annees_lister: () => [2024, 2025, 2026, 2027].map((annee) => ({
    annee, tps_pcm: 5000, tvq_pcm: 9975, rapide_tps_pcm: 3600, rapide_tvq_pcm: 6600, credit_pcm: 1000, plafond_tps_cents: 3000000,
    plafond_tvq_cents: 3142100, bureau_pcm: 12500, menage_pcm: 50000, taux_global_pcm: 28000, taux_confirmes: true, verrouillee: false,
  })),
  apercu: () => ({ factures: factures.length, depenses: depenses.length, pieces: 0, clients: clients.length, fournisseurs: fournisseurs.length, premiere_date: "2024-01-02", derniere_facture: numero }),
  sauvegarde_etat: () => ({ derniere_reussie: null, derniere_erreur: null, avertissement: null, jours_depuis: null }),
  sauvegarde_copies: () => [],
  corbeille_lister: () => [],
  "plugin:app|version": () => "0.5.0",
  maj_verifier: () => ({ actuelle: "0.2.0", active: false, disponible: null, notes: null }),
  factures_lister: ({ annee, clientId }) => parAnnee(factures, annee).filter((f) => clientId == null || f.client_id === clientId),
  facture_detail: ({ id }) => {
    const f = factures.find((x) => x.id === id)!;
    return { facture: f, conditions: "Payable sur réception", lignes: lignes[id] ?? [], pieces: f.pdf_id ? [piece(id, `Facture ${f.numero}.pdf`, f.origine === "qb" ? "pdf_qb" : "pdf_app")] : [] };
  },
  facture_marquer_payee: ({ id, payee, date }) => {
    const f = factures.find((x) => x.id === id)!;
    f.statut = payee ? "payee" : "envoyee";
    f.date_paiement = payee ? (date ?? jour(new Date())) : null;
  },
  depenses_lister: ({ annee, fournisseurId }) => parAnnee(depenses, annee).filter((d) => fournisseurId == null || d.fournisseur_id === fournisseurId),
  depense_detail: ({ id }) => {
    const d = depenses.find((x) => x.id === id)!;
    return { depense: d, qb_compte: d.origine === "qb" ? "Utilities" : null, pieces: d.recus ? [{ ...piece(1000 + id, `Reçu ${d.fournisseur} ${d.date}.pdf`, "recu"), a_confirmer: d.recu_a_confirmer }] : [] };
  },
  categories_lister: () => categories,
  clients_lister: () => clients.map((c) => {
    const f = factures.filter((x) => x.client_id === c.id);
    return { ...c, documents: f.length, total_cents: f.reduce((s, x) => s + x.total_cents, 0), impaye_cents: f.filter((x) => x.statut === "envoyee").reduce((s, x) => s + x.total_cents, 0), derniere_date: f[0]?.date ?? null };
  }),
  fournisseurs_lister: () => fournisseurs.map((f) => {
    const d = depenses.filter((x) => x.fournisseur_id === f.id);
    return { ...f, categorie: categories.find((c) => c.id === f.categorie_id)?.nom ?? null, depenses: d.length, total_cents: d.reduce((s, x) => s + x.montant_cents, 0), derniere_date: d[0]?.date ?? null };
  }),
  contact_archiver: ({ genre, id, actif }) => { (genre === "client" ? clients : fournisseurs).find((x) => x.id === id)!.actif = actif; },
  rechercher: ({ texte }) => [
    ...clients.filter((c) => correspond(texte, `${c.nom} ${c.entreprise ?? ""}`)).slice(0, 5).map((c) => ({ genre: "client", id: c.id, titre: c.nom, detail: "Client", date: null, montant_cents: null })),
    ...fournisseurs.filter((f) => correspond(texte, f.nom)).slice(0, 5).map((f) => ({ genre: "fournisseur", id: f.id, titre: f.nom, detail: "Fournisseur", date: null, montant_cents: null })),
    ...factures.filter((f) => correspond(texte, `${f.numero ?? ""} ${f.client}`, [f.total_cents, f.sous_total_cents])).slice(0, 8).map((f) => ({ genre: "facture", id: f.id, titre: f.numero ? `Facture ${f.numero}` : "Reçu de vente", detail: f.client, date: f.date, montant_cents: f.total_cents })),
    ...depenses.filter((d) => correspond(texte, `${d.fournisseur} ${d.categorie} ${d.note ?? ""}`, [d.montant_cents, d.ma_part_cents])).slice(0, 8).map((d) => ({ genre: "depense", id: d.id, titre: d.fournisseur, detail: `Dépense · ${d.categorie}`, date: d.date, montant_cents: d.montant_cents })),
  ],
  versions_lister: ({ entite }) => [
    { id: 2, motif: "modification", cree_le: "2026-12-09T10:12:00", changements: entite === "facture" ? ["statut", "date_paiement"] : ["note"] },
    { id: 1, motif: "import", cree_le: "2026-12-08T15:40:00", changements: [] },
  ],
  piece_ouvrir: () => undefined,
  piece_montrer: () => undefined,
  ...lot3(),
  ...lot4(),
};

// Lot 4 : rapports. Les fichiers « enregistrés » sont proposés au téléchargement par le navigateur.
function telecharger(nom: string, octets: number[]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(octets)]));
  a.download = nom.split(/[\\/]/).pop()!;
  a.click();
}
function lot4(): Record<string, (a: any) => any> {
  const an = aujourdhui.getFullYear();
  const acomptes: Ligne[] = [];
  for (const a of [an - 1, an]) {
    [["T1", 90000, `${a}-04-07`], ["T2", 115000, `${a}-07-07`], ["T3", 30000, `${a}-10-07`], ["T4", 75000, `${a + 1}-01-07`]].forEach(([p, mt, d]) => {
      const paye = (d as string) <= jour(aujourdhui);
      acomptes.push({ annee: a, organisme: "TVQ", periode: p, date_prevue: d, montant_cents: paye ? mt : null, montant_suggere_cents: paye ? null : 98765, date_paiement: paye ? d : null, paye });
    });
    for (const [o, mt] of [["RQ", 410000], ["ARC", 120000]] as const) {
      for (const d of [`${a}-09-07`, `${a}-12-07`]) acomptes.push({ annee: a, organisme: o, periode: d.slice(5, 7) === "09" ? "sept." : "déc.", date_prevue: d, montant_cents: mt, montant_suggere_cents: null, date_paiement: d, paye: d <= jour(aujourdhui) });
    }
  }
  acomptes.forEach((x, i) => Object.assign(x, { id: i + 1, echeance_officielle: null, note: null }));
  const immos = [{ id: 1, description: "Ordinateur portable", date_achat: "2024-03-14", cout_cents: 189900, categorie_dpa: "50", pro_pcm: 100000, depense_id: null, note: null, dpa: [{ annee: 2024, dpa_cents: 47475 }, { annee: 2025, dpa_cents: 78334 }] }];
  const ignorees = new Set<string>();
  return {
    acomptes_lister: ({ annee }) => acomptes.filter((x) => annee == null || x.annee === annee),
    immobilisations_lister: () => immos,
    dpa_enregistrer: ({ immobilisationId, annee, dpaCents }) => {
      const i = immos.find((x) => x.id === immobilisationId)!;
      i.dpa = i.dpa.filter((x) => x.annee !== annee);
      if (dpaCents !== null) i.dpa.push({ annee, dpa_cents: dpaCents });
    },
    verifications_ignorees: () => [...ignorees],
    archivage_regler: () => undefined,
    verification_ignorer: ({ cle, ignorer }) => { if (ignorer) ignorees.add(cle); else ignorees.delete(cle); },
    dossier_plan: ({ annee }) => depenses.filter((d) => d.date.startsWith(`${annee}-`) && d.recus).map((d) => ({
      depense_id: d.id, facture_id: null, piece_id: 1000 + d.id, chemin: `Reçus/${d.categorie}/${d.date} ${d.fournisseur} ${(d.montant_cents / 100).toFixed(2).replace(".", ",")}.pdf`,
    })),
    dossier_creer: ({ destination, fichiers }) => {
      for (const f of fichiers) telecharger(f.nom, f.octets);
      return { fichier: destination, recus: 0, factures: 0, manquants: [] };
    },
    export_ecrire: ({ chemin, octets }) => telecharger(chemin, octets),
    "plugin:dialog|save": ({ options }) => options?.defaultPath ?? "export",
    // Lot 5 : acomptes, codes, liste de fin d'année, fournisseurs mensuels.
    ...lot5(acomptes),
  };
}

function lot5(acomptes: Ligne[]): Record<string, (a: any) => any> {
  const codes: { annee: number; organisme: string; code: string }[] = [{ annee: aujourdhui.getFullYear(), organisme: "TVQ", code: "EXEMPLE-0000" }];
  const coches = new Map<number, Set<string>>();
  const trouver = (s: any) => (s.id ? acomptes.find((a) => a.id === s.id) : acomptes.find((a) => a.annee === s.annee && a.organisme === s.organisme && s.periode && a.periode === s.periode));
  const enregistrer = (s: any) => {
    let a = trouver(s);
    if (!a) { a = { id: Math.max(0, ...acomptes.map((x) => x.id)) + 1, paye: false, date_paiement: null }; acomptes.push(a); }
    Object.assign(a, { annee: s.annee, organisme: s.organisme, periode: s.periode, echeance_officielle: s.echeance_officielle, date_prevue: s.date_prevue, montant_suggere_cents: s.montant_suggere_cents, montant_cents: s.montant_cents, note: s.note });
    return a.id;
  };
  return {
    acompte_enregistrer: ({ saisie }) => enregistrer(saisie),
    acompte_payer: ({ saisie, montantCents, date }) => {
      const existant = trouver(saisie);
      if (existant?.paye) throw "Cet acompte est déjà marqué payé.";
      const avant = { cree: !existant, montant_cents: existant?.montant_cents ?? null, montant_suggere_cents: existant?.montant_suggere_cents ?? null };
      const id = enregistrer(saisie);
      Object.assign(acomptes.find((a) => a.id === id)!, { paye: true, montant_cents: montantCents, date_paiement: date });
      return { id, ...avant };
    },
    acompte_annuler_paiement: ({ avant }) => {
      const i = acomptes.findIndex((a) => a.id === avant.id);
      if (avant.cree) acomptes.splice(i, 1);
      else Object.assign(acomptes[i], { paye: false, date_paiement: null, montant_cents: avant.montant_cents, montant_suggere_cents: avant.montant_suggere_cents });
    },
    acompte_remettre_a_payer: ({ id }) => { Object.assign(acomptes.find((a) => a.id === id)!, { paye: false, date_paiement: null }); },
    acompte_supprimer: ({ id }) => { acomptes.splice(acomptes.findIndex((a) => a.id === id), 1); },
    codes_lister: () => codes,
    code_enregistrer: ({ annee, organisme, code }) => {
      const i = codes.findIndex((c) => c.annee === annee && c.organisme === organisme);
      if (i >= 0) codes.splice(i, 1);
      if (code) codes.push({ annee, organisme, code });
    },
    fin_annee_lire: ({ annee }) => [...(coches.get(annee) ?? [])],
    fin_annee_cocher: ({ annee, element, coche }) => {
      const s = coches.get(annee) ?? new Set<string>();
      if (coche) s.add(element); else s.delete(element);
      coches.set(annee, s);
    },
    fournisseur_mensuel: ({ id, mensuel }) => { fournisseurs.find((f) => f.id === id)!.mensuel = mensuel; },
  };
}

(window as any).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: any) => {
    const f = commandes[cmd];
    if (!f) throw `Commande non simulée dans l'aperçu : ${cmd}`;
    const r = await f(args ?? {});
    return r instanceof Uint8Array ? r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) : structuredClone(r);
  },
  transformCallback: () => 0,
  unregisterCallback: () => undefined,
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
};

await import("../../src/main");
