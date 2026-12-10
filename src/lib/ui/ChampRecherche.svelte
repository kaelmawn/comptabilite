<script lang="ts">
  import { Search, X } from "@lucide/svelte";
  let { valeur = $bindable(""), libelle, indice }: { valeur: string; libelle: string; indice: string } = $props();
</script>

<div class="relative w-full sm:w-72">
  <Search size={16} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-doux" aria-hidden="true" />
  <input
    type="search"
    aria-label={libelle}
    placeholder={indice}
    bind:value={valeur}
    onkeydown={(e) => { if (e.key === "Escape" && valeur) { e.stopPropagation(); valeur = ""; } }}
    class="min-h-10 w-full rounded-lg border border-contour bg-carte pl-9 pr-9 text-sm outline-none transition-colors duration-150 placeholder:text-doux focus:border-accent [&::-webkit-search-cancel-button]:hidden"
  />
  {#if valeur}
    <button type="button" aria-label="Effacer la recherche" onclick={() => (valeur = "")}
      class="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-doux hover:bg-survol hover:text-texte">
      <X size={14} />
    </button>
  {/if}
</div>
