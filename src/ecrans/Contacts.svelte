<script lang="ts">
  // Contacts : clients et fournisseurs (deux onglets), historique par contact, archivage.
  // Ajouter et fusionner arriveront plus tard.
  import { api, messageErreur, type Client, type Depense, type Facture, type Fournisseur } from "../lib/api";
  import { lignes as navigationClavier } from "../lib/clavier";
  import { argent, correspond, dateCourte, initiales } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, ouvrir, prendreCible } from "../lib/navigation.svelte";
  import Bouton from "../lib/ui/Bouton.svelte";
  import ChampRecherche from "../lib/ui/ChampRecherche.svelte";
  import EtatVide from "../lib/ui/EtatVide.svelte";
  import Filtre from "../lib/ui/Filtre.svelte";
  import Panneau from "../lib/ui/Panneau.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";

  type Onglet = "client" | "fournisseur";
  const MAX = 50;

  let onglet = $state<Onglet>("client");
  let clients = $state<Client[] | null>(null);
  let fournisseurs = $state<Fournisseur[] | null>(null);
  let recherche = $state("");
  let archives = $state(false);
  let selection = $state<number | null>(null);
  let histFactures = $state<Facture[] | null>(null);
  let histDepenses = $state<Depense[] | null>(null);
  const boutonsOnglet: Record<Onglet, HTMLButtonElement | undefined> = { client: undefined, fournisseur: undefined };

  async function charger() {
    try {
      [clients, fournisseurs] = await Promise.all([api.clients(), api.fournisseurs()]);
    } catch (e) {
      clients ??= [];
      fournisseurs ??= [];
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  function prendre() {
    const c = prendreCible(["client", "fournisseur"]);
    if (c) {
      onglet = c.genre === "fournisseur" ? "fournisseur" : "client";
      selection = c.id;
      recherche = "";
      archives = true; // le contact visé peut être archivé : on l'affiche dans tous les cas
    }
  }

  $effect(() => {
    charger();
    prendre();
  });

  // Une cible peut arriver pendant que l'écran est déjà affiché (recherche Ctrl+K).
  $effect(() => {
    if (nav.cible?.genre === "client" || nav.cible?.genre === "fournisseur") prendre();
  });

  const actifs = $derived({
    client: (clients ?? []).filter((c) => c.actif),
    fournisseur: (fournisseurs ?? []).filter((f) => f.actif),
  });

  const toutes = $derived<(Client | Fournisseur)[]>((onglet === "client" ? clients : fournisseurs) ?? []);
  const texte = (c: Client | Fournisseur) =>
    `${c.nom} ${"entreprise" in c ? (c.entreprise ?? "") : ""} ${c.courriel ?? ""} ${c.telephone ?? ""}`;
  const cherchees = $derived(recherche.trim() ? toutes.filter((c) => correspond(recherche, texte(c))) : toutes);
  const nbArchives = $derived(cherchees.filter((c) => !c.actif).length);
  const visibles = $derived(archives ? cherchees : cherchees.filter((c) => c.actif));
  const chargement = $derived(clients === null || fournisseurs === null);

  const contact = $derived(selection === null ? null : (toutes.find((c) => c.id === selection) ?? null));
  const client = $derived(contact && onglet === "client" ? (contact as Client) : null);
  const fournisseur = $derived(contact && onglet === "fournisseur" ? (contact as Fournisseur) : null);

  // Historique du contact sélectionné (toutes années).
  $effect(() => {
    const id = selection;
    const genre = onglet;
    histFactures = null;
    histDepenses = null;
    if (id === null) return;
    const tache = genre === "client"
      ? api.factures(null, id).then((l) => { if (selection === id && onglet === genre) histFactures = l; })
      : api.depenses(null, id).then((l) => { if (selection === id && onglet === genre) histDepenses = l; });
    tache.catch((e) => {
      if (genre === "client") histFactures = []; else histDepenses = [];
      afficher(messageErreur(e), { ton: "erreur" });
    });
  });

  // Si le contact sélectionné disparaît de la liste, on ferme le panneau.
  $effect(() => {
    if (selection !== null && !chargement && !contact) selection = null;
  });

  function choisirOnglet(o: Onglet) {
    if (o === onglet) return;
    onglet = o;
    selection = null;
  }
  function toucheOnglet(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const suivant: Onglet = e.key === "ArrowLeft" || e.key === "Home" ? "client" : "fournisseur";
    choisirOnglet(suivant);
    boutonsOnglet[suivant]?.focus();
  }

  const libelleType = (f: Facture) =>
    f.type === "recu_vente" ? "Reçu de vente" : f.type === "remboursement" ? "Remboursement" : (f.numero ?? "Facture");
  const estImpayee = (f: Facture) => f.type === "facture" && f.statut === "envoyee";

  async function reglerMensuel(f: Fournisseur, mensuel: Fournisseur["mensuel"]) {
    try {
      await api.reglerMensuel(f.id, mensuel);
      fournisseurs = await api.fournisseurs();
      afficher(`${f.nom} : réglage enregistré.`);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  async function archiver(c: Client | Fournisseur, genre: Onglet, actif: boolean) {
    try {
      await api.archiverContact(genre, c.id, actif);
      await charger();
      afficher(`${c.nom} ${actif ? "réactivé" : "archivé"}.`, {
        action: { libelle: "Annuler", faire: () => archiver(c, genre, !actif) },
      });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    }
  }
</script>

{#snippet coordonnees(c: Client | Fournisseur)}
  <dl class="flex flex-col gap-3 text-sm">
    <div><dt class="text-xs font-semibold uppercase tracking-wider text-doux">Courriel</dt><dd class="mt-0.5 break-words">{c.courriel || "—"}</dd></div>
    <div><dt class="text-xs font-semibold uppercase tracking-wider text-doux">Téléphone</dt><dd class="chiffres mt-0.5">{c.telephone || "—"}</dd></div>
    <div><dt class="text-xs font-semibold uppercase tracking-wider text-doux">Adresse</dt><dd class="mt-0.5 whitespace-pre-line">{c.adresse || "—"}</dd></div>
    {#if c.note}<div><dt class="text-xs font-semibold uppercase tracking-wider text-doux">Note</dt><dd class="mt-0.5 whitespace-pre-line">{c.note}</dd></div>{/if}
  </dl>
{/snippet}

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-[28px] font-bold tracking-tight">Contacts</h1>
      <p class="chiffres mt-0.5 text-sm text-doux">
        {actifs.client.length} client{actifs.client.length > 1 ? "s" : ""} et {actifs.fournisseur.length} fournisseur{actifs.fournisseur.length > 1 ? "s" : ""} actifs
      </p>
    </div>
  </header>

  <div role="tablist" aria-label="Type de contact" class="flex gap-1 border-b border-contour">
    {#each [["client", "Clients", actifs.client.length], ["fournisseur", "Fournisseurs", actifs.fournisseur.length]] as [id, nom, n] (id)}
      {@const o = id as Onglet}
      <button
        bind:this={boutonsOnglet[o]}
        type="button"
        role="tab"
        id="onglet-{o}"
        aria-selected={onglet === o}
        aria-controls="panneau-contacts"
        tabindex={onglet === o ? 0 : -1}
        onclick={() => choisirOnglet(o)}
        onkeydown={toucheOnglet}
        class="-mb-px min-h-11 border-b-2 px-4 text-sm font-semibold transition-colors duration-150 {onglet === o ? 'border-accent text-accent' : 'border-transparent text-doux hover:text-texte'}"
      >
        {nom} · {n}
      </button>
    {/each}
  </div>

  <div role="group" aria-label="Filtrer les contacts" class="flex flex-wrap items-center gap-2">
    <Filtre libelle="Archivés" compte={nbArchives} actif={archives} onclick={() => (archives = !archives)} />
    <div class="ml-auto w-full sm:w-auto"><ChampRecherche bind:valeur={recherche} libelle="Chercher un contact" indice="Nom, courriel, téléphone" /></div>
  </div>

  <div class="grid items-start gap-5 {selection !== null ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : ''}">
    <div id="panneau-contacts" role="tabpanel" aria-labelledby="onglet-{onglet}" class="overflow-hidden rounded-carte border border-contour bg-carte shadow-carte">
      {#if chargement}
        <p class="px-6 py-14 text-center text-sm text-doux">Chargement…</p>
      {:else if visibles.length === 0}
        <EtatVide titre={recherche ? "Aucun contact ne correspond" : onglet === "client" ? "Aucun client" : "Aucun fournisseur"}>
          {#if recherche}Essayez une partie du nom, sans accents si vous voulez.{/if}
          {#if !archives && nbArchives}<button type="button" class="mt-2 font-medium text-accent hover:underline" onclick={() => (archives = true)}>Afficher les archivés</button>{/if}
        </EtatVide>
      {:else}
        <div class="overflow-x-auto">
          <table class="chiffres w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-contour text-left text-[13px] text-doux">
                {#if onglet === "client"}
                  <th scope="col" class="px-4 py-2.5 font-semibold">Client</th>
                  <th scope="col" class="px-3 py-2.5 text-right font-semibold">Documents</th>
                  <th scope="col" class="px-3 py-2.5 text-right font-semibold">Total facturé</th>
                  <th scope="col" class="px-3 py-2.5 text-right font-semibold">Impayé</th>
                  <th scope="col" class="px-3 py-2.5 font-semibold">Dernière facture</th>
                {:else}
                  <th scope="col" class="px-4 py-2.5 font-semibold">Fournisseur</th>
                  <th scope="col" class="px-3 py-2.5 font-semibold">Catégorie par défaut</th>
                  <th scope="col" class="px-3 py-2.5 text-right font-semibold">Dépenses</th>
                  <th scope="col" class="px-3 py-2.5 text-right font-semibold">Total</th>
                  <th scope="col" class="px-3 py-2.5 font-semibold">Dernière dépense</th>
                {/if}
              </tr>
            </thead>
            <tbody use:navigationClavier>
              {#each visibles as c (c.id)}
                <tr
                  data-ligne
                  tabindex="0"
                  aria-selected={selection === c.id}
                  onclick={() => (selection = selection === c.id ? null : c.id)}
                  class="cursor-pointer border-b border-survol transition-colors duration-150 last:border-0 {selection === c.id ? 'bg-accent-doux' : 'hover:bg-fond'}"
                >
                  {#if onglet === "client"}
                    {@const k = c as Client}
                    <td class="px-4 py-2 {k.actif ? '' : 'text-doux'}">
                      <div class="flex items-center gap-3">
                        <span aria-hidden="true" class="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-doux text-xs font-semibold text-accent">{initiales(k.nom)}</span>
                        <div class="min-w-0">
                          <div class="flex items-center gap-2"><span class="max-w-64 truncate font-semibold">{k.nom}</span>{#if !k.actif}<Pastille>Archivé</Pastille>{/if}</div>
                          {#if k.entreprise && k.entreprise !== k.nom}<div class="max-w-64 truncate text-xs text-doux">{k.entreprise}</div>{/if}
                        </div>
                      </div>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right">{k.documents}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right font-medium">{argent(k.total_cents)}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right {k.impaye_cents > 0 ? 'font-medium text-danger' : 'text-doux'}">{k.impaye_cents > 0 ? argent(k.impaye_cents) : "—"}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-doux">{k.derniere_date ? dateCourte(k.derniere_date, null) : "—"}</td>
                  {:else}
                    {@const f = c as Fournisseur}
                    <td class="px-4 py-2 {f.actif ? '' : 'text-doux'}">
                      <div class="flex items-center gap-2"><span class="max-w-64 truncate font-semibold">{f.nom}</span>{#if !f.actif}<Pastille>Archivé</Pastille>{/if}</div>
                    </td>
                    <td class="max-w-56 truncate px-3 py-2 text-doux">{f.categorie ?? "—"}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right">{f.depenses}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-right font-medium">{argent(f.total_cents)}</td>
                    <td class="whitespace-nowrap px-3 py-2 text-doux">{f.derniere_date ? dateCourte(f.derniere_date, null) : "—"}</td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    {#if selection !== null && contact}
      <Panneau
        titre={contact.nom}
        sousTitre={client?.entreprise && client.entreprise !== client.nom ? client.entreprise : undefined}
        fermer={() => (selection = null)}
      >
        <div class="flex flex-col gap-6">
          {#if !contact.actif}<div><Pastille>Archivé</Pastille></div>{/if}

          <section aria-label="Coordonnées">
            {@render coordonnees(contact)}
          </section>

          {#if fournisseur}
            <section aria-label="Dépenses mensuelles">
              <label for="mensuel-{fournisseur.id}" class="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-doux">Dépenses mensuelles</label>
              <select id="mensuel-{fournisseur.id}" value={fournisseur.mensuel}
                onchange={(e) => reglerMensuel(fournisseur!, (e.currentTarget as HTMLSelectElement).value as Fournisseur["mensuel"])}
                class="min-h-10 w-full rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent">
                <option value="auto">Surveiller (avertir si un mois semble oublié)</option>
                <option value="pas_mensuel">Pas mensuel (ne pas avertir)</option>
                <option value="termine">Terminé (changé de fournisseur)</option>
              </select>
            </section>
          {/if}

          <section aria-label="Historique">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Historique</h3>
            {#if client}
              {#if histFactures === null}
                <p class="text-sm text-doux">Chargement…</p>
              {:else if histFactures.length === 0}
                <p class="text-sm text-doux">Aucun document pour ce client.</p>
              {:else}
                <p class="chiffres mb-2 text-sm text-doux">
                  {histFactures.length} document{histFactures.length > 1 ? "s" : ""} · {argent(client.total_cents)} facturés
                </p>
                <ul class="chiffres flex flex-col text-sm">
                  {#each histFactures.slice(0, MAX) as f (f.id)}
                    <li class="border-b border-survol last:border-0">
                      <button type="button" onclick={() => ouvrir({ genre: "facture", id: f.id }, f.date)}
                        class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-fond">
                        <span class="min-w-0 flex-1 truncate font-medium">{libelleType(f)}</span>
                        {#if estImpayee(f)}<Pastille ton="danger">Impayée</Pastille>{/if}
                        <span class="whitespace-nowrap text-doux">{dateCourte(f.date, null)}</span>
                        <span class="whitespace-nowrap text-right font-medium">{argent(f.total_cents)}</span>
                      </button>
                    </li>
                  {/each}
                </ul>
                {#if histFactures.length > MAX}<p class="mt-2 text-sm text-doux">{histFactures.length - MAX} autre{histFactures.length - MAX > 1 ? "s" : ""}</p>{/if}
              {/if}
            {:else if fournisseur}
              {#if histDepenses === null}
                <p class="text-sm text-doux">Chargement…</p>
              {:else if histDepenses.length === 0}
                <p class="text-sm text-doux">Aucune dépense pour ce fournisseur.</p>
              {:else}
                <p class="chiffres mb-2 text-sm text-doux">
                  {histDepenses.length} dépense{histDepenses.length > 1 ? "s" : ""} · {argent(fournisseur.total_cents)} au total
                </p>
                <ul class="chiffres flex flex-col text-sm">
                  {#each histDepenses.slice(0, MAX) as d (d.id)}
                    <li class="border-b border-survol last:border-0">
                      <button type="button" onclick={() => ouvrir({ genre: "depense", id: d.id }, d.date)}
                        class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-fond">
                        <span class="whitespace-nowrap text-doux">{dateCourte(d.date, null)}</span>
                        <span class="min-w-0 flex-1 truncate font-medium">{d.categorie}</span>
                        <span class="whitespace-nowrap text-right font-medium">{argent(d.montant_cents)}</span>
                      </button>
                    </li>
                  {/each}
                </ul>
                {#if histDepenses.length > MAX}<p class="mt-2 text-sm text-doux">{histDepenses.length - MAX} autre{histDepenses.length - MAX > 1 ? "s" : ""}</p>{/if}
              {/if}
            {/if}
          </section>
        </div>

        {#snippet pied()}
          <div class="flex flex-col gap-2">
            <div><Bouton variante="secondaire" onclick={() => archiver(contact, onglet, !contact.actif)}>{contact.actif ? "Archiver" : "Réactiver"}</Bouton></div>
            <p class="text-xs text-doux">Un contact archivé n'est plus proposé dans les nouvelles saisies ; son historique reste.</p>
          </div>
        {/snippet}
      </Panneau>
    {/if}
  </div>
</div>
