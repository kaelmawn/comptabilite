<script lang="ts">
  import { untrack } from "svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import { FolderOpen, HardDrive } from "@lucide/svelte";
  import { api, messageErreur } from "../lib/api";
  import Bouton from "../lib/ui/Bouton.svelte";

  let { propose, erreurInitiale, termine }: { propose: string; erreurInitiale: string | null; termine: () => void } =
    $props();
  let chemin = $state(untrack(() => propose));
  let erreur = $state<string | null>(untrack(() => erreurInitiale));
  let enCours = $state(false);

  async function parcourir() {
    const choisi = await open({ directory: true, title: "Dossier de données de l'app" });
    if (typeof choisi === "string") chemin = choisi;
  }

  async function utiliser(e: SubmitEvent) {
    e.preventDefault();
    enCours = true;
    try {
      await api.choisirDossierDonnees(chemin);
      termine();
    } catch (err) {
      erreur = messageErreur(err);
    } finally {
      enCours = false;
    }
  }
</script>

<main class="flex min-h-full items-center justify-center p-8">
  <form onsubmit={utiliser} class="w-full max-w-xl rounded-carte border border-contour bg-carte p-8 shadow-carte">
    <div class="mb-6 flex size-11 items-center justify-center rounded-xl bg-accent-doux text-accent">
      <HardDrive size={22} aria-hidden="true" />
    </div>
    <h1 class="text-xl font-semibold">Où ranger vos données ?</h1>
    <p class="mt-2 text-sm text-doux">
      La base, les reçus et les factures seront dans ce dossier, sur cet ordinateur. Choisissez un dossier
      <strong class="font-medium text-texte">local</strong>, hors de « Documents » (souvent synchronisé par OneDrive)
      et hors de Google Drive : les sauvegardes iront dans Google Drive, la base de travail jamais.
    </p>

    <label for="dossier" class="mt-6 block text-sm font-medium">Dossier de données</label>
    <div class="mt-1.5 flex gap-2">
      <input
        id="dossier"
        bind:value={chemin}
        aria-invalid={!!erreur}
        aria-describedby="dossier-aide"
        class="min-h-10 flex-1 rounded-lg border bg-carte px-3 text-sm outline-none focus:border-accent {erreur
          ? 'border-danger'
          : 'border-contour'}"
      />
      <Bouton onclick={parcourir}><FolderOpen size={16} aria-hidden="true" /> Parcourir…</Bouton>
    </div>
    {#if erreur}
      <p id="dossier-aide" class="mt-1.5 text-xs text-danger" role="alert">{erreur}</p>
    {:else}
      <p id="dossier-aide" class="mt-1.5 text-xs text-doux">Suggestion : {propose}</p>
    {/if}

    <div class="mt-8 flex justify-end">
      <Bouton variante="principal" type="submit" disabled={enCours || !chemin.trim()}>Utiliser ce dossier</Bouton>
    </div>
  </form>
</main>
