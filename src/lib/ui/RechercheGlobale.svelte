<script lang="ts">
  // Recherche globale (Ctrl+K) : un client, un fournisseur, une facture ou une dépense par nom, numéro ou montant.
  // ↑/↓ pour choisir, Entrée pour ouvrir, Échap pour fermer ; le focus revient où il était.
  import { Building2, FileText, Receipt, Search, User } from "@lucide/svelte";
  import { tick } from "svelte";
  import { api, type GenreResultat, type ResultatRecherche } from "../api";
  import { argent, dateCourte } from "../format";
  import { nav, ouvrir } from "../navigation.svelte";

  let texte = $state("");
  let resultats = $state<ResultatRecherche[]>([]);
  let actif = $state(0);
  let champ = $state<HTMLInputElement>();
  let boite = $state<HTMLElement>();
  let avant: HTMLElement | null = null;
  let requete = 0;

  const ICONES = { client: User, fournisseur: Building2, facture: FileText, depense: Receipt } as const;
  const GROUPES: Record<GenreResultat, string> = {
    client: "Clients", fournisseur: "Fournisseurs", facture: "Factures", depense: "Dépenses",
  };

  $effect(() => {
    if (nav.recherche) {
      avant = document.activeElement as HTMLElement | null;
      texte = "";
      resultats = [];
      actif = 0;
      tick().then(() => champ?.focus());
    }
  });

  $effect(() => {
    const t = texte;
    const n = ++requete;
    if (!t.trim()) { resultats = []; return; }
    const minuterie = setTimeout(async () => {
      const r = await api.rechercher(t).catch(() => []);
      if (n === requete) { resultats = r; actif = 0; }
    }, 120);
    return () => clearTimeout(minuterie);
  });

  function fermer() {
    nav.recherche = false;
    tick().then(() => avant?.focus());
  }

  function choisir(r: ResultatRecherche) {
    nav.recherche = false;
    ouvrir({ genre: r.genre, id: r.id }, r.genre === "facture" || r.genre === "depense" ? r.date : null);
  }

  function touche(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); fermer(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); actif = Math.min(actif + 1, resultats.length - 1); defiler(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); actif = Math.max(actif - 1, 0); defiler(); }
    else if (e.key === "Enter" && resultats[actif]) { e.preventDefault(); choisir(resultats[actif]); }
    else if (e.key === "Tab") {
      // Garde le focus dans la fenêtre de recherche.
      const f = [...(boite?.querySelectorAll<HTMLElement>("input, button") ?? [])];
      const i = f.indexOf(document.activeElement as HTMLElement);
      const j = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i + 1) % f.length;
      e.preventDefault();
      f[j]?.focus();
    }
  }

  function defiler() {
    tick().then(() => boite?.querySelector(`[data-index="${actif}"]`)?.scrollIntoView({ block: "nearest" }));
  }
</script>

{#if nav.recherche}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-40 flex items-start justify-center bg-black/30 px-4 pt-[12vh] dark:bg-black/60" onclick={fermer}>
    <div
      bind:this={boite}
      role="dialog"
      aria-modal="true"
      aria-label="Rechercher"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={touche}
      class="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-carte border border-contour bg-carte shadow-2xl"
    >
      <div class="flex items-center gap-3 border-b border-contour px-4">
        <Search size={18} class="shrink-0 text-doux" aria-hidden="true" />
        <input
          bind:this={champ}
          bind:value={texte}
          role="combobox"
          aria-expanded={resultats.length > 0}
          aria-controls="resultats-recherche"
          aria-activedescendant={resultats.length ? `resultat-${actif}` : undefined}
          aria-label="Chercher un client, un fournisseur, une facture ou une dépense"
          placeholder="Client, fournisseur, n° de facture, montant…"
          class="min-h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-doux sans-anneau"
        />
        <kbd class="rounded-md bg-survol px-1.5 py-0.5 text-[11px] font-medium text-doux">Échap</kbd>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto">
        {#if !texte.trim()}
          <p class="px-4 py-6 text-sm text-doux">Tapez un nom de client ou de fournisseur, un numéro de facture ou un montant exact (« 1 149,75 »).</p>
        {:else if resultats.length === 0}
          <p class="px-4 py-6 text-sm text-doux">Rien ne correspond à « {texte} ». Essayez un mot plus court ou un montant exact.</p>
        {:else}
          <ul id="resultats-recherche" role="listbox" aria-label="Résultats" class="py-2">
            {#each resultats as r, i (`${r.genre}-${r.id}`)}
              {@const Icone = ICONES[r.genre]}
              {#if i === 0 || resultats[i - 1].genre !== r.genre}
                <li role="presentation" class="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-doux first:pt-1">{GROUPES[r.genre]}</li>
              {/if}
              <li
                id="resultat-{i}"
                data-index={i}
                role="option"
                aria-selected={i === actif}
                onclick={() => choisir(r)}
                onmousemove={() => (actif = i)}
                class="mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 {i === actif ? 'bg-survol' : ''}"
              >
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-doux text-accent"><Icone size={16} aria-hidden="true" /></span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium">{r.titre}</span>
                  <span class="block truncate text-xs text-doux">{r.detail}{#if r.date}{" · "}{dateCourte(r.date, null)}{/if}</span>
                </span>
                {#if r.montant_cents !== null}<span class="chiffres whitespace-nowrap text-sm font-medium">{argent(r.montant_cents)}</span>{/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  </div>
{/if}
