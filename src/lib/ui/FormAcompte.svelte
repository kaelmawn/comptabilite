<script lang="ts">
  // Ajouter ou modifier un acompte pas encore payé : surtout l'impôt, aux montants et dates des avis de
  // Revenu Québec et de l'ARC. L'échéance légale se déduit de la date (15 mars, juin, septembre, décembre).
  import { untrack } from "svelte";
  import { api, messageErreur, type Organisme, type SaisieAcompte } from "../api";
  import { argent, lireArgent } from "../format";
  import { echeanceLegale } from "../tableau";
  import Bouton from "./Bouton.svelte";

  let { initial, fini, fermer }: { initial: SaisieAcompte; fini: () => void; fermer: () => void } = $props();

  const uid = `acompte-${Math.random().toString(36).slice(2, 8)}`;
  const depart = untrack(() => initial);
  let organisme = $state<Organisme>(depart.organisme);
  let periode = $state(depart.periode ?? "");
  let prevue = $state(depart.date_prevue ?? "");
  let montant = $state(depart.montant_cents !== null ? argent(depart.montant_cents).replace(/\s\$$/, "") : "");
  let note = $state(depart.note ?? "");
  let erreur = $state<string | null>(null);
  let occupe = $state(false);

  const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  // Période proposée d'après la date (« mars », « juin »…) tant qu'elle n'a pas été écrite à la main.
  let periodeTouchee = depart.id !== null || !!depart.periode;
  $effect(() => {
    const p = prevue;
    untrack(() => { if (!periodeTouchee && /^\d{4}-\d{2}-\d{2}$/.test(p)) periode = MOIS[Number(p.slice(5, 7)) - 1]; });
  });

  async function enregistrer(e: SubmitEvent) {
    e.preventDefault();
    const c = montant.trim() ? lireArgent(montant) : null;
    if (montant.trim() && (c === null || c < 0)) { erreur = "Montant invalide, par exemple 1 250,00."; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(prevue)) { erreur = "Indiquez la date où tu prévois payer."; return; }
    const s: SaisieAcompte = {
      ...depart, organisme, periode: periode.trim() || null, date_prevue: prevue, montant_cents: c, note: note.trim() || null,
      echeance_officielle: depart.organisme === organisme && depart.date_prevue === prevue ? depart.echeance_officielle : null,
    };
    s.echeance_officielle ??= echeanceLegale(s);
    occupe = true;
    try {
      await api.enregistrerAcompte(s);
      fini();
    } catch (x) {
      erreur = messageErreur(x);
    } finally {
      occupe = false;
    }
  }
  const champ = "chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent";
</script>

<form onsubmit={enregistrer} class="flex flex-wrap items-end gap-3 rounded-xl bg-survol/70 p-3">
  <div class="flex flex-col gap-1">
    <label for="{uid}-o" class="text-xs font-medium">Organisme</label>
    <select id="{uid}-o" bind:value={organisme} class={champ}>
      <option value="RQ">Impôt du Québec</option>
      <option value="ARC">Impôt fédéral</option>
      <option value="TVQ">TVQ</option>
    </select>
  </div>
  <div class="flex flex-col gap-1">
    <label for="{uid}-d" class="text-xs font-medium">Payer le</label>
    <input id="{uid}-d" type="date" bind:value={prevue} class={champ} />
  </div>
  <div class="flex flex-col gap-1">
    <label for="{uid}-p" class="text-xs font-medium">Période</label>
    <input id="{uid}-p" bind:value={periode} oninput={() => (periodeTouchee = true)} class="{champ} w-28" />
  </div>
  <div class="flex flex-col gap-1">
    <label for="{uid}-m" class="text-xs font-medium">Montant de l'avis</label>
    <div class="relative w-36">
      <input id="{uid}-m" bind:value={montant} inputmode="decimal" class="{champ} w-full pr-8" />
      <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">$</span>
    </div>
  </div>
  <div class="flex min-w-40 flex-1 flex-col gap-1">
    <label for="{uid}-n" class="text-xs font-medium">Note</label>
    <input id="{uid}-n" bind:value={note} class={champ} />
  </div>
  <div class="flex gap-2">
    <Bouton type="submit" variante="principal" disabled={occupe}>Enregistrer</Bouton>
    <Bouton variante="discret" onclick={fermer}>Annuler</Bouton>
  </div>
  {#if erreur}<p class="w-full text-xs text-danger" role="alert">{erreur}</p>{/if}
</form>
