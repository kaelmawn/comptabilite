// Navigation au clavier dans une liste : ↑/↓ passent d'une ligne à l'autre, Entrée ou Espace ouvrent.

export function lignes(noeud: HTMLElement) {
  function touche(e: KeyboardEvent) {
    const ligne = (e.target as HTMLElement).closest<HTMLElement>("[data-ligne]");
    if (!ligne || e.target !== ligne) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const toutes = [...noeud.querySelectorAll<HTMLElement>("[data-ligne]")];
      const i = toutes.indexOf(ligne) + (e.key === "ArrowDown" ? 1 : -1);
      toutes[Math.max(0, Math.min(toutes.length - 1, i))]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ligne.click();
    }
  }
  noeud.addEventListener("keydown", touche);
  return { destroy: () => noeud.removeEventListener("keydown", touche) };
}
