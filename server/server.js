/* ================================================================== *
 *  server.js  ·  Rundflug-Dispatchboard
 *  - liefert das gebaute Frontend (dist/) aus
 *  - hält den zentralen Stand und verteilt Änderungen per WebSocket
 *  - persistiert nach data/board.json (übersteht Neustart)
 *  - Auth: PBKDF2-Passwörter, Token-Sessions, Rollen-Gating
 * ================================================================== */
import express from "express";
import { WebSocketServer } from "ws";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pbkdf2Sync, randomBytes } from "crypto";
import { seedFleet, applyAction, DEFAULT_CONFIG, applyConfig, isConfigAction } from "../src/boardLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(ROOT, "data", "board.json");
const USERS_FILE = path.join(ROOT, "data", "users.json");
const AUDIT_FILE = path.join(ROOT, "data", "audit.log");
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
  return pbkdf2Sync(pwd, salt, PBKDF2_ITERS, 32, "sha256").toString("hex") === h;
};

/* ================================================================== */
/*  Benutzer-Persistenz                                               */
/* ================================================================== */
const VALID_ROLES = ["admin", "dispatch", "groundcrew", "kasse", "viewer"];

function loadUsers() {
  try { return JSON.parse(fs.readFileSync(USERS_FILE, "utf8")); } catch { return null; }
}
function saveUsers(list) {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  const tmp = USERS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, USERS_FILE);
}

let users = loadUsers();
if (!users || users.length === 0) {
  users = [{
    id: randomBytes(8).toString("hex"),
    username: "admin",
    passwordHash: hashPwd("admin"),
    role: "admin",
    mustChangePassword: true,
    createdAt: new Date().toISOString(),
  }];
  saveUsers(users);
  console.log("\n  ⚠️  Standardbenutzer angelegt: admin / admin");
  console.log("  Bitte sofort in der Benutzerverwaltung ändern!\n");
}

const findUser = (id) => users.find((u) => u.id === id);
const findByName = (name) =>
  users.find((u) => u.username.toLowerCase() === String(name || "").toLowerCase());
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, createdAt: u.createdAt });
const countAdmins = () => users.filter((u) => u.role === "admin").length;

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
// gelegentliches Aufräumen abgelaufener Sessions
setInterval(() => {
  const now = Date.now();
  for (const [t, s] of sessions) if (s.expires < now) sessions.delete(t);
}, 60 * 60 * 1000).unref?.();

/* ================================================================== */
/*  Board-Zustand laden/speichern                                     */
/* ================================================================== */
function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA, "utf8"));
    // Altformat: nur Flotten-Array
    if (Array.isArray(raw) && raw.length) return { fleet: raw, config: { ...DEFAULT_CONFIG } };
    // Neuformat: { fleet, config }
    if (raw && Array.isArray(raw.fleet) && raw.fleet.length)
      return { fleet: raw.fleet, config: { ...DEFAULT_CONFIG, ...(raw.config || {}) } };
  } catch (_) {}
  return { fleet: seedFleet(), config: { ...DEFAULT_CONFIG } };
}
let state = loadState();

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA), { recursive: true });
      const tmp = DATA + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, DATA);
    } catch (e) { console.error("Speichern fehlgeschlagen:", e.message); }
  }, 300);
}

/* ================================================================== */
/*  Rollen-Gating für Board-Aktionen                                  */
/* ================================================================== */
/* Welche Rolle darf welche Aktion ausführen? Admin darf immer alles.
   Unbekannte Aktionen werden abgelehnt (sicher per Default). */
const ACTION_RIGHTS = {
  // Buchen / Passagiere bearbeiten
  addBacklog:      ["dispatch", "kasse"],
  startNow:        ["dispatch", "kasse"],
  addPassenger:    ["dispatch", "kasse"],
  removePassenger: ["dispatch", "kasse"],
  removeBacklog:   ["dispatch", "kasse"],
  // Flug-Status / Betrieb (auch Groundcrew)
  pullToBriefing:  ["dispatch", "groundcrew"],
  takeoff:         ["dispatch", "groundcrew"],
  land:            ["dispatch", "groundcrew"],
  cancelActive:    ["dispatch", "groundcrew"],
  toggleAus:       ["dispatch", "groundcrew"],
  // Nur Dispatch
  moveGroup:       ["dispatch"],
  addBlock:        ["dispatch"],
  removeBlock:     ["dispatch"],
  // Anzeige-Texte
  setConfig:       ["dispatch"],
  // Nur Admin
  saveAircraft:    [],
  createAircraft:  [],
  removeAircraft:  [],
  reset:           [],
  importFleet:     [],
  endOfDay:        [],
};
function mayPerform(role, type) {
  if (role === "admin") return true;
  const allowed = ACTION_RIGHTS[type];
  return Array.isArray(allowed) && allowed.includes(role);
}

