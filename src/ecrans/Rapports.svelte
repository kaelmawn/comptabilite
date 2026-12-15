<script lang="ts">
  // Rapports (lot 4) : état des résultats dans l'ordre de Wealthsimple, TPS/TVQ selon la méthode rapide,
  // acomptes versés, immobilisations et DPA, revenus par année, « Vérifier l'année », exports PDF et CSV,
  // dossier de vérification (ZIP).
  import { save } from "@tauri-apps/plugin-dialog";
  import { CircleCheck, ExternalLink, FileDown, FolderArchive, ListChecks, Pencil, Plus, RotateCcw, Trash2, TriangleAlert } from "@lucide/svelte";
  import {
    api, messageErreur, type Acompte, type AnneeFiscale, type Categorie, type Depense, type Facture, type Fournisseur,
    type Immobilisation,
  } from "../lib/api";
  import { csvOnglet, fichiersDossier, rapportPdf, type Contexte, type Onglet } from "../lib/documents";
  import { argent, aujourdhuiIso, date, lireArgent, pourcent } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, ouvrir, prendreAction } from "../lib/navigation.svelte";
  import {
    acomptesVerses, etatResultats, GENRES_POINTS, immobilisationsDeLAnnee, memeDate, ORGANISMES, pourcentEffectif, revenusParAnnee,
    verifierAnnee, type LigneEtat,
  } from "../lib/rapports";
  import { echeancier, saisieDe, type Echeance } from "../lib/tableau";
  import BoutonIcone from "../lib/ui/BoutonIcone.svelte";
  import FormAcompte from "../lib/ui/FormAcompte.svelte";
  import PaiementAcompte from "../lib/ui/PaiementAcompte.svelte";
  import Bouton from "../lib/ui/Bouton.svelte";
  import Champ from "../lib/ui/Champ.svelte";
  import ChoixAnnee from "../lib/ui/ChoixAnnee.svelte";
  import GraphiqueRevenus from "../lib/ui/GraphiqueRevenus.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";

  type Vue = Onglet | "verification";
  const ONGLETS: { id: Vue; libelle: string }[] = [
    { id: "etat", libelle: "État des résultats (Wealthsimple)" },
    { id: "taxes", libelle: "TPS/TVQ" },
    { id: "acomptes", libelle: "Acomptes" },
    { id: "immobilisations", libelle: "Immobilisations" },
    { id: "verification", libelle: "Vérifier l'année" },
  ];

  const aujourdhui = aujourdhuiIso();
  const anneeCourante = Number(aujourdhui.slice(0, 4));
  // Onglet demandé par le tableau de bord (acomptes, « Vérifier l'année »…).
  let vue = $state<Vue>(prendreAction(["rapport"])?.onglet ?? "etat");
  $effect(() => {
    const a = nav.action?.genre === "rapport" ? prendreAction(["rapport"]) : null;
    if (a) vue = a.onglet;
  });
  let charge = $state(false);
  let factures = $state<Facture[]>([]);
  let depenses = $state<Depense[]>([]);
  let categories = $state<Categorie[]>([]);
  let annees = $state<AnneeFiscale[]>([]);
  let acomptes = $state<Acompte[]>([]);
  let immobilisations = $state<Immobilisation[]>([]);
  let fournisseurs = $state<Fournisseur[]>([]);
  let ignorees = $state<Set<string>>(new Set());
  let entreprise = $state("");
  let voirIgnores = $state(false);
  let occupe = $state<"pdf" | "csv" | "dossier" | null>(null);

  async function charger() {
    try {
      const [f, d, c, a, ac, im, fo, ig, p] = await Promise.all([
        api.factures(null), api.depenses(null), api.categories(), api.annees(), api.acomptes(null), api.immobilisations(),
        api.fournisseurs(), api.verificationsIgnorees(), api.parametres(),
      ]);
      factures = f; depenses = d; categories = c; annees = a; acomptes = ac; immobilisations = im; fournisseurs = fo;
      ignorees = new Set(ig); entreprise = p["entreprise.nom"] ?? "";
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    } finally {
      charge = true;
    }
  }
  $effect(() => { charger(); });

  // « Toutes les années » n'a pas de sens pour un rapport : on montre l'année en cours.
  const annee = $derived(nav.annee ?? anneeCourante);
  const enCours = $derived(annee === anneeCourante);
  const etat = $derived(etatResultats({ annee, annees, factures, depenses, categories, immobilisations, estimer: enCours }));
  const verses = $derived(acomptesVerses(acomptes, annee));
  const acomptesAnnee = $derived(acomptes.filter((a) => a.annee === annee));
  const revenus = $derived(revenusParAnnee(factures));
  const compare = $derived(enCours ? memeDate(factures, annee, aujourdhui) : null);
  const points = $derived(
    charge ? verifierAnnee({ annee, depenses, factures, fournisseurs, categories, aujourdhui }) : [],
  );
  const actifs = $derived(points.filter((p) => !ignorees.has(p.cle)));
  const nbIgnores = $derived(points.length - actifs.length);
  const tvqAVenir = $derived(acomptesAnnee.find((a) => a.organisme === "TVQ" && !a.paye));
  // Acomptes : ceux inscrits, plus les trimestres de TVQ proposés (année en cours et précédente).
  const echeances = $derived(echeancier({ annee, acomptes, factures, annees, aujourdhui }));
  let paiement = $state<string | null>(null);
  let edition = $state<string | null>(null);
  async function rechargerAcomptes() {
    paiement = null; edition = null;
    try { acomptes = await api.acomptes(null); } catch (e) { afficher(messageErreur(e), { ton: "erreur" }); }
  }
  async function remettre(e: Echeance) {
    try {
      await api.remettreAPayer(e.acompte!.id);
      await rechargerAcomptes();
      afficher("Acompte remis à payer.");
    } catch (x) { afficher(messageErreur(x), { ton: "erreur" }); }
  }
  async function supprimerAcompte(e: Echeance) {
    const s = saisieDe(e);
    try {
      await api.supprimerAcompte(e.acompte!.id);
      await rechargerAcomptes();
      afficher("Acompte retiré.", { action: { libelle: "Annuler", faire: async () => { await api.enregistrerAcompte({ ...s, id: null }); await rechargerAcomptes(); } } });
    } catch (x) { afficher(messageErreur(x), { ton: "erreur" }); }
  }
  // Immobilisations : celles de l'année (achat, ou DPA cette année ou la précédente) ; les autres sur demande.
  let toutesImmos = $state(false);
  const immosAnnee = $derived(immobilisationsDeLAnnee(immobilisations, annee));
  const immosAffichees = $derived(toutesImmos ? immobilisations.filter((i) => i.date_achat.slice(0, 4) <= String(annee)) : immosAnnee);

  const m = (c: number) => argent(c).replace(/\s\$$/, "");
  const pct = (l: LigneEtat) => { const p = pourcentEffectif(l); return p === null ? "" : pourcent(p).replace(/\s%$/, ""); };
  const datesPayees = (o: string) =>
    acomptesAnnee.filter((a) => a.organisme === o && a.paye && a.date_paiement).map((a) => date(a.date_paiement).replace(/\s\d{4}$/, "")).join(", ");

  function contexte(estimer: boolean): Contexte {
    return {
      annee, entreprise, aujourdhui, acomptes: acomptesAnnee, immobilisations: immosAnnee,
      etat: estimer ? etat : etatResultats({ annee, annees, factures, depenses, categories, immobilisations, estimer: false }),
      factures: factures.filter((f) => f.date.startsWith(`${annee}-`)),
      depenses: depenses.filter((d) => d.date.startsWith(`${annee}-`)),
    };
  }

  async function enregistrerSous(nom: string, ext: "pdf" | "csv" | "zip"): Promise<string | null> {
    const filtres = { pdf: "Document PDF", csv: "Tableur (CSV)", zip: "Archive ZIP" };
    return save({ defaultPath: nom, filters: [{ name: filtres[ext], extensions: [ext] }] });
  }

  async function exporterPdf() {
    const chemin = await enregistrerSous(`Rapports ${annee}.pdf`, "pdf");
    if (!chemin) return;
    occupe = "pdf";
    try {
      await api.ecrireExport(chemin, await rapportPdf(contexte(true)));
      afficher("Rapport PDF enregistré.");
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    } finally {
      occupe = null;
    }
  }

  const NOMS_CSV: Record<Onglet, string> = { etat: "État des résultats", taxes: "TPS-TVQ", acomptes: "Acomptes", immobilisations: "Immobilisations" };
  async function exporterCsv() {
    const o: Onglet = vue === "verification" ? "etat" : vue;
    const chemin = await enregistrerSous(`${NOMS_CSV[o]} ${annee}.csv`, "csv");
    if (!chemin) return;
    occupe = "csv";
    try {
      await api.ecrireExport(chemin, csvOnglet(o, contexte(true)));
      afficher(`${NOMS_CSV[o]} enregistré en CSV.`);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    } finally {
      occupe = null;
    }
  }

  async function dossier() {
    const chemin = await enregistrerSous(`Dossier ${annee} (vérification).zip`, "zip");
    if (!chemin) return;
    occupe = "dossier";
    try {
      const plan = await api.planDossier(annee);
      // Le dossier ne contient jamais d'estimation : seulement ce qui est inscrit.
      const r = await api.creerDossier(annee, chemin, await fichiersDossier(contexte(false), plan));
      const manque = r.manquants.length ? ` ${r.manquants.length} fichier(s) introuvable(s) dans le dossier de données.` : "";
      afficher(`Dossier ${annee} créé : ${r.recus} reçus, ${r.factures} factures.${manque}`, { duree: 7000, ton: r.manquants.length ? "erreur" : "info" });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    } finally {
      occupe = null;
    }
  }

  async function ignorer(cle: string, oui: boolean) {
    try {
      await api.ignorerVerification(cle, oui);
      const s = new Set(ignorees);
      if (oui) s.add(cle); else s.delete(cle);
      ignorees = s;
      if (oui) afficher("Marqué « OK, c'est voulu ».", { action: { libelle: "Annuler", faire: () => ignorer(cle, false) } });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  async function enregistrerDpa(i: Immobilisation, texte: string) {
    const t = texte.trim();
    const c = t ? lireArgent(t) : null;
    if (t && (c === null || c < 0)) throw "Montant invalide (ex. 375,00).";
    await api.enregistrerDpa(i.id, annee, c);
    immobilisations = await api.immobilisations();
  }

  // Onglets au clavier : ← → passent d'un onglet à l'autre (motif WAI-ARIA).
  function toucheOnglet(e: KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const i = ONGLETS.findIndex((o) => o.id === vue);
    const n = e.key === "Home" ? 0 : e.key === "End" ? ONGLETS.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + ONGLETS.length) % ONGLETS.length;
    vue = ONGLETS[n].id;
    document.getElementById(`onglet-${vue}`)?.focus();
  }
</script>

{#snippet ligneEtat(l: LigneEtat)}
  <tr class="border-t border-contour/70">
    <td class="py-2.5 pl-5 pr-3 text-doux">{l.ligne && l.ligne !== "9945" ? l.ligne : ""}</td>
    <td class="py-2.5 pr-3">
      {l.poste}
      {#if l.estimeDe}<span class="ml-1 text-xs text-doux">estimé d'après {l.estimeDe}</span>{/if}
    </td>
    <td class="py-2.5 pr-3 text-right {l.estimeDe ? 'text-doux' : ''}">{l.maPart || l.estimeDe ? m(l.maPart) : "—"}</td>
    <td class="py-2.5 pr-3 text-right text-doux">{pct(l)}</td>
    <td class="py-2.5 pr-5 text-right font-medium {l.estimeDe ? 'text-doux' : ''}">{l.part || l.estimeDe ? m(l.part) : "—"}</td>
  </tr>
{/snippet}

{#snippet groupe(t: string)}
  <tr><td colspan="5" class="bg-fond px-5 py-2 text-xs font-semibold tracking-wide text-doux uppercase">{t}</td></tr>
{/snippet}

{#snippet carteTaxes(complet: boolean)}
  {@const { tps, tvq } = etat.taxes}
  <table class="chiffres w-full border-collapse text-sm">
    <thead>
      <tr class="text-left text-xs font-semibold text-doux">
        <th class="pb-2 font-semibold"><span class="sr-only">Étape</span></th><th class="pb-2 text-right font-semibold">TPS</th><th class="pb-2 text-right font-semibold">TVQ</th>
      </tr>
    </thead>
    <tbody>
      {#if complet}
        <tr class="border-t border-contour/70"><td class="py-2">Ventes de l'année, hors taxes</td><td class="text-right">{m(etat.ventes.ventes)}</td><td class="text-right">{m(etat.ventes.ventes)}</td></tr>
      {/if}
      <tr class="border-t border-contour/70"><td class="py-2">Taxes perçues</td><td class="text-right">{m(tps.percue)}</td><td class="text-right">{m(tvq.percue)}</td></tr>
      <tr class="border-t border-contour/70"><td class="py-2">Ventes + cette taxe</td><td class="text-right">{m(tps.base)}</td><td class="text-right">{m(tvq.base)}</td></tr>
      <tr class="border-t border-contour/70"><td class="py-2">× taux ({pourcent(annees.find((a) => a.annee === annee)?.rapide_tps_pcm ?? 3600)} / {pourcent(annees.find((a) => a.annee === annee)?.rapide_tvq_pcm ?? 6600)})</td><td class="text-right">{m(tps.brut)}</td><td class="text-right">{m(tvq.brut)}</td></tr>
      <tr class="border-t border-contour/70"><td class="py-2">− crédit de 1 %</td><td class="text-right">{m(tps.credit)}</td><td class="text-right">{m(tvq.credit)}</td></tr>
      <tr class="border-t border-texte/30 font-semibold"><td class="py-2">Total de l'année</td><td class="text-right">{m(tps.net)}</td><td class="text-right">{m(tvq.net)}</td></tr>
      <tr class="border-t border-contour/70"><td class="py-2">− acomptes versés</td><td class="text-right">{m(verses.TPS)}</td><td class="text-right">{m(verses.TVQ)}</td></tr>
      <tr class="border-t border-texte/30 font-semibold text-accent">
        <td class="py-2">Reste à verser</td>
        {#each [tps.net - verses.TPS, tvq.net - verses.TVQ] as r, i (i)}
          <td class="text-right {r < 0 ? 'text-succes' : ''}">{r < 0 ? `${m(-r)} en trop` : m(r)}</td>
        {/each}
      </tr>
      {#if complet}
        <tr class="border-t border-contour/70"><td class="py-2">Gain (perçue − nette)</td><td class="text-right">{m(tps.gain)}</td><td class="text-right">{m(tvq.gain)}</td></tr>
      {/if}
    </tbody>
  </table>
  <p class="chiffres mt-3 rounded-lg bg-succes-doux px-3.5 py-2.5 text-sm text-succes">
    Gain de la méthode rapide : <strong>{argent(etat.gain)}</strong>, reporté dans l'état des résultats.
  </p>
{/snippet}

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-center gap-3">
    <h1 class="mr-auto text-[28px] font-bold tracking-tight">Rapports <span class="chiffres">{annee}</span></h1>
    <ChoixAnnee />
    <Bouton onclick={() => { vue = "verification"; document.getElementById("onglet-verification")?.focus(); }}>
      <ListChecks size={16} aria-hidden="true" /> Vérifier l'année
      {#if actifs.length}<span class="chiffres rounded-full bg-alerte-doux px-2 py-0.5 text-xs font-semibold text-alerte">{actifs.length}</span>{/if}
    </Bouton>
    <Bouton onclick={dossier} disabled={occupe !== null} titre="ZIP à remettre en cas de vérification : sommaire, rapports, factures, dépenses et reçus classés">
      <FolderArchive size={16} aria-hidden="true" /> {occupe === "dossier" ? "Préparation…" : "Dossier de l'année"}
    </Bouton>
    <Bouton onclick={exporterCsv} disabled={occupe !== null} titre="Le tableau de l'onglet affiché">
      {occupe === "csv" ? "Export…" : "Exporter en CSV"}
    </Bouton>
    <Bouton variante="principal" onclick={exporterPdf} disabled={occupe !== null}>
      <FileDown size={16} aria-hidden="true" /> {occupe === "pdf" ? "Export…" : "Exporter en PDF"}
    </Bouton>
  </header>

  {#if nav.annee === null}
    <p class="text-sm text-doux">Les rapports se font par année : voici {annee}.</p>
  {/if}

  <div role="tablist" aria-label="Rapports" tabindex="-1" class="flex flex-wrap gap-1 border-b border-contour" onkeydown={toucheOnglet}>
    {#each ONGLETS as o (o.id)}
      <button
        id="onglet-{o.id}"
        role="tab"
        type="button"
        aria-selected={vue === o.id}
        aria-controls="panneau-rapport"
        tabindex={vue === o.id ? 0 : -1}
        onclick={() => (vue = o.id)}
        class="-mb-px inline-flex min-h-11 items-center gap-2 border-b-[3px] px-3.5 text-sm font-semibold transition-colors duration-150 {vue === o.id
          ? 'border-accent text-accent'
          : 'border-transparent text-doux hover:text-texte'}"
      >
        {o.libelle}
        {#if o.id === "verification" && actifs.length}
          <span class="chiffres rounded-full bg-alerte-doux px-2 py-0.5 text-xs text-alerte">{actifs.length}</span>
        {/if}
      </button>
    {/each}
  </div>

  <div id="panneau-rapport" role="tabpanel" aria-labelledby="onglet-{vue}" class="flex flex-col gap-5">
    {#if !charge}
      <p class="py-10 text-center text-sm text-doux">Chargement…</p>
    {:else if vue === "etat"}
      <div class="grid items-start gap-5 xl:grid-cols-[3fr_2fr]">
        <div class="flex min-w-0 flex-col gap-5">
        <section aria-label="État des résultats" class="overflow-x-auto rounded-carte border border-contour bg-carte shadow-carte">
          <p class="px-5 pt-4 pb-2 text-sm text-doux">
            Même ordre et mêmes noms que les colonnes de Wealthsimple. Recopie « Part pro », ou « Ma part » si tu laisses Wealthsimple appliquer les pourcentages.
          </p>
          <table class="chiffres w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr class="text-left text-xs text-doux">
                <th class="py-2 pl-5 pr-3 font-semibold">Ligne</th><th class="py-2 pr-3 font-semibold">Poste</th>
                <th class="py-2 pr-3 text-right font-semibold">Ma part</th><th class="py-2 pr-3 text-right font-semibold">% pro</th>
                <th class="py-2 pr-5 text-right font-semibold">Part pro</th>
              </tr>
            </thead>
            <tbody>
              {@render groupe("Revenus")}
              <tr class="border-t border-contour/70"><td class="py-2.5 pl-5 text-doux">8000</td><td class="py-2.5">Revenus bruts, hors taxes</td><td></td><td></td><td class="py-2.5 pr-5 text-right font-medium">{m(etat.revenus)}</td></tr>
              <tr class="border-t border-contour/70"><td class="py-2.5 pl-5 text-doux"></td><td class="py-2.5">Gain de la méthode rapide</td><td></td><td></td><td class="py-2.5 pr-5 text-right font-medium">{m(etat.gain)}</td></tr>
              {@render groupe("Dépenses d'entreprise")}
              {#each etat.entreprise as l (l.categorie_id)}{@render ligneEtat(l)}{/each}
              {#if etat.dpa}
                <tr class="border-t border-contour/70"><td class="py-2.5 pl-5 text-doux">9936</td><td class="py-2.5">Déduction pour amortissement (DPA)</td><td></td><td></td><td class="py-2.5 pr-5 text-right font-medium">{m(etat.dpa)}</td></tr>
              {/if}
              {@render groupe("Frais de résidence (9945)")}
              {#each etat.residence as l (l.categorie_id)}{@render ligneEtat(l)}{/each}
              {#if etat.residenceReportee}
                <tr class="border-t border-contour/70 text-alerte">
                  <td></td><td class="py-2.5" colspan="3">Excédent reporté à l'an prochain (le bureau ne peut pas créer de perte)</td>
                  <td class="py-2.5 pr-5 text-right">−{m(etat.residenceReportee)}</td>
                </tr>
              {/if}
              <tr class="border-t-2 border-texte/20">
                <td></td><td class="py-3 font-bold" colspan="3">Bénéfice net{etat.estimations ? " estimé" : ""}</td>
                <td class="py-3 pr-5 text-right text-base font-bold">{m(etat.benefice)}</td>
              </tr>
            </tbody>
          </table>
          <p class="border-t border-contour px-5 py-3 text-[13px] text-doux">
            Dépenses taxes comprises. Ma part = montant × part du ménage ; part pro = ma part × % pro (bureau à domicile : proportion de l'année).
            {#if etat.estimations}Les lignes « estimé » reprennent {annee - 1} en attendant les montants de {annee}.{/if}
          </p>
        </section>

        <section aria-labelledby="titre-revenus" class="flex flex-col gap-2.5 rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <h2 id="titre-revenus" class="text-[17px] font-semibold">Revenus par année (hors taxes)</h2>
          {#if compare}
            <p class="chiffres text-sm">
              Au {date(aujourdhui).replace(/\s\d{4}$/, "")} : <strong>{argent(compare.actuel)}</strong> en {annee}, contre {argent(compare.precedent)} à la même date en {annee - 1}
              {#if compare.ecart !== null}
                (<strong class={compare.ecart >= 0 ? "text-succes" : "text-danger"}>{compare.ecart >= 0 ? "+" : "−"}{Math.abs(Math.round(compare.ecart * 100))}&nbsp;%</strong>)
              {/if}.
            </p>
          {:else}
            <p class="chiffres text-sm">{annee} : <strong>{argent(etat.revenus)}</strong>.</p>
          {/if}
          {#if revenus.length}
            <GraphiqueRevenus {revenus} {annee} repere={compare?.precedent ?? null} />
            {#if compare}
              <p class="text-[13px] text-doux"><span class="mr-1 inline-block w-3.5 border-t-2 border-dashed border-alerte align-middle"></span> même date l'an dernier</p>
            {/if}
          {/if}
        </section>

        </div>
        <div class="flex min-w-0 flex-col gap-5">
        <section aria-labelledby="titre-taxes" class="rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <h2 id="titre-taxes" class="mb-3 text-[17px] font-semibold">TPS/TVQ à remettre, méthode rapide</h2>
          {@render carteTaxes(false)}
        </section>

        <section aria-labelledby="titre-acomptes" class="flex flex-col gap-3 rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <h2 id="titre-acomptes" class="text-[17px] font-semibold">Acomptes versés en {annee}</h2>
          <p class="text-sm text-doux">À inscrire dans Wealthsimple (impôt) et dans la déclaration TPS/TVQ.</p>
          <table class="chiffres w-full text-sm">
            <tbody>
              {#each ORGANISMES as o (o.id)}
                <tr class="border-t border-contour/70">
                  <td class="py-2">{o.nom} <span class="ml-1 text-xs text-doux">{datesPayees(o.id)}</span></td>
                  <td class="py-2 text-right font-medium">{m(verses[o.id])}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#if tvqAVenir}
            <p class="rounded-lg bg-fond px-3 py-2.5 text-[13px] text-doux">
              L'acompte TVQ {tvqAVenir.periode ?? ""}{tvqAVenir.date_prevue ? ` du ${date(tvqAVenir.date_prevue)}` : ""} comptera pour {annee} une fois marqué payé.
            </p>
          {/if}
        </section>
        </div>
      </div>
    {:else if vue === "taxes"}
      <div class="grid items-start gap-5 xl:grid-cols-[3fr_2fr]">
        <section aria-labelledby="titre-taxes-detail" class="rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <h2 id="titre-taxes-detail" class="mb-3 text-[17px] font-semibold">Déclaration TPS/TVQ {annee}, méthode rapide</h2>
          {@render carteTaxes(true)}
        </section>
        <section class="flex flex-col gap-3 rounded-carte border border-contour bg-carte p-5 text-sm shadow-carte" aria-label="Explications">
          <h2 class="text-[17px] font-semibold">Comment c'est calculé</h2>
          <p>La TPS se calcule sur les ventes <strong>TPS comprise</strong>, la TVQ sur les ventes <strong>TVQ comprise</strong>, aux taux de la méthode rapide pour les services.</p>
          <p>Le crédit de 1 % s'applique sur les premiers {argent(annees.find((a) => a.annee === annee)?.plafond_tps_cents ?? 3_000_000)} de la base TPS et les premiers {argent(annees.find((a) => a.annee === annee)?.plafond_tvq_cents ?? 3_142_100)} de la base TVQ.</p>
          <p>La partie des taxes perçues qui n'est pas remise (le gain) est un revenu imposable : elle s'ajoute à l'état des résultats.</p>
          <p class="text-doux">Solde à verser au plus tard le 30 avril {annee + 1}. Taux et plafonds : Paramètres › Année fiscale.</p>
        </section>
      </div>
    {:else if vue === "acomptes"}
      <section aria-label="Acomptes {annee}" class="overflow-x-auto rounded-carte border border-contour bg-carte shadow-carte">
        {#if !echeances.length}
          <p class="px-5 py-10 text-center text-sm text-doux">Aucun acompte inscrit pour {annee}.</p>
        {:else}
          <table class="chiffres w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr class="text-left text-xs text-doux">
                <th class="py-2.5 pl-5 pr-3 font-semibold">Période</th><th class="py-2.5 pr-3 font-semibold">Date</th>
                <th class="py-2.5 pr-3 font-semibold">Échéance légale</th><th class="py-2.5 pr-3 font-semibold">État</th>
                <th class="py-2.5 pr-3 text-right font-semibold">Montant</th><th class="py-2.5 pr-5"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {#each ORGANISMES as o (o.id)}
                {@const l = echeances.filter((e) => e.organisme === o.id)}
                {#if l.length}
                  <tr><td colspan="6" class="bg-fond px-5 py-2 text-xs font-semibold tracking-wide text-doux uppercase">{o.nom}</td></tr>
                  {#each l as e (e.cle)}
                    {@const retard = !e.paye && !!e.echeance && e.echeance < aujourdhui}
                    <tr class="border-t border-contour/70">
                      <td class="py-2 pl-5 pr-3">{e.periode ?? "—"}</td>
                      <td class="py-2 pr-3">{e.paye ? date(e.datePaiement) : date(e.prevue)}</td>
                      <td class="py-2 pr-3 text-doux">{e.echeance ? date(e.echeance) : "—"}</td>
                      <td class="py-2 pr-3">
                        {#if e.paye}<Pastille ton="succes">Payé</Pastille>
                        {:else if retard}<Pastille ton="danger">En retard</Pastille>
                        {:else if e.suggere && e.montant === 0}<Pastille ton="neutre">Rien à verser</Pastille>
                        {:else}<Pastille ton="neutre">À venir</Pastille>{/if}
                        {#if e.note}<span class="ml-2 text-xs text-doux">{e.note}</span>{/if}
                      </td>
                      <td class="py-2 pr-3 text-right {e.paye ? 'font-medium' : 'text-doux'}">
                        {#if e.montant === null}à inscrire{:else}{e.suggere ? "suggéré " : ""}{m(e.montant)}{/if}
                      </td>
                      <td class="py-1 pr-4 text-right whitespace-nowrap">
                        {#if e.paye}
                          <BoutonIcone libelle="Remettre à payer" onclick={() => remettre(e)}><RotateCcw size={16} /></BoutonIcone>
                        {:else}
                          {#if e.acompte && !e.suggere}
                            <BoutonIcone libelle="Modifier" onclick={() => { edition = e.cle; paiement = null; }}><Pencil size={16} /></BoutonIcone>
                            <BoutonIcone libelle="Retirer cet acompte" onclick={() => supprimerAcompte(e)}><Trash2 size={16} /></BoutonIcone>
                          {/if}
                          {#if !(e.suggere && e.montant === 0) && paiement !== e.cle}
                            <Bouton variante="discret" onclick={() => { paiement = e.cle; edition = null; }}>Marquer payé</Bouton>
                          {/if}
                        {/if}
                      </td>
                    </tr>
                    {#if paiement === e.cle}
                      <tr><td colspan="6" class="px-5 pb-3"><PaiementAcompte echeance={e} fermer={() => (paiement = null)} fini={rechargerAcomptes} /></td></tr>
                    {:else if edition === e.cle}
                      <tr><td colspan="6" class="px-5 pb-3"><FormAcompte initial={saisieDe(e)} fermer={() => (edition = null)} fini={rechargerAcomptes} /></td></tr>
                    {/if}
                  {/each}
                  <tr class="border-t border-texte/20 font-semibold">
                    <td class="py-2.5 pl-5" colspan="4">Total versé</td><td class="py-2.5 pr-3 text-right">{m(verses[o.id])}</td><td></td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        {/if}
        <div class="flex flex-col gap-3 border-t border-contour px-5 py-3">
          {#if edition === "nouveau"}
            <FormAcompte
              initial={{ id: null, annee, organisme: "RQ", periode: null, echeance_officielle: null, date_prevue: null, montant_suggere_cents: null, montant_cents: null, note: null }}
              fermer={() => (edition = null)} fini={rechargerAcomptes} />
          {:else}
            <div class="flex flex-wrap items-center gap-3">
              <Bouton onclick={() => { edition = "nouveau"; paiement = null; }}><Plus size={16} aria-hidden="true" /> Ajouter un acompte d'impôt</Bouton>
              <p class="text-[13px] text-doux">Aux montants et dates des avis. Les trimestres de TVQ sont proposés d'office, avec le montant suggéré. Les codes de paiement sont dans Paramètres et ne sont jamais exportés.</p>
            </div>
          {/if}
        </div>
      </section>
    {:else if vue === "immobilisations"}
      <section aria-label="Immobilisations" class="rounded-carte border border-contour bg-carte shadow-carte">
        <p class="px-5 pt-4 pb-3 text-sm text-doux">
          Un équipement n'est pas déduit en entier : inscris la DPA de {annee} calculée dans Wealthsimple. Elle va à la ligne 9936 de l'état des résultats.
        </p>
        {#if !immosAffichees.length}
          <p class="px-5 pb-10 pt-4 text-center text-sm text-doux">
            {immobilisations.length ? `Aucune immobilisation achetée en ${annee} ni amortie en ${annee - 1} ou ${annee}.` : "Aucune immobilisation. Une dépense classée « Immobilisations (DPA) » apparaît ici."}
          </p>
        {:else}
          <ul class="divide-y divide-contour border-t border-contour">
            {#each immosAffichees as i (i.id)}
              <li class="flex flex-wrap items-end gap-x-6 gap-y-2 px-5 py-4">
                <div class="min-w-56 flex-1">
                  <p class="font-medium">{i.description}</p>
                  <p class="chiffres text-sm text-doux">Achat le {date(i.date_achat)} · {argent(i.cout_cents)}{i.categorie_dpa ? ` · catégorie ${i.categorie_dpa}` : ""}</p>
                  {#if i.dpa.some((x) => x.annee !== annee)}
                    <p class="chiffres mt-1 text-xs text-doux">Autres années : {i.dpa.filter((x) => x.annee !== annee).map((x) => `${x.annee} ${argent(x.dpa_cents)}`).join(" · ")}</p>
                  {/if}
                </div>
                {#if i.date_achat.slice(0, 4) <= String(annee)}
                  <Champ libelle="DPA {annee}" largeur="w-40" inputmode="decimal" suffixe="$"
                    valeur={(() => { const d = i.dpa.find((x) => x.annee === annee); return d ? m(d.dpa_cents) : ""; })()}
                    enregistrer={(t) => enregistrerDpa(i, t)} />
                {:else}
                  <p class="text-sm text-doux">Achetée après {annee}</p>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if immobilisations.some((i) => i.date_achat.slice(0, 4) <= String(annee) && !immosAnnee.includes(i))}
          {@const autres = immobilisations.filter((i) => i.date_achat.slice(0, 4) <= String(annee) && !immosAnnee.includes(i))}
          <div class="flex flex-wrap items-center gap-3 border-t border-contour px-5 py-3 text-[13px] text-doux">
            <span>{toutesImmos ? "Montre aussi" : "Masquées"} : {autres.map((i) => `${i.description} (${i.date_achat.slice(0, 4)})`).join(", ")}, sans DPA en {annee - 1} ni {annee}.</span>
            <Bouton variante="discret" onclick={() => (toutesImmos = !toutesImmos)}>{toutesImmos ? "Les masquer" : "Les montrer"}</Bouton>
          </div>
        {/if}
      </section>
    {:else}
      <section aria-label="Vérifier l'année" class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center gap-3 text-sm">
          {#if actifs.length}
            <p class="flex items-center gap-2"><TriangleAlert size={16} class="text-alerte" aria-hidden="true" /> {actifs.length} point{actifs.length > 1 ? "s" : ""} à regarder avant la déclaration {annee}.</p>
          {:else}
            <p class="flex items-center gap-2 text-succes"><CircleCheck size={16} aria-hidden="true" /> Rien à signaler pour {annee}.</p>
          {/if}
          {#if nbIgnores}
            <label class="ml-auto inline-flex min-h-10 cursor-pointer items-center gap-2 text-doux">
              <input type="checkbox" bind:checked={voirIgnores} class="size-4 accent-[var(--accent)]" /> Montrer les points marqués OK ({nbIgnores})
            </label>
          {/if}
        </div>
        {#each GENRES_POINTS as g (g.id)}
          {@const l = points.filter((p) => p.genre === g.id && (voirIgnores || !ignorees.has(p.cle)))}
          {#if l.length}
            <section aria-labelledby="genre-{g.id}" class="rounded-carte border border-contour bg-carte shadow-carte">
              <header class="flex items-baseline gap-3 border-b border-contour px-5 py-3.5">
                <h2 id="genre-{g.id}" class="text-[15px] font-semibold">{g.titre}</h2>
                <span class="chiffres text-sm text-doux">{l.length}</span>
                {#if g.aide}<span class="ml-auto text-[13px] text-doux">{g.aide}</span>{/if}
              </header>
              <ul class="divide-y divide-contour/70">
                {#each l as p (p.cle)}
                  {@const ok = ignorees.has(p.cle)}
                  <li class="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 {ok ? 'opacity-60' : ''}">
                    <div class="min-w-64 flex-1">
                      <p class="text-sm font-medium">{p.titre}</p>
                      <p class="chiffres text-[13px] text-doux">{p.detail}</p>
                    </div>
                    {#if p.cible}
                      {@const c = p.cible}
                      <Bouton variante="discret" onclick={() => ouvrir({ genre: c.genre, id: c.id }, c.date)}>
                        <ExternalLink size={15} aria-hidden="true" /> Ouvrir
                      </Bouton>
                    {/if}
                    {#if ok}
                      <Bouton variante="discret" onclick={() => ignorer(p.cle, false)}><RotateCcw size={15} aria-hidden="true" /> Remettre</Bouton>
                    {:else}
                      <Bouton variante="discret" onclick={() => ignorer(p.cle, true)}><CircleCheck size={15} aria-hidden="true" /> OK, c'est voulu</Bouton>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
        {/each}
      </section>
    {/if}
  </div>
</div>
