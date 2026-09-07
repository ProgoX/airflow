import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Projektwurzel unabhängig vom aktuellen Arbeitsverzeichnis bestimmen
const ROOT = fileURLToPath(new URL(".", import.meta.url));

/* Version zur Bauzeit aus dem Git-Stand ermitteln – so kann sie beim Deploy
 * nicht vergessen werden. --dirty markiert lokale Änderungen an versionierten
 * Dateien auf dem Server (dist/ und data/ sind ignoriert, erzeugen also kein
 * falsches -dirty). Schlägt irgendetwas fehl (kein git, kein Klon, keine Tags),
 * bleibt es bei "unbekannt": die version aus package.json ist veraltet, und
 * eine falsche Zahl ist schlechter als ein ehrliches "unbekannt".
 * timeout: ein hängendes git (z. B. blockierender Netzwerkzugriff auf ein
 * langsames Webhosting) darf den Build nicht anhalten – nach 10 s greift der
 * Fallback. Ein gesundes "git describe" liegt auch dort weit darunter. */
function gitVersion() {
  try {
    const out = execFileSync("git", ["describe", "--tags", "--always", "--dirty"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10000,
    });
    return out.trim() || "unbekannt";
  } catch (_) {
    return "unbekannt";
  }
}

// base './' => Assets laden relativ, unabhängig von Domain/Pfad des Servers
export default defineConfig({
  plugins: [react()],
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(gitVersion()) },
  build: { outDir: "dist", emptyOutDir: true },
  // Dev: npm run dev auf Port 5173 + node server/server.js auf Port 3000
  // Proxy nur für lokale Entwicklung nötig – in Produktion läuft alles auf Port 3000
  server: { proxy: { "/api": "http://localhost:3000" } },
});
