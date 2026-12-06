/* HTTP → HTTPS hinter dem Proxy des Hosters.

   Der Proxy (Apache/Passenger, Caddy …) nimmt Port 80 und 443 an und reicht
   beides an Node weiter; welches Protokoll der Browser benutzt hat, steht nur
   in X-Forwarded-Proto. Kommt eine Anfrage über reines HTTP, wird sie auf
   dieselbe Adresse mit https:// umgeleitet – sonst gingen Passwort und
   Sitzungs-Token beim Login im Klartext übers Netz.

   Bewusst nur, wenn der Header ausdrücklich "http" sagt: fehlt er (Proxy
   setzt ihn nicht, oder lokaler Betrieb ohne Proxy), wird nichts umgeleitet.
   So entsteht nie eine Endlosschleife, und der Offline-Betrieb im LAN
   (http://192.168.…) bleibt unberührt. */

const HOST_RE = /^[a-zA-Z0-9.\-]+(:\d{1,5})?$|^\[[0-9a-fA-F:.]+\](:\d{1,5})?$/;

/** Erstes Protokoll aus X-Forwarded-Proto ("http", "https" oder ""). */
export function forwardedProto(headers) {
  return String((headers && headers["x-forwarded-proto"]) || "").split(",")[0].trim().toLowerCase();
}

/** true, wenn die Anfrage laut Proxy über unverschlüsseltes HTTP kam. */
export function cameOverPlainHttp(headers) {
  return forwardedProto(headers) === "http";
}

/** Ziel der Umleitung oder null. GET/HEAD → 301, alles andere → 308
    (behält Methode und Body, ein POST /api/login wird also nicht still zu GET). */
export function httpsRedirect({ method, headers, url }) {
  if (!cameOverPlainHttp(headers)) return null;
  const host = String((headers && headers.host) || "");
  if (!HOST_RE.test(host)) return null;
  const path = typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/";
  const m = String(method || "GET").toUpperCase();
  return { status: m === "GET" || m === "HEAD" ? 301 : 308, location: `https://${host}${path}` };
}