/* ================================================================== */
/*  HTTP / REST                                                       */
/* ================================================================== */
const app = express();
app.set("trust proxy", 1); // hinter dem Webhosting-Proxy: echte Client-IP aus X-Forwarded-For
app.use(express.json({ limit: "1mb" }));

// Sicherheits-Header (HSTS wird hier gesetzt, sobald über HTTPS ausgeliefert)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  // HSTS nur über HTTPS (req.secure berücksichtigt X-Forwarded-Proto via trust proxy)
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

// Brute-Force-Schutz für /api/login (pro IP)
const LOGIN_MAX = 8, LOGIN_WINDOW = 15 * 60 * 1000, LOGIN_LOCK = 15 * 60 * 1000;
const loginFails = new Map(); // ip -> { count, first, lockedUntil }
const loginBlockedSec = (ip) => {
  const e = loginFails.get(ip);
  return (e && e.lockedUntil > Date.now()) ? Math.ceil((e.lockedUntil - Date.now()) / 1000) : 0;
};
const noteLoginFail = (ip) => {
  const now = Date.now();
  let e = loginFails.get(ip);
  if (!e || now - e.first > LOGIN_WINDOW) e = { count: 0, first: now, lockedUntil: 0 };
  e.count++;
  if (e.count >= LOGIN_MAX) e.lockedUntil = now + LOGIN_LOCK;
  loginFails.set(ip, e);
};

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

app.get("/api/branding", (_req, res) => {
  res.json({ title: state.config.title || DEFAULT_CONFIG.title, subtitle: state.config.subtitle || "" });
});

app.post("/api/login", (req, res) => {
  const ip = req.ip || "?";
  const wait = loginBlockedSec(ip);
  if (wait) return res.status(429).json({ error: `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Min. erneut versuchen.` });
  const { username, password } = req.body || {};
  const u = findByName(username);
  if (!u || !verifyPwd(password, u.passwordHash)) {
    noteLoginFail(ip);
    audit("login_fail", { user: String(username || "").slice(0, 40), ip });
    return res.status(401).json({ error: "Benutzername oder Passwort falsch" });
  }
  loginFails.delete(ip);
  const token = createSession(u.id);
  audit("login", { user: u.username, role: u.role, ip });
  res.json({ token, role: u.role, username: u.username, userId: u.id, mustChange: !!u.mustChangePassword });
});

app.post("/api/logout", auth, (req, res) => {
  sessions.delete(req.token);
  audit("logout", { user: req.user.username });
  res.json({ ok: true });
});

app.get("/api/users", auth, requireAdmin, (_req, res) => {
  res.json(users.map(publicUser));
});

app.post("/api/users", auth, requireAdmin, (req, res) => {
  const { username, password, role } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "Name und Passwort erforderlich" });
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: "Ungültige Rolle" });
  if (findByName(username)) return res.status(400).json({ error: "Benutzername bereits vergeben" });
  const u = {
    id: randomBytes(8).toString("hex"),
    username: String(username).trim(),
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

app.delete("/api/users/:id", auth, requireAdmin, (req, res) => {
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Eigenes Konto kann nicht gelöscht werden" });
  if (u.role === "admin" && countAdmins() <= 1) return res.status(400).json({ error: "Letzter Admin kann nicht gelöscht werden" });
  users = users.filter((x) => x.id !== u.id);
  saveUsers(users);
  // Sessions des gelöschten Benutzers beenden
  for (const [t, s] of sessions) if (s.userId === u.id) sessions.delete(t);
  audit("user_delete", { by: req.user.username, target: u.username });
  res.json({ ok: true });
});

app.put("/api/users/:id/role", auth, requireAdmin, (req, res) => {
  const { role } = req.body || {};
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: "Ungültige Rolle" });
  const u = findUser(req.params.id);
  if (!u) return res.status(404).json({ error: "Benutzer nicht gefunden" });
  if (u.role === "admin" && role !== "admin" && countAdmins() <= 1) {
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
  // denn dort ist es systembedingt bekannt (admin/admin bzw. das vom Admin vergebene).
  // Nur der Admin-Reset für ein fremdes Konto kommt ohne aus.
  if (selfChange) {
    if (typeof currentPassword !== "string" || !currentPassword) {
      return res.status(400).json({ error: "Aktuelles Passwort erforderlich" });
    }
    if (!verifyPwd(currentPassword, u.passwordHash)) {
      audit("user_password_fail", { by: req.user.username, target: u.username, ip: req.ip });
      return res.status(403).json({ error: "Aktuelles Passwort falsch" });
    }
  }
  // Typ explizit prüfen statt casten: String(12345678) ergäbe ein Passwort, das so niemand gemeint hat.
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return res.status(400).json({ error: "Mindestens 8 Zeichen" });
  }
  u.passwordHash = hashPwd(newPassword);
  // selbst gewählt -> erledigt; Admin setzt für anderen -> der/die muss beim nächsten Login ändern
  u.mustChangePassword = selfChange ? false : true;
  saveUsers(users);
  // Admin-Reset für ein fremdes Konto sperrt das Zielkonto überall aus - genau dafür ist er da.
  // Beim Selbstwechsel bleiben andere Sessions bewusst bestehen: bei einer Veranstaltung sitzt
  // dieselbe Rolle auf mehreren Tablets, ein globaler Logout mitten im Betrieb wäre schlimmer.
  if (!selfChange) for (const [t, s] of sessions) if (s.userId === u.id) sessions.delete(t);
  audit("user_password", { by: req.user.username, target: u.username, self: selfChange });
  res.json({ ok: true });
});

