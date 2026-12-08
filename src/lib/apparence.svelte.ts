// Thème (clair / sombre / selon Windows) et « réduire les animations ».

export type Theme = "clair" | "sombre" | "systeme";

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export const apparence = $state({ theme: "systeme" as Theme, animationsReduites: false });

export function appliquer() {
  const sombre = apparence.theme === "sombre" || (apparence.theme === "systeme" && !!media?.matches);
  document.documentElement.classList.toggle("dark", sombre);
  document.documentElement.classList.toggle("animations-reduites", apparence.animationsReduites);
}

media?.addEventListener("change", () => {
  if (apparence.theme === "systeme") appliquer();
});
