// Mises à jour : vérifiées au démarrage (sans bruit en cas d'échec) et sur demande dans Paramètres.
import { ask } from "@tauri-apps/plugin-dialog";
import { api, messageErreur, type InfoMaj } from "./api";
import { afficher } from "./messages.svelte";

export const maj = $state<{ info: InfoMaj | null; verification: boolean; installation: boolean; erreur: string | null }>({
  info: null,
  verification: false,
  installation: false,
  erreur: null,
});

export async function verifierMaj(silencieux = false) {
  maj.verification = true;
  maj.erreur = null;
  try {
    maj.info = await api.verifierMaj();
  } catch (e) {
    if (!silencieux) maj.erreur = messageErreur(e);
  } finally {
    maj.verification = false;
  }
}

export async function installerMaj() {
  const version = maj.info?.disponible;
  if (!version) return;
  const ok = await ask(
    `Installer la version ${version} ?\n\nUne sauvegarde est faite d'abord. L'app se ferme pendant l'installation, puis se rouvre toute seule. Vos données ne sont pas touchées.`,
    { title: "Mise à jour", kind: "info", okLabel: "Installer", cancelLabel: "Plus tard" },
  );
  if (!ok) return;
  maj.installation = true;
  try {
    await api.installerMaj();
  } catch (e) {
    afficher(messageErreur(e), { ton: "erreur", duree: 8000 });
  } finally {
    maj.installation = false;
  }
}
