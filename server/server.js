/* ================================================================== *
 *  server.js  ·  Rundflug-Dispatchboard
 *  - liefert das gebaute Frontend (dist/) aus
 *  - hält den zentralen Stand und verteilt Änderungen per WebSocket
 *  - persistiert nach data/board.json (übersteht Neustart)
 *  - Auth: PBKDF2-Passwörter, Token-Sessions, Rollen-Gating
 * ================================================================== */
import express from "express";
import { WebSocketServer } from "ws";
import { httpsRedirect, cameOverPlainHttp } from "./httpsRedirect.js";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pbkdf2Sync, randomBytes, createHash, timingSafeEqual } from "crypto";
import { createPilotRequest, pilotFormView, pilotSave, pilotReopen, approveToAircraft, pilotRequestExpired, NOTE_MAX } from "../src/aircraftData.js";
import { seedFleet, applyAction, earlyBriefMinOf, DEFAULT_CONFIG, applyConfig, isConfigAction, smsConfig, duplicateTickets, mayPerformAction, can, rightsConfig, blockedTarget, redactFleetForViewer, checkAction, TEXT_CONFIG_KEYS, configValueOk, APP_TITLE } from "../src/boardLogic.js";
import { createLoginLimiter } from "./loginLimiter.js";
import { guestStatus } from "../src/guestStatus.js";
import { normalizeMessageInput, messagesFor, ackMessage, recallMessage, pruneMessages, ausMessageText } from "../src/messageLogic.js";
import { normalizePhone, maskPhone, findBooking, dueSms, purgeSmsData, startOfDay } from "../src/smsLogic.js";
import { sendSms, tokenConfigured } from "./sms.js";
import { sendWhatsApp, waConfigured, waWebhookConfigured, verifyChallenge, validSignature, getDisplayNumber, cachedDisplayNumber } from "./whatsapp.js";
import { renderPrivacyPage } from "./privacyPage.js";
import { guestLinksOf } from "../src/guestLinks.js";
import { makeJob, claimJob, finishJob, reprintJob, pruneJobs } from "../src/printJobs.js";
import { setManual, manualDone, dayKey } from "../src/checklist.js";
import { parseWebhook, handleIncoming, openWaIds, purgeWaLinks, waLinksForClient, maskWa } from "../src/waLogic.js";
import { passwordError, SAME_PASSWORD_ERROR } from "../src/passwordPolicy.js";
import { newSecret, verifyTotp, otpauthUri } from "./totp.js";
import { pruneAuditText, retentionDays } from "./auditRetention.js";

/* Sperrzeiten ("HH:MM"), SMS-Uhrzeiten und die Löschung „am Folgetag"
   rechnen in deutscher Ortszeit – auch wenn der Host auf UTC läuft. */
process.env.TZ = process.env.TZ || "Europe/Berlin";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(ROOT, "data", "board.json");
const USERS_FILE = path.join(ROOT, "data", "users.json");
const AUDIT_FILE = path.join(ROOT, "data", "audit.log");
/* Felder aus Client-Nachrichten gekürzt ins Audit-Log (keine 500-KB-Zeilen). */
const clip = (v, n = 64) => (v == null ? v : String(typeof v === "string" ? v : JSON.stringify(v)).slice(0, n));
/* WebSocket: höchstens so viele Nachrichten pro Verbindung und Zeitfenster. */
const WS_WINDOW_MS = 10 * 1000;
const WS_MAX_PER_WINDOW = 100;
const WS_CLOSE_AFTER = 300;

function audit(event, info = {}) {
  try {
    fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
    fs.appendFileSync(AUDIT_FILE, JSON.stringify({ ts: new Date().toISOString(), event, ...info }) + "\n");
  } catch (_) {}
}
const PORT = process.env.PORT || 3000;

