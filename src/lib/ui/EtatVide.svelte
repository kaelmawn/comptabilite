<script lang="ts">
  import { SearchX } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  let { titre, children }: { titre: string; children?: Snippet } = $props();
</script>

<div class="flex flex-col items-center gap-2 px-6 py-14 text-center">
  <div class="flex size-10 items-center justify-center rounded-xl bg-survol text-doux"><SearchX size={20} aria-hidden="true" /></div>
  <p class="font-medium">{titre}</p>
  {#if children}<div class="max-w-sm text-sm text-doux">{@render children()}</div>{/if}
</div>
