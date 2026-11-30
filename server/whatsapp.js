/* ================================================================== *
 *  whatsapp.js  ·  Versand und Empfang über die WhatsApp Cloud API (Meta)
 *  Doku: https://developers.facebook.com/docs/whatsapp/cloud-api
 *  Zugangsdaten nur aus Umgebungsvariablen – nie in board.json, nie an
 *  den Client, nie ins Log:
 *    WHATSAPP_TOKEN            dauerhaftes Token des Systemnutzers
 *    WHATSAPP_PHONE_NUMBER_ID  ID der Absendernummer (nicht geheim)
 *    WHATSAPP_APP_SECRET       App-Geheimcode, prüft die Webhook-Signatur
 *    WHATSAPP_VERIFY_TOKEN     selbst gewähltes Wort für die Webhook-Einrichtung
 *    WHATSAPP_API_VERSION      optional, Standard v23.0
 * ================================================================== */
import { createHmac, createHash, timingSafeEqual } from "crypto";

const TIMEOUT_MS = 15000;
const env = (k) => (process.env[k] || "").trim();
/* WHATSAPP_GRAPH_URL nur für lokale Tests (Ersatz-Server statt Meta). */
const graph = () => (env("WHATSAPP_GRAPH_URL") || `https://graph.facebook.com/${env("WHATSAPP_API_VERSION") || "v23.0"}`).replace(/\/+$/, "");

/* Versand braucht Token + Nummer-ID, Empfang zusätzlich App-Secret und Verify-Token. */
export const waConfigured = () => !!(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID"));
export const waWebhookConfigured = () => waConfigured() && !!(env("WHATSAPP_APP_SECRET") && env("WHATSAPP_VERIFY_TOKEN"));

const sameText = (a, b) => {
  const h = (s) => createHash("sha256").update(String(s)).digest();
  return timingSafeEqual(h(a), h(b));
};

/* GET-Aufruf von Meta beim Eintragen der Webhook-URL. */
export function verifyChallenge(query) {
  const want = env("WHATSAPP_VERIFY_TOKEN");
  if (!want || !query) return null;
  if (query["hub.mode"] !== "subscribe") return null;
  const given = typeof query["hub.verify_token"] === "string" ? query["hub.verify_token"] : "";
  if (!given || !sameText(given, want)) return null;
  const ch = query["hub.challenge"];
  return typeof ch === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(ch) ? ch : null;
}

/* X-Hub-Signature-256: "sha256=" + HMAC-SHA256(App-Secret, roher Body). */
export function validSignature(rawBody, header, secret = env("WHATSAPP_APP_SECRET")) {
  if (!secret || !rawBody || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"), "utf8");
  const got = Buffer.from(header.slice(7), "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

const ERR_TEXT = {
  131047: "24-h-Fenster abgelaufen (Gast hat zu lange nicht geschrieben)",
  131026: "Empfänger nicht erreichbar",
  131030: "Nummer nicht als Testempfänger eingetragen",
  190: "Token ungültig oder abgelaufen",
  10: "Berechtigung fehlt",
  100: "Anfrage ungültig",
  131056: "Zu viele Nachrichten an diesen Empfänger",
  130429: "Zu viele Anfragen",
};

/* sendWhatsApp -> { status: "test"|"sent"|"error", error?, providerId? } */
export async function sendWhatsApp({ to, text, dryRun }, fetchImpl = globalThis.fetch) {
  if (!to || !/^[1-9]\d{6,14}$/.test(String(to))) return { status: "error", error: "Ungültige WhatsApp-Kennung" };
  if (!text || !String(text).trim()) return { status: "error", error: "Leerer Text" };
  if (dryRun) return { status: "test" };
  if (!waConfigured()) return { status: "error", error: "WhatsApp nicht eingerichtet (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID fehlen)" };
  try {
    const res = await fetchImpl(`${graph()}/${encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID"))}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("WHATSAPP_TOKEN")}` },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: String(to), type: "text", text: { body: String(text).slice(0, 4096), preview_url: false } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (res.ok) return { status: "sent", providerId: (data && data.messages && data.messages[0] && data.messages[0].id) || null };
    const err = (data && data.error) || {};
    const code = err.code;
    const known = ERR_TEXT[code];
    return { status: "error", error: `WhatsApp ${res.status}${code ? ` (${code})` : ""}${known ? ": " + known : err.message ? ": " + String(err.message).slice(0, 160) : ""}` };
  } catch (e) {
    return { status: "error", error: e && e.name === "TimeoutError" ? "Zeitüberschreitung bei WhatsApp" : "Netzwerkfehler beim WhatsApp-Versand" };
  }
}

/* Angezeigte Nummer (für den wa.me-Link auf dem QR-Schild). Einmal holen, merken. */
let displayNumber = null;
let displayTried = 0;
export async function getDisplayNumber(fetchImpl = globalThis.fetch) {
  if (displayNumber || !waConfigured()) return displayNumber;
  if (Date.now() - displayTried < 10 * 60 * 1000) return null;
  displayTried = Date.now();
  try {
    const res = await fetchImpl(`${graph()}/${encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID"))}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await res.json().catch(() => null);
    const n = data && typeof data.display_phone_number === "string" ? data.display_phone_number.replace(/\D/g, "") : "";
    if (res.ok && /^[1-9]\d{6,14}$/.test(n)) displayNumber = n;
  } catch (_) {}
  return displayNumber;
}
export const cachedDisplayNumber = () => displayNumber;
