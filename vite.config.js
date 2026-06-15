import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base './' => Assets laden relativ, unabhängig von Domain/Pfad des Servers
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true },
  //