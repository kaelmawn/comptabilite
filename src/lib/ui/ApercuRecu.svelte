<script lang="ts">
  // Aperçu d'un reçu (première page d'un PDF ou photo), avec la zone lue encadrée au besoin.
  import { FileWarning } from "@lucide/svelte";
  import type { Boite } from "../lecture/analyse";
  import { dessinerPagePdf, sorteDe } from "../lecture/extraction";

  let { octets, nom, boite = null, hauteur = 280 }: {
    octets: Uint8Array | null; nom: string; boite?: Boite | null; hauteur?: number;
  } = $props();

  let largeur = $state(0);
  let toile = $state<HTMLCanvasElement>();
  let url = $state<string | null>(null);
  let pages = $state(1);
  let erreur = $state(false);
  let boiteVue = $state<HTMLElement>();
  let cadre = $state<HTMLElement>();
  const sorte = $derived(sorteDe(nom));

  /** Amène la zone lue (ex. le total, souvent en bas d'un long reçu) au milieu de l'aperçu. */
  function centrer() {
    if (boiteVue && cadre) cadre.scrollTop = Math.max(0, boiteVue.offsetTop - cadre.clientHeight / 2);
  }

  $effect(() => {
    const o = octets;
    erreur = false;
    if (!o || sorte !== "image") return;
    const u = URL.createObjectURL(new Blob([o.slice()], { type: /\.png$/i.test(nom) ? "image/png" : "image/jpeg" }));
    url = u;
    return () => { URL.revokeObjectURL(u); url = null; };
  });

  $effect(() => {
    const o = octets, t = toile, l = largeur;
    if (!o || sorte !== "pdf" || !t || l < 50) return;
    dessinerPagePdf(o, t, Math.round(l * (window.devicePixelRatio || 1)))
      .then((r) => { pages = r.pages; requestAnimationFrame(centrer); })
      .catch(() => (erreur = true));
  });
</script>

<div bind:this={cadre} bind:clientWidth={largeur} class="relative overflow-auto rounded-xl border border-contour bg-fond" style="max-height: {hauteur}px">
  {#if !octets}
    <div class="flex items-center justify-center text-sm text-doux" style="height: {hauteur}px">Chargement de l'aperçu…</div>
  {:else if erreur || !sorte}
    <div class="flex flex-col items-center justify-center gap-2 text-sm text-doux" style="height: {hauteur}px">
      <FileWarning size={22} aria-hidden="true" /> Aperçu impossible pour ce fichier.
    </div>
  {:else}
    <div class="relative">
      {#if sorte === "pdf"}
        <canvas bind:this={toile} class="block w-full" aria-label="Aperçu de {nom}"></canvas>
      {:else if url}
        <img src={url} alt="Aperçu de {nom}" class="block w-full" onload={centrer} />
      {/if}
      {#if boite && boite.page === 1}
        <div
          bind:this={boiteVue}
          aria-hidden="true"
          class="pointer-events-none absolute rounded-sm bg-alerte/15 outline-2 outline-offset-2 outline-alerte"
          style="left: {boite.x * 100}%; top: {boite.y * 100}%; width: {boite.l * 100}%; height: {boite.h * 100}%"
        ></div>
      {/if}
    </div>
    {#if pages > 1}<p class="border-t border-contour px-3 py-1.5 text-xs text-doux">Page 1 sur {pages}</p>{/if}
  {/if}
</div>
