<script lang="ts">
  // Écran provisoire des lots suivants : montre au moins que l'historique est bien dans la base.
  import { Construction } from "@lucide/svelte";
  import { api, type Apercu } from "../lib/api";
  import { date } from "../lib/format";
  import Carte from "../lib/ui/Carte.svelte";

  let { titre, lot }: { titre: string; lot: string } = $props();
  let apercu = $state<Apercu | null>(null);
  $effect(() => {
    api.apercu().then((a) => (apercu = a));
  });
</script>

<div class="mx-auto flex max-w-3xl flex-col gap-6">
  <h1 class="text-2xl font-semibold tracking-tight">{titre}</h1>
  <Carte>
    <div class="flex items-start gap-4">
      <div class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-doux text-accent">
        <Construction size={20} aria-hidden="true" />
      </div>
      <div>
        <p class="font-medium">Cet écran arrive au {lot}.</p>
        <p class="mt-1 text-sm text-doux">Les fondations sont en place : base, paramètres, sauvegardes, historique et corbeille.</p>
      </div>
    </div>
  </Carte>
  {#if apercu}
    <Carte titre="Contenu de la base">
      <dl class="chiffres grid grid-cols-2 gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
        <div><dt class="text-doux">Factures et reçus de vente</dt><dd class="text-lg font-semibold">{apercu.factures}</dd></div>
        <div><dt class="text-doux">Dépenses</dt><dd class="text-lg font-semibold">{apercu.depenses}</dd></div>
        <div><dt class="text-doux">Fichiers (reçus, PDF)</dt><dd class="text-lg font-semibold">{apercu.pieces}</dd></div>
        <div><dt class="text-doux">Clients</dt><dd class="text-lg font-semibold">{apercu.clients}</dd></div>
        <div><dt class="text-doux">Fournisseurs</dt><dd class="text-lg font-semibold">{apercu.fournisseurs}</dd></div>
        <div><dt class="text-doux">Depuis le</dt><dd class="text-lg font-semibold">{date(apercu.premiere_date)}</dd></div>
      </dl>
      {#if apercu.derniere_facture}
        <p class="mt-4 text-sm text-doux">Dernière facture : no {apercu.derniere_facture}.</p>
      {/if}
    </Carte>
  {/if}
</div>