/* ================================================================== */
/*  Passwort-Hashing (PBKDF2, kein externer Dependency)              */
/* ================================================================== */
const PBKDF2_ITERS = 100_000;
const hashPwd = (pwd) => {
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(pwd, salt, PBKDF2_ITERS, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
};
const verifyPwd = (pwd, stored) => {
  const [salt, h] = (stored || "").split(":");
  if (!salt || !h) return false;
  // Vergleich in konstanter Zeit (timingSafeEqual braucht gleich lange Puffer).
  const got = pbkdf2Sync(pwd, salt, PBKDF2_ITERS, 32, "sha256");
  const want = Buffer.from(h, "hex");
  return want.length === got.length && timingSafeEqual(got, want);
};
/* Für unbekannte Benutzernamen wird trotzdem einmal PBKDF2 gerechnet –
   sonst verrät die schnellere Antwort, dass es den Namen nicht gibt. */
const DUMMY_HASH = hashPwd(randomBytes(16).toString("hex"));

/* ================================================================== */
/*  Benutzer-Persistenz                                               */
/* ================================================================== */
const VALID_ROLES = ["admin", "dispatch", "groundcrew", "spotter", "kasse", "viewer"];
const USERNAME_MIN = 3, USERNAME_MAX = 32;
const USERS_BAK = USERS_FILE + ".bak";
// Prozesseindeutig: laufen zwei Server gleichzeitig an, schreiben sie nicht in dieselbe
// Zwischendatei. Das abschließende rename bleibt atomar.
const USERS_TMP = `${USERS_FILE}.${process.pid}.tmp`;

// Editoren unter Windows (Notepad) schreiben eine UTF-8-BOM; JSON.parse verträgt sie nicht.
// Sie wird überall vor dem Parsen entfernt - auch in loadUsers, sonst hielte der Startblock
// eine intakte Datei für unlesbar und legte admin/admin darüber.
const ohneBOM = (s) => s.replace(/^\uFEFF/, "");

function loadUsers() {
  try { return JSON.parse(ohneBOM(fs.readFileSync(USERS_FILE, "utf8"))); } catch { return null; }
}
function saveUsers(list) {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  fs.writeFileSync(USERS_TMP, JSON.stringify(list, null, 2));
  fs.renameSync(USERS_TMP, USERS_FILE);
}

/* Altbestand aufräumen: früher wurde der Rohwert geprüft, aber getrimmt gespeichert.
   Dadurch konnten leere und mehrfach vergebene Namen entstehen. Hier wird nur
   umbenannt bzw. repariert, nie gelöscht.
   Wer behält bei mehreren Einträgen mit gleichem getrimmten Namen den Namen?
   Der Eintrag, der sich vorher unter diesem Namen anmelden konnte - also der erste,
   dessen *ursprünglicher* username case-insensitiv schon dem Zielnamen entsprach
   (exakt die Semantik von findByName). Nur wenn keiner der Gruppe vorher erreichbar
   war, entscheidet die Array-Reihenfolge.
   Einträge, die kein brauchbares Objekt sind oder keinen String als username haben,
   lassen findByName/publicUser mit einem TypeError scheitern (aus 401 würde 500). Sie
   werden deshalb in einen Platzhalter überführt, der den Originalwert unter brokenEntry
   behält. "Brauchbar" schließt Arrays aus: sie bestehen zwar typeof === "object", aber
   JSON.stringify verwirft ihre benannten Eigenschaften wieder - ein gesetzter username
   wäre nach dem Speichern spurlos verschwunden und die Migration liefe bei jedem Start
   erneut. Aus JSON.parse kommen sonst nur null (fällt schon über die Wahrheitsprüfung)
   und Objekte, an denen nichts weiter zu prüfen ist.
   Idempotent: sind alle Einträge Objekte mit getrimmtem, nicht leerem, eindeutigem
   Namen, passiert nichts. */
function migrateUsernames() {
  let raw;
  try { raw = fs.readFileSync(USERS_FILE, "utf8"); } catch { return; } // keine Datei -> nichts zu tun
  const inhalt = ohneBOM(raw);
  // Leere Datei / nur Leerraum (z. B. abgebrochener Upload): wie "nicht vorhanden" behandeln,
  // es ist nichts zu schützen. Der Erststart legt dann regulär "admin" mit Einmalpasswort an.
  if (!inhalt.trim()) return;
  let list = null;
  try { list = JSON.parse(inhalt); } catch (_) {}
  if (!Array.isArray(list)) {
    // Nicht verstandene Datei nicht überschreiben - sonst ersetzt der Default-Admin-Zweig
    // unten den gesamten Benutzerbestand durch admin/admin.
    // Bytezahl aus dem Rohinhalt (inkl. BOM), Anfang aus dem bereinigten - sonst würde ein
    // BOM in der Meldung als harmloses Leerzeichen erscheinen.
    const bytes = Buffer.byteLength(raw, "utf8");
    const anfang = inhalt.slice(0, 80).replace(/\s+/g, " ");
    console.error("\n  ⛔  data/users.json ist beschädigt oder enthält kein Array.");
    console.error(`      Datei: ${bytes} Byte, beginnt mit: ${JSON.stringify(anfang)}`);
    console.error("      Start abgebrochen, damit die Datei nicht überschrieben wird.");
    console.error("      Datei prüfen bzw. aus der Sicherung zurückspielen, dann neu starten.\n");
    audit("user_migrate_abort", { reason: "users.json enthält kein Array", bytes, head: anfang });
    process.exit(1);
  }

  // Ein brauchbares Konto ist ein echtes Objekt: null ist typeof "object", und ein Array
  // nimmt zwar u.username an, verliert die Eigenschaft aber beim Speichern wieder.
  const istKonto = (u) => u !== null && typeof u === "object" && !Array.isArray(u);
  // Nur ein String ist ein brauchbarer Name - findByName ruft username.toLowerCase() auf.
  const rohName = (u) => (istKonto(u) && typeof u.username === "string" ? u.username : null);
  const ziele = list.map((u) => { const r = rohName(u); return r ? r.trim() : ""; });
  // Alle vorhandenen Namen sind gesperrt, damit ein echtes Konto "admin~2" seinen Namen behält.
  const reserved = new Set(ziele.filter(Boolean).map((n) => n.toLowerCase()));
  const used = new Set();            // schon vergebene Namen, case-insensitiv wie findByName
  const frei = (n) => !reserved.has(n.toLowerCase()) && !used.has(n.toLowerCase());
  // Der Ersatzname muss dieselbe Längenregel einhalten wie POST /api/users - sonst entsteht
  // ein Name, den die Benutzerverwaltung selbst nicht mehr anlegen könnte. Die Basis wird
  // dafür so weit gekürzt, dass Basis + Suffix in USERNAME_MAX passen.
  const mitSuffix = (basis) => {
    for (let n = 2; ; n++) {
      const suffix = `~${n}`;
      const kandidat = basis.slice(0, Math.max(0, USERNAME_MAX - suffix.length)) + suffix;
      if (frei(kandidat)) return kandidat;
    }
  };

  // Schritt 1: pro Gruppe gleicher Zielnamen den Eintrag bestimmen, der den Namen behält.
  const gruppen = new Map();         // kleingeschriebener Zielname -> Indizes in Array-Reihenfolge
  ziele.forEach((z, i) => {
    if (!z) return;
    const key = z.toLowerCase();
    if (!gruppen.has(key)) gruppen.set(key, []);
    gruppen.get(key).push(i);
  });
  const plan = new Map();            // Index -> endgültiger Name
  for (const [key, idx] of gruppen) {
    // Genau dieser Eintrag wäre vor der Migration von findByName(<name>) geliefert worden.
    const anmeldbar = idx.find((i) => rohName(list[i]).toLowerCase() === key);
    const behaelt = anmeldbar === undefined ? idx[0] : anmeldbar;
    plan.set(behaelt, ziele[behaelt]);
    used.add(key);
  }

  // Schritt 2: alle übrigen Einträge bekommen einen freien Ersatznamen.
  list.forEach((u, i) => {
    if (plan.has(i)) return;
    let name;
    if (ziele[i]) {
      name = mitSuffix(ziele[i]);    // Dublette hinter dem anmeldbaren Eintrag
    } else {
      // Ersatzname deterministisch: id, sonst die Position in der Datei (nie Zufall,
      // damit dieselbe Ausgangsdatei überall dasselbe Ergebnis liefert).
      const kern = (istKonto(u) && u.id) ? String(u.id).slice(0, 8) : `p${i + 1}`;
      const ersatz = `_ungueltig_${kern}`;
      name = frei(ersatz) ? ersatz : mitSuffix(ersatz);
    }
    plan.set(i, name);
    used.add(name.toLowerCase());
  });

  // Schritt 3: anwenden. Objekte werden nur umbenannt, alles andere in einen
  // Platzhalter überführt - der Originalwert bleibt unter brokenEntry erhalten.
  const changes = [];
  const zeige = (v) => (v === undefined ? "(ohne username)" : JSON.stringify(v));
  for (let i = 0; i < list.length; i++) {
    const u = list[i], name = plan.get(i);
    if (istKonto(u)) {
      if (u.username === name) continue;
      changes.push({ art: typeof u.username === "string" ? "rename" : "repair", from: u.username, to: name });
      u.username = name;
    } else {
      changes.push({ art: "replace", from: u, to: name });
      // Kein passwordHash -> der Platzhalter kann sich nicht anmelden; Rolle viewer als
      // geringstes Recht, eigene id, damit er in der Benutzerverwaltung löschbar ist.
      // createdAt, damit die Benutzerverwaltung kein "Invalid Date" anzeigt.
      list[i] = {
        id: randomBytes(8).toString("hex"),
        username: name,
        role: "viewer",
        createdAt: new Date().toISOString(),
        brokenEntry: u,
      };
    }
  }
  if (!changes.length) return;
  const kaputt = changes.some((c) => c.art !== "rename");   // Einträge, an denen findByName scheitert

  try {
    fs.copyFileSync(USERS_FILE, USERS_BAK, fs.constants.COPYFILE_EXCL);
    console.warn(`\n  ⚠️  Benutzer-Migration: Sicherung angelegt unter data/${path.basename(USERS_BAK)}`);
  } catch (e) {
    if (e.code !== "EEXIST") {   // ohne Sicherung wird nichts umgeschrieben
      console.error(`\n  ⛔  Sicherung data/${path.basename(USERS_BAK)} fehlgeschlagen (${e.message}) - Migration abgebrochen.`);
      audit("user_migrate_abort", { reason: e.message });
      if (!kaputt) { console.error(""); return; }
      // Mit unlesbaren Einträgen darf der Server nicht weiterlaufen: jeder Login
      // und jede Benutzerliste würde an ihnen mit 500 scheitern.
      console.error("      data/users.json enthält Einträge, die der Server nicht verarbeiten kann.");
      console.error("      Start abgebrochen; die Datei bleibt unverändert.\n");
      process.exit(1);
    }
    console.warn(`\n  ⚠️  Benutzer-Migration: data/${path.basename(USERS_BAK)} existiert bereits und bleibt unverändert.`);
  }
  try {
    saveUsers(list);
  } catch (e) {
    try { fs.unlinkSync(USERS_TMP); } catch (_) {}             // keine verwaiste .tmp zurücklassen
    console.error(`\n  ⛔  data/users.json konnte nicht geschrieben werden (${e.message}) - Migration abgebrochen.`);
    console.error(`      Die Datei ist unverändert, die Sicherung data/${path.basename(USERS_BAK)} bleibt liegen.`);
    console.error("      Schreibrechte prüfen, dann neu starten.\n");
    audit("user_migrate_abort", { reason: e.message });
    process.exit(1);
  }
  for (const c of changes) {
    const wort = { rename: "Benutzer umbenannt", repair: "Benutzername repariert", replace: "Eintrag ersetzt" }[c.art];
    console.warn(`      ${wort}: ${zeige(c.from)} -> ${JSON.stringify(c.to)}`);
    audit("user_migrate", { art: c.art, from: c.from, to: c.to });
  }
  console.warn("      Diese Konten manuell nachbereiten oder löschen (siehe README).\n");
}

migrateUsernames();

/* Erster Start (oder users.json leer, z. B. nach abgebrochenem Upload):
   Konto "admin" mit einem ZUFÄLLIGEN Einmalpasswort. Früher war es fest
   admin/admin – wer zuerst kam, konnte das Konto übernehmen. Das Passwort
   steht nur im Server-Log und in data/ERSTES-ADMIN-PASSWORT.txt (liegt
   außerhalb von dist/, wird also nicht ausgeliefert). Die Datei
   verschwindet, sobald das Passwort geändert wurde. */
const FIRST_PW_FILE = path.join(ROOT, "data", "ERSTES-ADMIN-PASSWORT.txt");
let users = loadUsers();
if (!users || users.length === 0) {
  const firstPw = randomBytes(12).toString("base64url");
  users = [{
    id: randomBytes(8).toString("hex"),
    username: "admin",
    passwordHash: hashPwd(firstPw),
    role: "admin",
    mustChangePassword: true,
    createdAt: new Date().toISOString(),
  }];
  saveUsers(users);
  try {
    fs.writeFileSync(FIRST_PW_FILE, `Benutzer: admin\nEinmalpasswort: ${firstPw}\n\nBeim ersten Login muss ein eigenes Passwort gesetzt werden.\nDiese Datei wird danach automatisch gelöscht.\n`, { mode: 0o600 });
  } catch (e) { console.error("Startpasswort-Datei nicht schreibbar:", e.message); }
  console.log("\n  ⚠️  Standardbenutzer angelegt: admin");
  console.log(`  Einmalpasswort: ${firstPw}   (auch in data/ERSTES-ADMIN-PASSWORT.txt)`);
  console.log("  Beim ersten Login muss ein eigenes Passwort gesetzt werden.\n");
}

const findUser = (id) => users.find((u) => u.id === id);
const findByName = (name) =>
  users.find((u) => u.username.toLowerCase() === String(name || "").toLowerCase());
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, createdAt: u.createdAt, totp: !!u.totpEnabled });
// Ein Konto ohne passwordHash kommt nie herein (z. B. ein Migrations-Platzhalter). Es darf
// deshalb nicht als Admin mitzählen - sonst schützt "letzter Admin" einen Zugang, den es
// gar nicht gibt, und der echte Admin lässt sich herabstufen oder löschen.
const kannAnmelden = (u) => typeof u.passwordHash === "string" && u.passwordHash.includes(":");
const countAdmins = () => users.filter((u) => u.role === "admin" && kannAnmelden(u)).length;

/* ================================================================== */
/*  Sessions (im Speicher; Token im sessionStorage des Clients)       */
/* ================================================================== */
const SESSION_TTL = 12 * 60 * 60 * 1000; // 12 h
const sessions = new Map(); // token -> { userId, expires }

function createSession(userId) {
  const token = randomBytes(24).toString("hex");
  sessions.set(token, { userId, expires: Date.now() + SESSION_TTL });
  return token;
}
function sessionUser(token) {
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(token); return null; }
  const u = findUser(s.userId);
  if (!u) { sessions.delete(token); return null; }
  return u;
}
/* Löschfrist für das Protokoll: Einträge älter als AUDIT_RETENTION_DAYS
   (Standard 30) fallen weg – es enthält Helfernamen und IP-Adressen. */
const AUDIT_DAYS = retentionDays();
function pruneAudit(now = Date.now()) {
  let text;
  try { text = fs.readFileSync(AUDIT_FILE, "utf8"); } catch { return; }
  const r = pruneAuditText(text, now - AUDIT_DAYS * 24 * 60 * 60 * 1000);
  if (!r.removed) return;
  try {
    const tmp = AUDIT_FILE + ".tmp";
    fs.writeFileSync(tmp, r.text);
    fs.renameSync(tmp, AUDIT_FILE);
    audit("audit_pruned", { removed: r.removed, days: AUDIT_DAYS });
  } catch (e) { console.error("Protokoll kürzen fehlgeschlagen:", e.message); }
}
pruneAudit();

// gelegentliches Aufräumen abgelaufener Sessions und Login-Zähler, Protokoll-Löschfrist
setInterval(() => {
  const now = Date.now();
  for (const [t, s] of sessions) if (s.expires < now) sessions.delete(t);
  limiter.prune(now);
  accountLimiter.prune(now);
  guestLimiter.prune(now);
  pilotLimiter.prune(now);
  pruneAudit(now);
  kickRevokedSockets();
}, 60 * 60 * 1000).unref?.();

/* ================================================================== */
/*  Board-Zustand laden/speichern                                     */
/* ================================================================== */
/* Anzeige-Texte mit falschem Typ (z. B. ein Objekt als Titel) ließen
   Login-Seite und Board abstürzen – beim Laden auf den Standard zurück. */
