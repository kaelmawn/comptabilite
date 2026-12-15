<script lang="ts">
  import { ChartColumn, Download, FileText, LayoutDashboard, Receipt, Search, Settings, Upload, Users, X } from "@lucide/svelte";
  import { getCurrentWebview } from "@tauri-apps/api/webview";
  import { api, type EtatApp } from "./lib/api";
  import { apparence, appliquer, type Theme } from "./lib/apparence.svelte";
  import { installerMaj, maj, verifierMaj } from "./lib/maj.svelte";
  import { messages, retirer } from "./lib/messages.svelte";
  import { charger as chargerRecus, deposer, file as fileRecus } from "./lib/recus.svelte";
  import { nav, type Ecran } from "./lib/navigation.svelte";
  import RechercheGlobale from "./lib/ui/RechercheGlobale.svelte";
  import AVenir from "./ecrans/AVenir.svelte";
  import Contacts from "./ecrans/Contacts.svelte";
  import Depenses from "./ecrans/Depenses.svelte";
  import Factures from "./ecrans/Factures.svelte";
  import Parametres from "./ecrans/Parametres.svelte";
  import PremierLancement from "./ecrans/PremierLancement.svelte";
  import Rapports from "./ecrans/Rapports.svelte";
  import Recus from "./ecrans/Recus.svelte";

  const navigation: { id: Ecran; libelle: string; icone: typeof Settings; lot: string }[] = [
    { id: "accueil", libelle: "Tableau de bord", icone: LayoutDashboard, lot: "lot 5" },
    { id: "factures", libelle: "Factures", icone: FileText, lot: "" },
    { id: "depenses", libelle: "Dépenses", icone: Receipt, lot: "" },
    { id: "rapports", libelle: "Rapports", icone: ChartColumn, lot: "" },
    { id: "contacts", libelle: "Contacts", icone: Users, lot: "" },
    { id: "parametres", libelle: "Paramètres", icone: Settings, lot: "" },
  ];

  let etat = $state<EtatApp | null>(null);

  // Glisser-déposer de fichiers depuis Windows, n'importe où dans l'app : sur la zone de reçu du panneau de
  // saisie, le fichier est joint à la dépense ; partout ailleurs, il part dans « Reçus à valider ».
  let glisse = $state(false);
  function zoneSous(x: number, y: number): HTMLElement | null {
    const r = window.devicePixelRatio || 1;
    return (document.elementFromPoint(x / r, y / r) as HTMLElement | null)?.closest<HTMLElement>("[data-depot-recu]") ?? null;
  }
  let zoneSurvolee: HTMLElement | null = null;
  function survoler(z: HTMLElement | null) {
    if (z === zoneSurvolee) return;
    zoneSurvolee?.dispatchEvent(new CustomEvent("survol-recu", { detail: false }));
    z?.dispatchEvent(new CustomEvent("survol-recu", { detail: true }));
    zoneSurvolee = z;
  }
  $effect(() => {
    if (!etat?.dossier) return;
    let fin: (() => void) | undefined;
    let annule = false;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") {
          glisse = true;
          survoler(zoneSous(p.position.x, p.position.y));
        } else if (p.type === "drop") {
          const z = zoneSous(p.position.x, p.position.y);
          glisse = false;
          survoler(null);
          if (z) z.dispatchEvent(new CustomEvent("depot-recu", { detail: p.paths }));
          else deposer(p.paths);
        } else {
          glisse = false;
          survoler(null);
        }
      })
      .then((f) => (annule ? f() : (fin = f)))
      .catch(() => {});
    chargerRecus();
    return () => { annule = true; fin?.(); };
  });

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

  const courant = $derived(navigation.find((n) => n.id === nav.ecran) ?? navigation[0]);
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
          aria-current={nav.ecran === n.id || (n.id === "depenses" && nav.ecran === "recus") ? "page" : undefined}
          class="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150 {nav.ecran === n.id || (n.id === 'depenses' && nav.ecran === 'recus')
            ? 'bg-carte font-medium text-texte shadow-carte'
            : 'text-doux hover:bg-survol hover:text-texte'}"
        >
          <Icone size={18} aria-hidden="true" />
          {n.libelle}
          {#if n.id === "depenses" && fileRecus.recus.length}
            <span class="chiffres ml-auto rounded-full bg-accent-doux px-2 py-0.5 text-xs font-semibold text-accent" title="Reçus à valider">{fileRecus.recus.length}</span>
          {/if}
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
      {:else if nav.ecran === "recus"}
        <Recus />
      {:else if nav.ecran === "rapports"}
        <Rapports />
      {:else if nav.ecran === "contacts"}
        <Contacts />
      {:else}
        {#key nav.ecran}<AVenir titre={courant.libelle} lot={courant.lot} />{/key}
      {/if}
    </main>
  </div>
  <RechercheGlobale />
  {#if glisse}
    <div class="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center" aria-hidden="true">
      <div class="flex items-center gap-2 rounded-xl bg-principal px-4 py-2.5 text-sm text-sur-principal shadow-lg">
        <Upload size={16} /> Dépose tes reçus : ils iront dans « Reçus à valider » (ou sur la dépense ouverte, sur sa zone de reçu)
      </div>
    </div>
  {/if}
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
