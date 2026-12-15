<script lang="ts">
  // « Marquer payé » d'un acompte : montant versé (prérempli avec le montant suggéré ou fixé) et date du
  // paiement, puis un message avec « Annuler » qui remet l'acompte exactement comme avant.
  import { untrack } from "svelte";
  import { api, messageErreur } from "../api";
  import { argent, aujourdhuiIso, lireArgent } from "../format";
  import { afficher } from "../messages.svelte";
  import { NOM_ORGANISME, saisieDe, type Echeance } from "../tableau";
  import Bouton from "./Bouton.svelte";

  let { echeance, fini, fermer }: { echeance: Echeance; fini: () => void; fermer: () => void } = $props();

  const uid = `paie-${Math.random().toString(36).slice(2, 8)}`;
  let montant = $state(untrack(() => (echeance.montant ? argent(echeance.montant).replace(/\s\$$/, "") : "")));
  let jour = $state(aujourdhuiIso());
  let erreur = $state<string | null>(null);
  let occupe = $state(false);
  let champ: HTMLInputElement | undefined = $state();
  $effect(() => { champ?.focus(); champ?.select(); });

  async function confirmer(e: SubmitEvent) {
    e.preventDefault();
    const c = lireArgent(montant);
    if (c === null || c <= 0) { erreur = "Indiquez le montant versé, par exemple 850,00."; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) { erreur = "Indiquez la date du paiement."; return; }
    occupe = true;
    try {
      const avant = await api.payerAcompte(saisieDe(echeance), c, jour);
      const nom = `${NOM_ORGANISME[echeance.organisme]}${echeance.periode ? ` ${echeance.periode}` : ""} ${echeance.annee}`;
      afficher(`${nom} marqué payé (${argent(c)}).`, {
        action: {
          libelle: "Annuler",
          faire: async () => {
            try { await api.annulerPaiement(avant); fini(); } catch (x) { afficher(messageErreur(x), { ton: "erreur" }); }
          },
        },
      });
      fini();
    } catch (x) {
      erreur = messageErreur(x);
    } finally {
      occupe = false;
    }
  }
</script>

<form onsubmit={confirmer} class="flex flex-wrap items-end gap-3 rounded-xl bg-survol/70 p-3">
  <div class="flex flex-col gap-1">
    <label for="{uid}-m" class="text-xs font-medium">Montant versé</label>
    <div class="relative w-36">
      <input id="{uid}-m" bind:this={champ} bind:value={montant} inputmode="decimal" aria-invalid={!!erreur}
        aria-describedby={erreur ? `${uid}-e` : undefined}
        class="chiffres min-h-10 w-full rounded-lg border bg-carte px-3 pr-8 text-sm outline-none focus:border-accent {erreur ? 'border-danger' : 'border-contour'}" />
      <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">$</span>
    </div>
  </div>
  <div class="flex flex-col gap-1">
    <label for="{uid}-d" class="text-xs font-medium">Payé le</label>
    <input id="{uid}-d" type="date" bind:value={jour}
      class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
  </div>
  <div class="flex gap-2">
    <Bouton type="submit" variante="principal" disabled={occupe}>Confirmer</Bouton>
    <Bouton variante="discret" onclick={fermer}>Annuler</Bouton>
  </div>
  {#if erreur}<p id="{uid}-e" class="w-full text-xs text-danger" role="alert">{erreur}</p>{/if}
</form>