function cleanConfig(c) {
  for (const k of TEXT_CONFIG_KEYS) if (k in c && !configValueOk(k, c[k])) c[k] = DEFAULT_CONFIG[k];
  return c;
}
function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA, "utf8"));
    // Altformat: nur Flotten-Array
    if (Array.isArray(raw) && raw.length) return { fleet: raw, config: { ...DEFAULT_CONFIG }, smsLog: {}, messages: [], waLinks: {}, printJobs: [], checklist: null, pilotRequests: [] };
    // Neuformat: { fleet, config, smsLog?, waLinks? } – smsLog/waLinks sind optional
    const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
    if (raw && Array.isArray(raw.fleet) && raw.fleet.length)
      return { fleet: raw.fleet, config: cleanConfig({ ...DEFAULT_CONFIG, ...(raw.config || {}) }),
        smsLog: obj(raw.smsLog),
        messages: pruneMessages(raw.messages, Date.now()),
        waLinks: obj(raw.waLinks),
        printJobs: pruneJobs(Array.isArray(raw.printJobs) ? raw.printJobs : [], Date.now()),
        checklist: raw.checklist && typeof raw.checklist === "object" ? raw.checklist : null,
        pilotRequests: Array.isArray(raw.pilotRequests) ? raw.pilotRequests.filter((r) => r && typeof r.token === "string") : [] };
  } catch (_) {}
  return { fleet: seedFleet(), config: { ...DEFAULT_CONFIG }, smsLog: {}, messages: [], waLinks: {}, printJobs: [], checklist: null, pilotRequests: [] };
}
let state = loadState();

let saveTimer = null;
function writeState() {
  try {
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    const tmp = DATA + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, DATA);
  } catch (e) { console.error("Speichern fehlgeschlagen:", e.message); }
}
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeState, 300);
}
/* Sofort schreiben – für SMS-Vermerke: der Eintrag muss auf der Platte
   stehen, BEVOR die Anfrage an LOX24 rausgeht. Stürzt der Prozess
   dazwischen ab, bleibt "pending" stehen und es geht nichts doppelt raus. */
function persistNow() {
  clearTimeout(saveTimer);
  writeState();
}

/* ================================================================== */
/*  Rollen-Gating für Board-Aktionen                                  */
/* ================================================================== */
/* Welche Rolle darf welche Aktion ausführen, steht in der Rechte-Tabelle
   (config.rights, im Betrieb vom Admin änderbar; Standard und Zuordnung
   Aktion → Recht in src/boardLogic.js). Admin darf immer alles.
   Unbekannte Aktionen werden abgelehnt (sicher per Default). */
const mayPerform = (role, type) => mayPerformAction(state.config, role, type);

/* ================================================================== */
/*  HTTP / REST                                                       */
/* ================================================================== */
const app = express();
/* Nur hinter einem Proxy darf X-Forwarded-For geglaubt werden. Steht der
   Server direkt im Netz, kann jeder den Header frei setzen - dann zählt
   das Login-Limit pro erfundenem Wert und greift nie. Voreinstellung
   deshalb AUS; auf dem Webhosting TRUST_PROXY=1 setzen (siehe README).
   Achtung: davon hängt auch req.secure und damit der HSTS-Header ab. */
const TRUST_PROXY = /^(1|true|yes|on)$/i.test(String(process.env.TRUST_PROXY || ""));
if (TRUST_PROXY) app.set("trust proxy", 1);
/* HTTP → HTTPS: hinter dem Proxy jede Anfrage über reines HTTP auf https://
   umleiten, damit Passwörter und Token nie im Klartext übertragen werden.
   Logik in server/httpsRedirect.js. An, sobald TRUST_PROXY=1; abschaltbar
   mit FORCE_HTTPS=0 (nur falls der Proxy selbst kein HTTPS kann). */
const FORCE_HTTPS = TRUST_PROXY && !/^(0|false|no|off)$/i.test(String(process.env.FORCE_HTTPS || ""));
if (FORCE_HTTPS) {
  app.use((req, res, next) => {
    const r = httpsRedirect({ method: req.method, headers: req.headers, url: req.originalUrl });
    if (!r) return next();
    res.setHeader("Cache-Control", "no-store");
    res.redirect(r.status, r.location);
  });
}
/* Für den WhatsApp-Webhook den rohen Body aufheben: die Signatur von Meta
   wird über die Originalbytes gerechnet, nicht über neu serialisiertes JSON. */
app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { if (req.originalUrl.startsWith("/api/whatsapp/")) req.rawBody = Buffer.from(buf); } }));

// Sicherheits-Header (HSTS wird hier gesetzt, sobald über HTTPS ausgeliefert)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  /* Content-Security-Policy: Skripte nur von der eigenen Adresse, keine
     eingebetteten Fremdinhalte. Inline-Styles braucht React (style=…) und
     die Druckansicht; die Live-Verbindung läuft per WebSocket zum selben
     Host. blob: für den Beladeplan-Druck (iframe aus einem Blob). */
  const host = String(req.headers.host || "").replace(/[^a-zA-Z0-9.:\-\[\]]/g, "");
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${host ? ` wss://${host}${FORCE_HTTPS ? "" : ` ws://${host}`}` : ""}`,
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "));
  // HSTS nur über HTTPS (req.secure berücksichtigt X-Forwarded-Proto via trust proxy)
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

// Brute-Force-Schutz für /api/login (pro IP) – Logik in server/loginLimiter.js
const limiter = createLoginLimiter();
/* Zusätzlich pro Benutzername: hilft auch dann, wenn die IP nicht
   aussagekräftig ist (wechselnde Adressen, gemeinsamer Proxy). Großzügiger
   als pro IP, weil sich ein bekanntes Konto damit gezielt sperren ließe. */
const ACCOUNT_LOGIN_MAX = 20;
const accountLimiter = createLoginLimiter({ max: ACCOUNT_LOGIN_MAX });
const accountKey = (name) => String(name || "").trim().toLowerCase().slice(0, 64);
const loginBlockedSec = (ip, name) => Math.max(limiter.blockedSec(ip), accountLimiter.blockedSec(accountKey(name)));
const noteLoginFail = (ip, name) => { limiter.noteFail(ip); accountLimiter.noteFail(accountKey(name)); };

/* Passwort (und ggf. Code) erneut prüfen – beim Passwortwechsel und bei
   2FA. Fehlversuche zählen wie beim Login, sonst wäre das ein Weg, mit
   einem offenen Tablet das Passwort beliebig oft zu raten. */
function recheckPassword(req, res, u, password, event) {
  const ip = req.ip || "?";
  const wait = loginBlockedSec(ip, u.username);
  if (wait) {
    res.status(429).json({ error: `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Min. erneut versuchen.` });
    return false;
  }
  if (typeof password !== "string" || !password || !verifyPwd(password, u.passwordHash)) {
    noteLoginFail(ip, u.username);
    audit(event, { user: u.username, ip });
    res.status(403).json({ error: "Passwort falsch" });
    return false;
  }
  return true;
}

// Auth-Middleware: erwartet "Authorization: Bearer <token>"
function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  const u = sessionUser(token);
  if (!u) return res.status(401).json({ error: "Nicht angemeldet" });
  if (u.mustChangePassword) {
    const selfPw = req.method === "PUT" && req.path === `/api/users/${u.id}/password`;
    if (!selfPw && req.path !== "/api/logout") {
      return res.status(403).json({ error: "Passwort muss zuerst geändert werden", mustChange: true });
    }
  }
  req.user = u;
  req.token = token;
  next();
}
function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Nur für Admins" });
  next();
}

/* Gäste-Statusseite (/status): öffentlich, ohne Login, nur wenn in den
   Einstellungen eingeschaltet. Antwort ohne personenbezogene Daten (siehe
   src/guestStatus.js). Drossel pro IP gegen das Durchprobieren von Tickets –
   großzügig, weil viele Gäste im Mobilfunk hinter derselben IP sitzen
   (Carrier-NAT). Wirkt pro Gast nur mit TRUST_PROXY=1 hinter dem Proxy. */
const guestLimiter = createLoginLimiter({ max: 120, windowMs: 60 * 1000, lockMs: 2 * 60 * 1000 });
app.get("/api/guest-status", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!state.config.guestStatus) return res.status(404).json({ error: "inaktiv" });
  const ip = req.ip || "";
  const sec = guestLimiter.blockedSec(ip);
  if (sec) { res.setHeader("Retry-After", String(sec)); return res.status(429).json({ error: "zu viele Anfragen", retrySec: sec }); }
  guestLimiter.noteFail(ip); // zählt jede Anfrage
  const ticket = String(req.query.ticket || "").slice(0, 40);
  if (!ticket.trim()) return res.status(400).json({ error: "Ticketnummer fehlt" });
  const now = Date.now();
  res.json({ ...guestStatus(state.fleet, ticket, now), now });
});

/* Pilot-Links: der Admin erzeugt einen Link, der Pilot trägt auf /pilot
   seine Flieger- und Pilotendaten ein (Zwischenspeichern, dann final
   absenden), der Admin prüft und gibt frei. Bis dahin steht in der
   Flottenliste nur ein Platzhalter. Regeln in src/aircraftData.js.
   Der Token (24 Byte) ist der einzige Zugang zur Anfrage; die öffentliche
   Seite ist gedrosselt wie die Gäste-Statusseite. */
const pilotLimiter = createLoginLimiter({ max: 60, windowMs: 60 * 1000, lockMs: 2 * 60 * 1000 });
const pilotReqByToken = (t) => (typeof t === "string" && t.length >= 32 && t.length <= 64)
  ? state.pilotRequests.find((r) => r.token.length === t.length && timingSafeEqual(Buffer.from(r.token), Buffer.from(t))) : null;
const pilotReqById = (id) => state.pilotRequests.find((r) => r.id === id);
const savePilotRequests = (list) => { state.pilotRequests = list; persist(); broadcast(); };
function pilotThrottled(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ip = req.ip || "";
  const sec = pilotLimiter.blockedSec(ip);
  if (sec) { res.setHeader("Retry-After", String(sec)); res.status(429).json({ errors: ["Zu viele Anfragen – bitte kurz warten."] }); return true; }
  pilotLimiter.noteFail(ip);
  return false;
}

app.post("/api/pilot-requests", auth, requireAdmin, (req, res) => {
  const note = typeof req.body?.note === "string" ? req.body.note.slice(0, NOTE_MAX) : "";
  const r = createPilotRequest({ id: randomBytes(8).toString("hex"), token: randomBytes(24).toString("hex"), note, by: req.user.username, now: Date.now() });
  savePilotRequests([...state.pilotRequests, r]);
  audit("pilot_link_created", { by: req.user.username, id: r.id });
  res.json({ id: r.id, token: r.token });
});
app.delete("/api/pilot-requests/:id", auth, requireAdmin, (req, res) => {
  if (!pilotReqById(req.params.id)) return res.status(404).json({ error: "Nicht gefunden" });
  savePilotRequests(state.pilotRequests.filter((r) => r.id !== req.params.id));
  audit("pilot_link_deleted", { by: req.user.username, id: clip(req.params.id) });
  res.json({ ok: true });
});
app.post("/api/pilot-requests/:id/reopen", auth, requireAdmin, (req, res) => {
  const r = pilotReqById(req.params.id);
  if (!r) return res.status(404).json({ error: "Nicht gefunden" });
  savePilotRequests(state.pilotRequests.map((x) => (x.id === r.id ? pilotReopen(x, Date.now()) : x)));
  audit("pilot_link_reopened", { by: req.user.username, id: r.id });
  res.json({ ok: true });
});
app.post("/api/pilot-requests/:id/approve", auth, requireAdmin, (req, res) => {
  const r = pilotReqById(req.params.id);
  if (!r) return res.status(404).json({ error: "Nicht gefunden" });
  if (r.status !== "submitted") return res.status(409).json({ errors: ["Der Pilot hat noch nicht final abgesendet."] });
  const out = approveToAircraft(state.fleet, req.body?.ac, randomBytes(4).toString("hex"));
  if (!out.ok) return res.status(400).json({ errors: out.errors });
  state.fleet = [...state.fleet, out.ac];
  state.pilotRequests = state.pilotRequests.filter((x) => x.id !== r.id);
  persist(); broadcast();
  audit("pilot_link_approved", { by: req.user.username, id: r.id, reg: clip(out.ac.reg, 12) });
  res.json({ ok: true, acId: out.ac.id });
});

