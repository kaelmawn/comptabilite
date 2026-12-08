<script lang="ts">
  // Champ enregistré à la sortie (blur) ou avec Entrée : « Enregistré » s'affiche à côté,
  // une erreur s'affiche sous le champ et la saisie est gardée pour la corriger.
  import { Check, LoaderCircle } from "@lucide/svelte";
  import { untrack } from "svelte";
  import { messageErreur } from "../api";

  let {
    libelle, valeur, aide, suffixe, multiligne = false, largeur = "w-full", inputmode, id,
    enregistrer,
  }: {
    libelle: string; valeur: string; aide?: string; suffixe?: string; multiligne?: boolean;
    largeur?: string; inputmode?: "decimal" | "numeric" | "email" | "tel" | "text"; id?: string;
    enregistrer: (texte: string) => Promise<void>;
  } = $props();

  const uid = untrack(() => id) ?? `champ-${Math.random().toString(36).slice(2, 8)}`;
  let texte = $state("");
  let initial = $state("");
  let statut = $state<"repos" | "en_cours" | "enregistre">("repos");
  let erreur = $state<string | null>(null);

  $effect(() => {
    // Valeur venue de la base : on la reprend seulement si on n'est pas en train de la modifier.
    const v = valeur;
    untrack(() => {
      if (texte === initial) texte = v;
      initial = v;
    });
  });

  async function valider() {
    if (texte === initial && !erreur) return;
    statut = "en_cours";
    try {
      await enregistrer(texte);
      erreur = null;
      initial = texte;
      statut = "enregistre";
      setTimeout(() => (statut = "repos"), 2000);
    } catch (e) {
      erreur = messageErreur(e);
      statut = "repos";
    }
  }

  function touche(e: KeyboardEvent) {
    if (e.key === "Enter" && !multiligne) (e.currentTarget as HTMLElement).blur();
    if (e.key === "Escape") { texte = initial; erreur = null; }
  }
</script>

<div class="flex flex-col gap-1.5">
  <div class="flex items-center justify-between gap-2">
    <label for={uid} class="text-sm font-medium">{libelle}</label>
    <span class="flex h-4 items-center gap-1 text-xs text-doux" aria-live="polite">
      {#if statut === "en_cours"}<LoaderCircle size={14} class="animate-spin" aria-hidden="true" /> Enregistrement…
      {:else if statut === "enregistre"}<Check size={14} class="text-succes" aria-hidden="true" /> Enregistré{/if}
    </span>
  </div>
  <div class="relative {largeur}">
    {#if multiligne}
      <textarea
        id={uid} rows="3" bind:value={texte} onblur={valider} onkeydown={touche}
        aria-invalid={!!erreur} aria-describedby={aide || erreur ? `${uid}-aide` : undefined}
        class="w-full rounded-lg border bg-carte px-3 py-2 text-sm outline-none transition-colors duration-150 focus:border-accent {erreur ? 'border-danger' : 'border-contour'}"
      ></textarea>
    {:else}
      <input
        id={uid} type="text" {inputmode} bind:value={texte} onblur={valider} onkeydown={touche}
        aria-invalid={!!erreur} aria-describedby={aide || erreur ? `${uid}-aide` : undefined}
        class="chiffres min-h-10 w-full rounded-lg border bg-carte px-3 text-sm outline-none transition-colors duration-150 focus:border-accent {suffixe ? 'pr-9' : ''} {erreur ? 'border-danger' : 'border-contour'}"
      />
      {#if suffixe}<span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">{suffixe}</span>{/if}
    {/if}
  </div>
  {#if erreur}
    <p id="{uid}-aide" class="text-xs text-danger" role="alert">{erreur}</p>
  {:else if aide}
    <p id="{uid}-aide" class="text-xs text-doux">{aide}</p>
  {/if}
</div>
