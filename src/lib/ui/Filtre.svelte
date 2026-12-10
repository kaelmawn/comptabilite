<script lang="ts">
  // Puce de filtre (bouton à bascule) avec un compte ou un total facultatif.
  let { libelle, compte, actif, ton = "neutre", onclick }: {
    libelle: string; compte?: string | number; actif: boolean; ton?: "neutre" | "danger" | "alerte"; onclick: () => void;
  } = $props();
  const inactif = {
    neutre: "border-contour text-texte hover:bg-survol",
    danger: "border-danger/40 text-danger hover:bg-danger-doux",
    alerte: "border-alerte/40 text-alerte hover:bg-alerte-doux",
  };
</script>

<button
  type="button"
  aria-pressed={actif}
  {onclick}
  class="chiffres inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium transition-colors duration-150 {actif
    ? 'border-principal bg-principal text-sur-principal'
    : `bg-carte ${inactif[ton]}`}"
>
  {libelle}{#if compte !== undefined}<span class="opacity-70">· {compte}</span>{/if}
</button>