app.get("/api/pilot-form", (req, res) => {
  if (pilotThrottled(req, res)) return;
  const r = pilotReqByToken(String(req.query.t || ""));
  if (!r) return res.status(404).json({ errors: ["Dieser Link ist nicht (mehr) gültig."] });
  const now = Date.now();
  if (pilotRequestExpired(r, now)) return res.status(410).json({ errors: ["Dieser Link ist abgelaufen. Bitte beim Admin einen neuen anfordern."] });
  res.json({ ...pilotFormView(r, now), title: APP_TITLE });
});
app.post("/api/pilot-form", (req, res) => {
  if (pilotThrottled(req, res)) return;
  const r = pilotReqByToken(String(req.body?.t || ""));
  const now = Date.now();
  const out = pilotSave(r, req.body?.data, req.body?.final === true, now);
  if (!out.ok) return res.status(out.status).json({ errors: out.errors });
  savePilotRequests(state.pilotRequests.map((x) => (x.id === r.id ? out.req : x)));
  audit(out.req.status === "submitted" ? "pilot_form_submitted" : "pilot_form_saved", { id: r.id, reg: clip(out.req.data.reg, 12) });
  res.json(pilotFormView(out.req, now));
});

/* Datenschutzseite: öffentlich, fertiges HTML (Meta prüft die URL ohne JS). */
app.get(/^\/datenschutz\/?$/, (req, res) => {
  const host = String(req.headers.host || "").replace(/[^a-zA-Z0-9.:\-\[\]]/g, "");
  res.setHeader("Cache-Control", "no-cache");
  res.type("html").send(renderPrivacyPage({ config: state.config, origin: `${req.protocol}://${host}`, appTitle: APP_TITLE }));
});

app.get("/api/branding", (_req, res) => {
  res.json({ title: APP_TITLE, subtitle: state.config.subtitle || "", links: guestLinksOf(state.config) });
});

app.post("/api/login", (req, res) => {
  const ip = req.ip || "?";
  const { username, password, code } = req.body || {};
  const wait = loginBlockedSec(ip, username);
  if (wait) return res.status(429).json({ error: `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Min. erneut versuchen.` });
  const u = findByName(username);
  // Typ explizit prüfen statt casten (wie in POST /api/users und der Passwortroute):
  // pbkdf2Sync wirft bei allem, was kein String/Buffer ist. Ein fehlendes oder falsch
  // typisiertes Passwort ist ein Fehlversuch wie jeder andere - dieselbe 401, dieselbe
  // Zählung auf die Sperre, damit der Statuscode nicht verrät, ob es den Namen gibt.
  if (!u && typeof password === "string") verifyPwd(password, DUMMY_HASH);
  if (!u || typeof password !== "string" || !verifyPwd(password, u.passwordHash)) {
    noteLoginFail(ip, username);
    audit("login_fail", { user: String(username || "").slice(0, 40), ip });
    return res.status(401).json({ error: "Benutzername oder Passwort falsch" });
  }
  /* Zweiter Faktor, falls eingeschaltet. Ohne Code: Hinweis an das Formular,
     kein Fehlversuch (sonst sperrt sich ein Stand mit gemeinsamer IP selbst).
     Falscher Code: Fehlversuch wie ein falsches Passwort. */
  if (u.totpEnabled) {
    if (code == null || code === "") return res.status(401).json({ error: "Code aus der Authenticator-App eingeben", need2fa: true });
    const k = verifyTotp(u.totpSecret, code, Date.now(), u.totpLast ?? -1);
    if (k == null) {
      noteLoginFail(ip, u.username);
      audit("login_fail", { user: u.username, ip, reason: "2fa" });
      return res.status(401).json({ error: "Code falsch oder abgelaufen", need2fa: true });
    }
    u.totpLast = k;
    saveUsers(users);
  }
  limiter.noteOk(ip);
  accountLimiter.noteOk(accountKey(u.username));
  const token = createSession(u.id);
  audit("login", { user: u.username, role: u.role, ip, twoFactor: !!u.totpEnabled });
  res.json({ token, role: u.role, username: u.username, userId: u.id, mustChange: !!u.mustChangePassword });
});

app.post("/api/logout", auth, (req, res) => {
  sessions.delete(req.token);
  kickRevokedSockets();
  audit("logout", { user: req.user.username });
  res.json({ ok: true });
});

app.get("/api/users", auth, requireAdmin, (_req, res) => {
  res.json(users.map(publicUser));
});

app.post("/api/users", auth, requireAdmin, (req, res) => {
  const { username, password, role } = req.body || {};
  // Typ explizit prüfen statt casten: String({}) ergäbe "[object Object]" als Benutzername.
  if (typeof username !== "string" || typeof password !== "string" || !password) {
    return res.status(400).json({ error: "Name und Passwort erforderlich" });
  }
  // Erst normalisieren, dann prüfen - sonst legt " admin " ein zweites, totes Konto an.
  const name = username.trim();
  if (!name) return res.status(400).json({ error: "Name und Passwort erforderlich" });
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) {
    return res.status(400).json({ error: `Benutzername: ${USERNAME_MIN} bis ${USERNAME_MAX} Zeichen` });
  }
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: "Ungültige Rolle" });
  // Auch das Startpasswort muss die Regeln erfüllen (src/passwordPolicy.js).
  const pwErr = passwordError(password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  // Vergleich case-insensitiv wie beim Login; Unicode-Normalform bewusst nicht angefasst,
  // damit Prüfung und Login exakt dieselbe Regel benutzen (siehe findByName).
  if (findByName(name)) return res.status(400).json({ error: "Benutzername bereits vergeben" });
  const u = {
    id: randomBytes(8).toString("hex"),
    username: name,
    passwordHash: hashPwd(password),
    role,
    mustChangePassword: true,
    createdAt: new Date().toISOString(),
  };
  users.push(u);
  saveUsers(users);
  audit("user_create", { by: req.user.username, target: u.username, role });
  res.status(201).json(publicUser(u));
});

/* ---- Zwei-Faktor (TOTP), freiwillig für jedes Konto ----
   Einrichten in zwei Schritten: /setup erzeugt ein Geheimnis (noch nicht
   aktiv), /enable aktiviert es erst nach einem gültigen Code – so sperrt
   sich niemand mit einer falsch eingerichteten App aus. */
app.get("/api/2fa", auth, (req, res) => res.json({ enabled: !!req.user.totpEnabled }));

app.post("/api/2fa/setup", auth, (req, res) => {
  const u = req.user;
  if (u.totpEnabled) return res.status(400).json({ error: "Zwei-Faktor ist bereits eingeschaltet" });
  // Passwort erneut abfragen: sonst könnte, wer nur einen offenen Tab/Token hat,
  // einen eigenen zweiten Faktor einrichten und den Besitzer aussperren.
  const { password } = req.body || {};
  if (!recheckPassword(req, res, u, password, "2fa_setup_fail")) return;
  u.totpPending = newSecret();
  saveUsers(users);
  res.json({ secret: u.totpPending, uri: otpauthUri(u.totpPending, u.username) });
});

app.post("/api/2fa/enable", auth, (req, res) => {
  const u = req.user;
  if (!u.totpPending) return res.status(400).json({ error: "Erst einrichten" });
  const k = verifyTotp(u.totpPending, (req.body || {}).code, Date.now());
  if (k == null) return res.status(400).json({ error: "Code stimmt nicht – Uhrzeit am Handy prüfen und neuen Code eingeben" });
  u.totpSecret = u.totpPending; u.totpEnabled = true; u.totpLast = k;
  delete u.totpPending;
  saveUsers(users);
  audit("2fa_enable", { user: u.username });
  res.json({ ok: true });
});

app.post("/api/2fa/disable", auth, (req, res) => {
  const u = req.user;
  const { password, code } = req.body || {};
  if (!u.totpEnabled) return res.json({ ok: true });
  if (!recheckPassword(req, res, u, password, "2fa_disable_fail")) return;
  // Ausschalten nur mit Passwort UND aktuellem Code – sonst genügte ein
  // erratenes Passwort, um das Konto auf einen Faktor herunterzustufen.
  // Handy verloren? Dann schaltet der Admin ab.
  const k = verifyTotp(u.totpSecret, code, Date.now(), u.totpLast ?? -1);
  if (k == null) {
    noteLoginFail(req.ip || "?", u.username);
    audit("2fa_disable_fail", { user: u.username, ip: req.ip, reason: "code" });
    return res.status(403).json({ error: "Code falsch oder abgelaufen" });
  }
  delete u.totpSecret; delete u.totpLast; delete u.totpPending; u.totpEnabled = false;
  saveUsers(users);
  audit("2fa_disable", { user: u.username });
  res.json({ ok: true });
});

/* Handy verloren: Admin schaltet den zweiten Faktor eines Kontos ab. */
app.delete("/api/users/:id/2fa", auth, requireAdmin, (req, res) => {
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  delete u.totpSecret; delete u.totpLast; delete u.totpPending; u.totpEnabled = false;
  saveUsers(users);
  // Handy verloren heißt oft: jemand anders hat es. Offene Sitzungen des Kontos
  // beenden (nicht die des Admins selbst, falls er sein eigenes Konto zurücksetzt).
  for (const [t, s] of sessions) if (s.userId === u.id && t !== req.token) sessions.delete(t);
  kickRevokedSockets();
  audit("2fa_reset", { by: req.user.username, target: u.username });
  res.json({ ok: true });
});

