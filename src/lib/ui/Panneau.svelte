<script lang="ts">
  // Panneau de détail à droite d'une liste. Échap ou la croix le ferment.
  import { X } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  let { titre, sousTitre, fermer, children, pied }: {
    titre: string; sousTitre?: string; fermer: () => void; children: Snippet; pied?: Snippet;
  } = $props();
  let racine: HTMLElement;
  $effect(() => {
    const touche = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog]")) fermer();
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  });
</script>

<aside
  bind:this={racine}
  aria-label={titre}
  class="sticky top-0 flex max-h-[calc(100vh-4rem)] flex-col overflow-hidden rounded-carte border border-contour bg-carte shadow-carte"
>
  <header class="flex items-start justify-between gap-3 border-b border-contour px-5 py-4">
    <div class="min-w-0">
      <h2 class="truncate text-[17px] font-semibold tracking-tight">{titre}</h2>
      {#if sousTitre}<p class="mt-0.5 text-sm text-doux">{sousTitre}</p>{/if}
    </div>
    <button type="button" aria-label="Fermer le panneau" title="Fermer (Échap)" onclick={fermer}
      class="-mr-2 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-lg text-doux hover:bg-survol hover:text-texte">
      <X size={18} />
    </button>
  </header>
  <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">{@render children()}</div>
  {#if pied}<footer class="border-t border-contour px-5 py-3">{@render pied()}</footer>{/if}
</aside>
