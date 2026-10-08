/* ================================================================== *
 *  sms.js  ·  Versand über die LOX24-REST-API (nur Server)
 *  Doku: https://doc.lox24.eu  ·  POST https://api.lox24.eu/sms
 *  Das Token kommt ausschließlich aus der Umgebungsvariablen
 *  LOX24_API_TOKEN. Es wird nirgends gespeichert, nicht an den Client
 *  geschickt und nie protokolliert – auch nicht in Fehlermeldungen.
 * ================================================================== */
import { smsParts, isValidSender } from "../src/smsLogic.js";

export const LOX24_URL = "https://api.lox24.eu/sms";
const TIMEOUT_MS = 15000;

export const tokenConfigured = () => !!(process.env.LOX24_API_TOKEN || "").trim();

/* Kurze, lesbare Fehlermeldung für Board und Protokoll. */
const STATUS_TEXT = {
  400: "Anfrage ungültig", 401: "Token ungültig", 402: "Guthaben aufgebraucht",
  403: "Zugriff verweigert", 422: "Daten abgelehnt", 429: "Zu viele Anfragen",
};

/* sendSms -> { status: "test"|"sent"|"error", error?, providerId?, parts }
   dryRun: kein Netzaufruf, nur Rückgabe "test". fetchImpl ist für Tests
   austauschbar; produktiv das globale fetch (Node ≥ 18). */
export async function sendSms({ to, text, sender, callbackData, dryRun }, fetchImpl = globalThis.fetch) {
  const { parts, unicode } = smsParts(text);
  if (!to) return { status: "error", error: "Ungültige Telefonnummer", parts };
  if (!text || !String(text).trim()) return { status: "error", error: "Leerer Text", parts };
  if (dryRun) return { status: "test", parts };

  const token = (process.env.LOX24_API_TOKEN || "").trim();
  if (!token) return { status: "error", error: "LOX24_API_TOKEN fehlt – echter Versand deaktiviert", parts };
  const senderId = isValidSender(sender) ? sender.trim() : "Akaflieg";

  const body = {
    sender_id: senderId,
    phone: to,
    text: String(text),
    service_code: "direct",
    is_unicode: unicode,
  };
  if (callbackData) body.callback_data = String(callbackData).slice(0, 36);

  try {
    const res = await fetchImpl(LOX24_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-LOX24-AUTH-TOKEN": token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (res.status === 201 || res.ok) return { status: "sent", providerId: (data && data.uuid) || null, parts };
    const detail = data && (data.detail || data["hydra:description"] || data.title || data.message);
    const msg = `LOX24 ${res.status}${STATUS_TEXT[res.status] ? " " + STATUS_TEXT[res.status] : ""}${detail ? ": " + String(detail).slice(0, 160) : ""}`;
    return { status: "error", error: msg, parts };
  } catch (e) {
    const msg = e && e.name === "TimeoutError" ? "Zeitüberschreitung bei LOX24" : "Netzwerkfehler beim Versand";
    return { status: "error", error: msg, parts };
  }
}