app.delete("/api/users/:id", auth, requireAdmin, (req, res) => {
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Eigenes Konto kann nicht gelöscht werden" });
  // Nur ein anmeldbarer Admin ist überhaupt einer der gezählten - ein Platzhalter darf weg.
  if (u.role === "admin" && kannAnmelden(u) && countAdmins() <= 1) return res.status(400).json({ error: "Letzter Admin kann nicht gelöscht werden" });
  users = users.filter((x) => x.id !== u.id);
  saveUsers(users);
  // Sessions des gelöschten Benutzers beenden
  for (const [t, s] of sessions) if (s.userId === u.id) sessions.delete(t);
  kickRevokedSockets();
  audit("user_delete", { by: req.user.username, target: u.username });
  res.json({ ok: true });
});

app.put("/api/users/:id/role", auth, requireAdmin, (req, res) => {
  const { role } = req.body || {};
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: "Ungültige Rolle" });
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  if (u.role === "admin" && kannAnmelden(u) && role !== "admin" && countAdmins() <= 1) {
    return res.status(400).json({ error: "Letzter Admin kann nicht herabgestuft werden" });
  }
  u.role = role;
  saveUsers(users);
  audit("user_role", { by: req.user.username, target: u.username, role });
  res.json({ ok: true });
});

app.put("/api/users/:id/password", auth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const selfChange = req.user.id === req.params.id;
  if (req.user.role !== "admin" && !selfChange) {
    return res.status(403).json({ error: "Nicht erlaubt" });
  }
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  // Jeder Selbstwechsel verlangt das bisherige Passwort - auch der erzwungene Erstwechsel,
  // denn dort ist es systembedingt bekannt (Einmalpasswort des Erststarts bzw. das vom Admin vergebene).
  // Nur der Admin-Reset für ein fremdes Konto kommt ohne aus.
  if (selfChange) {
    if (typeof currentPassword !== "string" || !currentPassword) {
      return res.status(400).json({ error: "Aktuelles Passwort erforderlich" });
    }
    const wait = loginBlockedSec(req.ip || "?", u.username);
    if (wait) return res.status(429).json({ error: `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Min. erneut versuchen.` });
    if (!verifyPwd(currentPassword, u.passwordHash)) {
      noteLoginFail(req.ip || "?", u.username);
      audit("user_password_fail", { by: req.user.username, target: u.username, ip: req.ip });
      return res.status(403).json({ error: "Aktuelles Passwort falsch" });
    }
  }
  // Regeln: mind. 8 Zeichen, Großbuchstabe, Zahl, Sonderzeichen (src/passwordPolicy.js).
  // Typ explizit statt casten: passwordError lehnt Nicht-Strings ab – String(12345678)
  // ergäbe sonst ein Passwort, das so niemand gemeint hat.
  const pwErr = passwordError(newPassword);
  if (pwErr) return res.status(400).json({ error: pwErr });
  // Beim Selbstwechsel muss wirklich ein neues Passwort her – sonst wäre der
  // Pflichtwechsel (Startpasswort, Admin-Reset) mit dem alten zu umgehen.
  // Beim Admin-Reset wird bewusst nicht verglichen: das wäre ein Test, ob der
  // Admin das Passwort des anderen Kontos errät.
  if (selfChange && verifyPwd(newPassword, u.passwordHash)) {
    return res.status(400).json({ error: SAME_PASSWORD_ERROR });
  }
  u.passwordHash = hashPwd(newPassword);
  // selbst gewählt -> erledigt; Admin setzt für anderen -> der/die muss beim nächsten Login ändern
  u.mustChangePassword = selfChange ? false : true;
  saveUsers(users);
  // Admin-Reset für ein fremdes Konto sperrt das Zielkonto überall aus - genau dafür ist er da.
  // Beim Selbstwechsel bleiben andere Sessions bewusst bestehen: bei einer Veranstaltung sitzt
  // dieselbe Rolle auf mehreren Tablets, ein globaler Logout mitten im Betrieb wäre schlimmer.
  if (!selfChange) { for (const [t, s] of sessions) if (s.userId === u.id) sessions.delete(t); kickRevokedSockets(); }
  // Selbst geändert: offene Sockets dieses Kontos bekommen jetzt den Board-Stand
  // (vorher hielt der Server ihn zurück, siehe "mustChange" unten).
  if (selfChange) {
    broadcast();
    if (u.username === "admin") { try { fs.unlinkSync(FIRST_PW_FILE); } catch (_) {} }
  }
  audit("user_password", { by: req.user.username, target: u.username, self: selfChange });
  res.json({ ok: true });
});

/* ================================================================== */
/*  SMS (LOX24) – manuell und automatisch                             */
/* ================================================================== */
/* Versandvermerke liegen in state.smsLog[groupId] (persistiert in
   board.json). Ablauf je SMS: Eintrag "pending" anlegen und SOFORT
   speichern, dann senden, dann Status nachtragen. Ins Audit-Log kommen
   weder Nummer noch Text – das Audit wird nicht am Folgetag gelöscht. */
const SMS_TEXT_MAX = 1530;
const SMS_TICK_SECRET = (process.env.SMS_TICK_SECRET || "").trim();

const smsStatus = () => ({
  tokenConfigured: tokenConfigured(), tickEndpoint: !!SMS_TICK_SECRET,
  wa: { configured: waConfigured(), webhook: waWebhookConfigured(), number: cachedDisplayNumber() },
});

/* Offene WhatsApp-Chats einer Buchung – nur wenn WhatsApp eingerichtet UND eingeschaltet ist. */
const waOn = () => waConfigured() && smsConfig(state.config).whatsapp !== false;
const waFor = (groupId, now = Date.now()) => (waOn() ? openWaIds(state.waLinks, groupId, now) : []);

function updateSmsEntry(groupId, entryId, patch) {
  const list = state.smsLog[groupId];
  if (!list) return null;
  const i = list.findIndex((e) => e.id === entryId);
  if (i < 0) return null;
  const next = { ...list[i], ...patch };
  state.smsLog = { ...state.smsLog, [groupId]: list.map((e, j) => (j === i ? next : e)) };
  return next;
}

/* Kanal: offener WhatsApp-Chat geht vor (kostenlos, der Gast hat selbst
   geschrieben), sonst SMS an die Nummer der Buchung. Der Testmodus gilt
   für beide Kanäle gleich. */
async function deliverSms({ groupId, to, wa = [], text, slotTs, kind, ruleId = null, ruleName = "", by = "" }) {
  const sms = smsConfig(state.config);
  const channel = wa.length ? "wa" : "sms";
  const entry = {
    id: randomBytes(6).toString("hex"), ts: Date.now(), kind, ruleId, ruleName, by, channel,
    text, to: channel === "wa" ? wa.map(maskWa).join(", ") : maskPhone(to), test: channel === "sms" && !!sms.dryRun, status: "pending", slotTs: slotTs ?? null,
  };
  state.smsLog = { ...state.smsLog, [groupId]: [...(state.smsLog[groupId] || []), entry] };
  persistNow();
  broadcast();
  let r;
  if (channel === "wa") {
    const results = [];
    for (const id of wa) results.push(await sendWhatsApp({ to: id, text, dryRun: false }));
    const ok = results.find((x) => x.status !== "error");
    r = ok ? { status: ok.status, parts: 1 } : { status: "error", parts: 1, error: (results[0] && results[0].error) || "WhatsApp-Versand fehlgeschlagen" };
  } else {
    r = await sendSms({ to, text, sender: sms.sender, callbackData: groupId, dryRun: sms.dryRun });
  }
  const done = updateSmsEntry(groupId, entry.id, { status: r.status, parts: r.parts, ...(r.error ? { error: r.error } : {}) }) || { ...entry, status: r.status };
  persistNow();
  broadcast();
  const label = channel === "wa" ? "WhatsApp" : "SMS";
  console.log(`  ${label} ${done.test ? "[Test]" : "[echt]"} ${kind}${ruleName ? ` „${ruleName}"` : ""} · Buchung ${groupId} · ${done.status}${r.error ? ` · ${r.error}` : ""}`);
  audit("sms", { groupId, kind, channel, ruleId, by, test: done.test, status: done.status, parts: r.parts, error: r.error });
  return done;
}

/* Prüft alle Buchungen gegen die aktiven Regeln. Läuft jede Minute und
   über /api/sms/tick; nie zweimal gleichzeitig. Löscht außerdem
   Nummern und Protokoll vom Vortag. */
let smsTickRunning = false;
async function runSmsTick(source) {
  if (smsTickRunning) return { skipped: "läuft bereits" };
  smsTickRunning = true;
  try {
    const now = Date.now();
    const purged = purgeSmsData(state.fleet, state.smsLog, startOfDay(now));
    if (purged.changed) {
      state.fleet = purged.fleet;
      state.smsLog = purged.smsLog;
      persistNow();
      broadcast();
      audit("sms_purge", { source });
    }
    const jobsLeft = pruneJobs(state.printJobs, now, startOfDay(now));
    if (jobsLeft.length !== (state.printJobs || []).length) {
      state.printJobs = jobsLeft;
      persistNow();
      broadcast();
      audit("print_purge", { source });
    }
    const waPurged = purgeWaLinks(state.waLinks, startOfDay(now));
    if (waPurged.changed) {
      state.waLinks = waPurged.waLinks;
      persistNow();
      broadcast();
      audit("wa_purge", { source });
    }
    const sms = smsConfig(state.config);
    if (!sms.auto && !waOn()) return { due: 0, sent: 0, auto: false };
    // Ohne LOX24-Token im Echtbetrieb nur noch die Buchungen mit WhatsApp-Chat.
    const smsMoeglich = sms.dryRun || tokenConfigured();
    const due = dueSms(state.fleet, sms, state.smsLog, now, (gid) => waFor(gid, now)).filter((d) => d.wa.length || smsMoeglich);
    let sent = 0;
    for (const d of due) {
      const e = await deliverSms({ groupId: d.groupId, to: d.to, wa: d.wa, text: d.text, slotTs: d.slotTs, kind: "auto", ruleId: d.rule.id, ruleName: d.rule.name || "" });
      if (e.status !== "error") sent++;
    }
    return { due: due.length, sent, test: !!sms.dryRun };
  } finally {
    smsTickRunning = false;
  }
}

/* ================================================================== */
/*  Nachrichten an Helfer (Push mit Quittung)                         */
/* ================================================================== */
const messageUsers = () => users.filter(kannAnmelden).map((u) => ({ id: u.id, username: u.username, role: u.role }));
app.post("/api/messages", auth, (req, res) => {
  if (!can(state.config, req.user.role, "message")) return res.status(403).json({ error: "Nicht erlaubt" });
  const n = normalizeMessageInput(req.body);
  if (n.error) return res.status(400).json({ error: n.error });
  const now = Date.now();
  // Einzelne Empfänger nur, wenn es die Konten gibt.
  const toIds = n.toIds ? n.toIds.filter((id) => messageUsers().some((x) => x.id === id)) : null;
  if (n.toIds && !toIds.length) return res.status(400).json({ error: "Empfänger nicht gefunden" });
  const msg = { id: randomBytes(8).toString("hex"), ts: now, fromId: req.user.id, from: req.user.username, text: n.text, roles: n.roles, ...(toIds ? { toIds } : {}), acks: {} };
  state.messages = pruneMessages([msg, ...(state.messages || [])], now);
  persist();
  broadcast();
  // Im Protokoll nur Absender, Rollen und Länge – nicht den Text.
  audit("message_send", { by: req.user.username, roles: n.roles, to: toIds ? toIds.length : undefined, len: n.text.length });
  res.json({ ok: true, id: msg.id });
});
app.post("/api/messages/:id/recall", auth, (req, res) => {
  if (!can(state.config, req.user.role, "message")) return res.status(403).json({ error: "Nicht erlaubt" });
  const m = (state.messages || []).find((x) => x && x.id === req.params.id);
  if (!m) return res.status(404).json({ error: "Nachricht nicht gefunden" });
  state.messages = recallMessage(state.messages, m.id, req.user, Date.now());
  persist();
  broadcast();
  audit("message_recall", { by: req.user.username, id: m.id });
  res.json({ ok: true });
});
app.post("/api/messages/:id/ack", auth, (req, res) => {
  const before = state.messages || [];
  const m = before.find((x) => x && x.id === req.params.id);
  if (!m) return res.status(404).json({ error: "Nachricht nicht gefunden" });
  state.messages = ackMessage(before, m.id, req.user, Date.now());
  persist();
  broadcast();
  audit("message_ack", { user: req.user.username, id: m.id });
  res.json({ ok: true });
});

app.post("/api/sms", auth, async (req, res) => {
  if (!can(state.config, req.user.role, "smsSend")) return res.status(403).json({ error: "Nicht erlaubt" });
  const { groupId, text } = req.body || {};
  if (typeof groupId !== "string" || typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "Buchung und Text erforderlich" });
  }
  if (text.length > SMS_TEXT_MAX) return res.status(400).json({ error: `Text zu lang (max. ${SMS_TEXT_MAX} Zeichen)` });
  let b;
  try { b = findBooking(state.fleet, groupId, Date.now()); } catch (e) {
    console.error("Buchung suchen fehlgeschlagen:", e.message);
    return res.status(500).json({ error: "Buchung konnte nicht geprüft werden" });
  }
  if (!b) return res.status(404).json({ error: "Buchung nicht gefunden" });
  const wa = waFor(groupId);
  const to = normalizePhone(b.g.phone);
  if (!to && !wa.length) return res.status(400).json({ error: "Keine gültige Telefonnummer und kein offener WhatsApp-Chat an der Buchung" });
  const sms = smsConfig(state.config);
  if (!wa.length && !sms.dryRun && !tokenConfigured()) {
    return res.status(503).json({ error: "Echter Versand deaktiviert: LOX24_API_TOKEN ist auf dem Server nicht gesetzt." });
  }
  try {
    const entry = await deliverSms({ groupId, to, wa, text: text.trim(), slotTs: b.slotTs, kind: "manual", by: req.user.username });
    res.status(entry.status === "error" ? 502 : 200).json({ ok: entry.status !== "error", entry });
  } catch (e) {
    res.status(500).json({ error: "Versand fehlgeschlagen" });
  }
});

