<script lang="ts">
  // Revenus hors taxes par mois de l'année : le meilleur mois en couleur d'accent, le mois en cours hachuré
  // (pas terminé), les mois à venir vides. Infobulle au survol et au clavier (chaque barre est focusable).
  import { argent } from "../format";

  let { mois, annee, courant }: { mois: number[]; annee: number; courant: number | null } = $props();

  const NOMS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const INITIALES = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  const L = 600;
  const H = 190;
  const BAS = 170;
  const HAUT = 12;
  const pas = L / 12;
  const larg = pas * 0.7;
  const maxi = $derived(Math.max(1, ...mois));
  const meilleur = $derived(mois.some((m) => m > 0) ? mois.indexOf(Math.max(...mois)) : -1);
  const y = (v: number) => BAS - (Math.max(0, v) / maxi) * (BAS - HAUT);
  let survol = $state<number | null>(null);
  const resume = $derived(
    mois.map((m, i) => `${NOMS[i]} : ${courant !== null && i > courant ? "à venir" : argent(m)}${i === courant ? " (en cours)" : ""}`).join(", "),
  );
  const motif = `hachures-${Math.random().toString(36).slice(2, 8)}`;
</script>

<figure class="relative m-0 w-full">
  <svg viewBox="0 0 {L} {H + 22}" class="block h-auto w-full" role="group" aria-label="Revenus hors taxes par mois, {annee}. {resume}">
    <defs>
      <pattern id={motif} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" class="fill-accent/15" />
        <rect width="4" height="8" class="fill-accent/40" />
      </pattern>
    </defs>
    {#each [0.25, 0.5, 0.75, 1] as f (f)}
      <line x1="0" x2={L} y1={BAS - f * (BAS - HAUT)} y2={BAS - f * (BAS - HAUT)} class="stroke-contour" stroke-width="1" />
    {/each}
    <line x1="0" x2={L} y1={BAS} y2={BAS} class="stroke-contour" stroke-width="1.5" />
    {#each mois as m, i (i)}
      {@const x = i * pas + (pas - larg) / 2}
      {@const avenir = courant !== null && i > courant}
      {@const h = Math.max(m > 0 ? 3 : 0, BAS - y(m))}
      <g
        role="button"
        tabindex="0"
        aria-label="{NOMS[i]} {annee} : {avenir ? 'à venir' : argent(m)}{i === courant ? ', mois en cours' : ''}"
        onmouseenter={() => (survol = i)}
        onmouseleave={() => (survol = null)}
        onfocus={() => (survol = i)}
        onblur={() => (survol = null)}
        class="outline-none"
      >
        <rect x={i * pas} y="0" width={pas} height={H + 22} fill="transparent" />
        {#if !avenir}
          {#if m === 0}
            <rect {x} y={BAS - 3} width={larg} height="3" rx="1.5" class="fill-contour" />
          {:else}
            <rect {x} y={BAS - h} width={larg} height={h} rx="5"
              fill={i === courant ? `url(#${motif})` : undefined}
              class="transition-[fill] duration-150 {i === courant ? '' : i === meilleur ? 'fill-accent' : survol === i ? 'fill-accent/45' : 'fill-accent/25'}" />
          {/if}
        {/if}
        {#if survol === i}
          <rect x={x - 3} y={Math.min(BAS - h, BAS - 3) - 3} width={larg + 6} height={Math.max(h, 3) + 3} rx="6" fill="none" class="stroke-accent" stroke-width="1.5" />
        {/if}
        <text x={x + larg / 2} y={H + 16} text-anchor="middle" class="text-[13px] {i === courant ? 'fill-texte font-semibold' : 'fill-doux'}">{INITIALES[i]}</text>
      </g>
    {/each}
  </svg>
  {#if survol !== null}
    {@const i = survol}
    <div
      class="chiffres pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-principal px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-sur-principal shadow-lg"
      style="left: {((i + 0.5) * pas / L) * 100}%; top: {(Math.min(y(mois[i]), BAS - 3) / (H + 22)) * 100}%; margin-top: -8px"
    >
      {NOMS[i][0].toUpperCase() + NOMS[i].slice(1)} : {courant !== null && i > courant ? "à venir" : argent(mois[i])}{i === courant ? " (en cours)" : ""}
    </div>
  {/if}
</figure>
