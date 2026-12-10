<script lang="ts">
  // Lot 2 — consultation des factures : liste pleine largeur, filtres par statut, recherche, totaux,
  // « Marquer payée », PDF, et fiche en lecture à droite (l'éditeur arrive au lot 6).
  import { CircleCheck, FileDown, Undo2 } from "@lucide/svelte";
  import { api, messageErreur, type DetailFacture, type Facture } from "../lib/api";
  import { lignes as navigationClavier } from "../lib/clavier";
  import { argent, aujourdhuiIso, correspond, date, dateCourte, joursDepuis, quantite } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, prendreCible } from "../lib/navigation.svelte";
  import Bouton from "../lib/ui/Bouton.svelte";
  import BoutonIcone from "../lib/ui/BoutonIcone.svelte";
  import ChampRecherche from "../lib/ui/ChampRecherche.svelte";
  import ChoixAnnee from "../lib/ui/ChoixAnnee.svelte";
  import EtatVide from "../lib/ui/EtatVide.svelte";
  import Filtre from "../lib/ui/Filtre.svelte";
  import Historique from "../lib/ui/Historique.svelte";
  import Panneau from "../lib/ui/Panneau.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";
  import PiecesJointes from "../lib/ui/PiecesJointes.svelte";

  type FiltreStatut = "toutes" | "impayees" | "payees" | "brouillons" | "annulees";

  let toutes = $state<Facture[] | null>(null);
  let prochain = $state("");
  let filtre = $state<FiltreStatut>("toutes");
  let recherche = $state("");
  let selection = $state<number | null>(null);
  let detail = $state<DetailFacture | null>(null);
  let versionsVues = $state(0);
  let datePaiement = $state(aujourdhuiIso());

  async function charger() {
    try {
      toutes = await api.factures(null);
    } catch (e) {
      toutes = [];
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  $effect(() => {
    charger();
    api.parametres().then((p) => (prochain = p["factures.prochain_numero"] ?? ""));
    const c = prendreCible(["facture"]);
    if (c) selection = c.id;
  });

  // Une cible peut arriver pendant que l'écran est déjà affiché (recherche Ctrl+K).
  $effect(() => {
    if (nav.cible?.genre === "facture") {
      const c = prendreCible(["facture"]);
      if (c) { selection = c.id; filtre = "toutes"; recherche = ""; }
    }
  });

  $effect(() => {
    const id = selection;
    detail = null;
    datePaiement = aujourdhuiIso();
    if (id !== null) api.facture(id).then((d) => { if (selection === id) detail = d; }).catch(() => (selection = null));
  });

  const estImpayee = (f: Facture) => f.type === "facture" && f.statut === "envoyee";
  const texteRecherche = (f: Facture) =>
    `${f.numero ?? ""} ${f.client ?? ""} ${libelleType(f)} ${f.note_client ?? ""}`;

  const deLAnnee = $derived((toutes ?? []).filter((f) => nav.annee === null || f.date.startsWith(`${nav.annee}-`)));
  const cherchees = $derived(
    recherche.trim() ? deLAnnee.filter((f) => correspond(recherche, texteRecherche(f), [f.total_cents, f.sous_total_cents])) : deLAnnee,
  );
  const comptes = $derived({
    toutes: cherchees.length,
    impayees: cherchees.filter(estImpayee).length,
    payees: cherchees.filter((f) => f.statut === "payee").length,
    brouillons: cherchees.filter((f) => f.statut === "brouillon").length,
    annulees: cherchees.filter((f) => f.statut === "annulee").length,
  });
  const visibles = $derived(
    cherchees.filter((f) =>
      filtre === "toutes" ? true
      : filtre === "impayees" ? estImpayee(f)
      : filtre === "payees" ? f.statut === "payee"
      : filtre === "brouillons" ? f.statut === "brouillon"
      : f.statut === "annulee",
    ),
  );
  const comptees = $derived(visibles.filter((f) => f.statut !== "annulee" && f.statut !== "brouillon"));
  const totalTtc = $derived(comptees.reduce((s, f) => s + f.total_cents, 0));
  const totalHt = $derived(comptees.reduce((s, f) => s + f.sous_total_cents, 0));
  const impayeesPartout = $derived((toutes ?? []).filter(estImpayee));
  const impayeesAilleurs = $derived(
    nav.annee === null ? [] : impayeesPartout.filter((f) => !f.date.startsWith(`${nav.annee}-`)),
  );

  function libelleType(f: Facture) {
    return f.type === "recu_vente" ? "Reçu de vente" : f.type === "remboursement" ? "Remboursement" : "Facture";
  }
  function titre(f: Facture) {
    return f.numero ? `Facture ${f.numero}` : libelleType(f);
  }

  async function marquer(f: Facture, payee: boolean, jour: string | null = null) {
    try {
      await api.marquerPayee(f.id, payee, jour);
      await charger();
      if (selection === f.id) { detail = await api.facture(f.id); versionsVues++; }
      afficher(`${titre(f)} marquée ${payee ? "payée" : "impayée"}.`, {
        action: { libelle: "Annuler", faire: () => marquer(f, !payee, f.date_paiement) },
      });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    }
  }

  async function ouvrirPdf(f: Facture) {
    if (!f.pdf_id) return;
    try { await api.ouvrirPiece(f.pdf_id); } catch (e) { afficher(messageErreur(e), { ton: "erreur", duree: 7000 }); }
  }
</script>

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-[28px] font-bold tracking-tight">Factures</h1>
      <p class="chiffres mt-0.5 text-sm text-doux">
        {#if prochain}Prochain numéro : {prochain}{/if}
        {#if impayeesPartout.length} · {impayeesPartout.length} impayée{impayeesPartout.length > 1 ? "s" : ""} au total ({argent(impayeesPartout.reduce((s, f) => s + f.total_cents, 0))}){/if}
      </p>
    </div>
  </header>

  <div role="group" aria-label="Filtrer les factures" class="flex flex-wrap items-center gap-2">
    <ChoixAnnee />
    <Filtre libelle="Toutes" compte={comptes.toutes} actif={filtre === "toutes"} onclick={() => (filtre = "toutes")} />
    <Filtre libelle="Impayées" compte={comptes.impayees} ton={comptes.impayees ? "danger" : "neutre"} actif={filtre === "impayees"} onclick={() => (filtre = "impayees")} />
    <Filtre libelle="Payées" compte={comptes.payees} actif={filtre === "payees"} onclick={() => (filtre = "payees")} />
    {#if comptes.brouillons || filtre === "brouillons"}
      <Filtre libelle="Brouillons" compte={comptes.brouillons} actif={filtre === "brouillons"} onclick={() => (filtre = "brouillons")} />
    {/if}
    {#if comptes.annulees || filtre === "annulees"}
      <Filtre libelle="Annulées" compte={comptes.annulees} actif={filtre === "annulees"} onclick={() => (filtre = "annulees")} />
    {/if}
    <div class="ml-auto w-full sm:w-auto"><ChampRecherche bind:valeur={recherche} libelle="Chercher une facture" indice="Client, numéro, montant" /></div>
  </div>

  {#if impayeesAilleurs.length}
    <p class="-mt-2 text-sm text-doux">
      Aussi impayée{impayeesAilleurs.length > 1 ? "s" : ""} hors {nav.annee} :
      {#each impayeesAilleurs as f, i (f.id)}{i ? ", " : " "}<button type="button" class="font-medium text-accent hover:underline" onclick={() => { nav.annee = Number(f.date.slice(0, 4)); selection = f.id; }}>{titre(f)}</button>{/each}
    </p>
  {/if}

  <div class="grid items-start gap-5 {selection !== null ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : ''}">
    <section aria-label="Liste des factures" class="overflow-hidden rounded-carte border border-contour bg-carte shadow-carte">
      {#if toutes === null}
        <p class="px-6 py-14 text-center text-sm text-doux">Chargement…</p>
      {:else if visibles.length === 0}
        <EtatVide titre={recherche ? "Aucune facture ne correspond" : "Aucune facture"}>
          {#if recherche}Essayez un nom de client, le début d'un numéro ou un montant exact (ex. 1 149,75).{/if}
          {#if nav.annee !== null}<button type="button" class="mt-2 font-medium text-accent hover:underline" onclick={() => (nav.annee = null)}>Chercher dans toutes les années</button>{/if}
        </EtatVide>
      {:else}
        <div class="overflow-x-auto">
          <table class="chiffres w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-contour text-left text-[13px] text-doux">
                <th scope="col" class="px-4 py-2.5 font-semibold">N°</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Client</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Date</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold">Total</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Statut</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody use:navigationClavier>
              {#each visibles as f (f.id)}
                <tr
                  data-ligne
                  tabindex="0"
                  aria-selected={selection === f.id}
                  onclick={() => (selection = selection === f.id ? null : f.id)}
                  class="cursor-pointer border-b border-survol transition-colors duration-150 last:border-0 {selection === f.id ? 'bg-accent-doux' : 'hover:bg-fond'}"
                >
                  <td class="whitespace-nowrap px-4 py-2 font-semibold">
                    {#if f.numero}{f.numero}{:else}<span class="font-normal text-doux">{libelleType(f)}</span>{/if}
                  </td>
                  <td class="max-w-64 truncate px-3 py-2">
                    {f.client ?? "—"}
                    {#if f.taxes_incluses}<span class="ml-1 text-xs text-doux">(taxes incluses)</span>{/if}
                  </td>
                  <td class="whitespace-nowrap px-3 py-2 text-doux">{dateCourte(f.date, nav.annee)}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-right font-medium {f.statut === 'annulee' ? 'text-doux line-through' : ''}">{argent(f.total_cents)}</td>
                  <td class="whitespace-nowrap px-3 py-2">
                    {#if f.type !== "facture"}<Pastille>{libelleType(f)}</Pastille>
                    {:else if f.statut === "envoyee"}<Pastille ton="danger">Impayée · {joursDepuis(f.date)} j</Pastille>
                    {:else if f.statut === "payee"}<Pastille ton="succes">Payée</Pastille>
                    {:else if f.statut === "brouillon"}<Pastille ton="alerte">Brouillon</Pastille>
                    {:else}<Pastille>Annulée</Pastille>{/if}
                  </td>
                  <td class="whitespace-nowrap px-2 py-1 text-right">
                    <div class="flex items-center justify-end gap-1">
                      {#if estImpayee(f)}
                        <!-- Avec la fiche ouverte, la place manque : le bouton garde son icône et son infobulle. -->
                        <button type="button" onclick={(e) => { e.stopPropagation(); marquer(f, true); }}
                          aria-label="Marquer payée la facture {f.numero} (aujourd'hui)" title="Marquer payée (aujourd'hui)"
                          class="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-succes-doux text-[13px] font-semibold text-succes transition-opacity duration-150 hover:opacity-80 {selection !== null ? 'size-9 justify-center' : 'px-2.5'}">
                          <CircleCheck size={15} aria-hidden="true" />{#if selection === null}<span aria-hidden="true">Marquer payée</span>{/if}
                        </button>
                      {/if}
                      <BoutonIcone libelle={f.pdf_id ? `Ouvrir le PDF de ${titre(f).toLowerCase()}` : "Aucun PDF"} disabled={!f.pdf_id} onclick={() => ouvrirPdf(f)}>
                        <FileDown size={17} />
                      </BoutonIcone>
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="chiffres border-t border-contour px-4 py-3 text-[13px] text-doux">
          {visibles.length} document{visibles.length > 1 ? "s" : ""}
          · {argent(totalHt)} avant taxes · {argent(totalTtc)} taxes comprises{#if comptees.length !== visibles.length} (sans les brouillons ni les annulées){/if}
        </p>
      {/if}
    </section>

    {#if selection !== null}
      <Panneau
        titre={detail ? titre(detail.facture) : "Facture"}
        sousTitre={detail ? `${detail.facture.client ?? "Sans client"} · ${date(detail.facture.date)}` : undefined}
        fermer={() => (selection = null)}
      >
        {#if !detail}
          <p class="text-sm text-doux">Chargement…</p>
        {:else}
          {@const f = detail.facture}
          <div class="flex flex-col gap-6">
            <section aria-label="Paiement" class="flex flex-col gap-3">
              <div class="flex flex-wrap items-center gap-2">
                {#if f.type !== "facture"}<Pastille>{libelleType(f)}</Pastille>
                {:else if f.statut === "envoyee"}<Pastille ton="danger">Impayée depuis {joursDepuis(f.date)} j</Pastille>
                {:else if f.statut === "payee"}<Pastille ton="succes">Payée{f.date_paiement ? ` le ${date(f.date_paiement)}` : ""}</Pastille>
                {:else if f.statut === "brouillon"}<Pastille ton="alerte">Brouillon</Pastille>
                {:else}<Pastille>Annulée</Pastille>{/if}
                {#if f.origine === "qb"}<Pastille>Importée de QuickBooks</Pastille>{/if}
              </div>
              {#if estImpayee(f)}
                <div class="flex flex-wrap items-end gap-2">
                  <label class="flex flex-col gap-1 text-sm font-medium">
                    Payée le
                    <input type="date" bind:value={datePaiement} max={aujourdhuiIso()}
                      class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
                  </label>
                  <Bouton variante="principal" disabled={!datePaiement} onclick={() => marquer(f, true, datePaiement)}>
                    <CircleCheck size={16} aria-hidden="true" /> Marquer payée
                  </Bouton>
                </div>
              {:else if f.type === "facture" && f.statut === "payee"}
                <div><Bouton variante="discret" onclick={() => marquer(f, false)}><Undo2 size={16} aria-hidden="true" /> Remettre impayée</Bouton></div>
              {/if}
              {#if f.echeance && f.echeance !== f.date}<p class="text-sm text-doux">Échéance : {date(f.echeance)}</p>{/if}
            </section>

            <section aria-label="Lignes">
              <table class="chiffres w-full text-sm">
                <thead>
                  <tr class="border-b border-contour text-left text-xs text-doux">
                    <th scope="col" class="py-1.5 pr-2 font-semibold">Description</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Qté</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Taux</th>
                    <th scope="col" class="py-1.5 pl-2 text-right font-semibold">Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {#each detail.lignes as l, i (i)}
                    <tr class="border-b border-survol align-top">
                      <td class="py-2 pr-2">
                        {#if l.activite}<span class="block text-xs font-medium text-doux">{l.activite}</span>{/if}
                        <span class="whitespace-pre-line">{l.description || "—"}</span>
                      </td>
                      <td class="whitespace-nowrap px-2 py-2 text-right">{quantite(l.quantite_milli)}</td>
                      <td class="whitespace-nowrap px-2 py-2 text-right">{argent(l.prix_unitaire_cents)}</td>
                      <td class="whitespace-nowrap py-2 pl-2 text-right">{argent(l.montant_cents)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <dl class="chiffres mt-3 flex flex-col gap-1 text-sm">
                {#if f.taxes_incluses}<p class="mb-1 text-xs text-doux">Prix taxes incluses : les taxes sont comprises dans les lignes.</p>{/if}
                <div class="flex justify-between"><dt class="text-doux">Sous-total</dt><dd>{argent(f.sous_total_cents)}</dd></div>
                <div class="flex justify-between"><dt class="text-doux">TPS</dt><dd>{argent(f.tps_cents)}</dd></div>
                <div class="flex justify-between"><dt class="text-doux">TVQ</dt><dd>{argent(f.tvq_cents)}</dd></div>
                <div class="mt-1 flex justify-between border-t border-contour pt-2 text-base font-semibold"><dt>Total</dt><dd>{argent(f.total_cents)}</dd></div>
              </dl>
            </section>

            {#if f.note_client}
              <section aria-label="Note au client">
                <h3 class="mb-1 text-xs font-semibold uppercase tracking-wider text-doux">Note au client</h3>
                <p class="whitespace-pre-line text-sm">{f.note_client}</p>
              </section>
            {/if}

            <section aria-label="Fichiers">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Fichiers</h3>
              <PiecesJointes pieces={detail.pieces} vide="Aucun PDF pour ce document." />
            </section>

            <section aria-label="Historique">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Historique</h3>
              <Historique entite="facture" id={f.id} rafraichir={versionsVues} />
            </section>

            <p class="text-xs text-doux">La modification des factures arrive avec l'éditeur (lot 6).</p>
          </div>
        {/if}
      </Panneau>
    {/if}
  </div>
</div>
