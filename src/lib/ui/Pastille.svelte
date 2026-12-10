<script lang="ts">
  import type { Snippet } from "svelte";
  let { ton = "neutre", children }: { ton?: "succes" | "danger" | "alerte" | "accent" | "neutre"; children: Snippet } =
    $props();
  const styles = {
    succes: "bg-succes-doux text-succes",
    danger: "bg-danger-doux text-danger",
    alerte: "bg-alerte-doux text-alerte",
    accent: "bg-accent-doux text-accent",
    neutre: "bg-survol text-doux",
  };
</script>

<span class="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold {styles[ton]}">
  {@render children()}
</span>
