/* CommonJS-Startwrapper für Hetzner-Webhosting (konsoleH Node.js).
   Lädt den eigentlichen ESM-Server via dynamischem import.
   Skriptpfad in konsoleH: app.cjs · Arbeitsverzeichnis: public_html/airflow */
import("./server/server.js").catch((err) => {
  console.error("Start des Airflow-Servers fehlgeschlagen:", err);
  process.exit(1);
});
