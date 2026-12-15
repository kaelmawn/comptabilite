<script lang="ts">
  // « Reçus à valider » (lot 3) : on dépose plusieurs reçus d'un coup ; l'app lit le fournisseur, la date et
  // le montant, prépare une dépense par reçu et n'enregistre rien avant sa validation.
  import { open as choisirFichiers } from "@tauri-apps/plugin-dialog";
  import { ArrowLeft, Check, CircleAlert, LoaderCircle, RotateCcw, Trash2, Upload } from "@lucide/svelte";
  import { api, messageErreur, type AnneeFiscale, type SaisieDepense } from "../lib/api";
  import { argent, dateCourte } from "../lib/format";
  import { afficher } from "../lib/messages.svelte";
  import { nav, ouvrir } from "../lib/navigation.svelte";
  import {
    apprendreDesPieces, categories, charger, dejaInscriteId, deposer, etat, file, fournisseurDe, lireCents,
    listeFournisseurs, oublierIndex, relire, type Etat, type Recu,
  } from "../lib/recus.svelte";
  import { calcul, fournisseurNomme, proposition } from "../lib/saisie";
  import ApercuRecu from "../lib/ui/ApercuRecu.svelte";
  import Bouton from "../lib/ui/Bouton.svelte";
  import EtatVide from "../lib/ui/EtatVide.svelte";
  import Pastille from "../lib/ui/Pastille.svelte";

  let annees = $state<AnneeFiscale[]>([]);
  let selection = $state<number | null>(null);
  let apercu = $state<Uint8Array | null>(null);
  let occupe = $state(false);

  $effect(() => {
    charger().then(() => { apprendreDesPieces(); });
    api.annees().then((a) => (annees = a)).catch(() => {});
  });

  const recus = $derived(file.recus);
  const etats = $derived(new Map(recus.map((r) => [r.id, etat(r)])));
  const compte = (e: Etat) => recus.filter((r) => etats.get(r.id) === e).length;
  const prets = $derived(recus.filter((r) => r.coche && etats.get(r.id) === "pret"));
  const choisi = $derived(recus.find((r) => r.id === selection) ?? null);

  // Le premier reçu à regarder s'ouvre à droite ; sinon le premier de la liste.
  $effect(() => {
    if (selection !== null && recus.some((r) => r.id === selection)) return;
    selection = (recus.find((r) => ["montant", "fournisseur"].includes(etats.get(r.id)!)) ?? recus[0])?.id ?? null;
  });

  $effect(() => {
    const r = choisi;
    apercu = null;
    if (r) api.contenuRecu(r.id).then((o) => { if (selection === r.id) apercu = o; }).catch(() => {});
  });

  function saisieDe(r: Recu): SaisieDepense | null {
    const cat = categories.find((c) => c.id === r.choix.categorie_id);
    const montant = lireCents(r.choix.montant);
    if (!cat || montant === null || !r.choix.date) return null;
    const f = fournisseurDe(r.choix.fournisseur_id);
    const p = proposition(cat, f, annees.find((a) => a.annee === Number(r.choix.date.slice(0, 4))));
    return {
      id: null, date: r.choix.date, fournisseur_id: r.choix.fournisseur_id,
      fournisseur_nom: r.choix.fournisseur_nom.trim() || null, categorie_id: cat.id, montant_cents: montant, ...p, note: null,
    };
  }
  function deductible(r: Recu): number | null {
    const s = saisieDe(r);
    const cat = categories.find((c) => c.id === r.choix.categorie_id);
    return s && cat ? calcul(s.montant_cents, s.menage_pcm, s.pro_pcm, cat.deductible_pcm).deductible : null;
  }

  function choisirFournisseur(r: Recu, nom: string) {
    r.choix.fournisseur_nom = nom;
    const f = fournisseurNomme(listeFournisseurs(), nom);
    r.choix.fournisseur_id = f?.id ?? null;
    if (f?.categorie_id) r.choix.categorie_id = f.categorie_id;
  }
  /** Un nouveau fournisseur devient « connu » dès que sa catégorie est choisie (il sera créé à la validation). */
  function choisirCategorie(r: Recu, id: number) {
    r.choix.categorie_id = id;
  }

  async function valider(liste: Recu[]) {
    if (occupe) return;
    occupe = true;
    let n = 0;
    let derniere: number | null = null;
    for (const r of liste) {
      const s = saisieDe(r);
      if (!s) continue;
      try {
        derniere = await api.validerRecu(r.id, s);
        n++;
      } catch (e) {
        afficher(`${r.nom} : ${messageErreur(e)}`, { ton: "erreur", duree: 8000 });
      }
    }
    occupe = false;
    if (n) {
      oublierIndex();
      await charger();
      const id = derniere;
      afficher(n > 1 ? `${n} dépenses inscrites.` : "Dépense inscrite.", n === 1 && id !== null ? { action: { libelle: "Voir", faire: () => ouvrir({ genre: "depense", id }, liste[0].choix.date) } } : {});
    }
  }

  /** Un reçu « nouveau fournisseur » ou à vérifier se valide seul, depuis le panneau, une fois corrigé. */
  const validable = (r: Recu) => saisieDe(r) !== null && (r.choix.fournisseur_id !== null || r.choix.fournisseur_nom.trim() !== "");

  async function retirer(r: Recu) {
    try {
      await api.retirerRecu(r.id);
      await charger();
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  async function parcourir() {
    const r = await choisirFichiers({ multiple: true, filters: [{ name: "Reçus (PDF, photos)", extensions: ["pdf", "jpg", "jpeg", "png"] }] });
    if (r) deposer(Array.isArray(r) ? r : [r]);
  }

  const PASTILLES: Record<Etat, { ton: "succes" | "alerte" | "neutre" | "danger"; texte: string }> = {
    pret: { ton: "succes", texte: "Prêt" },
    montant: { ton: "alerte", texte: "Montant à vérifier" },
    fournisseur: { ton: "alerte", texte: "Nouveau fournisseur" },
    deja: { ton: "neutre", texte: "Déjà inscrite" },
    lecture: { ton: "neutre", texte: "Lecture…" },
    erreur: { ton: "danger", texte: "Illisible" },
  };
  const pastille = (r: Recu) => {
    const e = etats.get(r.id)!;
    if (e === "fournisseur" && r.choix.fournisseur_nom && fournisseurNomme(listeFournisseurs(), r.choix.fournisseur_nom))
      return { ton: "alerte" as const, texte: "Catégorie à choisir" };
    if (e === "fournisseur" && r.lu?.fournisseur_id !== null && !r.lu?.fournisseur_sur)
      return { ton: "alerte" as const, texte: "Fournisseur à confirmer" };
    return PASTILLES[e];
  };
  const entreprise = $derived(categories.filter((c) => !c.archivee && c.groupe !== "residence"));
  const residence = $derived(categories.filter((c) => !c.archivee && c.groupe === "residence"));
</script>

<div class="mx-auto flex max-w-[1400px] flex-col gap-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <button type="button" class="inline-flex min-h-8 items-center gap-1 text-sm font-medium text-accent hover:underline" onclick={() => (nav.ecran = "depenses")}>
        <ArrowLeft size={15} aria-hidden="true" /> Dépenses
      </button>
      <h1 class="text-[28px] font-bold tracking-tight">Reçus à valider</h1>
    </div>
    <Bouton variante="principal" disabled={!prets.length || occupe} onclick={() => valider(prets)}>
      {#if occupe}<LoaderCircle size={16} class="animate-spin" aria-hidden="true" />{:else}<Check size={16} aria-hidden="true" />{/if}
      Valider {prets.length > 1 ? `les ${prets.length} prêts` : prets.length === 1 ? "le reçu prêt" : "les prêts"}
    </Bouton>
  </header>

  <div data-zone-recus class="flex flex-wrap items-center gap-4 rounded-carte border-2 border-dashed border-accent/50 bg-carte px-5 py-4">
    <Upload size={28} class="shrink-0 text-accent" aria-hidden="true" />
    <div class="min-w-60 flex-1 text-[15px]">
      <strong>Glisse tes reçus ici</strong>, autant que tu veux d'un coup (PDF, photos JPG ou PNG)
      <p class="mt-0.5 text-sm text-doux">L'app lit le fournisseur, la date et le montant sur ton ordinateur, puis prépare chaque dépense. Rien n'est enregistré avant ta validation.</p>
    </div>
    <Bouton variante="secondaire" onclick={parcourir}>Choisir des fichiers</Bouton>
  </div>

  {#if recus.length}
    <p class="chiffres text-sm text-doux" role="status">
      {recus.length} reçu{recus.length > 1 ? "s" : ""}
      {#if compte("lecture")} · {compte("lecture")} en lecture{/if}
      {#if compte("pret")} · <strong class="text-succes">{compte("pret")} prêt{compte("pret") > 1 ? "s" : ""}</strong>{/if}
      {#if compte("montant") + compte("fournisseur")} · <strong class="text-alerte">{compte("montant") + compte("fournisseur")} à vérifier</strong>{/if}
      {#if compte("deja")} · {compte("deja")} déjà inscrite{compte("deja") > 1 ? "s" : ""} (à retirer){/if}
      {#if file.apprentissage} · <span class="text-doux">{file.apprentissage}</span>{/if}
    </p>
  {/if}

  {#if !file.charge}
    <p class="py-10 text-center text-sm text-doux">Chargement…</p>
  {:else if !recus.length}
    <section class="rounded-carte border border-contour bg-carte shadow-carte">
      <EtatVide titre="Aucun reçu en attente">
        Glisse des reçus n'importe où dans l'app : ils arrivent ici.
      </EtatVide>
    </section>
  {:else}
    <div class="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-label="Reçus lus" class="overflow-hidden rounded-carte border border-contour bg-carte shadow-carte">
        <div class="overflow-x-auto">
          <table class="chiffres w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-contour text-left text-[13px] text-doux">
                <th scope="col" class="w-10 px-3 py-2.5"><span class="sr-only">À valider</span></th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Fournisseur et fichier</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Date</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">Catégorie</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold">Montant</th>
                <th scope="col" class="px-3 py-2.5 text-right font-semibold">Déductible</th>
                <th scope="col" class="px-3 py-2.5 font-semibold">État</th>
              </tr>
            </thead>
            <tbody>
              {#each recus as r (r.id)}
                {@const e = etats.get(r.id)}
                {@const p = pastille(r)}
                {@const ded = deductible(r)}
                <tr
                  onclick={() => (selection = r.id)}
                  aria-selected={selection === r.id}
                  class="cursor-pointer border-b border-survol transition-colors duration-150 last:border-0 {selection === r.id ? 'bg-accent-doux' : 'hover:bg-fond'} {e === 'deja' ? 'text-doux' : ''}"
                >
                  <td class="px-3 py-2 text-center">
                    <input type="checkbox" class="size-[18px] accent-[var(--accent)]" bind:checked={r.coche} disabled={e !== "pret"}
                      aria-label="Valider {r.nom}" onclick={(ev) => ev.stopPropagation()} />
                  </td>
                  <td class="max-w-56 px-3 py-2">
                    <button type="button" class="block w-full min-w-0 text-left" onclick={() => (selection = r.id)}>
                      <span class="block truncate font-semibold">{r.choix.fournisseur_nom || (e === "lecture" ? "…" : "Fournisseur inconnu")}</span>
                      <span class="block truncate text-xs text-doux">{r.nom}</span>
                    </button>
                  </td>
                  <td class="whitespace-nowrap px-3 py-2">{r.choix.date ? dateCourte(r.choix.date, nav.annee) : "—"}</td>
                  <td class="max-w-44 px-3 py-2">
                    {#if e === "fournisseur" && r.choix.categorie_id === null}
                      <select aria-label="Catégorie de {r.nom}" onclick={(ev) => ev.stopPropagation()} onchange={(ev) => choisirCategorie(r, Number(ev.currentTarget.value))}
                        class="min-h-9 w-full min-w-[7.5rem] max-w-40 rounded-md border border-alerte/50 bg-alerte-doux px-2 text-sm text-alerte">
                        <option value="" selected disabled>Choisir…</option>
                        <optgroup label="Entreprise">{#each entreprise as c (c.id)}<option value={c.id}>{c.nom}</option>{/each}</optgroup>
                        <optgroup label="Résidence">{#each residence as c (c.id)}<option value={c.id}>{c.nom}</option>{/each}</optgroup>
                      </select>
                    {:else}
                      <span class="block truncate">{categories.find((c) => c.id === r.choix.categorie_id)?.nom ?? "—"}</span>
                    {/if}
                  </td>
                  <td class="whitespace-nowrap px-3 py-2 text-right">
                    {#if lireCents(r.choix.montant) !== null}
                      <span class={e === "montant" ? "rounded bg-alerte-doux px-1.5 py-0.5 font-semibold text-alerte" : ""}>{argent(lireCents(r.choix.montant)!)}</span>
                    {:else}—{/if}
                  </td>
                  <td class="whitespace-nowrap px-3 py-2 text-right">{ded !== null ? argent(ded) : "—"}</td>
                  <td class="px-3 py-2">
                    <Pastille ton={p.ton}>
                      {#if e === "lecture" && file.enLecture === r.id}<LoaderCircle size={13} class="animate-spin" aria-hidden="true" />
                      {:else if e === "pret"}<Check size={13} aria-hidden="true" />
                      {:else if e !== "deja" && e !== "lecture"}<CircleAlert size={13} aria-hidden="true" />{/if}
                      {p.texte}
                    </Pastille>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="border-t border-contour px-4 py-3 text-[13px] text-doux">
          Clique une ligne pour voir le reçu et corriger. La catégorie, la part du ménage et le % pro viennent du fournisseur.
        </p>
      </section>

      {#if choisi}
        {@const r = choisi}
        {@const e = etats.get(r.id)}
        {@const ded = deductible(r)}
        {@const s = saisieDe(r)}
        <aside aria-label="Reçu {r.nom}" class="sticky top-0 flex flex-col gap-4 rounded-carte border border-contour bg-carte px-5 py-4 shadow-carte">
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <h2 class="truncate text-[17px] font-semibold tracking-tight">{r.choix.fournisseur_nom || "Fournisseur inconnu"}</h2>
              <p class="truncate text-sm text-doux">{r.nom}{r.source === "ocr" ? " · lu par OCR" : ""}</p>
            </div>
            <Pastille ton={pastille(r).ton}>{pastille(r).texte}</Pastille>
          </div>

          <ApercuRecu octets={apercu} nom={r.nom} boite={e === "montant" ? r.lu?.boite : null} hauteur={300} />

          {#if e === "erreur"}
            <p class="rounded-xl bg-danger-doux px-3 py-2.5 text-sm text-danger">{r.erreur}</p>
          {:else if e === "deja"}
            {@const d = dejaInscriteId(r)}
            <p class="rounded-xl bg-survol px-3 py-2.5 text-sm">
              {r.depense_existante !== null ? "Ce fichier est déjà joint à une dépense." : "Une dépense du même fournisseur, du même montant et à quelques jours près est déjà inscrite."}
              {#if d !== null}<button type="button" class="ml-1 font-medium text-accent hover:underline" onclick={() => ouvrir({ genre: "depense", id: d }, r.choix.date)}>Voir la dépense</button>{/if}
            </p>
          {:else if e === "montant" && r.lu?.raison}
            <p class="rounded-xl bg-alerte-doux px-3 py-2.5 text-sm text-alerte">{r.lu.raison}</p>
          {:else if e === "fournisseur"}
            <p class="rounded-xl bg-alerte-doux px-3 py-2.5 text-sm text-alerte">
              {r.lu?.fournisseur_id !== null && !r.lu?.fournisseur_sur && !r.choix.fournisseur_id
                ? "Fournisseur pas certain : vérifie le nom proposé."
                : "Choisis la catégorie une fois : l'app s'en souviendra pour les prochains reçus de ce fournisseur."}
            </p>
          {/if}

          {#if e !== "lecture"}
            <div class="grid grid-cols-2 gap-3">
              <div class="flex flex-col gap-1.5">
                <label for="recu-date" class="text-sm font-medium">Date</label>
                <input id="recu-date" type="date" bind:value={r.choix.date} class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
              </div>
              <div class="flex flex-col gap-1.5">
                <label for="recu-fournisseur" class="text-sm font-medium">Fournisseur</label>
                <input id="recu-fournisseur" list="recu-fournisseurs" autocomplete="off" value={r.choix.fournisseur_nom}
                  oninput={(ev) => choisirFournisseur(r, ev.currentTarget.value)}
                  class="min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
                <datalist id="recu-fournisseurs">{#each listeFournisseurs().filter((x) => x.actif) as x (x.id)}<option value={x.nom}></option>{/each}</datalist>
              </div>
              <div class="flex flex-col gap-1.5">
                <label for="recu-categorie" class="text-sm font-medium">Catégorie</label>
                <select id="recu-categorie" value={r.choix.categorie_id} onchange={(ev) => choisirCategorie(r, Number(ev.currentTarget.value))}
                  class="min-h-10 rounded-lg border bg-carte px-2.5 text-sm outline-none focus:border-accent {r.choix.categorie_id === null ? 'border-alerte' : 'border-contour'}">
                  <option value={null} disabled>Choisir…</option>
                  <optgroup label="Entreprise">{#each entreprise as c (c.id)}<option value={c.id}>{c.nom}</option>{/each}</optgroup>
                  <optgroup label="Résidence">{#each residence as c (c.id)}<option value={c.id}>{c.nom}</option>{/each}</optgroup>
                </select>
              </div>
              <div class="flex flex-col gap-1.5">
                <label for="recu-montant" class="text-sm font-medium">Montant</label>
                <div class="relative">
                  <input id="recu-montant" inputmode="decimal" autocomplete="off" bind:value={r.choix.montant}
                    class="chiffres min-h-10 w-full rounded-lg border bg-carte pl-3 pr-8 text-right text-sm outline-none focus:border-accent {e === 'montant' ? 'border-alerte bg-alerte-doux' : 'border-contour'}" />
                  <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-doux">$</span>
                </div>
                {#if r.lu?.montant_calcule != null && lireCents(r.choix.montant) !== r.lu.montant_calcule}
                  <button type="button" class="min-h-9 rounded-lg border border-contour px-2.5 text-[13px] font-medium text-accent hover:bg-survol"
                    onclick={() => (r.choix.montant = (r.lu!.montant_calcule! / 100).toFixed(2).replace(".", ","))}>
                    Utiliser {argent(r.lu.montant_calcule)}
                  </button>
                {/if}
              </div>
            </div>
            {#if s && ded !== null}
              <p class="chiffres text-sm text-doux">
                Ma part {argent(calcul(s.montant_cents, s.menage_pcm, 100000, 100000).maPart)} · déductible <strong class="text-succes">{argent(ded)}</strong>
                ({s.menage_pcm !== 100000 ? `ménage ${s.menage_pcm / 1000} %, ` : ""}pro {s.pro_pcm / 1000} %, modifiable après validation)
              </p>
            {/if}
          {/if}

          <div class="flex flex-wrap gap-2">
            {#if e !== "lecture" && e !== "erreur"}
              <Bouton variante="principal" disabled={!validable(r) || occupe} onclick={() => valider([r])}>
                <Check size={16} aria-hidden="true" /> {e === "deja" ? "Inscrire quand même" : "Valider ce reçu"}
              </Bouton>
            {/if}
            {#if e === "erreur" || (e !== "lecture" && r.lu)}
              <Bouton variante="secondaire" onclick={() => relire(r.id)} titre="Relire le reçu"><RotateCcw size={16} aria-hidden="true" /> Relire</Bouton>
            {/if}
            <Bouton variante="danger" onclick={() => retirer(r)}><Trash2 size={16} aria-hidden="true" /> Retirer</Bouton>
          </div>
        </aside>
      {/if}
    </div>
  {/if}
</div>
