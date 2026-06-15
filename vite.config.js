import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base './' => Assets laden relativ, unabhängig von Domain/Pfad des Servers
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true },
  // Dev: npm run dev auf Port 5173 + node server/server.js auf Port 3000
  // Proxy nur für lokale Entwicklung nötig – in Produktion läuft alles auf Port 3000
  server: { proxy: { "/api": "http://localhost:3000" } },
});