/* Für einen Cronjob, falls die Node-App auf dem Webhosting schläft.
   Secret per Header X-SMS-Tick-Secret oder ?secret=…; ohne
   SMS_TICK_SECRET ist der Endpoint abgeschaltet. */
const tickLimiter = createLoginLimiter();
const sameSecret = (a, b) => {
  const h = (s) => createHash("sha256").update(String(s)).digest();
  return timingSafeEqual(h(a), h(b));
};
app.all("/api/sms/tick", async (req, res) => {
  if (!SMS_TICK_SECRET) return res.status(404).json({ error: "Tick-Endpoint deaktiviert (SMS_TICK_SECRET nicht gesetzt)" });
  const ip = req.ip || "?";
  if (tickLimiter.blockedSec(ip)) return res.status(429).json({ error: "Zu viele Fehlversuche" });
  const given = req.get("X-SMS-Tick-Secret") || (typeof req.query.secret === "string" ? req.query.secret : "");
  if (!given || !sameSecret(given, SMS_TICK_SECRET)) {
    tickLimiter.noteFail(ip);
    return res.status(401).json({ error: "Secret falsch" });
  }
  tickLimiter.noteOk(ip);
  try {
    res.json({ ok: true, ...(await runSmsTick("tick")) });
  } catch (e) {
    res.status(500).json({ error: "Tick fehlgeschlagen" });
  }
});

/* ================================================================== */
/*  Druckstation: Beladeplan zentral drucken                          */
/* ================================================================== */
/* Helfer-Geräte schicken einen Auftrag, die Druckstation (Gerät am
   Drucker, per WebSocket als printStation angemeldet) übernimmt ihn
   per claim, druckt und meldet done. Aufträge liegen in board.json,
   damit nach einem Neustart nichts verloren geht. */
function printStationOnline() {
  let on = false;
  wss.clients.forEach((c) => { if (!on && c._printStation) { const u = socketUser(c); if (u && can(state.config, u.role, "print")) on = true; } });
  return on;
}
const mayPrint = (req, res) => {
  if (can(state.config, req.user.role, "print")) return true;
  res.status(403).json({ error: "Nicht erlaubt" });
  return false;
};
const savePrintJobs = (jobs) => { state.printJobs = pruneJobs(jobs, Date.now()); persist(); broadcast(); };

/* Admin-Checkliste für den Veranstaltungstag: nur die Häkchen von Hand
   liegen auf dem Server, die Auto-Punkte rechnet der Browser live. */
app.post("/api/checklist", auth, requireAdmin, (req, res) => {
  const { id, done } = req.body || {};
  if (typeof id !== "string" || typeof done !== "boolean") return res.status(400).json({ error: "id und done erforderlich" });
  const next = setManual(state.checklist, id, done, req.user.username, Date.now());
  if (!next) return res.status(400).json({ error: "Unbekannter Punkt" });
  state.checklist = next;
  persist(); broadcast();
  res.json({ ok: true });
});

app.post("/api/print", auth, (req, res) => {
  if (!mayPrint(req, res)) return;
  const { acId, groupId } = req.body || {};
  if (typeof acId !== "string" || typeof groupId !== "string") return res.status(400).json({ error: "Flieger und Gruppe erforderlich" });
  const job = makeJob({ fleet: state.fleet, acId, groupId, by: req.user.username, now: Date.now(), id: randomBytes(8).toString("hex") });
  if (!job) return res.status(404).json({ error: "Buchung nicht gefunden" });
  savePrintJobs([...(state.printJobs || []), job]);
  audit("print_job", { by: req.user.username, id: job.id, acId, groupId });
  res.json({ ok: true, id: job.id, stationOnline: printStationOnline() });
});
app.post("/api/print/:id/claim", auth, (req, res) => {
  if (!mayPrint(req, res)) return;
  const r = claimJob(state.printJobs, req.params.id, req.user.username, Date.now());
  if (!r.ok) return res.status(409).json({ error: r.reason });
  savePrintJobs(r.jobs);
  res.json({ ok: true });
});
app.post("/api/print/:id/done", auth, (req, res) => {
  if (!mayPrint(req, res)) return;
  const ok = !req.body || req.body.ok !== false;
  const r = finishJob(state.printJobs, req.params.id, ok, req.body && typeof req.body.error === "string" ? req.body.error : "", Date.now());
  if (!r.found) return res.status(404).json({ error: "Auftrag nicht gefunden" });
  savePrintJobs(r.jobs);
  audit("print_done", { by: req.user.username, id: req.params.id, ok });
  res.json({ ok: true });
});
app.post("/api/print/:id/reprint", auth, (req, res) => {
  if (!mayPrint(req, res)) return;
  const r = reprintJob(state.printJobs, req.params.id, req.user.username, Date.now(), randomBytes(8).toString("hex"));
  if (!r.job) return res.status(404).json({ error: "Auftrag nicht gefunden" });
  savePrintJobs(r.jobs);
  audit("print_job", { by: req.user.username, id: r.job.id, reprintOf: req.params.id });
  res.json({ ok: true, id: r.job.id });
});

/* ================================================================== */
/*  WhatsApp-Bot (Meta Cloud API) – Gast schreibt zuerst              */
/* ================================================================== */
/* Ohne WHATSAPP_*-Umgebungsvariablen ist der Webhook abgeschaltet (404).
   Eingehend nur mit gültiger Signatur von Meta. Antworten auf Nachrichten
   des Gastes gehen auch im SMS-Testmodus raus: Sie liegen im 24-h-Fenster
   (kostenlos) und erreichen nur, wer selbst geschrieben hat. Ins Log und
   Audit kommen weder Nummern noch Texte. */
const waSeen = new Map();                      // Nachrichten-ID -> Zeit (Meta wiederholt Zustellungen)
const waChatLimiter = createLoginLimiter({ max: 20, windowMs: 60 * 60 * 1000, lockMs: 60 * 60 * 1000 });
const waIpLimiter = createLoginLimiter({ max: 30, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 });

function seenBefore(id, now) {
  if (waSeen.has(id)) return true;
  waSeen.set(id, now);
  if (waSeen.size > 2000) for (const [k, t] of waSeen) { if (now - t > 24 * 3600 * 1000 || waSeen.size > 1500) waSeen.delete(k); else break; }
  return false;
}

async function handleWaMessage(m) {
  const now = Date.now();
  if (seenBefore(m.id, now)) return;
  if (waChatLimiter.blockedSec(m.from)) return;          // Schleifen/Spam: still ignorieren
  waChatLimiter.noteFail(m.from);
  const text = m.type === "text" ? m.text : "";
  const r = handleIncoming({ fleet: state.fleet, waLinks: state.waLinks, wa: m.from, text, now, enabled: smsConfig(state.config).whatsapp !== false });
  if (r.waLinks !== state.waLinks) {
    state.waLinks = r.waLinks;
    persistNow();
    broadcast();
  }
  const sent = await sendWhatsApp({ to: m.from, text: r.reply, dryRun: false });
  console.log(`  WhatsApp eingehend · ${r.event}${r.groupId ? ` · Buchung ${r.groupId}` : ""} · Antwort ${sent.status}${sent.error ? ` · ${sent.error}` : ""}`);
  audit("wa_in", { event: r.event, groupId: r.groupId, reply: sent.status, error: sent.error });
}

