<script lang="ts">
  // Tableau de bord (lot 5) : total à mettre de côté (TPS + TVQ + impôt restants) avec sa projection de fin
  // d'année, revenus et impayées, revenus par mois, liste « À faire » (liste de fin d'année en janvier, reçus à
  // valider, acomptes avec « Marquer payé », dépenses mensuelles manquantes, taux, frais annuels), factures
  // impayées et dernières dépenses. Les calculs sont dans src/lib/tableau.ts (testés au cent).
  import {
    ArrowRight, BadgeCheck, CalendarClock, ChevronDown, CircleAlert, CircleCheck, Copy, House, ListChecks, Plus,
    Receipt, Repeat, Upload,
  } from "@lucide/svelte";
  import {
    api, messageErreur, type Acompte, type AnneeFiscale, type Categorie, type CodePaiement, type Depense, type Facture,
    type Fournisseur, type Immobilisation,
  } from "../lib/api";
  import { argent, aujourdhuiIso, dateCourte, initiales, pourcent } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { demander, nav, ouvrir } from "../lib/navigation.svelte";
  import { file as fileRecus } from "../lib/recus.svelte";
  import { memeDate, verifierAnnee } from "../lib/rapports";
  import { FRAIS_ANNUELS } from "../lib/saisie";
  import {
    aPayer, dernieresDepenses, ecartJours, finAnnee, impayees, miseDeCote, NOM_ORGANISME, projection, resteAnneePrecedente,
    revenusParMois, trimestresTvq, type Echeance, type ElementFinAnnee,
  } from "../lib/tableau";
  import Bouton from "../lib/ui/Bouton.svelte";
  import BoutonIcone from "../lib/ui/BoutonIcone.svelte";
  import ChoixAnnee from "../lib/ui/ChoixAnnee.svelte";
  import GraphiqueMois from "../lib/ui/GraphiqueMois.svelte";
  import IconeCategorie from "../lib/ui/IconeCategorie.svelte";
  import PaiementAcompte from "../lib/ui/PaiementAcompte.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";

  const aujourdhui = aujourdhuiIso();
  const an = Number(aujourdhui.slice(0, 4));

  let charge = $state(false);
  let factures = $state<Facture[]>([]);
  let depenses = $state<Depense[]>([]);
  let categories = $state<Categorie[]>([]);
  let annees = $state<AnneeFiscale[]>([]);
  let acomptes = $state<Acompte[]>([]);
  let immobilisations = $state<Immobilisation[]>([]);
  let fournisseurs = $state<Fournisseur[]>([]);
  let ignorees = $state<Set<string>>(new Set());
  let codes = $state<CodePaiement[]>([]);
  let coches = $state<string[]>([]);
  let prenom = $state("");
  let paiement = $state<string | null>(null);
  let reglage = $state<number | null>(null);

  async function charger() {
    try {
      const [f, d, c, a, ac, im, fo, ig, p, co, fa] = await Promise.all([
        api.factures(null), api.depenses(null), api.categories(), api.annees(), api.acomptes(null), api.immobilisations(),
        api.fournisseurs(), api.verificationsIgnorees(), api.parametres(), api.codes(), api.finAnnee(an - 1),
      ]);
      factures = f; depenses = d; categories = c; annees = a; acomptes = ac; immobilisations = im; fournisseurs = fo;
      ignorees = new Set(ig); codes = co; coches = fa;
      prenom = (p["entreprise.nom"] ?? "").trim().split(/\s+/)[0] ?? "";
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    } finally {
      charge = true;
    }
  }
  $effect(() => { charger(); });

  // Année affichée dans les cartes (« Toutes les années » → l'année en cours). La liste « À faire » parle toujours d'aujourd'hui.
  const annee = $derived(nav.annee ?? an);
  const enCours = $derived(annee === an);
  const donnees = $derived({ annee, annees, factures, depenses, categories, immobilisations, acomptes, aujourdhui, fournisseurs });
  const reel = $derived(miseDeCote(donnees));
  const proj = $derived(projection(donnees, reel));
  const reste = $derived(enCours ? resteAnneePrecedente(donnees) : null);
  const compare = $derived(enCours ? memeDate(factures, annee, aujourdhui) : null);
  const nbFactures = $derived(factures.filter((f) => f.type === "facture" && f.statut !== "brouillon" && f.statut !== "annulee" && f.date.startsWith(`${annee}-`)).length);
  const mois = $derived(revenusParMois(factures, annee));
  const meilleur = $derived(mois.some((m) => m > 0) ? mois.indexOf(Math.max(...mois)) : -1);
  const impayes = $derived(impayees(factures, aujourdhui));
  const dernieres = $derived(dernieresDepenses(depenses, aujourdhui, 4));

  // À faire -------------------------------------------------------------------------------------------
  const echeances = $derived(aPayer({ acomptes, factures, annees, aujourdhui }));
  const prochaine = $derived(echeances[0] ?? null);
  /** Acomptes à montrer : en retard, ou prévus d'ici 45 jours. */
  const acomptesProches = $derived(echeances.filter((e) => ecartJours(aujourdhui, e.prevue!) <= 45));
  const impotAInscrire = $derived(
    !acomptes.some((a) => a.annee === an && (a.organisme === "RQ" || a.organisme === "ARC")) &&
      acomptes.some((a) => a.annee === an - 1 && (a.organisme === "RQ" || a.organisme === "ARC")) &&
      aujourdhui <= `${an}-09-15`,
  );
  const points = $derived(charge ? verifierAnnee({ annee: an, depenses, factures, fournisseurs, categories, aujourdhui }) : []);
  const mensuelles = $derived(points.filter((p) => p.genre === "mensuel" && p.ouvert && !ignorees.has(p.cle)));
  const pointsPrecedente = $derived(
    charge ? verifierAnnee({ annee: an - 1, depenses, factures, fournisseurs, categories, aujourdhui }).filter((p) => !ignorees.has(p.cle)).length : 0,
  );
  const fin = $derived(charge ? finAnnee({ aujourdhui, annees, factures, depenses, categories, acomptes, coches, pointsActifs: pointsPrecedente }) : null);
  const tauxAConfirmer = $derived(!annees.find((a) => a.annee === an)?.taux_confirmes && !fin?.lignes.some((l) => l.id === "taux" && !l.fait));
  const fraisAVenir = $derived(
    aujourdhui.slice(5, 7) !== "01" && !fin
      ? categories.filter((c) => FRAIS_ANNUELS.includes(c.nom) && !depenses.some((d) => d.categorie_id === c.id && d.date.startsWith(`${an}-`)))
      : [],
  );
  const nbAFaire = $derived(
    (fin ? 1 : 0) + (fileRecus.recus.length ? 1 : 0) + acomptesProches.length + (impotAInscrire ? 1 : 0) + mensuelles.length + (tauxAConfirmer ? 1 : 0),
  );

  // Textes ---------------------------------------------------------------------------------------------
  const salut = $derived(`${new Date().getHours() >= 18 ? "Bonsoir" : "Bonjour"}${prenom ? ` ${prenom}` : ""}`);
  const dateLongue = (() => {
    const t = new Date().toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return t.charAt(0).toUpperCase() + t.slice(1);
  })();
  const NOMS_MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const sans = (c: number) => argent(c).replace(/,00\s\$$/, " $");
  function quand(iso: string): string {
    const j = ecartJours(aujourdhui, iso);
    if (j === 0) return "aujourd'hui";
    if (j === 1) return "demain";
    if (j > 0) return `dans ${j} jours`;
    return `prévu il y a ${-j} jour${j < -1 ? "s" : ""}`;
  }
  const titreAcompte = (e: Echeance) =>
    e.organisme === "TVQ" ? `TVQ du ${dateCourte(e.prevue, an)}` : `${NOM_ORGANISME[e.organisme]}, ${dateCourte(e.prevue, an)}`;
  const enRetard = (e: Echeance) => !!e.echeance && e.echeance < aujourdhui;
  const codeDe = (e: Echeance) => codes.find((c) => c.annee === e.annee && c.organisme === e.organisme)?.code ?? null;

  async function copier(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      afficher("Code de paiement copié.");
    } catch {
      afficher("Impossible de copier : le code est dans Paramètres › Acomptes.", { ton: "erreur" });
    }
  }

  async function regler(fournisseurId: number, mensuel: "pas_mensuel" | "termine", nom: string) {
    reglage = null;
    try {
      await api.reglerMensuel(fournisseurId, mensuel);
      fournisseurs = await api.fournisseurs();
      afficher(mensuel === "termine" ? `${nom} : marqué terminé.` : `${nom} : n'est plus surveillé comme mensuel.`, {
        action: { libelle: "Annuler", faire: async () => { await api.reglerMensuel(fournisseurId, "auto"); fournisseurs = await api.fournisseurs(); } },
      });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  async function cocher(element: ElementFinAnnee, coche: boolean) {
    if (!fin) return;
    try {
      await api.cocherFinAnnee(fin.annee, element, coche);
      coches = await api.finAnnee(an - 1);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  function agirFinAnnee(id: ElementFinAnnee) {
    if (!fin) return;
    if (id === "tvq") paiement = acomptesProches.find((e) => e.organisme === "TVQ" && e.annee === fin.annee && e.periode === "T4")?.cle ?? null;
    else if (id === "frais") {
      const c = categories.find((x) => FRAIS_ANNUELS.includes(x.nom) && !depenses.some((d) => d.categorie_id === x.id && d.date.startsWith(`${fin.annee}-`)));
      if (c) demander({ genre: "frais-annuels", categorieId: c.id, annee: fin.annee });
    } else if (id === "taux") demander({ genre: "parametres", section: "annee" });
    else if (id === "verifier") demander({ genre: "rapport", onglet: "verification", annee: fin.annee });
    else demander({ genre: "rapport", onglet: "etat", annee: fin.annee });
  }
  const ACTIONS_FIN: Record<ElementFinAnnee, string> = { tvq: "Marquer payé", frais: "Inscrire", taux: "Vérifier", verifier: "Ouvrir", dossier: "Créer" };
</script>

<div class="mx-auto flex max-w-6xl flex-col gap-5">
  <header class="flex flex-wrap items-center gap-3">
    <div class="flex-1">
      <p class="text-sm text-doux">{dateLongue}</p>
      <h1 class="mt-0.5 text-[28px] font-bold tracking-tight">{salut}</h1>
    </div>
    <ChoixAnnee />
    <Bouton onclick={() => demander({ genre: "nouvelle-depense" })}><Plus size={16} aria-hidden="true" /> Dépense</Bouton>
  </header>

  {#if charge}
    <!-- Rangée 1 : à mettre de côté, revenus, impayées -->
    <div class="flex flex-wrap items-stretch gap-4">
      <section aria-labelledby="titre-cote" class="flex min-w-0 flex-[3_1_460px] flex-col gap-4 rounded-carte border border-contour bg-carte bg-gradient-to-br from-carte from-55% to-accent-doux p-6 shadow-carte">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="titre-cote" class="text-xs font-semibold tracking-wider text-doux uppercase">À mettre de côté{enCours ? "" : ` pour ${annee}`}</h2>
          {#if enCours && prochaine}
            <Pastille ton={enRetard(prochaine) ? "danger" : "alerte"}>Prochaine échéance : {dateCourte(prochaine.prevue, an)}</Pastille>
          {/if}
        </div>
        <p class="chiffres text-5xl leading-none font-bold tracking-[-0.03em]">{argent(reel.total)}</p>
        {#if reel.total > 0}
          {@const parts = [
            { nom: "TPS", v: reel.restants.tps, classe: "bg-accent" },
            { nom: "TVQ", v: reel.restants.tvq, classe: "bg-serie-tvq" },
            { nom: "Impôt", v: reel.restants.impot, classe: "bg-serie-impot" },
          ].filter((x) => x.v > 0)}
          <div role="img" aria-label="Répartition : {parts.map((x) => `${x.nom} ${argent(x.v)}`).join(', ')}" class="flex h-2.5 gap-[3px] overflow-hidden rounded-full">
            {#each parts as x (x.nom)}<div class={x.classe} style="flex: {x.v}"></div>{/each}
          </div>
          <div class="chiffres flex flex-wrap gap-x-6 gap-y-2 text-sm text-doux">
            {#each parts as x (x.nom)}
              <span class="flex items-center gap-2"><span aria-hidden="true" class="size-2.5 rounded-[3px] {x.classe}"></span>{x.nom} <strong class="text-texte">{argent(x.v)}</strong></span>
            {/each}
          </div>
        {/if}
        <div class="chiffres flex flex-col gap-1 text-[13px] text-doux">
          <p>
            {#if reel.benefice > 0}
              Bénéfice estimé {argent(reel.benefice)} × {pourcent(reel.tauxPcm)} = impôt {argent(reel.impot)}{reel.versesImpot ? ` − ${sans(reel.versesImpot)} d'acomptes` : ""}{reel.verses.TVQ ? ` · TVQ après ${sans(reel.verses.TVQ)} d'acomptes` : ""}.
            {:else}
              Pas d'impôt estimé pour l'instant (bénéfice estimé {argent(reel.benefice)}).
            {/if}
            {#if reel.etat.estimations}<span>Comprend des frais estimés d'après {annee - 1}.</span>{/if}
          </p>
          {#if reel.excedent > 0}
            <p class="text-succes">Acomptes versés en trop : {argent(reel.excedent)} (non déduits des autres montants).</p>
          {/if}
          {#if proj && (proj.auDessus || proj.depensesAjoutees)}
            <p>
              <span class="font-medium text-texte">Projection de fin d'année : {argent(proj.miseDeCote.total)}</span>
              ({proj.auDessus ? `revenus ${sans(proj.revenus)} : ${sans(proj.revenusMois)} sur ${proj.moisTermines} mois × 12` : "revenus : le réel"}{proj.depensesAjoutees
                ? ` ; paiements récurrents à venir : ${sans(proj.depensesAjoutees)} déductibles (${proj.recurrentes.slice(0, 3).map((r) => `${r.nom} × ${r.nombre}`).join(", ")}${proj.recurrentes.length > 3 ? "…" : ""})`
                : ""}).
            </p>
          {:else if proj}
            <p>Projection de fin d'année : même montant (les mois terminés ne laissent pas prévoir plus que le réel).</p>
          {/if}
          {#if reste}
            <p class="mt-1 rounded-lg bg-alerte-doux px-3 py-2 text-texte">
              Reste aussi {argent(reste.total)} pour {reste.annee} (déclaration et solde d'impôt), à payer d'ici le 30 avril.
            </p>
          {/if}
        </div>
      </section>

      <div class="grid min-w-0 flex-[2_1_300px] grid-rows-2 gap-4">
        <section aria-labelledby="titre-revenus" class="flex flex-col gap-1.5 rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <div class="flex items-center justify-between gap-2">
            <h2 id="titre-revenus" class="text-xs font-semibold tracking-wider text-doux uppercase">Revenus {annee}</h2>
            {#if compare?.ecart !== null && compare?.ecart !== undefined}
              <Pastille ton={compare.ecart >= 0 ? "succes" : "danger"}>
                {compare.ecart >= 0 ? "▲" : "▼"} {Math.abs(Math.round(compare.ecart * 100))} % vs {annee - 1}
              </Pastille>
            {/if}
          </div>
          <p class="chiffres text-[30px] font-bold tracking-[-0.03em]">{argent(reel.ventes.ventes)}</p>
          <p class="chiffres text-[13px] text-doux">{nbFactures} facture{nbFactures > 1 ? "s" : ""} · hors taxes{enCours ? `, au ${dateCourte(aujourdhui, an)}` : ""}</p>
        </section>
        <section aria-labelledby="titre-impayees" class="flex flex-col gap-1.5 rounded-carte border border-contour bg-carte p-5 shadow-carte">
          <div class="flex items-center justify-between gap-2">
            <h2 id="titre-impayees" class="text-xs font-semibold tracking-wider text-doux uppercase">Impayées</h2>
            {#if impayes.some((x) => x.enRetard)}
              {@const n = impayes.filter((x) => x.enRetard).length}
              <Pastille ton="danger">{n} en retard</Pastille>
            {/if}
          </div>
          <p class="chiffres text-[30px] font-bold tracking-[-0.03em]">{argent(impayes.reduce((s, x) => s + x.facture.total_cents, 0))}</p>
          <p class="chiffres text-[13px] text-doux">
            {#if impayes.length}
              {impayes.length} facture{impayes.length > 1 ? "s" : ""} · la plus vieille du {dateCourte(impayes[0].facture.date, an)}
            {:else}Aucune facture en attente de paiement{/if}
          </p>
        </section>
      </div>
    </div>

    <!-- Rangée 2 : revenus par mois, à faire -->
    <div class="flex flex-wrap items-start gap-4">
      <section aria-labelledby="titre-mois" class="min-w-0 flex-[3_1_460px] rounded-carte border border-contour bg-carte p-6 shadow-carte">
        <div class="mb-4 flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="titre-mois" class="text-base font-semibold">Revenus par mois</h2>
          {#if meilleur >= 0}<span class="chiffres text-[13px] text-doux">Meilleur mois : {NOMS_MOIS[meilleur]}, {sans(Math.round(mois[meilleur] / 100) * 100)}</span>{/if}
        </div>
        <GraphiqueMois {mois} {annee} courant={enCours ? Number(aujourdhui.slice(5, 7)) - 1 : null} />
      </section>

      <section aria-labelledby="titre-afaire" class="min-w-0 flex-[2_1_320px] rounded-carte border border-contour bg-carte px-6 pt-5 pb-2 shadow-carte">
        <div class="mb-1 flex items-center justify-between">
          <h2 id="titre-afaire" class="text-base font-semibold">À faire</h2>
          {#if nbAFaire}<span class="chiffres rounded-full bg-survol px-2.5 py-0.5 text-xs font-semibold text-doux">{nbAFaire}</span>{/if}
        </div>
        <ul class="divide-y divide-contour/80">
          {#if fin}
            {@const faits = fin.lignes.filter((l) => l.fait).length}
            <li class="py-3">
              <div class="flex items-center gap-3">
                <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent-doux text-accent"><ListChecks size={18} /></span>
                <div class="flex-1">
                  <p class="text-sm font-semibold">Clôturer {fin.annee}</p>
                  <p class="chiffres text-[13px] text-doux">{faits} sur {fin.lignes.length} · la liste disparaît quand tout est fait</p>
                </div>
              </div>
              <div class="mt-2 ml-12 h-1.5 overflow-hidden rounded-full bg-survol" aria-hidden="true">
                <div class="h-full rounded-full bg-accent transition-[width] duration-200" style="width: {(faits / fin.lignes.length) * 100}%"></div>
              </div>
              <ul class="mt-2 ml-12 flex flex-col">
                {#each fin.lignes as l (l.id)}
                  <li class="flex min-h-11 items-center gap-2.5">
                    <input type="checkbox" id="fin-{l.id}" checked={l.fait} disabled={l.auto}
                      onchange={(e) => cocher(l.id, (e.currentTarget as HTMLInputElement).checked)}
                      class="size-4 shrink-0 accent-[var(--accent)] disabled:opacity-100" />
                    <label for="fin-{l.id}" class="min-w-0 flex-1 text-sm">
                      <span class={l.fait ? "text-doux line-through" : "font-medium"}>{l.titre}</span>
                      {#if l.detail && !l.fait}<span class="block text-xs text-doux">{l.detail}</span>{/if}
                      {#if l.auto}<span class="sr-only"> (coché d'après les données)</span>{/if}
                    </label>
                    {#if !l.fait}
                      <Bouton variante="discret" onclick={() => agirFinAnnee(l.id)}>{ACTIONS_FIN[l.id]}</Bouton>
                    {/if}
                  </li>
                {/each}
              </ul>
            </li>
          {/if}

          {#if fileRecus.recus.length}
            {@const n = fileRecus.recus.length}
            {@const prets = fileRecus.recus.filter((r) => r.lu && r.coche).length}
            <li class="flex items-center gap-3 py-3">
              <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent-doux text-accent"><Upload size={18} /></span>
              <div class="flex-1">
                <p class="text-sm font-semibold">{n} reçu{n > 1 ? "s" : ""} à valider</p>
                {#if prets}<p class="text-[13px] text-doux">{prets} prêt{prets > 1 ? "s" : ""}</p>{/if}
              </div>
              <Bouton onclick={() => (nav.ecran = "recus")}>Ouvrir</Bouton>
            </li>
          {/if}

          {#each acomptesProches as e (e.cle)}
            {@const code = codeDe(e)}
            <li class="py-3">
              <div class="flex items-center gap-3">
                <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] {enRetard(e) ? 'bg-danger-doux text-danger' : 'bg-alerte-doux text-alerte'}"><CalendarClock size={18} /></span>
                <div class="chiffres min-w-0 flex-1">
                  <p class="text-sm font-semibold">{titreAcompte(e)}</p>
                  <p class="text-[13px] {enRetard(e) ? 'text-danger' : 'text-doux'}">
                    {#if e.montant === null}Montant de l'avis à inscrire{:else}{argent(e.montant)}{e.suggere ? " suggéré" : ""}{/if}
                    · {enRetard(e) ? `échéance dépassée (${dateCourte(e.echeance, an)})` : quand(e.prevue!)}
                  </p>
                </div>
                {#if code}
                  <BoutonIcone libelle="Copier le code de paiement" onclick={() => copier(code)}><Copy size={16} /></BoutonIcone>
                {/if}
                {#if e.montant === null}
                  <Bouton onclick={() => demander({ genre: "rapport", onglet: "acomptes", annee: e.annee })}>Inscrire</Bouton>
                {:else if paiement !== e.cle}
                  <Bouton onclick={() => (paiement = e.cle)}>Marquer payé</Bouton>
                {/if}
              </div>
              {#if paiement === e.cle}
                <div class="mt-3 ml-12">
                  <PaiementAcompte echeance={e} fermer={() => (paiement = null)} fini={() => { paiement = null; charger(); }} />
                  {#if e.suggere}
                    {@const t = trimestresTvq(e.annee).find((x) => x.periode === e.periode)}
                    <p class="mt-1.5 text-xs text-doux">Suggéré : TVQ nette au {dateCourte(t?.fin, an)} (méthode rapide) moins les acomptes de TVQ déjà versés pour {e.annee}.</p>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}

          {#if impotAInscrire}
            <li class="flex items-center gap-3 py-3">
              <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-survol text-doux"><CalendarClock size={18} /></span>
              <div class="flex-1">
                <p class="text-sm font-semibold">Acomptes d'impôt {an}</p>
                <p class="text-[13px] text-doux">Inscrire les montants des avis de Revenu Québec et de l'ARC</p>
              </div>
              <Bouton onclick={() => demander({ genre: "rapport", onglet: "acomptes", annee: an })}>Inscrire</Bouton>
            </li>
          {/if}

          {#each mensuelles as p (p.cle)}
            {@const nom = p.titre.split(" : ")[0]}
            {@const derniere = p.cible ? depenses.find((d) => d.id === p.cible!.id) : undefined}
            <li class="py-3">
              <div class="flex items-center gap-3">
                <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-alerte-doux text-alerte"><Repeat size={18} /></span>
                <div class="chiffres min-w-0 flex-1">
                  <p class="text-sm font-semibold">{nom} : rien depuis le {dateCourte(derniere?.date ?? p.cible?.date, an)}</p>
                  <p class="text-[13px] text-doux">{p.detail.split(".")[0]}{derniere ? ` · dernière : ${argent(derniere.montant_cents)}` : ""}</p>
                </div>
                {#if p.fournisseurId}
                  <BoutonIcone libelle="Ne plus surveiller ce fournisseur" onclick={() => (reglage = reglage === p.fournisseurId ? null : p.fournisseurId!)}><ChevronDown size={16} /></BoutonIcone>
                {/if}
                {#if p.cible}
                  {@const id = p.cible.id}
                  <Bouton onclick={() => demander({ genre: "dupliquer-depense", id })}>Dupliquer</Bouton>
                {/if}
              </div>
              {#if reglage === p.fournisseurId && p.fournisseurId}
                {@const fid = p.fournisseurId}
                <div class="mt-2 ml-12 flex flex-wrap items-center gap-2 text-[13px] text-doux">
                  Ne plus avertir :
                  <Bouton variante="discret" onclick={() => regler(fid, "pas_mensuel", nom)}>Pas mensuel</Bouton>
                  <Bouton variante="discret" onclick={() => regler(fid, "termine", nom)}>Terminé (changé de fournisseur)</Bouton>
                </div>
              {/if}
            </li>
          {/each}

          {#if tauxAConfirmer}
            <li class="flex items-center gap-3 py-3">
              <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-alerte-doux text-alerte"><CircleAlert size={18} /></span>
              <div class="flex-1">
                <p class="text-sm font-semibold">Taux {an} à confirmer</p>
                <p class="text-[13px] text-doux">Copiés de {an - 1} : plafonds, méthode rapide, taux global, bureau</p>
              </div>
              <Bouton onclick={() => demander({ genre: "parametres", section: "annee" })}>Vérifier</Bouton>
            </li>
          {/if}

          {#if fraisAVenir.length}
            <li class="flex items-center gap-3 py-3">
              <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-survol text-doux"><House size={18} /></span>
              <div class="flex-1">
                <p class="text-sm font-semibold">Frais annuels {an} <span class="ml-1 rounded-full bg-survol px-2 py-0.5 text-[11px] font-semibold text-doux">en janvier</span></p>
                <p class="text-[13px] text-doux">{fraisAVenir.map((c, i) => (i ? c.nom.toLowerCase() : c.nom)).join(" et ")} : estimés d'après {an - 1} d'ici là</p>
              </div>
            </li>
          {/if}

          {#if !nbAFaire && !fraisAVenir.length}
            <li class="flex items-center gap-3 py-4 text-sm text-doux">
              <CircleCheck size={18} class="text-succes" aria-hidden="true" /> Rien à faire pour l'instant.
            </li>
          {/if}
        </ul>
      </section>
    </div>

    <!-- Rangée 3 : factures impayées, dernières dépenses -->
    <div class="flex flex-wrap items-start gap-4">
      <section aria-labelledby="titre-liste-impayees" class="min-w-0 flex-[1_1_400px] rounded-carte border border-contour bg-carte px-6 pt-5 pb-2 shadow-carte">
        <div class="mb-1 flex items-center justify-between">
          <h2 id="titre-liste-impayees" class="text-base font-semibold">Factures impayées</h2>
          <button class="flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-accent hover:bg-survol" onclick={() => { nav.annee = null; nav.ecran = "factures"; }}>
            Tout voir <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
        {#if impayes.length}
          <ul class="divide-y divide-contour/80">
            {#each impayes.slice(0, 5) as x (x.facture.id)}
              <li>
                <button class="chiffres flex min-h-14 w-full items-center gap-3 py-2.5 text-left text-sm transition-colors duration-150 hover:bg-survol/60"
                  onclick={() => ouvrir({ genre: "facture", id: x.facture.id }, x.facture.date)}>
                  <span aria-hidden="true" class="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-doux text-xs font-semibold text-accent">{initiales(x.facture.client ?? "?")}</span>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-semibold">{x.facture.client ?? "Sans client"}</span>
                    <span class="block text-[13px] text-doux">No {x.facture.numero ?? "—"} · {dateCourte(x.facture.date, an)}</span>
                  </span>
                  <Pastille ton={x.enRetard ? "danger" : "neutre"}>{x.jours} jour{x.jours > 1 ? "s" : ""}</Pastille>
                  <strong class="min-w-24 text-right">{argent(x.facture.total_cents)}</strong>
                </button>
              </li>
            {/each}
          </ul>
          {#if impayes.length > 5}<p class="py-2 text-[13px] text-doux">Et {impayes.length - 5} autre{impayes.length > 6 ? "s" : ""}.</p>{/if}
        {:else}
          <p class="flex items-center gap-2 py-4 text-sm text-doux"><BadgeCheck size={18} class="text-succes" aria-hidden="true" /> Toutes les factures sont payées.</p>
        {/if}
      </section>

      <section aria-labelledby="titre-dernieres" class="min-w-0 flex-[1_1_400px] rounded-carte border border-contour bg-carte px-6 pt-5 pb-2 shadow-carte">
        <div class="mb-1 flex items-center justify-between">
          <h2 id="titre-dernieres" class="text-base font-semibold">Dernières dépenses</h2>
          <button class="flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-accent hover:bg-survol" onclick={() => { nav.annee = an; nav.ecran = "depenses"; }}>
            Tout voir <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
        {#if dernieres.length}
          <ul class="divide-y divide-contour/80">
            {#each dernieres as d (d.id)}
              <li>
                <button class="chiffres flex min-h-14 w-full items-center gap-3 py-2.5 text-left text-sm transition-colors duration-150 hover:bg-survol/60"
                  onclick={() => ouvrir({ genre: "depense", id: d.id }, d.date)}>
                  <IconeCategorie nom={d.categorie} />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-semibold">{d.fournisseur ?? "Sans fournisseur"}</span>
                    <span class="block text-[13px] text-doux">{d.categorie} · {dateCourte(d.date, an)}</span>
                  </span>
                  <span class="text-right">
                    <strong class="block">{argent(d.montant_cents)}</strong>
                    <span class="block text-xs text-succes">{argent(d.deductible_cents)} déductible</span>
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="flex items-center gap-2 py-4 text-sm text-doux"><Receipt size={18} aria-hidden="true" /> Aucune dépense inscrite.</p>
        {/if}
      </section>
    </div>
  {/if}
</div>
