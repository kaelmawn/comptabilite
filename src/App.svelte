<script lang="ts">
  import { ChartColumn, Download, FileText, LayoutDashboard, Receipt, Search, Settings, Users, X } from "@lucide/svelte";
  import { api, type EtatApp } from "./lib/api";
  import { apparence, appliquer, type Theme } from "./lib/apparence.svelte";
  import { installerMaj, maj, verifierMaj } from "./lib/maj.svelte";
  import { messages, retirer } from "./lib/messages.svelte";
  import { nav, type Ecran } from "./lib/navigation.svelte";
  import RechercheGlobale from "./lib/ui/RechercheGlobale.svelte";
  import AVenir from "./ecrans/AVenir.svelte";
  import Contacts from "./ecrans/Contacts.svelte";
  import Depenses from "./ecrans/Depenses.svelte";
  import Factures from "./ecrans/Factures.svelte";
  import Parametres from "./ecrans/Parametres.svelte";
  import PremierLancement from "./ecrans/PremierLancement.svelte";

  const navigation: { id: Ecran; libelle: string; icone: typeof Settings; lot: string }[] = [
    { id: "accueil", libelle: "Tableau de bord", icone: LayoutDashboard, lot: "lot 5" },
    { id: "factures", libelle: "Factures", icone: FileText, lot: "" },
    { id: "depenses", libelle: "Dépenses", icone: Receipt, lot: "" },
    { id: "rapports", libelle: "Rapports", icone: ChartColumn, lot: "lot 4" },
    { id: "contacts", libelle: "Contacts", icone: Users, lot: "" },
    { id: "parametres", libelle: "Paramètres", icone: Settings, lot: "" },
  ];

  let etat = $state<EtatApp | null>(null);

  // Ctrl+K (ou Cmd+K) ouvre la recherche globale, où que l'on soit.
  function raccourcis(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && etat?.dossier) {
      e.preventDefault();
      nav.recherche = !nav.recherche;
    }
  }

  async function demarrer() {
    etat = await api.etatApp();
    if (etat.dossier) {
      const p = await api.parametres();
      apparence.theme = (p["apparence.theme"] as Theme) || "systeme";
      apparence.animationsReduites = p["apparence.animations_reduites"] === "1";
    }
    appliquer();
    if (etat.dossier) setTimeout(() => verifierMaj(), 3000);
  }
  $effect(() => { demarrer(); });

  const courant = $derived(navigation.find((n) => n.id === nav.ecran)!);
</script>

<svelte:window onkeydown={raccourcis} />

{#if etat && !etat.dossier}
  <PremierLancement propose={etat.dossier_propose} erreurInitiale={etat.erreur} termine={demarrer} />
{:else if etat?.dossier}
  <div class="flex h-full">
    <nav aria-label="Navigation principale" class="flex w-60 shrink-0 flex-col gap-1 border-r border-contour px-3 py-5">
      <p class="mb-4 px-3 text-sm font-semibold">Comptabilité</p>
      <button
        onclick={() => (nav.recherche = true)}
        class="mb-3 flex min-h-10 items-center gap-2 rounded-lg border border-contour bg-carte px-3 text-sm text-doux transition-colors duration-150 hover:text-texte"
      >
        <Search size={16} aria-hidden="true" />
        <span class="flex-1 text-left">Rechercher</span>
        <kbd class="rounded-md bg-survol px-1.5 py-0.5 text-[11px] font-medium">Ctrl K</kbd>
      </button>
      {#each navigation as n (n.id)}
        {@const Icone = n.icone}
        <button
          onclick={() => (nav.ecran = n.id)}
          aria-current={nav.ecran === n.id ? "page" : undefined}
          class="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150 {nav.ecran === n.id
            ? 'bg-carte font-medium text-texte shadow-carte'
            : 'text-doux hover:bg-survol hover:text-texte'}"
        >
          <Icone size={18} aria-hidden="true" />
          {n.libelle}
        </button>
      {/each}
      {#if maj.info?.disponible}
        <div class="mt-auto rounded-xl border border-contour bg-carte p-3 text-sm shadow-carte" role="status">
          <p class="font-medium">Version {maj.info.disponible} disponible</p>
          <p class="mt-0.5 text-xs text-doux">Vous avez la {maj.info.actuelle}.</p>
          <button onclick={installerMaj} disabled={maj.installation}
            class="mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-principal px-3 font-medium text-sur-principal transition-opacity duration-150 hover:opacity-90 disabled:opacity-60">
            <Download size={16} aria-hidden="true" /> {maj.installation ? "Téléchargement…" : "Installer"}
          </button>
        </div>
      {/if}
    </nav>
    <main class="min-w-0 flex-1 overflow-y-auto px-10 py-8">
      {#if nav.ecran === "parametres"}
        <Parametres dossier={etat.dossier} />
      {:else if nav.ecran === "factures"}
        <Factures />
      {:else if nav.ecran === "depenses"}
        <Depenses />
      {:else if nav.ecran === "contacts"}
        <Contacts />
      {:else}
        {#key nav.ecran}<AVenir titre={courant.libelle} lot={courant.lot} />{/key}
      {/if}
    </main>
  </div>
  <RechercheGlobale />
{/if}

<div class="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2" aria-live="polite">
  {#each messages as m (m.id)}
    <div class="pointer-events-auto flex min-h-11 items-center gap-3 rounded-xl px-4 text-sm shadow-lg {m.ton === 'erreur'
      ? 'bg-danger text-white'
      : 'bg-principal text-sur-principal'}" role={m.ton === "erreur" ? "alert" : "status"}>
      <span>{m.texte}</span>
      {#if m.action}
        <button class="font-semibold underline-offset-2 hover:underline" onclick={() => { m.action!.faire(); retirer(m.id); }}>{m.action.libelle}</button>
      {/if}
      <button class="-mr-1 rounded p-1 opacity-70 hover:opacity-100" aria-label="Fermer" onclick={() => retirer(m.id)}><X size={14} /></button>
    </div>
  {/each}
</div>
