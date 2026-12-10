<script lang="ts">
  // Bouton d'icône : le libellé sert d'étiquette accessible et d'infobulle.
  import type { Snippet } from "svelte";
  let { libelle, onclick, disabled = false, children }: {
    libelle: string; onclick: (e: MouseEvent) => void; disabled?: boolean; children: Snippet;
  } = $props();
</script>

<button
  type="button"
  aria-label={libelle}
  title={libelle}
  {disabled}
  onclick={(e) => { e.stopPropagation(); onclick(e); }}
  class="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-doux transition-colors duration-150 hover:bg-survol hover:text-texte disabled:cursor-not-allowed disabled:opacity-40"
>
  {@render children()}
</button>
