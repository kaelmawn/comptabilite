<script lang="ts">
  // Revenus hors taxes par année (barres), l'année choisie en couleur d'accent, avec le repère pointillé
  // « même date l'an dernier » sur l'année en cours. Infobulle au survol et au clavier (chaque barre est focusable).
  import { argent, NBSP } from "../format";
  import type { RevenuAnnee } from "../rapports";

  let { revenus, annee, repere }: { revenus: RevenuAnnee[]; annee: number; repere: number | null } = $props();

  const L = 560;
  const H = 200;
  const BAS = 168;
  const HAUT = 22;
  const maxi = $derived(Math.max(1, ...revenus.map((r) => r.total), repere ?? 0));
  const pas = $derived(L / Math.max(revenus.length, 1));
  const larg = $derived(Math.min(44, pas * 0.62));
  const y = (v: number) => BAS - (Math.max(0, v) / maxi) * (BAS - HAUT);
  const k = (c: number) => `${(c / 100_000).toLocaleString("fr-CA", { maximumFractionDigits: 1 })}${NBSP}k`;
  let survol = $state<number | null>(null);
  const resume = $derived(revenus.map((r) => `${r.annee} : ${argent(r.total)}`).join(", "));
</script>

<figure class="relative m-0 w-full max-w-[660px]">
  <svg viewBox="0 0 {L} {H}" class="block h-auto w-full" role="group" aria-label="Revenus hors taxes par année. {resume}">
    <line x1="0" x2={L} y1={BAS} y2={BAS} class="stroke-contour" />
    {#each revenus as r, i (r.annee)}
      {@const x = i * pas + (pas - larg) / 2}
      {@const choisie = r.annee === annee}
      <g
        role="button"
        tabindex="0"
        aria-label="{r.annee} : {argent(r.total)}"
        onmouseenter={() => (survol = i)}
        onmouseleave={() => (survol = null)}
        onfocus={() => (survol = i)}
        onblur={() => (survol = null)}
        class="outline-none"
      >
        <rect x={i * pas} y={HAUT - 16} width={pas} height={BAS - HAUT + 40} fill="transparent" />
        <rect {x} y={y(r.total)} width={larg} height={BAS - y(r.total)} rx="4"
          class="transition-[fill] duration-150 {choisie ? 'fill-accent' : survol === i ? 'fill-doux/50' : 'fill-doux/25'}" />
        <text x={x + larg / 2} y={BAS + 18} text-anchor="middle" class="fill-doux text-[12px] {choisie ? 'font-semibold' : ''}">{r.annee}</text>
        {#if choisie}
          <text x={x + larg / 2} y={y(r.total) - 7} text-anchor="middle" class="fill-accent text-[12px] font-bold">{k(r.total)}</text>
        {/if}
        {#if survol === i}
          <rect x={x - 2} y={y(r.total) - 2} width={larg + 4} height={BAS - y(r.total) + 2} rx="5" fill="none" class="stroke-accent" stroke-width="1.5" />
        {/if}
      </g>
      {#if choisie && repere !== null}
        <line x1={x - 6} x2={x + larg + 6} y1={y(repere)} y2={y(repere)} class="stroke-alerte" stroke-width="2" stroke-dasharray="4 3" />
      {/if}
    {/each}
  </svg>
  {#if survol !== null && revenus[survol]}
    {@const r = revenus[survol]}
    <div
      class="chiffres pointer-events-none absolute -translate-x-1/2 rounded-lg bg-principal px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-sur-principal shadow-lg"
      style="left: {((survol + 0.5) * pas / L) * 100}%; top: 0"
    >
      {r.annee} : {argent(r.total)}
    </div>
  {/if}
</figure>
