<script lang="ts">
  // Versions d'une facture ou d'une dépense (lecture ; la restauration vient avec les éditeurs).
  import { api, type Version } from "../api";
  import { date } from "../format";

  let { entite, id, rafraichir = 0 }: { entite: "facture" | "depense"; id: number; rafraichir?: number } = $props();
  let versions = $state<Version[]>([]);
  const MOTIFS: Record<string, string> = {
    creation: "Création", import: "Import QuickBooks", finalisation: "Finalisation", modification: "Modification",
    annulation: "Annulation", suppression: "Mise à la corbeille", restauration: "Restauration",
  };
  const CHAMPS: Record<string, string> = {
    statut: "statut", date_paiement: "date de paiement", date: "date", montant_cents: "montant", note: "note",
    note_client: "note au client", lignes: "lignes", categorie_id: "catégorie", fournisseur_id: "fournisseur",
    client_id: "client", menage_pcm: "part du ménage", pro_pcm: "% pro", total_cents: "total", supprime_le: "corbeille",
  };
  $effect(() => {
    void rafraichir;
    api.versions(entite, id).then((v) => (versions = v));
  });
</script>

{#if versions.length === 0}
  <p class="text-sm text-doux">Aucune version enregistrée.</p>
{:else}
  <ol class="flex flex-col gap-2 text-sm">
    {#each versions as v (v.id)}
      <li class="flex gap-3">
        <span class="mt-1.5 size-2 shrink-0 rounded-full bg-contour" aria-hidden="true"></span>
        <div>
          <p><span class="font-medium">{MOTIFS[v.motif] ?? v.motif}</span> <span class="text-doux">· {date(v.cree_le, { heure: true })}</span></p>
          {#if v.changements.length}
            <p class="text-xs text-doux">Changé : {v.changements.map((c) => CHAMPS[c] ?? c).join(", ")}</p>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
{/if}
