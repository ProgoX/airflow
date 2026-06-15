/* ================================================================== *
 *  server.js  ·  Server (browserbasiertes Hosting)
 *  - liefert das gebaute Frontend (dist/) aus
 *  - hält den zentralen Stand und verteilt Änderungen per WebSocket
 *  - persistiert nach data/board.json (übersteht Neustart)
 * ================================================================== */
import express from "express";
import { WebSocketServer } from "ws";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { seedFleet, applyAction } from "../src/boardLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(ROOT, "data", "board.json");
const PORT = process.env.PORT || 3000;

/* ---- Zustand laden/speichern ---- */
function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA, "utf8"));
    if (Array.isArray(raw) && raw.length) return raw;
  } catch (_) {}
  return seedFleet();
}
let state = load();

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA), { recursive: true });
      fs.writeFileSync(DATA, JSON.stringify(state));
    } catch (e) { console.error("Speichern fehlgeschlagen:", e.message); }
  }, 300);
}

/* ---- HTTP: gebautes Frontend ---- */
const app = express();
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get("*", (_req, res) => res.sendFile(path.join(DIST, "index.html")));
} else {
  app.get("*", (_req, res) =>
    res.status(503).send("Frontend noch nicht gebaut. Bitte zuerst: npm run build"));
}

const server = http.createServer(app);

/* ---- WebSocket: Live-Sync ---- */
const wss = new WebSocketServer({ server });
function broadcast() {
  const msg = JSON.stringify({ type: "state", fleet: state });
  wss.clients.forEach((c) => { if (c.readyState === 1) c.send(msg); });
}
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "state", fleet: state }));
  ws.on("message", (data) => {
    let action;
    try { action = JSON.parse(data); } catch (_) { return; }
    if (!action || typeof action.type !== "string") return;
    state = applyAction(state, action);
    persist();
    broadcast();
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  Rundflug-Board läuft auf Port ${PORT}.`);
  console.log(`  Lokal:       http://localhost:${PORT}`);
  console.log(`  Öffentlich:  über Domain/Reverse-Proxy (HTTPS) – siehe README\n`);
});
