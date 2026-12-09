/* ================================================================== *
 *  guestLinks.js  ·  Infos & Links auf der Gäste-Statusseite (/status)
 *  Admins pflegen die Liste in den Einstellungen (config.guestLinks).
 *  Nur https-Links, damit auf der öffentlichen Seite kein javascript:-
 *  oder http-Link landet.
 * ================================================================== */
export const GUEST_LINKS_MAX = 8;
export const GUEST_LINK_TITLE_MAX = 60;
export const GUEST_LINK_TEXT_MAX = 160;
export const GUEST_LINK_URL_MAX = 300;

export const DEFAULT_GUEST_LINKS = [
  { title: "Akaflieg Freiburg", text: "Fliegen lernen im Luftsportverein am Flugplatz Freiburg – vom Segelflug bis zum Motorflug.", url: "https://www.akaflieg-freiburg.de/" },
  { title: "Flugplatz Freiburg – Fakten", text: "Was leistet der Flugplatz heute? Infrastruktur, Stadtklima, Wirtschaft und regionale Bedeutung.", url: "https://edtf.info/" },
  { title: "Open Airport Freiburg", text: "Alles rund um den Tag der offenen Tür am Flugplatz Freiburg.", url: "https://www.open-airport-freiburg.de/" },
];

export function guestLinkUrlOk(u) {
  if (typeof u !== "string" || !u || u.length > GUEST_LINK_URL_MAX || /\s/.test(u)) return false;
  try { const x = new URL(u); return x.protocol === "https:" && !!x.hostname && !x.username && !x.password; } catch (_) { return false; }
}

export function guestLinksOk(v) {
  return Array.isArray(v) && v.length <= GUEST_LINKS_MAX && v.every((l) => l && typeof l === "object" && !Array.isArray(l)
    && typeof l.title === "string" && l.title.trim() && l.title.length <= GUEST_LINK_TITLE_MAX
    && (l.text == null || (typeof l.text === "string" && l.text.length <= GUEST_LINK_TEXT_MAX))
    && guestLinkUrlOk(l.url)
    && Object.keys(l).every((k) => k === "title" || k === "text" || k === "url"));
}

/* Liste für die Gästeseite: gespeicherte Liste, sonst die Vorgabe. */
export const guestLinksOf = (config) => (config && guestLinksOk(config.guestLinks) ? config.guestLinks : DEFAULT_GUEST_LINKS)
  .map((l) => ({ title: l.title.trim(), text: (l.text || "").trim(), url: l.url }));