app.get("/api/whatsapp/webhook", (req, res) => {
  if (!waWebhookConfigured()) return res.status(404).json({ error: "WhatsApp nicht eingerichtet" });
  const ch = verifyChallenge(req.query);
  if (!ch) { audit("wa_verify_fail", { ip: req.ip }); return res.status(403).send("Forbidden"); }
  audit("wa_verify", {});
  res.type("text/plain").send(ch);
});

app.post("/api/whatsapp/webhook", (req, res) => {
  if (!waWebhookConfigured()) return res.status(404).json({ error: "WhatsApp nicht eingerichtet" });
  const ip = req.ip || "?";
  /* Erst die Signatur prüfen: Hinter einem Proxy teilen sich Meta und ein
     Angreifer womöglich dieselbe IP. Gezählt werden nur Fehlversuche, und
     eine gültig signierte Zustellung wird nie wegen der Sperre abgewiesen. */
  if (!validSignature(req.rawBody, req.get("X-Hub-Signature-256"))) {
    if (waIpLimiter.blockedSec(ip)) return res.status(429).json({ error: "zu viele Anfragen" });
    waIpLimiter.noteFail(ip);
    audit("wa_signature_fail", { ip });
    return res.status(401).json({ error: "Signatur ungültig" });
  }
  // Meta erwartet schnell ein 200 – verarbeitet wird danach.
  res.sendStatus(200);
  const msgs = parseWebhook(req.body);
  (async () => {
    for (const m of msgs) {
      try { await handleWaMessage(m); } catch (e) { console.error("WhatsApp-Nachricht fehlgeschlagen:", e && e.message); }
    }
  })();
});

/* ---- gebautes Frontend ausliefern ----
   Die Dateien unter assets/ tragen den Build-Hash im Namen und ändern sich
   nie – die dürfen dauerhaft im Browser bleiben. index.html darf das gerade
   nicht: sie verweist auf genau diese Namen, und nach einem Build zeigt eine
   alte Kopie ins Leere. Der Browser lädt dann eine Seite ohne Skript, und man
   sieht nur den dunklen Hintergrund aus der index.html – ohne Fehlermeldung,
   ohne Hinweis. Genau das ist am 08.09. passiert. Mit no-cache fragt der
   Browser jedes Mal kurz nach und holt sich die neue Fassung von selbst;
   Strg+F5 nach einem Update ist damit nicht mehr nötig. */
const CACHE_EWIG = "public, max-age=31536000, immutable";
/* /status/ → /status: Vite baut mit base "./" (relative Asset-Pfade); unter
   /status/ würden die Assets sonst unter /status/assets/... gesucht. */
app.get(/^\/(status|pilot)\/+$/, (req, res) => {
  const q = req.originalUrl.indexOf("?");
  res.redirect(301, "/" + req.params[0] + (q >= 0 ? req.originalUrl.slice(q) : ""));
});

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, {
    setHeaders: (res, filePath) => {
      const name = path.basename(filePath);
      if (name === "index.html") res.setHeader("Cache-Control", "no-cache");
      else if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", CACHE_EWIG);
    },
  }));
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(DIST, "index.html"));
  });
} else {
  app.get("*", (_req, res) =>
    res.status(503).send("Frontend noch nicht gebaut. Bitte zuerst: npm run build"));
}

/* Eigene Fehlerbehandlung: Kaputtes JSON oder zu große Anfragen landeten
   sonst bei der Express-Standardseite, die ohne NODE_ENV=production den
   Stacktrace mit internen Pfaden zeigt. */
app.use((err, req, res, _next) => { // eslint-disable-line no-unused-vars
  const tooLarge = err && err.type === "entity.too.large";
  const status = tooLarge ? 413 : err && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error("Unerwarteter Fehler in", req.method, req.path, "-", err && err.message);
  if (res.headersSent) return;
  res.status(status).json({ error: tooLarge ? "Anfrage zu groß" : status === 500 ? "Interner Fehler" : "Ungültige Anfrage" });
});

const server = http.createServer(app);

/* ================================================================== */
/*  WebSocket: Live-Sync mit Token-Auth                               */
/* ================================================================== */
/* maxPayload: ohne Begrenzung nimmt ws bis zu 100 MiB je Nachricht an -
   auch von einem Socket, der sich noch gar nicht angemeldet hat.
   perMessageDeflate: Nach jeder Aktion geht der komplette Stand an jedes
   Tablet; mit vielen Buchungen sind das einige hundert KB pro Update.
   Komprimiert (Faktor ~9 bis deutlich mehr, weil aufeinanderfolgende
   Stände sich ähneln) spart das am Stand mobile Daten und Akku. Kleine
   Nachrichten (< 1 KB) bleiben unkomprimiert. Kann ein Browser oder Proxy
   die Erweiterung nicht, handeln beide Seiten sie einfach nicht aus und es
   läuft unkomprimiert weiter wie bisher. */
const wss = new WebSocketServer({
  server,
  maxPayload: 512 * 1024,
  perMessageDeflate: { threshold: 1024, serverNoContextTakeover: true, zlibDeflateOptions: { level: 1, memLevel: 7 } },
});

/* Einen Socket auf den autoritativen Stand setzen. Die Rolle kommt frisch
   aus der Benutzerdatei, nicht aus dem beim Verbinden gemerkten Wert -
   sonst behielte ein herabgestufter Admin seine Schaltflächen bis zum
   nächsten Neuladen. */
function sendState(ws, u) {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify({
      // Viewer bekommen keine Gästedaten (Namen, Tickets, Telefon, Gewichte).
      type: "state",
      fleet: u.role === "viewer" ? redactFleetForViewer(state.fleet) : state.fleet,
      config: state.config,
      smsLog: u.role === "viewer" ? {} : state.smsLog, smsStatus: smsStatus(),
      waLinks: u.role === "viewer" ? {} : waLinksForClient(state.waLinks, Date.now()),
      messages: messagesFor(state.messages, u, can(state.config, u.role, "message"), messageUsers(), Date.now()),
      // Druckaufträge enthalten den Beladeplan (Namen, Gewichte) – nur für Rollen mit Druckrecht.
      printJobs: can(state.config, u.role, "print") ? state.printJobs : [],
      printStationOnline: printStationOnline(),
      // Checkliste nur für den Admin (Häkchen von heute).
      checklist: u.role === "admin" ? { date: dayKey(Date.now()), done: manualDone(state.checklist, Date.now()) } : null,
      // Pilot-Links (Platzhalter in der Flottenliste) enthalten den Zugangs-Token – nur für den Admin.
      pilotRequests: u.role === "admin" ? state.pilotRequests : [],
      role: u.role, username: u.username, userId: u.id,
    }));
  } catch (_) {}
}

/* Nur an angemeldete Sockets. Wer die auth-Nachricht nicht geschickt hat,
   bekommt nichts - vorher lief hier der komplette Stand inklusive
   Gästenamen an jeden offenen Socket. */
/* Maßgeblich ist die Sitzung des Sockets, nicht nur das Benutzerkonto:
   nach Logout, Admin-Passwort-Reset oder Ablauf (12 h) bekam ein offener
   Socket sonst weiter den vollen Stand mit Gästedaten. */
function socketUser(c) {
  if (c.readyState !== 1 || !c._user) return null;
  return sessionUser(c._token);
}
function kickSocket(c) {
  try { c.send(JSON.stringify({ type: "authError" })); } catch (_) {}
  try { c.close(); } catch (_) {}
}
function kickRevokedSockets() {
  wss.clients.forEach((c) => { if (c.readyState === 1 && c._user && !sessionUser(c._token)) kickSocket(c); });
}
function broadcast() {
  wss.clients.forEach((c) => {
    if (c.readyState !== 1 || !c._user) return;
    const u = socketUser(c);
    if (!u) { kickSocket(c); return; }
    // Wer das Passwort noch ändern muss, sieht das Board erst danach.
    if (u.mustChangePassword) return;
    if (u.role !== c._user.role) c._user = { ...c._user, role: u.role };
    sendState(c, u);
  });
}

function presenceList() {
  const arr = [];
  wss.clients.forEach((c) => { if (c.readyState === 1 && c._user) arr.push({ username: c._user.username, role: c._user.role }); });
  arr.sort((a, b) => a.username.localeCompare(b.username));
  return arr;
}
/* Wer von der Groundcrew gerade verbunden ist – für Dispatch und Admin
   („freie Groundcrew“). Nur id und Name. */
function crewOnline() {
  const seen = new Map();
  // Wer erst das Passwort ändern muss, kann noch nicht arbeiten und bekäme keine Nachricht.
  wss.clients.forEach((c) => { if (c.readyState !== 1 || !c._user || c._user.role !== "groundcrew") return; const u = socketUser(c); if (u && !u.mustChangePassword) seen.set(u.id, { id: u.id, username: u.username }); });
  return [...seen.values()];
}
// Anwesenheitsliste nur an Admins senden (Datensparsamkeit)
function broadcastPresence() {
  const msg = JSON.stringify({ type: "presence", users: presenceList() });
  const crew = JSON.stringify({ type: "crew", users: crewOnline() });
  wss.clients.forEach((c) => {
    if (c.readyState !== 1 || !c._user) return;
    if (c._user.role === "admin") c.send(msg);
    if (c._user.role === "admin" || c._user.role === "dispatch") c.send(crew);
  });
}

