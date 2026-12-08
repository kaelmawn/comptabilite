// Petits messages en bas de l'écran, avec une action facultative (« Annuler »), quelques secondes.

export type Message = { id: number; texte: string; ton: "info" | "erreur"; action?: { libelle: string; faire: () => void } };

export const messages = $state<Message[]>([]);
let prochain = 1;

export function afficher(texte: string, options: Partial<Omit<Message, "id" | "texte">> & { duree?: number } = {}) {
  const id = prochain++;
  messages.push({ id, texte, ton: options.ton ?? "info", action: options.action });
  setTimeout(() => retirer(id), options.duree ?? (options.action ? 7000 : 4000));
}

export function retirer(id: number) {
  const i = messages.findIndex((m) => m.id === id);
  if (i >= 0) messages.splice(i, 1);
}
