/* CommonJS-Startwrapper für Hetzner-Webhosting (konsoleH Node.js).
   Lädt den eigentlichen ESM-Server via dynamischem import.
   Skriptpfad im Node.js-Menü des Hosters: app.cjs · Arbeitsverzeichnis: Ordner des Klons */
import("./server/server.js").catch((err) => {
  console.error("Start des Airflow-Servers fehlgeschlagen:", err);
  process.exit(1);
});
