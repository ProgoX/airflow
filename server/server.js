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
import { seedFleet, applyAction } from "../src/boardLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(ROOT, "data", "board.json");
const USERS_FILE = path.join(ROOT, "data", "users.json");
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
const VALID_ROLES = ["admin", "dispatch", "kasse", "viewer"];

function loadUsers() {
  try { return JSON.parse(fs.readFileSync(USERS_FILE, "utf8")); } catch { return null; }
}
function saveUsers(list) {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  fs.writeFileSync(USERS_FILE, JSON.stringify(list, null, 2));
}

let users = loadUsers();
if (!users || users.length === 0) {
  users = [{
    id: randomBytes(8).toString("hex"),
    username: "admin",
    passwordHash: hashPwd("admin"),
    role: "admin",
    createdAt: new Date().toISOString(),
  }];
  saveUsers(users);
  console.log("\n  ⚠️  Standardbenutzer angelegt: admin / admin");
  console.log("  Bitte sofort in der Benutzerverwaltung ändern!\n");
}

/* ===