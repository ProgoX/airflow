/* ================================================================== *
 *  messageLogic.js  ·  Push-Nachrichten an Helfer (pure, geteilt)
 *  Dispatch/Admin schickt eine Nachricht an alle oder an bestimmte
 *  Rollen. Sie erscheint bei den Empfängern als Overlay und muss
 *  quittiert werden; der Absender sieht, wer quittiert hat.
 *  Reines Modul ohne Server-Abhängigkeiten – damit von node --test prüfbar.
 * ================================================================== */

export const MESSAGE_ROLES = ["admin", "dispatch", "groundcrew", "spotter", "kasse", "viewer"];
export const MSG_TEXT_MAX = 500;
export const MSG_KEEP_MS = 24 * 60 * 60 * 1000;   // nach einem Tag fällt eine Nachricht weg
export const MSG_MAX = 100;                        // höchstens so viele werden aufbewahrt

/* Eingabe prüfen -> { text, roles } oder { error }. roles "all" = alle Rollen. */
export function normalizeMessageInput(body) {
  const b = body && typeof body === "object" ? body : {};
  if (typeof b.text !== "string" || !b.text.trim()) return { error: "Text fehlt" };
  const text = b.text.trim();
  if (text.length > MSG_TEXT_MAX) return { error: `Text zu lang (max. ${MSG_TEXT_MAX} Zeichen)` };
  // An einzelne Konten (z. B. Groundcrew anstupsen): toIds statt Rollen.
  if (Array.isArray(b.toIds)) {
    const toIds = [...new Set(b.toIds.filter((x) => typeof x === "string" && x && x.length <= 64))].slice(0, 20);
    if (!toIds.length) return { error: "Empfänger fehlen" };
    return { text, roles: [], toIds };
  }
  let roles;
  if (b.roles === "all") roles = [...MESSAGE_ROLES];
  else if (Array.isArray(b.roles)) roles = MESSAGE_ROLES.filter((r) => b.roles.includes(r));
  else return { error: "Empfänger fehlen" };
  if (!roles.length) return { error: "Mindestens eine Rolle auswählen" };
  return { text, roles };
}

/* Automatische Nachricht, wenn ein Flieger mit Wartenden außer Betrieb geht:
   an Dispatch und Admin, mit der Liste der umzubuchenden Gruppen. */
export function ausMessageText(ac) {
  const bl = (ac && Array.isArray(ac.backlog) ? ac.backlog : []).filter(Boolean);
  if (!bl.length) return "";
  const list = bl.map((g) => {
    const n = (g.label || g.name || (g.passengers && g.passengers[0] && g.passengers[0].name) || "Gruppe").trim();
    return `${n}${g.ticket ? ` #${g.ticket}` : ""} (${g.guests || 0})`;
  }).join(", ");
  const t = `${ac.reg} ist außer Betrieb – ${bl.length} wartende ${bl.length === 1 ? "Gruppe" : "Gruppen"} bitte umbuchen: ${list}`;
  return t.length > MSG_TEXT_MAX ? t.slice(0, MSG_TEXT_MAX - 1) + "…" : t;
}

/* Alte Nachrichten verwerfen (Alter und Anzahl). */
export const pruneMessages = (messages, now) =>
  (Array.isArray(messages) ? messages : []).filter((m) => m && now - m.ts < MSG_KEEP_MS).slice(0, MSG_MAX);

/* Wer soll eine Nachricht bekommen? Alle anmeldbaren Konten der Zielrollen,
   außer dem Absender selbst. users: [{ id, username, role }] */
const isFor = (msg, u) => (Array.isArray(msg.toIds) && msg.toIds.length ? msg.toIds.includes(u.id) : msg.roles.includes(u.role));
export const messageRecipients = (msg, users) =>
  (users || []).filter((u) => u && isFor(msg, u) && u.id !== msg.fromId);

/* Was ein Konto sieht:
   inbox – an seine Rolle gerichtet, noch nicht von ihm quittiert (Overlay)
   sent  – nur für Konten mit dem Recht „message“: alle Nachrichten mit
           Quittungsstand (wer hat, wer noch nicht). */
export function messagesFor(messages, user, canManage, users, now) {
  const list = pruneMessages(messages, now);
  const inbox = list
    .filter((m) => !m.recalled && isFor(m, user) && m.fromId !== user.id && !(m.acks && m.acks[user.id]))
    .map((m) => ({ id: m.id, ts: m.ts, from: m.from, text: m.text }))
    .reverse(); // älteste zuerst quittieren
  const sent = canManage ? list.map((m) => {
    const acks = m.acks || {};
    const rec = messageRecipients(m, users);
    return {
      id: m.id, ts: m.ts, from: m.from, text: m.text, roles: m.roles,
      toNames: Array.isArray(m.toIds) && m.toIds.length ? rec.map((u) => u.username) : null,
      recalled: m.recalled ? { by: m.recalled.by, ts: m.recalled.ts } : null,
      acked: rec.filter((u) => acks[u.id]).map((u) => ({ username: u.username, role: u.role, ts: acks[u.id].ts })),
      open: rec.filter((u) => !acks[u.id]).map((u) => ({ username: u.username, role: u.role })),
    };
  }) : [];
  return { inbox, sent };
}

/* Quittung eintragen (pure) -> neue Nachrichtenliste. Nur Empfänger dürfen
   quittieren; eine zweite Quittung ändert nichts. */
export function ackMessage(messages, id, user, now) {
  return (messages || []).map((m) => {
    if (!m || m.id !== id || m.recalled || !isFor(m, user) || m.fromId === user.id) return m;
    if (m.acks && m.acks[user.id]) return m;
    return { ...m, acks: { ...(m.acks || {}), [user.id]: { ts: now } } };
  });
}

/* Nachricht zurückrufen (pure): Wer noch nicht quittiert hat, sieht sie nicht
   mehr; Quittungen bleiben stehen. Einmal zurückgerufen bleibt sie es. */
export const recallMessage = (messages, id, user, now) =>
  (messages || []).map((m) => (m && m.id === id && !m.recalled ? { ...m, recalled: { by: user.username, ts: now } } : m));
