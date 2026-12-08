<script lang="ts">
  import type { Snippet } from "svelte";
  let { variante = "secondaire", type = "button", disabled = false, onclick, children, titre }: {
    variante?: "principal" | "secondaire" | "discret" | "danger";
    type?: "button" | "submit"; disabled?: boolean; onclick?: (e: MouseEvent) => void;
    children: Snippet; titre?: string;
  } = $props();
  const styles = {
    principal: "bg-principal text-sur-principal hover:opacity-90",
    secondaire: "border border-contour bg-carte text-texte hover:bg-survol",
    discret: "text-texte hover:bg-survol",
    danger: "border border-contour bg-carte text-danger hover:bg-danger-doux",
  };
</script>

<button
  {type}
  {disabled}
  {onclick}
  title={titre}
  class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 {styles[variante]}"
>
  {@render children()}
</button>
