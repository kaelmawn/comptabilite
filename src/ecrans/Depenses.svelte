<script lang="ts">
  // Lot 2 — consultation des dépenses : liste, filtres par catégorie (avec totaux), sans reçu, recherche,
  // ma part et part déductible, reçu à ouvrir, fiche en lecture à droite (la saisie arrive au lot 3).
  import { Paperclip } from "@lucide/svelte";
  import { api, messageErreur, type Categorie, type DetailDepense, type Depense } from "../lib/api";
  import { lignes as navigationClavier } from "../lib/clavier";
  import { argent, aujourdhuiIso, correspond, date, dateCourte, pourcent } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, prendreCible } from "../lib/navigation.svelte";
  import BoutonIcone from "../lib/ui/BoutonIcone.svelte";
  import ChampRecherche from "../lib/ui/ChampRecherche.svelte";
  import ChoixAnnee from "../lib/ui/ChoixAnnee.svelte";
  import EtatVide from "../lib/ui/EtatVide.svelte";
  import Filtre from "../lib/ui/Filtre.svelte";
  import Historique from "../lib/ui/Historique.svelte";
  import Panneau from "../lib/ui/Panneau.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";
  import PiecesJointes from "../lib/ui/PiecesJointes.svelte";

  // Filtre : "toutes", "residence" (le groupe), "sans_recu", ou l'id d'une catégorie.
  type Choix = "toutes" | "residence" | "sans_recu" | number;

  let toutes = $state<Depense[] | null>(null);
  let categories = $state<Categorie[]>([]);
  let filtre = $state<Choix>("toutes");
  let recherche = $state("");
  let selection = $state<number | null>(null);
  let detail = $state<DetailDepense | null>(null);
  const aujourdhui = aujourdhuiIso();

  $effect(() => {
    Promise.all([api.depenses(null), api.categories()])
      .then(([d, c]) => { toutes = d; categories = c; })
      .catch((e) => { toutes = []; afficher(messageErreur(e), { ton: "erreur" }); });
    const c = prendreCible(["depense"]);
    if (c) selection = c.id;
  });

  $effect(() => {
    if (nav.cible?.genre === "depense") {
      const c = prendreCible(["depense"]);
      if (c) { selection = c.id; filtre = "toutes"; recherche = ""; }
    }
  });

  $effect(() => {
    const id = selection;
    detail = null;
    if (id !== null) api.depense(id).then((d) => { if (selection === id) detail = d; }).catch(() => (selection = null));
  });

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

  const libellePro = (d: Depense) => (d.groupe === "residence" ? "Bureau à domicile" : "Usage pro");
</script>

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-[28px] font-bold tracking-tight">Dépenses</h1>
      <p class="chiffres mt-0.5 text-sm text-doux">
        {nav.annee ?? "Toutes les années"} : {argent(totalAnnee.part)} inscrits (ma part) · {argent(totalAnnee.ded)} déductibles
      </p>
    </div>
    <ChampRecherche bind:valeur={recherche} libelle="Chercher une dépense" indice="Fournisseur, note, montant" />
  </header>

  <div role="group" aria-label="Filtrer les dépenses" class="flex flex-wrap items-center gap-2">
    <ChoixAnnee />
    <Filtre libelle="Toutes" compte={cherchees.length} actif={filtre === "toutes"} onclick={() => (filtre = "toutes")} />
    {#each puces as p (p.choix)}
      <Filtre libelle={p.libelle} compte={argent(p.total).replace(/\s\$$/, "")} actif={filtre === p.choix} onclick={() => (filtre = p.choix)} />
    {/each}
    <Filtre libelle="Sans reçu" compte={sansRecu.length} ton={sansRecu.length ? "alerte" : "neutre"} actif={filtre === "sans_recu"} onclick={() => (filtre = "sans_recu")} />
  </div>

  <div class="grid items-start gap-5 {selection !== null ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : ''}">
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
                <th scope="col" class="px-3 py-2.5 font-semibold">Catégorie</th>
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
                  onclick={() => (selection = selection === d.id ? null : d.id)}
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
                  <td class="max-w-56 truncate px-3 py-2 text-doux">{d.categorie}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-right">{argent(d.ma_part_cents)}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-right font-medium">{argent(d.deductible_cents)}</td>
                  <td class="whitespace-nowrap px-2 py-1 text-right">
                    {#if d.recus > 0}
                      <BoutonIcone libelle={d.recus > 1 ? `Ouvrir le reçu (${d.recus} fichiers)` : "Ouvrir le reçu"} onclick={() => ouvrirRecu(d)}>
                        <Paperclip size={17} class={d.recu_a_confirmer ? "text-alerte" : ""} />
                      </BoutonIcone>
                    {:else}
                      <span class="inline-flex size-10 items-center justify-center text-xs text-doux" title="Aucun reçu joint">—</span>
                    {/if}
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

    {#if selection !== null}
      <Panneau
        titre={detail ? (detail.depense.fournisseur ?? detail.depense.categorie) : "Dépense"}
        sousTitre={detail ? `${date(detail.depense.date)} · ${detail.depense.categorie}` : undefined}
        fermer={() => (selection = null)}
      >
        {#if !detail}
          <p class="text-sm text-doux">Chargement…</p>
        {:else}
          {@const d = detail.depense}
          <div class="flex flex-col gap-6">
            <section aria-label="Calcul de la part déductible">
              <dl class="chiffres flex flex-col gap-1.5 text-sm">
                <div class="flex justify-between gap-4"><dt class="text-doux">Montant du document</dt><dd>{argent(d.montant_cents)}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-doux">Ma part du ménage</dt><dd>× {pourcent(d.menage_pcm)}</dd></div>
                <div class="flex justify-between gap-4 border-t border-survol pt-1.5"><dt>Ma part</dt><dd class="font-medium">{argent(d.ma_part_cents)}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-doux">{libellePro(d)}</dt><dd>× {pourcent(d.pro_pcm)}</dd></div>
                {#if d.deductible_pcm !== 100000}
                  <div class="flex justify-between gap-4"><dt class="text-doux">Règle de la catégorie</dt><dd>× {pourcent(d.deductible_pcm)}</dd></div>
                {/if}
                <div class="mt-1 flex justify-between gap-4 border-t border-contour pt-2 text-base font-semibold"><dt>Déductible</dt><dd>{argent(d.deductible_cents)}</dd></div>
              </dl>
              {#if d.origine === "qb" && d.groupe === "residence" && d.menage_pcm === 100000}
                <p class="mt-2 text-xs text-doux">Historique QuickBooks : la moitié du ménage était déjà retirée à la saisie, d'où 100 %.</p>
              {/if}
            </section>

            {#if d.note}
              <section aria-label="Note">
                <h3 class="mb-1 text-xs font-semibold uppercase tracking-wider text-doux">Note</h3>
                <p class="whitespace-pre-line text-sm">{d.note}</p>
              </section>
            {/if}

            <section aria-label="Reçu">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Reçu</h3>
              <PiecesJointes pieces={detail.pieces} vide="Aucun reçu joint à cette dépense." />
            </section>

            {#if detail.qb_compte}
              <p class="text-xs text-doux">Importée de QuickBooks (compte « {detail.qb_compte} »).</p>
            {/if}

            <section aria-label="Historique">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Historique</h3>
              <Historique entite="depense" id={d.id} />
            </section>

            <p class="text-xs text-doux">La saisie et la modification des dépenses arrivent au lot 3.</p>
          </div>
        {/if}
      </Panneau>
    {/if}
  </div>
</div>
