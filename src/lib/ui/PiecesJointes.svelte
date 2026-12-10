<script lang="ts">
  // Fichiers joints à une facture ou à une dépense : ouvrir avec l'app de Windows, ou montrer dans l'Explorateur.
  import { FileText, FolderOpen, Image, TriangleAlert } from "@lucide/svelte";
  import { api, messageErreur, type Piece } from "../api";
  import { taille } from "../format";
  import { afficher } from "../messages.svelte";
  import BoutonIcone from "./BoutonIcone.svelte";

  let { pieces, vide = "Aucun fichier joint." }: { pieces: Piece[]; vide?: string } = $props();
  const ROLES: Record<string, string> = { recu: "Reçu", pdf_qb: "PDF QuickBooks", pdf_app: "PDF", autre: "Fichier joint" };
  const estImage = (nom: string) => /\.(jpe?g|png|gif|webp|heic|bmp|tiff?)$/i.test(nom);

  async function faire(f: () => Promise<void>) {
    try { await f(); } catch (e) { afficher(messageErreur(e), { ton: "erreur", duree: 7000 }); }
  }
</script>

{#if pieces.length === 0}
  <p class="text-sm text-doux">{vide}</p>
{:else}
  <ul class="flex flex-col gap-2">
    {#each pieces as p (p.id)}
      {@const Icone = estImage(p.nom) ? Image : FileText}
      <li class="flex items-center gap-3 rounded-xl border border-contour px-3 py-2">
        <Icone size={18} class="shrink-0 text-doux" aria-hidden="true" />
        <button type="button" onclick={() => faire(() => api.ouvrirPiece(p.id))} disabled={!p.present}
          class="min-w-0 flex-1 text-left disabled:cursor-not-allowed">
          <span class="block truncate text-sm font-medium {p.present ? 'hover:text-accent' : 'text-doux'}">{p.nom}</span>
          <span class="block text-xs text-doux">
            {ROLES[p.role] ?? p.role} · {taille(p.taille)}
            {#if !p.present} · fichier introuvable dans le dossier de données{/if}
          </span>
        </button>
        {#if p.a_confirmer}
          <span class="flex items-center gap-1 text-xs font-medium text-alerte" title="Rattachement à confirmer à la bascule">
            <TriangleAlert size={14} aria-hidden="true" /> À confirmer
          </span>
        {/if}
        <BoutonIcone libelle="Montrer dans l'Explorateur" disabled={!p.present} onclick={() => faire(() => api.montrerPiece(p.id))}>
          <FolderOpen size={17} />
        </BoutonIcone>
      </li>
    {/each}
  </ul>
{/if}