/* ---- gebautes Frontend ausliefern ---- */
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get("*", (_req, res) => res.sendFile(path.join(DIST, "index.html")));
} else {
  app.get("*", (_req, res) =>
    res.status(503).send("Frontend noch nicht gebaut. Bitte zuerst: npm run build"));
}

const server = http.createServer(app);

/* ================================================================== */
/*  WebSocket: Live-Sync mit Token-Auth                               */
/* ================================================================== */
const wss = new WebSocketServer({ server });

function broadcast() {
  const msg = JSON.stringify({ type: "state", fleet: state.fleet, config: state.config });
  wss.clients.forEach((c) => { if (c.readyState === 1) c.send(msg); });
}

function presenceList() {
  const arr = [];
  wss.clients.forEach((c) => { if (c.readyState === 1 && c._user) arr.push({ username: c._user.username, role: c._user.role }); });
  arr.sort((a, b) => a.username.localeCompare(b.username));
  return arr;
}
// Anwesenheitsliste nur an Admins senden (Datensparsamkeit)
function broadcastPresence() {
  const msg = JSON.stringify({ type: "presence", users: presenceList() });
  wss.clients.forEach((c) => { if (c.readyState === 1 && c._user && c._user.role === "admin") c.send(msg); });
}

wss.on("connection", (ws) => {
  let authed = false, token = "";
  // Token nicht mehr in der URL – Client schickt {type:"auth", token} als erste Nachricht.
  const authTimer = setTimeout(() => { if (!authed) { try { ws.close(); } catch (_) {} } }, 5000);
  ws.on("close", () => { clearTimeout(authTimer); if (authed) broadcastPresence(); });

  ws.on("message", (data) => {
    let m;
    try { m = JSON.parse(data); } catch (_) { return; }
    if (!m || typeof m.type !== "string") return;

    if (!authed) {
      if (m.type !== "auth" || typeof m.token !== "string") { ws.close(); return; }
      const user = sessionUser(m.token);
      if (!user) { try { ws.send(JSON.stringify({ type: "authError" })); } catch (_) {} ws.close(); return; }
      authed = true; token = m.token; clearTimeout(authTimer);
      ws.role = user.role;
      ws._user = { username: user.username, role: user.role, userId: user.id };
      ws.send(JSON.stringify({
        type: "state", fleet: state.fleet, config: state.config,
        role: user.role, username: user.username, userId: user.id,
      }));
      broadcastPresence();
      return;
    }

    const u = sessionUser(token);
    if (!u) { try { ws.send(JSON.stringify({ type: "authError" })); } catch (_) {} ws.close(); return; }
    if (u.mustChangePassword) return;                 // bis Passwortwechsel keine Aktionen
    if (!mayPerform(u.role, m.type)) return;          // unerlaubt -> ignorieren
    if (isConfigAction(m.type)) state.config = applyConfig(state.config, m);
    else state.fleet = applyAction(state.fleet, m);
    persist();
    broadcast();
    audit("action", { user: u.username, role: u.role, type: m.type, acId: m.acId });
  });
});

server.listen(PORT, () => {
  console.log(`\n  Rundflug-Board läuft auf Port ${PORT}.`);
  console.log(`  Lokal:       http://localhost:${PORT}`);
  console.log(`  Öffentlich:  über Domain/Reverse-Proxy (HTTPS) – siehe README\n`);
});
