<script lang="ts">
  // Panneau de saisie d'une dépense (lot 3).
  // Nouvelle dépense : enregistrée toute seule environ 1 s après chaque changement, dès qu'elle est complète.
  // Dépense existante : les changements restent « en cours » (gardés même si l'app se ferme) et ne remplacent
  // la dépense qu'avec « Enregistrer les modifications » ; « Annuler les modifications » la remet comme avant.
  import { open as choisirFichiers } from "@tauri-apps/plugin-dialog";
  import { Check, Copy, FilePlus, LoaderCircle, Paperclip, Trash2, Unlink, X } from "@lucide/svelte";
  import { untrack } from "svelte";
  import {
    api, messageErreur, type AnneeFiscale, type Categorie, type DetailDepense, type Fournisseur, type SaisieDepense,
  } from "../api";
  import { argent, aujourdhuiIso, date as dateLongue, lireArgent, lirePourcent, pourcent, pourcentChamp } from "../format";
  import { afficher } from "../messages.svelte";
  import { calcul, fournisseurNomme, proposition } from "../saisie";
  import ApercuRecu from "./ApercuRecu.svelte";
  import Bouton from "./Bouton.svelte";
  import BoutonIcone from "./BoutonIcone.svelte";
  import Historique from "./Historique.svelte";
  import Panneau from "./Panneau.svelte";

  let { id: idInitial, initial = null, categories, fournisseurs, annees, fermer, change, nouvelle, dupliquer }: {
    id: number | null;
    initial?: SaisieDepense | null;
    categories: Categorie[];
    fournisseurs: Fournisseur[];
    annees: AnneeFiscale[];
    fermer: () => void;
    /** Appelé après chaque écriture (pour rafraîchir la liste). */
    change: (id: number | null) => void;
    nouvelle: () => void;
    dupliquer: (s: SaisieDepense) => void;
  } = $props();

  type Formulaire = { date: string; fournisseur: string; categorie_id: number | null; montant: string; menage: string; pro: string; note: string };
  const vide = (): Formulaire => ({ date: aujourdhuiIso(), fournisseur: "", categorie_id: null, montant: "", menage: "100", pro: "100", note: "" });

  // svelte-ignore state_referenced_locally
  let id = $state<number | null>(idInitial);
  // Une dépense ouverte telle quelle (existante) ou créée dans ce panneau (nouvelle, enregistrée en continu).
  const nouvelleSaisie = untrack(() => idInitial === null);
  let f = $state<Formulaire>(vide());
  let officiel = $state<string>(""); // formulaire tel qu'enregistré (pour savoir s'il y a des modifications)
  let detail = $state<DetailDepense | null>(null);
  let charge = $state(false);
  let statut = $state<"repos" | "enregistrement" | "enregistre" | "erreur">("repos");
  let erreurEnregistrement = $state<string | null>(null);
  let vus = $state<Record<string, boolean>>({}); // champs quittés une fois (erreurs affichées après)
  let enAttente = $state<string[]>([]); // fichiers déposés avant que la dépense existe
  let apercu = $state<Uint8Array | null>(null);
  let versions = $state(0);
  let depot = $state<HTMLElement>();
  let survol = $state(false);

  const enForme = (s: SaisieDepense, nomFournisseur: string | null): Formulaire => ({
    date: s.date,
    fournisseur: nomFournisseur ?? s.fournisseur_nom ?? "",
    categorie_id: s.categorie_id,
    montant: s.montant_cents ? (s.montant_cents / 100).toFixed(2).replace(".", ",") : "",
    menage: pourcentChamp(s.menage_pcm),
    pro: pourcentChamp(s.pro_pcm),
    note: s.note ?? "",
  });

  // Chargement --------------------------------------------------------------------------------------
  $effect(() => {
    untrack(async () => {
      try {
        if (idInitial !== null) {
          const [d, enCours] = await Promise.all([api.depense(idInitial), api.lireEnCours(idInitial)]);
          detail = d;
          const x = d.depense;
          const base = enForme({ ...x, fournisseur_nom: x.fournisseur, id: x.id }, x.fournisseur);
          officiel = JSON.stringify(base);
          f = enCours ? { ...base, ...JSON.parse(enCours) } : base;
        } else if (initial) {
          f = enForme(initial, initial.fournisseur_nom);
          officiel = "";
        } else {
          f = vide();
        }
      } catch (e) {
        afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
        fermer();
      }
      charge = true;
    });
  });

  // Aperçu du premier reçu joint.
  const piece = $derived(detail?.pieces.find((p) => p.present) ?? null);
  $effect(() => {
    const p = piece;
    apercu = null;
    if (p) api.contenuPiece(p.id).then((o) => { if (piece?.id === p.id) apercu = o; }).catch(() => {});
  });

  // Valeurs lues et calcul en direct ---------------------------------------------------------------
  const categorie = $derived(categories.find((c) => c.id === f.categorie_id) ?? null);
  const fournisseur = $derived(fournisseurNomme(fournisseurs, f.fournisseur));
  const annee = $derived(annees.find((a) => a.annee === Number(f.date.slice(0, 4))));
  const montant = $derived(lireArgent(f.montant));
  const menage = $derived(lirePourcent(f.menage));
  const pro = $derived(lirePourcent(f.pro));
  const dateValide = $derived(/^\d{4}-\d{2}-\d{2}$/.test(f.date) && !Number.isNaN(Date.parse(f.date)));
  const erreurs = $derived({
    date: dateValide ? null : "Date au format AAAA-MM-JJ (ex. 2026-12-03).",
    fournisseur: null,
    categorie_id: categorie ? null : "Choisis une catégorie.",
    montant: montant === null ? "Montant illisible (ex. 123,45)." : montant === 0 ? "Le montant ne peut pas être 0." : null,
    menage: menage === null || menage === 0 ? "Pourcentage entre 0 et 100 (ex. 50)." : null,
    pro: pro === null ? "Pourcentage entre 0 et 100 (ex. 12,5 ou 1/8)." : null,
  } as Record<string, string | null>);
  const complete = $derived(Object.values(erreurs).every((e) => e === null));
  const resultat = $derived(
    montant !== null && menage !== null && pro !== null && categorie ? calcul(montant, menage, pro, categorie.deductible_pcm) : null,
  );
  const modifie = $derived(!nouvelleSaisie && charge && officiel !== "" && JSON.stringify(f) !== officiel);
  const nouveauFournisseur = $derived(f.fournisseur.trim() !== "" && !fournisseur);
  const residence = $derived(categorie?.groupe === "residence");

  function saisie(): SaisieDepense {
    return {
      id,
      date: f.date,
      fournisseur_id: fournisseur?.id ?? null,
      fournisseur_nom: f.fournisseur.trim() || null,
      categorie_id: f.categorie_id!,
      montant_cents: montant!,
      menage_pcm: menage!,
      pro_pcm: pro!,
      note: f.note.trim() || null,
    };
  }

  // Propositions : le fournisseur choisit la catégorie, la catégorie la part du ménage et le % pro.
  function proposer() {
    if (!categorie) return;
    const p = proposition(categorie, fournisseur, annee);
    f.menage = pourcentChamp(p.menage_pcm);
    f.pro = pourcentChamp(p.pro_pcm);
  }
  function choixFournisseur(e?: Event) {
    if (e?.type === "blur" && nouvelleSaisie) planifier();
    const x = fournisseurNomme(fournisseurs, f.fournisseur);
    if (x) {
      f.fournisseur = x.nom;
      if (x.categorie_id && x.categorie_id !== f.categorie_id) {
        f.categorie_id = x.categorie_id;
        proposer();
      }
    }
  }

  // Enregistrement ------------------------------------------------------------------------------------
  let minuterie: ReturnType<typeof setTimeout> | undefined;
  let file = Promise.resolve();

  $effect(() => {
    const instantane = JSON.stringify(f);
    if (!charge) return;
    untrack(() => {
      clearTimeout(minuterie);
      if (nouvelleSaisie) planifier();
      else if (id !== null) {
        minuterie = setTimeout(() => (file = file.then(() => garderEnCours(instantane))), 700);
      }
    });
  });

  /** Nouvelle dépense : enregistrement ~1 s après le dernier changement. Pas pendant qu'on tape le nom d'un
   *  nouveau fournisseur (sinon « Stu », « Studi »… deviendraient des fournisseurs) : à la sortie du champ. */
  function planifier() {
    clearTimeout(minuterie);
    if (!complete || JSON.stringify(f) === officiel) return;
    minuterie = setTimeout(() => {
      if (nouveauFournisseur && document.activeElement?.id === "saisie-fournisseur") return;
      file = file.then(enregistrerNouvelle);
    }, 900);
  }

  async function enregistrerNouvelle() {
    if (!complete || JSON.stringify(f) === officiel) return;
    const instantane = JSON.stringify(f);
    statut = "enregistrement";
    try {
      const nouvelId = await api.enregistrerDepense(saisie(), false);
      const cree = id === null;
      id = nouvelId;
      officiel = instantane;
      statut = "enregistre";
      erreurEnregistrement = null;
      if (cree && enAttente.length) {
        const chemins = enAttente;
        enAttente = [];
        await joindre(chemins);
      }
      change(id);
    } catch (e) {
      statut = "erreur";
      erreurEnregistrement = messageErreur(e);
    }
  }

  async function garderEnCours(instantane: string) {
    if (id === null) return;
    try {
      await api.ecrireEnCours(id, instantane === officiel ? null : instantane);
    } catch {
      /* sans gravité : les modifications restent à l'écran */
    }
  }

  async function enregistrerModifications() {
    vus = { date: true, categorie_id: true, montant: true, menage: true, pro: true };
    if (!complete || id === null) return;
    clearTimeout(minuterie);
    statut = "enregistrement";
    try {
      await api.enregistrerDepense(saisie(), true);
      officiel = JSON.stringify(f);
      statut = "enregistre";
      erreurEnregistrement = null;
      versions++;
      detail = await api.depense(id);
      change(id);
      afficher("Modifications enregistrées.");
    } catch (e) {
      statut = "erreur";
      erreurEnregistrement = messageErreur(e);
    }
  }

  async function annulerModifications() {
    if (id === null) return;
    clearTimeout(minuterie);
    f = JSON.parse(officiel);
    vus = {};
    await api.ecrireEnCours(id, null).catch(() => {});
  }

  async function supprimer() {
    if (id === null) { fermer(); return; }
    const x = id;
    clearTimeout(minuterie);
    try {
      await api.supprimer("depense", x);
      change(null);
      fermer();
      afficher("Dépense mise à la corbeille.", {
        action: { libelle: "Annuler", faire: () => api.restaurer("depense", x).then(() => change(x)).catch((e) => afficher(messageErreur(e), { ton: "erreur" })) },
      });
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    }
  }

  // Reçus ---------------------------------------------------------------------------------------------
  async function joindre(chemins: string[]) {
    if (id === null) {
      enAttente = [...enAttente, ...chemins];
      if (!complete) afficher("Le reçu sera joint dès que la dépense sera complète.");
      return;
    }
    try {
      for (const c of chemins) await api.joindrePiece(id, c);
      detail = await api.depense(id);
      change(id);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur", duree: 7000 });
    }
  }

  async function parcourir() {
    const r = await choisirFichiers({ multiple: true, filters: [{ name: "Reçus (PDF, photos)", extensions: ["pdf", "jpg", "jpeg", "png"] }] });
    if (r) joindre(Array.isArray(r) ? r : [r]);
  }

  async function detacher(pieceId: number) {
    if (id === null) return;
    try {
      await api.detacherPiece(id, pieceId);
      detail = await api.depense(id);
      change(id);
      afficher("Reçu retiré de la dépense (le fichier reste dans le dossier des pièces jointes).");
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  // Dépôt d'un fichier sur la zone du reçu (le glisser-déposer de Windows passe par App.svelte).
  $effect(() => {
    const el = depot;
    if (!el) return;
    const recu = (e: Event) => joindre((e as CustomEvent<string[]>).detail);
    const sur = (e: Event) => (survol = (e as CustomEvent<boolean>).detail);
    el.addEventListener("depot-recu", recu);
    el.addEventListener("survol-recu", sur);
    return () => { el.removeEventListener("depot-recu", recu); el.removeEventListener("survol-recu", sur); };
  });

  function raccourcis(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && modifie) {
      e.preventDefault();
      enregistrerModifications();
    }
  }

  const titre = $derived(
    !charge ? "Dépense" : id === null && nouvelleSaisie ? "Nouvelle dépense" : f.fournisseur || categorie?.nom || "Dépense",
  );
  const sousTitre = $derived(charge && dateValide ? `${dateLongue(f.date)}${categorie ? ` · ${categorie.nom}` : ""}` : undefined);
  const erreurDe = (k: string) => (vus[k] ? erreurs[k] : null);
  const actives = $derived(categories.filter((c) => !c.archivee || c.id === f.categorie_id));
</script>

<svelte:window onkeydown={raccourcis} />

{#snippet champ(cle: string, libelle: string, aide?: string)}
  {#if erreurDe(cle)}
    <p id="saisie-{cle}-aide" class="text-xs text-danger">{erreurDe(cle)}</p>
  {:else if aide}
    <p id="saisie-{cle}-aide" class="text-xs text-doux">{aide}</p>
  {/if}
{/snippet}

<Panneau {titre} {sousTitre} {fermer}>
  {#if !charge}
    <p class="text-sm text-doux">Chargement…</p>
  {:else}
    <form class="flex flex-col gap-5" onsubmit={(e) => { e.preventDefault(); if (modifie) enregistrerModifications(); }} novalidate>
      {#if modifie}
        <div class="flex flex-col gap-2.5 rounded-xl border border-alerte/40 bg-alerte-doux px-3 py-2.5 text-sm text-alerte" role="status">
          <p>Modifications en cours : elles ne remplacent la dépense qu'avec « Enregistrer les modifications » (Ctrl+S).</p>
          <div class="flex flex-wrap gap-2">
            <Bouton variante="principal" onclick={enregistrerModifications} disabled={statut === "enregistrement"}>
              <Check size={16} aria-hidden="true" /> Enregistrer les modifications
            </Bouton>
            <Bouton variante="secondaire" onclick={annulerModifications}><X size={16} aria-hidden="true" /> Annuler les modifications</Bouton>
          </div>
        </div>
      {/if}

      <!-- Reçu : zone de dépôt (glisser un fichier ici l'attache à cette dépense) -->
      <section aria-label="Reçu">
        <div
          bind:this={depot}
          data-depot-recu
          class="rounded-xl border-2 border-dashed p-3 transition-colors duration-150 {survol ? 'border-accent bg-accent-doux' : 'border-contour'}"
        >
          {#if piece}
            <ApercuRecu octets={apercu} nom={piece.nom} hauteur={220} />
          {/if}
          {#if detail && detail.pieces.length}
            <ul class="mt-2 flex flex-col gap-1">
              {#each detail.pieces as p (p.id)}
                <li class="flex items-center gap-2 text-sm">
                  <Paperclip size={15} class="shrink-0 text-doux" aria-hidden="true" />
                  <button type="button" class="min-w-0 flex-1 truncate text-left hover:text-accent disabled:text-doux" disabled={!p.present}
                    onclick={() => api.ouvrirPiece(p.id).catch((e) => afficher(messageErreur(e), { ton: "erreur" }))}>{p.nom}</button>
                  {#if p.a_confirmer}<span class="text-xs font-medium text-alerte">À confirmer</span>{/if}
                  <BoutonIcone libelle="Retirer ce reçu de la dépense" onclick={() => detacher(p.id)}><Unlink size={16} /></BoutonIcone>
                </li>
              {/each}
            </ul>
          {/if}
          {#each enAttente as c (c)}
            <p class="mt-1 flex items-center gap-2 text-sm text-doux"><Paperclip size={15} aria-hidden="true" /> <span class="truncate">{c.split(/[\\/]/).pop()}</span> (en attente)</p>
          {/each}
          <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p class="text-sm text-doux">
              {detail?.pieces.length || enAttente.length ? "Glisse un autre fichier ici pour l'ajouter." : "Glisse le reçu ici (PDF ou photo)."}
            </p>
            <Bouton variante="secondaire" onclick={parcourir}><FilePlus size={16} aria-hidden="true" /> Joindre un fichier</Bouton>
          </div>
        </div>
      </section>

      <div class="grid grid-cols-2 gap-x-3 gap-y-4">
        <div class="flex flex-col gap-1.5">
          <label for="saisie-date" class="text-sm font-medium">Date</label>
          <input id="saisie-date" type="date" bind:value={f.date} onblur={() => (vus.date = true)}
            aria-invalid={!!erreurDe("date")} aria-describedby={erreurDe("date") ? "saisie-date-aide" : undefined}
            class="chiffres min-h-10 rounded-lg border bg-carte px-3 text-sm outline-none focus:border-accent {erreurDe('date') ? 'border-danger' : 'border-contour'}" />
          {@render champ("date", "Date")}
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="saisie-fournisseur" class="text-sm font-medium">Fournisseur</label>
          <input id="saisie-fournisseur" list="saisie-fournisseurs" autocomplete="off" bind:value={f.fournisseur}
            onchange={choixFournisseur} onblur={choixFournisseur}
            aria-describedby={nouveauFournisseur ? "saisie-fournisseur-aide" : undefined}
            class="min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
          <datalist id="saisie-fournisseurs">
            {#each fournisseurs.filter((x) => x.actif) as x (x.id)}<option value={x.nom}></option>{/each}
          </datalist>
          {#if nouveauFournisseur}<p id="saisie-fournisseur-aide" class="text-xs text-doux">Nouveau fournisseur : l'app retiendra sa catégorie.</p>{/if}
        </div>
        <div class="col-span-2 flex flex-col gap-1.5">
          <label for="saisie-categorie" class="text-sm font-medium">Catégorie</label>
          <select id="saisie-categorie" bind:value={f.categorie_id} onchange={proposer} onblur={() => (vus.categorie_id = true)}
            aria-invalid={!!erreurDe("categorie_id")} aria-describedby={erreurDe("categorie_id") ? "saisie-categorie_id-aide" : undefined}
            class="min-h-10 rounded-lg border bg-carte px-2.5 text-sm outline-none focus:border-accent {erreurDe('categorie_id') ? 'border-danger' : 'border-contour'}">
            <option value={null} disabled>Choisir…</option>
            <optgroup label="Entreprise">
              {#each actives.filter((c) => c.groupe !== "residence") as c (c.id)}<option value={c.id}>{c.nom}{c.archivee ? " (archivée)" : ""}</option>{/each}
            </optgroup>
            <optgroup label="Résidence (bureau à domicile)">
              {#each actives.filter((c) => c.groupe === "residence") as c (c.id)}<option value={c.id}>{c.nom}{c.archivee ? " (archivée)" : ""}</option>{/each}
            </optgroup>
          </select>
          {@render champ("categorie_id", "Catégorie")}
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="saisie-montant" class="text-sm font-medium">Montant du document</label>
          <div class="relative">
            <input id="saisie-montant" inputmode="decimal" autocomplete="off" bind:value={f.montant} onblur={() => (vus.montant = true)}
              aria-invalid={!!erreurDe("montant")} aria-describedby="saisie-montant-aide"
              class="chiffres min-h-10 w-full rounded-lg border bg-carte pl-3 pr-8 text-right text-sm outline-none focus:border-accent {erreurDe('montant') ? 'border-danger' : 'border-contour'}" />
            <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">$</span>
          </div>
          {@render champ("montant", "Montant", residence ? "La facture complète, taxes comprises." : "Taxes comprises.")}
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="saisie-menage" class="text-sm font-medium">Ma part du ménage</label>
          <div class="relative">
            <input id="saisie-menage" inputmode="decimal" autocomplete="off" bind:value={f.menage} onblur={() => (vus.menage = true)}
              aria-invalid={!!erreurDe("menage")} aria-describedby={erreurDe("menage") ? "saisie-menage-aide" : undefined}
              class="chiffres min-h-10 w-full rounded-lg border bg-carte pl-3 pr-8 text-right text-sm outline-none focus:border-accent {erreurDe('menage') ? 'border-danger' : 'border-contour'}" />
            <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">%</span>
          </div>
          {@render champ("menage", "Ménage")}
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="saisie-pro" class="text-sm font-medium">{residence ? "Bureau à domicile" : "Usage pro"}</label>
          <div class="relative">
            <input id="saisie-pro" inputmode="decimal" autocomplete="off" bind:value={f.pro} onblur={() => (vus.pro = true)}
              aria-invalid={!!erreurDe("pro")} aria-describedby={erreurDe("pro") || residence ? "saisie-pro-aide" : undefined}
              class="chiffres min-h-10 w-full rounded-lg border bg-carte pl-3 pr-8 text-right text-sm outline-none focus:border-accent {erreurDe('pro') ? 'border-danger' : 'border-contour'}" />
            <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">%</span>
          </div>
          {@render champ("pro", "Pro", residence && annee ? `Proportion du bureau en ${annee.annee} : ${pourcent(annee.bureau_pcm)}.` : undefined)}
        </div>
      </div>

      <section aria-label="Calcul de la part déductible" class="chiffres flex flex-col gap-1.5 rounded-xl bg-fond px-4 py-3 text-sm">
        {#if resultat && montant !== null && menage !== null && pro !== null && categorie}
          <div class="flex justify-between gap-4"><span class="text-doux">Ma part ({argent(montant)} × {pourcent(menage)})</span><span>{argent(resultat.maPart)}</span></div>
          <div class="flex justify-between gap-4 text-doux"><span>{residence ? "Bureau à domicile" : "Usage pro"}</span><span>× {pourcent(pro)}</span></div>
          {#if categorie.deductible_pcm !== 100000}
            <div class="flex justify-between gap-4 text-doux"><span>Règle de la catégorie</span><span>× {pourcent(categorie.deductible_pcm)}</span></div>
          {/if}
          <div class="mt-1 flex justify-between gap-4 border-t border-contour pt-2 text-base font-semibold text-succes"><span>Déductible</span><span>{argent(resultat.deductible)}</span></div>
        {:else}
          <p class="text-doux">La part déductible s'affiche dès que le montant et la catégorie sont remplis.</p>
        {/if}
      </section>

      <div class="flex flex-col gap-1.5">
        <label for="saisie-note" class="text-sm font-medium">Note <span class="font-normal text-doux">(facultative)</span></label>
        <textarea id="saisie-note" rows="2" bind:value={f.note}
          class="rounded-lg border border-contour bg-carte px-3 py-2 text-sm outline-none focus:border-accent"></textarea>
      </div>

      {#if id !== null && !nouvelleSaisie}
        <section aria-label="Historique">
          <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-doux">Historique</h3>
          {#key versions}<Historique entite="depense" id={id} />{/key}
        </section>
      {/if}
      {#if detail?.qb_compte}<p class="text-xs text-doux">Importée de QuickBooks (compte « {detail.qb_compte} »).</p>{/if}
    </form>
  {/if}

  {#snippet pied()}
    <div class="flex flex-col gap-2">
      {#if erreurEnregistrement}<p class="text-sm text-danger" role="alert">{erreurEnregistrement}</p>{/if}
      <div class="flex flex-wrap items-center gap-2">
        {#if !modifie}
          <span class="flex min-h-10 flex-1 items-center gap-1.5 text-sm text-doux" aria-live="polite">
            {#if statut === "enregistrement"}<LoaderCircle size={15} class="animate-spin" aria-hidden="true" /> Enregistrement…
            {:else if nouvelleSaisie && id !== null}<Check size={15} class="text-succes" aria-hidden="true" /> Enregistrée
            {:else if nouvelleSaisie}{complete ? "" : "S'enregistre dès que date, catégorie et montant sont remplis."}{/if}
          </span>
          {#if nouvelleSaisie}
            <Bouton variante="secondaire" onclick={nouvelle} disabled={id === null}><FilePlus size={16} aria-hidden="true" /> Nouvelle dépense</Bouton>
          {/if}
          {#if id !== null && !nouvelleSaisie}
            <span class="flex-1"></span>
          {/if}
        {/if}
        {#if id !== null && !modifie}
          <BoutonIcone libelle="Dupliquer (même dépense le mois suivant)" onclick={() => dupliquer(saisie())}><Copy size={17} /></BoutonIcone>
        {/if}
        {#if !modifie}
          <BoutonIcone libelle={id === null ? "Abandonner cette saisie" : "Mettre à la corbeille"} onclick={supprimer}><Trash2 size={17} /></BoutonIcone>
        {/if}
      </div>
    </div>
  {/snippet}
</Panneau>
