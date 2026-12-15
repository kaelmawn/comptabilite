<script lang="ts">
  // Dépenses : liste, filtres par catégorie (avec totaux), sans reçu, recherche, ma part et part déductible
  // (lot 2) ; saisie dans le panneau de droite, duplication, frais annuels, import de reçus (lot 3).
  import { Copy, Inbox, Paperclip, Plus } from "@lucide/svelte";
  import {
    api, messageErreur, type AnneeFiscale, type Categorie, type Depense, type Fournisseur, type SaisieDepense as Saisie,
  } from "../lib/api";
  import { charger as chargerRecus, file as fileRecus } from "../lib/recus.svelte";
  import { dupliquer as copie, FRAIS_ANNUELS, proposition } from "../lib/saisie";
  import Bouton from "../lib/ui/Bouton.svelte";
  import SaisieDepense from "../lib/ui/SaisieDepense.svelte";
  import { lignes as navigationClavier } from "../lib/clavier";
  import { argent, aujourdhuiIso, correspond, dateCourte } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, prendreAction, prendreCible } from "../lib/navigation.svelte";
  import BoutonIcone from "../lib/ui/BoutonIcone.svelte";
  import ChampRecherche from "../lib/ui/ChampRecherche.svelte";
  import ChoixAnnee from "../lib/ui/ChoixAnnee.svelte";
  import EtatVide from "../lib/ui/EtatVide.svelte";
  import Filtre from "../lib/ui/Filtre.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";

  // Filtre : "toutes", "residence" (le groupe), "sans_recu", ou l'id d'une catégorie.
  type Choix = "toutes" | "residence" | "sans_recu" | number;

  let toutes = $state<Depense[] | null>(null);
  let categories = $state<Categorie[]>([]);
  let fournisseurs = $state<Fournisseur[]>([]);
  let annees = $state<AnneeFiscale[]>([]);
  let filtre = $state<Choix>("toutes");
  let recherche = $state("");
  // Panneau de saisie : une dépense existante (id) ou une nouvelle (initial facultatif). `cle` recrée le panneau.
  let ouvert = $state<{ id: number | null; initial: Saisie | null; cle: number } | null>(null);
  let cle = 0;
  const selection = $derived(ouvert?.id ?? null);
  const aujourdhui = aujourdhuiIso();

  async function rafraichir() {
    try {
      const [d, c, f, a] = await Promise.all([api.depenses(null), api.categories(), api.fournisseurs(), api.annees()]);
      toutes = d; categories = c; fournisseurs = f; annees = a;
    } catch (e) {
      toutes ??= [];
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  $effect(() => {
    rafraichir();
    if (!fileRecus.charge) chargerRecus();
    const c = prendreCible(["depense"]);
    if (c) ouvrir(c.id);
  });

  $effect(() => {
    if (nav.cible?.genre === "depense") {
      const c = prendreCible(["depense"]);
      if (c) { ouvrir(c.id); filtre = "toutes"; recherche = ""; }
    }
  });

  const ouvrir = (id: number | null, initial: Saisie | null = null) => (ouvert = { id, initial, cle: ++cle });
  const basculer = (id: number) => (ouvert?.id === id ? (ouvert = null) : ouvrir(id));

  function dupliquer(s: Saisie) {
    ouvrir(null, copie({ ...s, id: s.id ?? 0, fournisseur: s.fournisseur_nom }));
    afficher("Copie prête, datée du mois suivant : ajuste le montant ou la date au besoin.");
  }
  const dupliquerLigne = (d: Depense) => dupliquer({ ...d, fournisseur_nom: d.fournisseur });

  // Frais annuels de propriété (relevé hypothécaire, compte de taxes) : saisis une fois par année, au montant complet.
  const fraisManquants = $derived.by(() => {
    const a = nav.annee;
    if (a === null || a < 2026 || a > Number(aujourdhui.slice(0, 4)) || !toutes) return [];
    return categories.filter((c) => FRAIS_ANNUELS.includes(c.nom) && !toutes!.some((d) => d.categorie_id === c.id && d.date.startsWith(`${a}-`)));
  });
  function saisirFrais(c: Categorie) {
    const a = nav.annee!;
    const p = proposition(c, null, annees.find((x) => x.annee === a));
    ouvrir(null, { id: null, date: `${a}-12-31`, fournisseur_id: null, fournisseur_nom: null, categorie_id: c.id, montant_cents: 0, ...p, note: null });
  }

  // Actions demandées par le tableau de bord (nouvelle dépense, dupliquer, frais annuels), une fois la liste chargée.
  $effect(() => {
    if (!nav.action || !toutes || !categories.length) return;
    const a = prendreAction(["nouvelle-depense", "dupliquer-depense", "frais-annuels"]);
    if (a?.genre === "nouvelle-depense") ouvrir(null);
    else if (a?.genre === "dupliquer-depense") {
      const d = toutes.find((x) => x.id === a.id);
      if (d) dupliquerLigne(d);
    } else if (a?.genre === "frais-annuels") {
      const c = categories.find((x) => x.id === a.categorieId);
      if (c) saisirFrais(c);
    }
  });

  function touche(e: KeyboardEvent) {
    const cible = e.target as HTMLElement;
    if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey || cible.closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault();
    ouvrir(null);
  }

  const somme = (l: Depense[], k: "ma_part_cents" | "deductible_cents") => l.reduce((s, d) => s + d[k], 0);
  const texteRecherche = (d: Depense) => `${d.fournisseur ?? ""} ${d.categorie} ${d.note ?? ""}`;

  const deLAnnee = $derived((toutes ?? []).filter((d) => nav.annee === null || d.date.startsWith(`${nav.annee}-`)));
  const cherchees = $derived(
    recherche.trim()
      ? deLAnnee.filter((d) => correspond(recherche, texteRecherche(d), [d.montant_cents, d.ma_part_cents]))
      : deLAnnee,
  );
  // Puces : catégories d'entreprise actives (même à 0, comme dans Wealthsimple), le groupe Résidence,
  // puis les catégories archivées seulement si l'année en contient.
  const puces = $derived.by(() => {
    const p: { choix: Choix; libelle: string; total: number }[] = [];
    for (const c of categories.filter((c) => c.groupe !== "residence")) {
      const l = cherchees.filter((d) => d.categorie_id === c.id);
      if (!c.archivee || l.length) p.push({ choix: c.id, libelle: c.nom, total: somme(l, "ma_part_cents") });
    }
    const res = cherchees.filter((d) => d.groupe === "residence");
    p.splice(categories.filter((c) => c.groupe !== "residence" && !c.archivee).length, 0,
      { choix: "residence", libelle: "Résidence", total: somme(res, "ma_part_cents") });
    return p;
  });
  const sansRecu = $derived(cherchees.filter((d) => d.recus === 0));
  const visibles = $derived(
    cherchees.filter((d) =>
      filtre === "toutes" ? true
      : filtre === "residence" ? d.groupe === "residence"
      : filtre === "sans_recu" ? d.recus === 0
      : d.categorie_id === filtre,
    ),
  );
  const totalAnnee = $derived({ part: somme(deLAnnee, "ma_part_cents"), ded: somme(deLAnnee, "deductible_cents") });

  async function ouvrirRecu(d: Depense) {
    try {
      const det = await api.depense(d.id);
      const p = det.pieces.find((x) => x.present) ?? det.pieces[0];
      if (p) await api.ouvrirPiece(p.id);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    }
  }

</script>

<svelte:window onkeydown={touche} />

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-[28px] font-bold tracking-tight">Dépenses</h1>
      <p class="chiffres mt-0.5 text-sm text-doux">
        {nav.annee ?? "Toutes les années"} : {argent(totalAnnee.part)} inscrits (ma part) · {argent(totalAnnee.ded)} déductibles
      </p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <ChampRecherche bind:valeur={recherche} libelle="Chercher une dépense" indice="Fournisseur, note, montant" />
      <Bouton variante="secondaire" onclick={() => (nav.ecran = "recus")}>
        <Inbox size={16} aria-hidden="true" /> Importer des reçus
        {#if fileRecus.recus.length}<span class="chiffres rounded-full bg-principal px-2 py-0.5 text-xs text-sur-principal">{fileRecus.recus.length} à valider</span>{/if}
      </Bouton>
      <Bouton variante="principal" titre="Nouvelle dépense (N)" onclick={() => ouvrir(null)}><Plus size={16} aria-hidden="true" /> Nouvelle dépense</Bouton>
    </div>
  </header>

  {#if fraisManquants.length}
    <div class="flex flex-wrap items-center gap-3 rounded-carte border border-contour bg-carte px-4 py-3 text-sm shadow-carte" role="status">
      <span class="flex-1">Frais annuels de la résidence {nav.annee} pas encore inscrits (montant complet du relevé ; l'app applique ta part et le bureau).</span>
      {#each fraisManquants as c (c.id)}
        <Bouton variante="secondaire" onclick={() => saisirFrais(c)}><Plus size={15} aria-hidden="true" /> {c.nom}</Bouton>
      {/each}
    </div>
  {/if}

  <div role="group" aria-label="Filtrer les dépenses" class="flex flex-wrap items-center gap-2">
    <ChoixAnnee />
    <Filtre libelle="Toutes" compte={cherchees.length} actif={filtre === "toutes"} onclick={() => (filtre = "toutes")} />
    {#each puces as p (p.choix)}
      <Filtre libelle={p.libelle} compte={argent(p.total).replace(/\s\$$/, "")} actif={filtre === p.choix} onclick={() => (filtre = p.choix)} />
    {/each}
    <Filtre libelle="Sans reçu" compte={sansRecu.length} ton={sansRecu.length ? "alerte" : "neutre"} actif={filtre === "sans_recu"} onclick={() => (filtre = "sans_recu")} />
  </div>

  <div class="grid items-start gap-5 {ouvert ? 'xl:grid-cols-[minmax(0,1fr)_460px]' : ''}">
    <section aria-label="Liste des dépenses" class="overflow-hidden rounded-carte border border-contour bg-carte shadow-carte">
      {#if toutes === null}
        <p class="px-6 py-14 text-center text-sm text-doux">Chargement…</p>
      {:else if visibles.length === 0}
        <EtatVide titre={recherche ? "Aucune dépense ne correspond" : "Aucune dépense ici"}>
          {#if recherche}Essayez un fournisseur (ex. hydro), un mot de la note ou un montant exact (ex. 22,99).{/if}
          {#if nav.annee !== null}<button type="button" class="mt-2 font-medium text-accent hover:underline" onclick={() => (nav.annee = null)}>Chercher dans toutes les années</button>{/if}
        </EtatVide>
      {:else}
        <div class="overflow-x-auto">
          <table class="chiffres w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-contour text-left text-[13px] text-doux">
                <th scope="col" class="px-4 py-2.5 font-semibold">Date</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Fournisseur</th>
                <th scope="col" class="px-3 py-2.5 font-semibold {ouvert ? 'hidden 2xl:table-cell' : ''}">Catégorie</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold">Ma part</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold">Déductible</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold"><span class="sr-only">Reçu</span></th>
              </tr>
            </thead>
            <tbody use:navigationClavier>
              {#each visibles as d (d.id)}
                <tr
                  data-ligne
                  tabindex="0"
                  aria-selected={selection === d.id}
                  onclick={() => basculer(d.id)}
                  class="cursor-pointer border-b border-survol transition-colors duration-150 last:border-0 {selection === d.id ? 'bg-accent-doux' : 'hover:bg-fond'}"
                >
                  <td class="whitespace-nowrap px-4 py-2 text-doux">{dateCourte(d.date, nav.annee)}</td>
                  <td class="max-w-64 px-3 py-2">
                    <span class="flex items-center gap-2">
                      <span class="truncate font-medium">{d.fournisseur ?? "—"}</span>
                      {#if d.date > aujourdhui}<Pastille ton="accent">À venir</Pastille>{/if}
                    </span>
                    {#if d.note}<span class="block truncate text-xs text-doux">{d.note}</span>{/if}
                  </td>
                  <td class="max-w-56 truncate px-3 py-2 text-doux {ouvert ? 'hidden 2xl:table-cell' : ''}">{d.categorie}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-right">{argent(d.ma_part_cents)}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-right font-medium">{argent(d.deductible_cents)}</td>
                  <td class="whitespace-nowrap px-2 py-1 text-right">
                    <span class="inline-flex">
                    {#if d.recus > 0}
                      <BoutonIcone libelle={d.recus > 1 ? `Ouvrir le reçu (${d.recus} fichiers)` : "Ouvrir le reçu"} onclick={() => ouvrirRecu(d)}>
                        <Paperclip size={17} class={d.recu_a_confirmer ? "text-alerte" : ""} />
                      </BoutonIcone>
                    {:else}
                      <span class="inline-flex size-10 items-center justify-center text-xs text-doux" title="Aucun reçu joint">—</span>
                    {/if}
                    <BoutonIcone libelle="Dupliquer (même dépense le mois suivant)" onclick={() => dupliquerLigne(d)}><Copy size={16} /></BoutonIcone>
                    </span>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="chiffres border-t border-contour px-4 py-3 text-[13px] text-doux">
          {visibles.length} dépense{visibles.length > 1 ? "s" : ""} · ma part {argent(somme(visibles, "ma_part_cents"))}
          · déductible {argent(somme(visibles, "deductible_cents"))}
        </p>
      {/if}
    </section>

    {#if ouvert}
      {#key ouvert.cle}
        <SaisieDepense
          id={ouvert.id}
          initial={ouvert.initial}
          {categories}
          {fournisseurs}
          {annees}
          fermer={() => (ouvert = null)}
          change={() => rafraichir()}
          nouvelle={() => ouvrir(null)}
          {dupliquer}
        />
      {/key}
    {/if}
  </div>
</div>
