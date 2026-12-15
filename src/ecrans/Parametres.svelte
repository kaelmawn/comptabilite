<script lang="ts">
  import { untrack } from "svelte";
  import { getVersion } from "@tauri-apps/api/app";
  import { ask, open } from "@tauri-apps/plugin-dialog";
  import { openPath, openUrl } from "@tauri-apps/plugin-opener";
  import { CircleAlert, CircleCheck, Download, Eye, EyeOff, ExternalLink, FolderOpen, Monitor, Moon, RefreshCw, RotateCcw, Sun, Trash2 } from "@lucide/svelte";
  import { api, messageErreur, type AnneeFiscale, type CodePaiement, type Copie, type ElementCorbeille, type EtatSauvegarde, type Organisme } from "../lib/api";
  import { nav, prendreAction } from "../lib/navigation.svelte";
  import { apparence, appliquer, type Theme } from "../lib/apparence.svelte";
  import { argent, date, lireArgent, lirePourcent, pourcentChamp, taille } from "../lib/format";
  import { installerMaj, maj, verifierMaj } from "../lib/maj.svelte";
  import { afficher } from "../lib/messages.svelte";
  import Bouton from "../lib/ui/Bouton.svelte";
  import Carte from "../lib/ui/Carte.svelte";
  import Champ from "../lib/ui/Champ.svelte";

  let { dossier }: { dossier: string } = $props();

  let p = $state<Record<string, string>>({});
  let annees = $state<AnneeFiscale[]>([]);
  let anneeChoisie = $state<number | null>(null);
  let etatSauv = $state<EtatSauvegarde | null>(null);
  let copies = $state<Copie[]>([]);
  let corbeille = $state<ElementCorbeille[]>([]);
  let sauvegardeEnCours = $state(false);
  let version = $state("");

  const annee = $derived(annees.find((a) => a.annee === anneeChoisie) ?? null);

  async function charger() {
    [p, annees, etatSauv, copies, corbeille, codes] = await Promise.all([
      api.parametres(), api.annees(), api.etatSauvegarde(), api.copies(), api.corbeille(), api.codes(),
    ]);
    const courante = new Date().getFullYear();
    if (anneeChoisie === null && annees.length) anneeChoisie = annees.some((a) => a.annee === courante) ? courante : annees[0].annee;
    if (anneeCodes === null) anneeCodes = courante;
  }

  // Section demandée par le tableau de bord (taux à confirmer, codes) : on y va une fois la page chargée.
  $effect(() => {
    if (nav.action?.genre !== "parametres") return;
    const a = prendreAction(["parametres"]);
    if (a) setTimeout(() => document.getElementById(a.section)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  });

  // Codes de paiement des acomptes ---------------------------------------------------------------
  let codes = $state<CodePaiement[]>([]);
  let anneeCodes = $state<number | null>(null);
  let codesVisibles = $state(false);
  const ORGANISMES_CODES: { id: Organisme; nom: string }[] = [
    { id: "TVQ", nom: "TVQ (Revenu Québec)" }, { id: "RQ", nom: "Impôt du Québec" }, { id: "ARC", nom: "Impôt fédéral (ARC)" },
  ];
  const codeDe = (o: Organisme) => codes.find((c) => c.annee === anneeCodes && c.organisme === o)?.code ?? "";
  async function enregistrerCode(o: Organisme, texte: string) {
    if (anneeCodes === null || texte.trim() === codeDe(o)) return;
    try {
      await api.enregistrerCode(anneeCodes, o, texte.trim() || null);
      codes = await api.codes();
      afficher(texte.trim() ? "Code enregistré." : "Code effacé.");
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }
  $effect(() => {
    charger();
    getVersion().then((v) => (version = v));
    untrack(() => { if (!maj.info && !maj.verification) verifierMaj(); });
  });

  const sections = [
    ["annee", "Année fiscale"], ["acomptes", "Acomptes"], ["entreprise", "Entreprise et factures"], ["contacts", "Contacts"], ["sauvegarde", "Sauvegarde"],
    ["apparence", "Apparence"], ["corbeille", "Corbeille"], ["maj", "Mises à jour"],
  ] as const;

  // Paramètres simples ------------------------------------------------------------------------
  async function ecrire(cle: string, valeur: string) {
    await api.ecrireParametre(cle, valeur);
    p[cle] = valeur.trim();
  }
  async function ecrireArgent(cle: string, texte: string) {
    const c = lireArgent(texte);
    if (c === null || c < 0) throw "Entrez un montant, par exemple 55 ou 55,00.";
    await ecrire(cle, String(c));
  }

  // Année fiscale -----------------------------------------------------------------------------
  type ChampAnnee = { cle: keyof AnneeFiscale; libelle: string; aide?: string; sorte: "pcm" | "cents" };
  const champsAnnee: { titre: string; champs: ChampAnnee[] }[] = [
    {
      titre: "Impôt et bureau à domicile",
      champs: [
        { cle: "taux_global_pcm", libelle: "Taux global d'impôt", sorte: "pcm",
          aide: "Impôt fédéral + Québec + RRQ, RQAP, FSS, sur le bénéfice net. Approximatif, pas un taux marginal." },
        { cle: "bureau_pcm", libelle: "Proportion du bureau", sorte: "pcm", aide: "Superficie du bureau ÷ logement (1/8 = 12,5 %)." },
        { cle: "menage_pcm", libelle: "Part du ménage", sorte: "pcm", aide: "Votre part des frais du logement (nouvelles saisies)." },
      ],
    },
    {
      titre: "Taxes facturées",
      champs: [
        { cle: "tps_pcm", libelle: "TPS", sorte: "pcm" },
        { cle: "tvq_pcm", libelle: "TVQ", sorte: "pcm" },
      ],
    },
    {
      titre: "Méthode rapide (services)",
      champs: [
        { cle: "rapide_tps_pcm", libelle: "Taux TPS", sorte: "pcm" },
        { cle: "rapide_tvq_pcm", libelle: "Taux TVQ", sorte: "pcm" },
        { cle: "credit_pcm", libelle: "Crédit", sorte: "pcm", aide: "Sur la première tranche de la base." },
        { cle: "plafond_tps_cents", libelle: "Plafond du crédit, TPS", sorte: "cents", aide: "Base TPS comprise." },
        { cle: "plafond_tvq_cents", libelle: "Plafond du crédit, TVQ", sorte: "cents", aide: "Base TVQ comprise." },
      ],
    },
  ];

  function valeurAnnee(a: AnneeFiscale, c: ChampAnnee): string {
    const v = a[c.cle] as number;
    return c.sorte === "pcm" ? pourcentChamp(v) : argent(v).replace(/\s\$$/, "");
  }

  async function modifierAnnee(c: ChampAnnee, texte: string) {
    if (!annee) return;
    const v = c.sorte === "pcm" ? lirePourcent(texte) : lireArgent(texte);
    if (v === null) throw c.sorte === "pcm" ? "Entrez un pourcentage entre 0 et 100, par exemple 9,975." : "Entrez un montant, par exemple 31 421.";
    const modifiee = { ...annee, [c.cle]: v };
    await api.modifierAnnee(modifiee);
    annees = annees.map((a) => (a.annee === modifiee.annee ? modifiee : a));
  }

  async function confirmerTaux() {
    if (!annee) return;
    const modifiee = { ...annee, taux_confirmes: true };
    await api.modifierAnnee(modifiee);
    annees = annees.map((a) => (a.annee === modifiee.annee ? modifiee : a));
    afficher(`Taux ${modifiee.annee} confirmés.`);
  }

  async function creerAnneeSuivante() {
    const suivante = Math.max(...annees.map((a) => a.annee)) + 1;
    try {
      await api.creerAnnee(suivante);
      annees = await api.annees();
      anneeChoisie = suivante;
      afficher(`Année ${suivante} créée à partir de ${suivante - 1}. Vérifiez les taux.`);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  // Sauvegarde --------------------------------------------------------------------------------
  async function choisirDossierSauvegarde() {
    const choisi = await open({ directory: true, title: "Dossier des sauvegardes (Google Drive)" });
    if (typeof choisi !== "string") return;
    try {
      await ecrire("sauvegarde.dossier", choisi);
      copies = await api.copies();
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  async function sauvegarderMaintenant() {
    sauvegardeEnCours = true;
    try {
      const r = await api.sauvegarder();
      if (r.pieces_manquantes) {
        afficher(`Base sauvegardée, mais ${r.pieces_manquantes} fichier(s) joint(s) introuvable(s) : voir l'encadré.`, { ton: "erreur", duree: 8000 });
      } else {
        afficher(`Sauvegarde faite (${taille(r.taille)}${r.pieces_copiees ? `, ${r.pieces_copiees} fichier(s) copié(s)` : ""}).`);
      }
      [etatSauv, copies] = await Promise.all([api.etatSauvegarde(), api.copies()]);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
      etatSauv = await api.etatSauvegarde();
    } finally {
      sauvegardeEnCours = false;
    }
  }

  async function restaurerCopie(c: Copie) {
    const ok = await ask(
      `Remplacer la base actuelle par la copie du ${date(c.quand, { heure: true })} ?\n\nLa base actuelle sera d'abord mise de côté dans le dossier de données.`,
      { title: "Restaurer une sauvegarde", kind: "warning", okLabel: "Restaurer", cancelLabel: "Annuler" },
    );
    if (!ok) return;
    try {
      const deCote = await api.restaurerCopie(c.fichier);
      afficher(`Copie restaurée. L'ancienne base est gardée sous « ${deCote} ».`, { duree: 8000 });
      await charger();
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  // Apparence ---------------------------------------------------------------------------------
  const themes: { valeur: Theme; libelle: string; icone: typeof Sun }[] = [
    { valeur: "clair", libelle: "Clair", icone: Sun },
    { valeur: "sombre", libelle: "Sombre", icone: Moon },
    { valeur: "systeme", libelle: "Selon Windows", icone: Monitor },
  ];
  async function choisirTheme(t: Theme) {
    apparence.theme = t;
    appliquer();
    await ecrire("apparence.theme", t);
  }
  async function basculerAnimations() {
    apparence.animationsReduites = !apparence.animationsReduites;
    appliquer();
    await ecrire("apparence.animations_reduites", apparence.animationsReduites ? "1" : "0");
  }

  // Corbeille ---------------------------------------------------------------------------------
  async function restaurerElement(el: ElementCorbeille) {
    try {
      await api.restaurer(el.entite, el.id);
      corbeille = await api.corbeille();
      afficher(`« ${el.libelle} » est revenu.`);
    } catch (e) {
      afficher(messageErreur(e), { ton: "erreur" });
    }
  }

  function joursRestants(supprimeLe: string): number {
    const ecoule = (Date.now() - new Date(supprimeLe).getTime()) / 86_400_000;
    return Math.max(0, Math.ceil(30 - ecoule));
  }
</script>

<div class="mx-auto grid max-w-5xl grid-cols-[180px_1fr] gap-10">
  <nav aria-label="Sections des paramètres" class="sticky top-8 self-start">
    <h1 class="mb-4 text-2xl font-semibold tracking-tight">Paramètres</h1>
    <ul class="flex flex-col gap-0.5 text-sm">
      {#each sections as [id, nom] (id)}
        <li><a href="#{id}" class="flex min-h-9 items-center rounded-lg px-3 text-doux transition-colors duration-150 hover:bg-survol hover:text-texte">{nom}</a></li>
      {/each}
    </ul>
  </nav>

  <div class="flex min-w-0 flex-col gap-6 pt-12">
    <!-- Année fiscale -->
    <Carte id="annee" titre="Année fiscale" description="Taux qui changent d'une année à l'autre. Une nouvelle année copie la précédente.">
      {#snippet actions()}
        {#if annees.length}
          <label class="sr-only" for="choix-annee">Année</label>
          <select id="choix-annee" bind:value={anneeChoisie}
            class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent">
            {#each annees as a (a.annee)}<option value={a.annee}>{a.annee}{a.taux_confirmes ? "" : " · à confirmer"}</option>{/each}
          </select>
          <Bouton onclick={creerAnneeSuivante}>Créer {Math.max(...annees.map((a) => a.annee)) + 1}</Bouton>
        {/if}
      {/snippet}

      {#if annee}
        {#if !annee.taux_confirmes}
          <div class="mb-6 flex items-start gap-3 rounded-xl bg-alerte-doux p-4 text-sm" role="status">
            <CircleAlert size={18} class="mt-0.5 shrink-0 text-alerte" aria-hidden="true" />
            <div class="flex-1">
              <p class="font-medium">Taux {annee.annee} à confirmer</p>
              <p class="mt-1 text-doux">
                Ils ont été copiés de {annee.annee - 1}. Vérifiez les plafonds du crédit de 1 %, les taux de la méthode
                rapide, le taux global d'impôt et la proportion du bureau.
              </p>
              <div class="mt-3 flex flex-wrap gap-2">
                <Bouton variante="discret" onclick={() => openUrl("https://www.revenuquebec.ca/fr/entreprises/taxes/tpstvh-et-tvq/methodes-particulieres-de-comptabilite/methode-rapide-de-comptabilite/")}>
                  Revenu Québec <ExternalLink size={14} aria-hidden="true" />
                </Bouton>
                <Bouton variante="discret" onclick={() => openUrl("https://www.canada.ca/fr/agence-revenu/services/impot/entreprises/sujets/tps-tvh-entreprises/methode-rapide-comptabilite.html")}>
                  ARC <ExternalLink size={14} aria-hidden="true" />
                </Bouton>
                <Bouton variante="principal" onclick={confirmerTaux}>Les taux sont vérifiés</Bouton>
              </div>
            </div>
          </div>
        {/if}

        {#key annee.annee}
          <div class="flex flex-col gap-7">
            {#each champsAnnee as groupe (groupe.titre)}
              <fieldset>
                <legend class="mb-3 text-xs font-semibold uppercase tracking-wide text-doux">{groupe.titre}</legend>
                <div class="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
                  {#each groupe.champs as c (c.cle)}
                    <Champ libelle={c.libelle} aide={c.aide} inputmode="decimal" suffixe={c.sorte === "pcm" ? "%" : "$"}
                      valeur={valeurAnnee(annee, c)} enregistrer={(t) => modifierAnnee(c, t)} />
                  {/each}
                </div>
              </fieldset>
            {/each}
          </div>
        {/key}
      {/if}
    </Carte>

    <!-- Acomptes : codes de paiement -->
    <Carte id="acomptes" titre="Acomptes" description="Code de paiement (référence) de chaque organisme, pour chaque année. Masqué ici, jamais exporté ; « Copier le code » le met dans le presse-papiers depuis le tableau de bord.">
      {#snippet actions()}
        <label class="sr-only" for="annee-codes">Année des codes</label>
        <select id="annee-codes" bind:value={anneeCodes}
          class="chiffres min-h-10 rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent">
          {#each [...new Set([...annees.map((a) => a.annee), new Date().getFullYear(), new Date().getFullYear() + 1])].sort((a, b) => b - a) as a (a)}
            <option value={a}>{a}</option>
          {/each}
        </select>
        <Bouton variante="discret" onclick={() => (codesVisibles = !codesVisibles)}>
          {#if codesVisibles}<EyeOff size={16} aria-hidden="true" /> Masquer{:else}<Eye size={16} aria-hidden="true" /> Afficher{/if}
        </Bouton>
      {/snippet}
      {#key anneeCodes}
        <div class="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-3">
          {#each ORGANISMES_CODES as o (o.id)}
            <div class="flex flex-col gap-1.5">
              <label for="code-{o.id}" class="text-sm font-medium">{o.nom}</label>
              <input id="code-{o.id}" type={codesVisibles ? "text" : "password"} autocomplete="off" spellcheck="false"
                value={codeDe(o.id)} onblur={(e) => enregistrerCode(o.id, (e.currentTarget as HTMLInputElement).value)}
                onkeydown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }}
                class="chiffres min-h-10 w-full rounded-lg border border-contour bg-carte px-3 text-sm outline-none focus:border-accent" />
            </div>
          {/each}
        </div>
      {/key}
      <p class="mt-4 text-xs text-doux">Les montants et dates des acomptes se gèrent dans Rapports › Acomptes, et le prochain s'affiche au tableau de bord.</p>
    </Carte>

    <!-- Entreprise et factures -->
    <Carte id="entreprise" titre="Entreprise et factures" description="Imprimé sur chaque facture.">
      <div class="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
        <Champ libelle="Nom" valeur={p["entreprise.nom"] ?? ""} enregistrer={(t) => ecrire("entreprise.nom", t)} />
        <Champ libelle="Courriel" inputmode="email" valeur={p["entreprise.courriel"] ?? ""} enregistrer={(t) => ecrire("entreprise.courriel", t)} />
        <Champ libelle="Adresse" multiligne valeur={p["entreprise.adresse"] ?? ""} enregistrer={(t) => ecrire("entreprise.adresse", t)} />
        <Champ libelle="Téléphone" inputmode="tel" valeur={p["entreprise.telephone"] ?? ""} enregistrer={(t) => ecrire("entreprise.telephone", t)} />
        <Champ libelle="No d'inscription TPS" inputmode="numeric" valeur={p["entreprise.tps"] ?? ""} enregistrer={(t) => ecrire("entreprise.tps", t)} />
        <Champ libelle="No d'inscription TVQ" inputmode="numeric" valeur={p["entreprise.tvq"] ?? ""} enregistrer={(t) => ecrire("entreprise.tvq", t)} />
      </div>
      <div class="mt-6 grid grid-cols-1 gap-x-6 gap-y-5 border-t border-contour pt-6 sm:grid-cols-2">
        <Champ libelle="Activité par défaut" valeur={p["factures.activite_defaut"] ?? ""} enregistrer={(t) => ecrire("factures.activite_defaut", t)} />
        <Champ libelle="Taux horaire par défaut" inputmode="decimal" suffixe="$"
          valeur={p["factures.taux_defaut_cents"] ? argent(Number(p["factures.taux_defaut_cents"])).replace(/\s\$$/, "") : ""}
          enregistrer={(t) => ecrireArgent("factures.taux_defaut_cents", t)} />
        <Champ libelle="Conditions de paiement" valeur={p["factures.conditions"] ?? ""} enregistrer={(t) => ecrire("factures.conditions", t)} />
        <Champ libelle="Prochain numéro de facture" inputmode="numeric" valeur={p["factures.prochain_numero"] ?? ""}
          aide="Attribué à la finalisation, sans trou." enregistrer={(t) => ecrire("factures.prochain_numero", t)} />
      </div>
    </Carte>

    <!-- Contacts -->
    <Carte id="contacts" titre="Contacts" description="Les clients et fournisseurs inactifs sont archivés à l'ouverture de l'app : ils restent dans l'historique, mais quittent les listes.">
      <Champ libelle="Archiver après" inputmode="numeric" largeur="w-32" suffixe="ans"
        valeur={p["contacts.archivage_annees"] ?? "2"}
        aide="Sans facture ni dépense depuis ce nombre d'années (0 = jamais). Un contact archivé redevient actif dès qu'une nouvelle dépense le nomme."
        enregistrer={async (t) => {
          if (!/^\d{1,2}$/.test(t.trim())) throw "Indiquez un nombre d'années, par exemple 2 (0 = jamais).";
          await api.reglerArchivage(Number(t.trim()));
          p["contacts.archivage_annees"] = t.trim();
        }} />
    </Carte>

    <!-- Sauvegarde -->
    <Carte id="sauvegarde" titre="Sauvegarde" description="Copie complète à la fermeture, une fois par jour et sur demande. Les reçus sont copiés une seule fois.">
      {#snippet actions()}
        <Bouton variante="principal" onclick={sauvegarderMaintenant} disabled={sauvegardeEnCours || !p["sauvegarde.dossier"]}>
          {sauvegardeEnCours ? "Sauvegarde…" : "Sauvegarder maintenant"}
        </Bouton>
      {/snippet}

      {#if etatSauv}
        {#if !p["sauvegarde.dossier"]}
          <div class="mb-5 flex items-center gap-3 rounded-xl bg-alerte-doux p-4 text-sm" role="status">
            <CircleAlert size={18} class="shrink-0 text-alerte" aria-hidden="true" />
            Aucune sauvegarde tant que le dossier Google Drive n'est pas choisi.
          </div>
        {:else if etatSauv.derniere_erreur}
          <div class="mb-5 flex items-start gap-3 rounded-xl bg-danger-doux p-4 text-sm" role="alert">
            <CircleAlert size={18} class="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
            <span>La dernière sauvegarde a échoué : {etatSauv.derniere_erreur}</span>
          </div>
        {:else if etatSauv.avertissement}
          <div class="mb-5 flex items-start gap-3 rounded-xl bg-alerte-doux p-4 text-sm" role="alert">
            <CircleAlert size={18} class="mt-0.5 shrink-0 text-alerte" aria-hidden="true" />
            <div>
              <p>Dernière sauvegarde : {date(etatSauv.derniere_reussie, { heure: true })}. La base est sauvegardée, mais :</p>
              <p class="mt-1 text-doux">{etatSauv.avertissement}</p>
            </div>
          </div>
        {:else if etatSauv.derniere_reussie}
          <div class="mb-5 flex items-center gap-3 rounded-xl p-4 text-sm {(etatSauv.jours_depuis ?? 0) > 7 ? 'bg-alerte-doux' : 'bg-succes-doux'}" role="status">
            <CircleCheck size={18} class="shrink-0 {(etatSauv.jours_depuis ?? 0) > 7 ? 'text-alerte' : 'text-succes'}" aria-hidden="true" />
            Dernière sauvegarde : {date(etatSauv.derniere_reussie, { heure: true })}
          </div>
        {/if}
      {/if}

      <dl class="grid grid-cols-[160px_1fr_auto] items-center gap-x-4 gap-y-3 text-sm">
        <dt class="text-doux">Dossier des sauvegardes</dt>
        <dd class="truncate" title={p["sauvegarde.dossier"]}>{p["sauvegarde.dossier"] || "Pas encore choisi"}</dd>
        <dd><Bouton onclick={choisirDossierSauvegarde}><FolderOpen size={16} aria-hidden="true" /> Choisir…</Bouton></dd>
        <dt class="text-doux">Dossier de données</dt>
        <dd class="truncate" title={dossier}>{dossier}</dd>
        <dd><Bouton variante="discret" onclick={() => openPath(dossier)}>Ouvrir</Bouton></dd>
      </dl>

      {#if copies.length}
        <h3 class="mt-6 mb-2 text-xs font-semibold uppercase tracking-wide text-doux">Copies ({copies.length})</h3>
        <ul class="divide-y divide-contour rounded-xl border border-contour">
          {#each copies.slice(0, 8) as c (c.fichier)}
            <li class="flex items-center justify-between gap-4 px-4 py-2 text-sm">
              <span>{date(c.quand, { heure: true })}</span>
              <span class="chiffres ml-auto text-doux">{taille(c.taille)}</span>
              <Bouton variante="discret" onclick={() => restaurerCopie(c)}><RotateCcw size={14} aria-hidden="true" /> Restaurer</Bouton>
            </li>
          {/each}
        </ul>
        <p class="mt-2 text-xs text-doux">Gardées : les 30 dernières, la dernière de chacun des 12 derniers mois et la dernière de chaque année.</p>
      {/if}
    </Carte>

    <!-- Apparence -->
    <Carte id="apparence" titre="Apparence">
      <div class="flex flex-col gap-5">
        <div>
          <p id="theme-libelle" class="mb-2 text-sm font-medium">Thème</p>
          <div role="radiogroup" aria-labelledby="theme-libelle" class="inline-flex rounded-xl border border-contour p-1">
            {#each themes as t (t.valeur)}
              {@const Icone = t.icone}
              <button role="radio" aria-checked={apparence.theme === t.valeur} onclick={() => choisirTheme(t.valeur)}
                class="flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm transition-colors duration-150 {apparence.theme === t.valeur ? 'bg-principal text-sur-principal' : 'text-doux hover:text-texte'}">
                <Icone size={16} aria-hidden="true" /> {t.libelle}
              </button>
            {/each}
          </div>
        </div>
        <label class="flex min-h-10 cursor-pointer items-center justify-between gap-4 text-sm">
          <span>
            <span class="font-medium">Réduire les animations</span>
            <span class="block text-xs text-doux">Les changements d'écran se font sans transition.</span>
          </span>
          <button role="switch" aria-checked={apparence.animationsReduites} aria-label="Réduire les animations" onclick={basculerAnimations}
            class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 {apparence.animationsReduites ? 'bg-accent' : 'bg-contour'}">
            <span class="absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200 {apparence.animationsReduites ? 'translate-x-5' : ''}"></span>
          </button>
        </label>
      </div>
    </Carte>

    <!-- Corbeille -->
    <Carte id="corbeille" titre="Corbeille" description="Les dépenses et brouillons supprimés y restent 30 jours.">
      {#if corbeille.length === 0}
        <div class="flex flex-col items-center gap-2 py-6 text-center text-sm text-doux">
          <Trash2 size={22} aria-hidden="true" />
          La corbeille est vide.
        </div>
      {:else}
        <ul class="divide-y divide-contour rounded-xl border border-contour">
          {#each corbeille as el (`${el.entite}-${el.id}`)}
            <li class="flex items-center gap-4 px-4 py-2 text-sm">
              <span class="w-28 shrink-0 text-doux">{date(el.date)}</span>
              <span class="min-w-0 flex-1 truncate">{el.libelle}</span>
              <span class="chiffres">{argent(el.montant_cents)}</span>
              <span class="w-32 text-right text-xs text-doux">effacé dans {joursRestants(el.supprime_le)} j</span>
              <Bouton variante="discret" onclick={() => restaurerElement(el)}><RotateCcw size={14} aria-hidden="true" /> Restaurer</Bouton>
            </li>
          {/each}
        </ul>
      {/if}
    </Carte>

    <!-- Mises à jour -->
    <Carte id="maj" titre="Mises à jour" description="L'app vérifie au démarrage s'il existe une nouvelle version. Chaque mise à jour est signée et vérifiée avant l'installation.">
      {#snippet actions()}
        {#if maj.info?.active !== false}
          <Bouton onclick={() => verifierMaj()} disabled={maj.verification || maj.installation}>
            <RefreshCw size={16} aria-hidden="true" /> {maj.verification ? "Vérification…" : "Vérifier maintenant"}
          </Bouton>
        {/if}
      {/snippet}

      {#if maj.erreur}
        <div class="mb-5 flex items-start gap-3 rounded-xl bg-danger-doux p-4 text-sm" role="alert">
          <CircleAlert size={18} class="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
          <span>Impossible de vérifier : {maj.erreur.replace(/^Mise à jour : /, "")}</span>
        </div>
      {:else if maj.info?.disponible}
        <div class="mb-5 flex items-center gap-3 rounded-xl bg-alerte-doux p-4 text-sm" role="status">
          <Download size={18} class="shrink-0 text-alerte" aria-hidden="true" />
          <span class="flex-1">La version {maj.info.disponible} est disponible.</span>
          <Bouton variante="principal" onclick={installerMaj} disabled={maj.installation}>{maj.installation ? "Téléchargement…" : "Installer"}</Bouton>
        </div>
      {:else if maj.info?.active}
        <div class="mb-5 flex items-center gap-3 rounded-xl bg-succes-doux p-4 text-sm" role="status">
          <CircleCheck size={18} class="shrink-0 text-succes" aria-hidden="true" />
          Vous avez la dernière version.
        </div>
      {/if}

      <dl class="grid grid-cols-[160px_1fr] gap-x-4 gap-y-3 text-sm">
        <dt class="text-doux">Version installée</dt>
        <dd class="chiffres">{version || "…"}</dd>
        {#if maj.info && !maj.info.active}
          <dt class="text-doux">Vérification</dt>
          <dd>Désactivée dans cette copie (compilée sans adresse de mise à jour).</dd>
        {/if}
      </dl>
    </Carte>
  </div>
</div>
