<script lang="ts">
  // Icône d'une catégorie de dépense (repère visuel dans les listes ; le nom est toujours écrit à côté).
  import {
    GraduationCap, Landmark, House, Megaphone, Package, Plug, Receipt, Shield, Smartphone, Utensils, Wifi, Zap,
  } from "@lucide/svelte";

  let { nom, taille = 16 }: { nom: string; taille?: number } = $props();
  const n = $derived(nom.toLowerCase());
  const Icone = $derived(
    n.includes("électricité") ? Zap
    : n.includes("internet") ? Wifi
    : n.includes("assurance") ? Shield
    : n.includes("téléphone") ? Smartphone
    : n.includes("publicité") ? Megaphone
    : n.includes("fourniture") ? Package
    : n.includes("formation") ? GraduationCap
    : n.includes("hypothécaire") ? Landmark
    : n.includes("fonciers") || n.includes("loyer") ? House
    : n.includes("repas") ? Utensils
    : n.includes("immobilisation") ? Plug
    : Receipt,
  );
</script>

<span aria-hidden="true" class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-doux text-accent">
  <Icone size={taille} />
</span>
