import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Fichiers de lecture des reçus, servis par l'app elle-même (rien n'est téléchargé d'Internet) :
// OCR Tesseract (moteur WebAssembly + français et anglais) et pdf.js (polices, tables de caractères).
// Ils viennent des paquets npm installés et sont copiés tels quels dans la compilation.
const RESSOURCES: { url: string; source: string }[] = [
  { url: "ocr/worker.min.js", source: "node_modules/tesseract.js/dist/worker.min.js" },
  { url: "ocr/tesseract-core-simd-lstm.wasm.js", source: "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js" },
  { url: "ocr/langues/fra.traineddata.gz", source: "node_modules/@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz" },
  { url: "ocr/langues/eng.traineddata.gz", source: "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" },
  { url: "pdfjs/cmaps/", source: "node_modules/pdfjs-dist/cmaps" },
  { url: "pdfjs/standard_fonts/", source: "node_modules/pdfjs-dist/standard_fonts" },
  { url: "pdfjs/wasm/", source: "node_modules/pdfjs-dist/wasm" },
];

function fichiers(): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of RESSOURCES) {
    if (!existsSync(r.source)) throw new Error(`Ressource de lecture des reçus introuvable : ${r.source} (npm install ?)`);
    if (statSync(r.source).isDirectory()) {
      for (const f of readdirSync(r.source, { recursive: true }) as string[]) {
        const p = join(r.source, f);
        if (statSync(p).isFile()) m.set(r.url + relative(r.source, p).replaceAll("\\", "/"), p);
      }
    } else m.set(r.url, r.source);
  }
  return m;
}

function ressourcesLecture(): Plugin {
  return {
    name: "ressources-lecture-recus",
    configureServer(server) {
      const m = fichiers();
      server.middlewares.use((req, res, next) => {
        const chemin = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\//, "");
        const f = m.get(chemin);
        if (!f) return next();
        res.setHeader("Content-Type", chemin.endsWith(".js") ? "text/javascript" : chemin.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        createReadStream(f).pipe(res);
      });
    },
    generateBundle() {
      for (const [url, f] of fichiers()) this.emitFile({ type: "asset", fileName: url, source: readFileSync(f) });
    },
  };
}

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [svelte(), tailwindcss(), ressourcesLecture()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: { target: "es2022", minify: "esbuild", sourcemap: false },
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts"] },
});
