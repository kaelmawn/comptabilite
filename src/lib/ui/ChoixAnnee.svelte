<script lang="ts">
  // Année affichée, commune à tous les écrans (« Toutes les années » = null).
  import { api } from "../api";
  import { nav } from "../navigation.svelte";

  let annees = $state<number[]>([]);
  $effect(() => {
    api.annees().then((a) => {
      const set = new Set(a.map((x) => x.annee));
      set.add(new Date().getFullYear());
      annees = [...set].sort((x, y) => y - x);
    });
  });
</script>

<select
  aria-label="Année"
  value={nav.annee === null ? "" : String(nav.annee)}
  onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; nav.annee = v ? Number(v) : null; }}
  class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 pr-8 text-sm font-medium outline-none focus:border-accent"
>
  {#each annees as a (a)}<option value={String(a)}>{a}</option>{/each}
  <option value="">Toutes les années</option>
</select>
