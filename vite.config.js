import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base './' => Assets laden relativ, egal unter welcher IP der Pi erreichbar ist
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true },
});
