<script lang="ts">
  import type { Snippet } from "svelte";
  let { titre, description, id, actions, children }: {
    titre?: string; description?: string; id?: string; actions?: Snippet; children: Snippet;
  } = $props();
</script>

<section {id} class="rounded-carte border border-contour bg-carte shadow-carte scroll-mt-6">
  {#if titre}
    <header class="flex items-start justify-between gap-4 border-b border-contour px-6 py-4">
      <div>
        <h2 class="text-[15px] font-semibold">{titre}</h2>
        {#if description}<p class="mt-0.5 text-sm text-doux">{description}</p>{/if}
      </div>
      {#if actions}<div class="flex shrink-0 items-center gap-2">{@render actions()}</div>{/if}
    </header>
  {/if}
  <div class="px-6 py-5">{@render children()}</div>
</section>