wss.on("connection", (ws, req) => {
  // Live-Verbindung nie unverschlüsselt (ws://) annehmen, wenn HTTPS Pflicht ist.
  if (FORCE_HTTPS && cameOverPlainHttp(req && req.headers)) { try { ws.close(1008, "https"); } catch (_) {} return; }
  let authed = false, token = "";
  let wsWinStart = Date.now(), wsCount = 0, wsRateNoted = false;
  // Token nicht mehr in der URL – Client schickt {type:"auth", token} als erste Nachricht.
  const authTimer = setTimeout(() => { if (!authed) { try { ws.close(); } catch (_) {} } }, 5000);
  ws.on("close", () => {
    clearTimeout(authTimer);
    if (authed) broadcastPresence();
    if (ws._printStation) { ws._printStation = false; broadcast(); } // Helfer sehen: Station weg
  });

  ws.on("message", (data) => {
    // Nachrichten pro Verbindung begrenzen: jede abgelehnte Aktion kostet
    // einen Audit-Eintrag und einen kompletten Stand – ohne Grenze ließe
    // sich damit die Platte füllen und der Server ausbremsen.
    const tNow = Date.now();
    if (tNow - wsWinStart >= WS_WINDOW_MS) { wsWinStart = tNow; wsCount = 0; wsRateNoted = false; }
    if (++wsCount > WS_MAX_PER_WINDOW) {
      if (!wsRateNoted) { wsRateNoted = true; audit("ws_rate_limited", { user: ws._user ? ws._user.username : null }); }
      if (wsCount > WS_CLOSE_AFTER) { try { ws.close(1008, "zu viele Nachrichten"); } catch (_) {} }
      return;
    }
    let m;
    try { m = JSON.parse(data); } catch (_) { return; }
    if (!m || typeof m.type !== "string") return;

    if (!authed) {
      if (m.type !== "auth" || typeof m.token !== "string") { ws.close(); return; }
      const user = sessionUser(m.token);
      if (!user) { try { ws.send(JSON.stringify({ type: "authError" })); } catch (_) {} ws.close(); return; }
      authed = true; token = m.token; clearTimeout(authTimer);
      ws.role = user.role;
      ws._token = m.token;
      ws._user = { username: user.username, role: user.role, userId: user.id };
      if (user.mustChangePassword) { try { ws.send(JSON.stringify({ type: "mustChange" })); } catch (_) {} }
      else sendState(ws, user);
      broadcastPresence();
      return;
    }

    const u = sessionUser(token);
    if (!u) { try { ws.send(JSON.stringify({ type: "authError" })); } catch (_) {} ws.close(); return; }

    /* Abgelehnte Aktionen nicht mehr stumm verwerfen: der Client hat sie
       optimistisch bereits angewandt und wiche sonst dauerhaft ab - bis
       irgendjemand anders irgendeine erlaubte Aktion auslöst. Deshalb
       Ablehnung melden und den autoritativen Stand hinterherschicken. */
    const ablehnen = (grund) => {
      try { ws.send(JSON.stringify({ type: "actionRejected", action: clip(m.type), reason: grund })); } catch (_) {}
      // Wer erst das Passwort ändern muss, bekommt keinen Stand – nur den Hinweis.
      if (u.mustChangePassword) { try { ws.send(JSON.stringify({ type: "mustChange" })); } catch (_) {} }
      else sendState(ws, u);
      audit("action_denied", { user: u.username, role: u.role, type: clip(m.type), reason: grund });
    };
    if (u.mustChangePassword) return ablehnen("mustChangePassword");
    // Gerät meldet sich als Druckstation an/ab (keine Board-Aktion).
    if (m.type === "printStation") {
      const on = m.on === true && can(state.config, u.role, "print");
      if (!!ws._printStation !== on) {
        ws._printStation = on;
        audit("print_station", { user: u.username, on });
        broadcast();
      }
      return;
    }
    if (!mayPerform(u.role, m.type)) return ablehnen("forbidden");
    // Inhalt prüfen (Typen/Formen, die die App selbst nie schickt) – siehe checkAction.
    const chk = checkAction(m);
    if (!chk.ok) return ablehnen("invalid");
    m = chk.action;

    /* applyAction lief hier ohne Netz: ein TypeError aus dem Reducer hat den
       ganzen Prozess beendet und damit das Board für alle Tablets. */
    // Wer die Sitze umgesetzt hat, bestimmt der Server – nicht der Client.
    if (m.type === "setSeating") m.by = u.username;
    // Wer Gäste ins Briefing holt, steht an der Gruppe (freie Groundcrew erkennen).
    if (m.type === "pullToBriefing" || m.type === "startNow" || (m.type === "moveGroup" && m.toWhere === "active")) m.briefedBy = { id: u.id, username: u.username };
    else delete m.briefedBy;
    // Nächste Gruppe vorab briefen: Vorlauf aus den Einstellungen, Zeit nach Serveruhr.
    if (m.type === "pullToBriefing") { m.leadMin = earlyBriefMinOf(state.config); m.ts = Date.now(); }
    // Rückgängig-Fenster nach der Serveruhr, nicht nach der des Tablets.
    if (m.type === "unland" || m.type === "unboard" || m.type === "untakeoff") m.ts = Date.now();
    try {
      // Vorprüfungen gehören mit in die Fehlerbehandlung: warfen sie, ging
      // die Aktion bisher ohne Antwort verloren.
      // Gesperrter freier Flieger (laufende Sperrzeit) ist inaktiv – keine Buchung, kein Briefing.
      if (blockedTarget(state.fleet, m, Date.now())) return ablehnen("blocked");
      // Ticketnummern sind eindeutig – auch wenn ein Client die Prüfung umgeht.
      if (["addBacklog", "startNow", "addPassenger", "removePassenger", "moveGroup"].includes(m.type) && duplicateTickets(state.fleet, m.group).length) {
        return ablehnen("duplicateTicket");
      }
      if (isConfigAction(m.type)) state.config = applyConfig(state.config, m);
      else state.fleet = applyAction(state.fleet, m);
    } catch (e) {
      console.error(`\n  ⛔  Aktion "${m.type}" fehlgeschlagen: ${e.message}\n`);
      audit("action_error", { user: u.username, role: u.role, type: m.type, error: String(e.message || e) });
      return ablehnen("error");
    }
    // Flieger mit Wartenden außer Betrieb → Dispatch und Admin sollen umbuchen.
    if (m.type === "toggleAus") {
      const ac = (state.fleet || []).find((x) => x && x.id === m.acId);
      const text = ac && ac.status === "aus" ? ausMessageText(ac) : "";
      if (text) {
        const now = Date.now();
        const msg = { id: randomBytes(8).toString("hex"), ts: now, fromId: u.id, from: `${u.username} (automatisch)`, text, roles: ["dispatch", "admin"], acks: {} };
        state.messages = pruneMessages([msg, ...(state.messages || [])], now);
        audit("message_auto", { by: u.username, kind: "aus", acId: clip(m.acId) });
      }
    }
    // Buchungen weg -> ihre SMS-Vermerke auch (Datenschutz).
    if (m.type === "reset") state.pilotRequests = [];
    if (m.type === "endOfDay" || m.type === "reset") { state.smsLog = {}; state.messages = []; state.waLinks = {}; state.printJobs = []; }
    persist();
    broadcast();
    let extra = {};
    // Rechte-Änderungen nachvollziehbar: die neue Tabelle steht im Audit-Log.
    if (m.type === "setRights") extra = { rights: rightsConfig(state.config) };
    if (m.type === "setSeating") {
      // Nachvollziehbarkeit: im Audit steht, ob bewusst gegen W&B verteilt wurde.
      const ac = (state.fleet || []).find((x) => x && x.id === m.acId);
      const g = ac && (m.where === "active" ? ac.active : (ac.backlog || []).find((x) => x && x.id === m.groupId));
      extra = { groupId: clip(m.groupId), where: clip(m.where), seatIdx: Array.isArray(m.seatIdx) ? m.seatIdx.slice(0, 20) : undefined, manual: !!m.manual,
        cg: g && g.cg, inLimits: g && g.seatingManual ? g.seatingManual.inLimits : true };
    }
    audit("action", { user: u.username, role: u.role, type: clip(m.type), acId: clip(m.acId), ...extra });
  });
});

/* Fehler beim Starten sind etwas anderes als Fehler im Betrieb: kann der
   Server nicht lauschen (Port belegt, fehlende Rechte), muss er sterben.
   Sonst hält ihn die Reißleine unten am Leben, konsoleH hält ihn für
   gestartet, und es antwortet niemand - ein stiller Zombie statt eines
   ehrlichen Absturzes mit Neustart. */
let imBetrieb = false;
server.on("error", (e) => {
  console.error(`\n  ⛔  Server konnte nicht starten: ${e.message}\n`);
  audit("server_start_error", { error: String(e.message || e) });
  process.exit(1);
});

/* Letzte Reißleine für den laufenden Betrieb. Am Veranstaltungstag ist ein
   Board, das weiterläuft und den Fehler protokolliert, besser als ein
   beendeter Prozess - der nimmt allen Tablets gleichzeitig die
   Arbeitsgrundlage. Die Ursache steht im Log und im Audit. */
process.on("uncaughtException", (e) => {
  if (!imBetrieb) {
    console.error(`\n  ⛔  Start fehlgeschlagen:\n${e && e.stack ? e.stack : e}\n`);
    audit("server_start_error", { error: String((e && e.message) || e) });
    process.exit(1);
  }
  console.error(`\n  ⛔  Unerwarteter Fehler, Server läuft weiter:\n${e && e.stack ? e.stack : e}\n`);
  audit("server_error", { error: String((e && e.message) || e) });
});
process.on("unhandledRejection", (e) => {
  console.error(`\n  ⛔  Unbehandelte Promise-Ablehnung, Server läuft weiter: ${(e && e.message) || e}\n`);
  audit("server_error", { error: String((e && e.message) || e), art: "rejection" });
});

server.listen(PORT, () => {
  imBetrieb = true;
  console.log(`\n  Rundflug-Board läuft auf Port ${PORT}.`);
  console.log(`  Lokal:       http://localhost:${PORT}`);
  console.log(`  Öffentlich:  über Domain/Reverse-Proxy (HTTPS) – siehe README`);
  console.log(TRUST_PROXY
    ? `  trust proxy: AN – Client-IP aus X-Forwarded-For, HSTS über X-Forwarded-Proto`
    : `  trust proxy: AUS – X-Forwarded-For wird ignoriert, kein HSTS ohne echtes HTTPS`);
  if (!TRUST_PROXY) console.log(`               Hinter einem Proxy (Webhosting) TRUST_PROXY=1 setzen.`);
  console.log(FORCE_HTTPS ? `  HTTPS:       Pflicht – HTTP wird auf https:// umgeleitet` : `  HTTPS:       keine Umleitung (nur mit TRUST_PROXY=1)`);
  const sms = smsConfig(state.config);
  console.log(`  SMS (LOX24): ${sms.dryRun ? "Testmodus" : "echter Versand"} · Auto-SMS ${sms.auto ? "AN" : "AUS"} · Token ${tokenConfigured() ? "gesetzt" : "FEHLT (echter Versand deaktiviert)"} · Tick-Endpoint ${SMS_TICK_SECRET ? "aktiv" : "aus"}`);
  console.log(`  WhatsApp:    ${waConfigured() ? "Versand eingerichtet" : "aus (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID fehlen)"} · Webhook ${waWebhookConfigured() ? "aktiv (/api/whatsapp/webhook)" : "aus"}`);
  console.log("");
  // Nummer für den wa.me-Link einmal holen, dann allen Tablets schicken.
  if (waConfigured()) getDisplayNumber().then((n) => { if (n) broadcast(); }).catch(() => {});
  // Auto-SMS jede Minute prüfen (plus einmal direkt nach dem Start).
  const tick = () => runSmsTick("interval").catch((e) => console.error("SMS-Prüfung fehlgeschlagen:", e && e.message));
  tick();
  setInterval(tick, 60 * 1000).unref?.();
});
