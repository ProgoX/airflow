/* ================================================================== *
 *  printJobs.js  ·  Druckaufträge für die zentrale Druckstation
 *  Helfer drucken nicht mehr auf dem eigenen Handy: der Server legt
 *  einen Auftrag an, die Druckstation (Laptop am Drucker) holt ihn ab,
 *  druckt und meldet „gedruckt“. Reine Funktionen, mit node --test prüfbar.
 *  Jeder Auftrag trägt eine Momentaufnahme von Flieger und Gruppe – so
 *  stimmt der Beladeplan auch dann, wenn die Station kurz offline war,
 *  und „nochmal drucken“ geht noch nach dem Start.
 * ================================================================== */
export const PRINT_MODES = ["local", "station"];
export const printModeOf = (config) => (config && config.printMode === "station" ? "station" : "local");
/* Jedes Gerät darf selbst wählen, wo es druckt („local“ oder „station“,
   im Browser gemerkt). Ohne eigene Wahl gilt der Standard des Admins. */
export const effectivePrintMode = (config, deviceChoice) => (PRINT_MODES.includes(deviceChoice) ? deviceChoice : printModeOf(config));

const MAX_JOBS = 50;
const DONE_KEEP_MS = 3 * 3600 * 1000;
const PENDING_KEEP_MS = 6 * 3600 * 1000;
export const CLAIM_TIMEOUT_MS = 2 * 60 * 1000;   // Station abgestürzt? Dann darf eine andere übernehmen.

function findGroup(fleet, acId, groupId) {
  const ac = (fleet || []).find((a) => a && a.id === acId);
  if (!ac) return null;
  const g = ac.active && ac.active.id === groupId ? ac.active : ac.next && ac.next.id === groupId ? ac.next : (ac.backlog || []).find((x) => x && x.id === groupId);
  return g ? { ac, g } : null;
}

const groupLabel = (g) => {
  const first = Array.isArray(g.passengers) && g.passengers[0] && g.passengers[0].name;
  return String(g.label || g.name || first || "").slice(0, 60);
};

/* Der Beladeplan braucht keine Handynummer – und die Momentaufnahme darf
   die Löschung der Nummern am Folgetag nicht überleben. */
const withoutContact = (g) => {
  if (!g || typeof g !== "object") return g;
  const { phone, smsOk, ...rest } = g; // eslint-disable-line no-unused-vars
  return rest;
};

export function makeJob({ fleet, acId, groupId, by, now, id }) {
  const hit = findGroup(fleet, acId, groupId);
  if (!hit) return null;
  // Nur, was der Beladeplan braucht: ohne Warteliste und Flugprotokoll anderer Gäste.
  const { backlog, flightLog, active, ...acSnap } = hit.ac; // eslint-disable-line no-unused-vars
  return {
    id, ts: now, by: String(by || ""), acId, groupId, reg: hit.ac.reg || "", label: groupLabel(hit.g),
    status: "pending", ac: acSnap, g: withoutContact(hit.g),
  };
}

/* Station übernimmt einen Auftrag. Nur einer darf drucken – zwei Stationen
   oder zwei Tabs drucken sonst doppelt. */
export function claimJob(jobs, id, station, now) {
  const j = (jobs || []).find((x) => x && x.id === id);
  if (!j) return { jobs, ok: false, reason: "unbekannt" };
  const stale = j.status === "printing" && now - (j.claimedTs || 0) > CLAIM_TIMEOUT_MS;
  if (j.status !== "pending" && !stale) return { jobs, ok: false, reason: "vergeben" };
  return { ok: true, jobs: jobs.map((x) => (x === j ? { ...x, status: "printing", claimedBy: String(station || ""), claimedTs: now } : x)) };
}

export function finishJob(jobs, id, ok, error, now) {
  let found = false;
  const out = (jobs || []).map((x) => {
    if (!x || x.id !== id) return x;
    found = true;
    return { ...x, status: ok ? "done" : "error", doneTs: now, ...(ok ? {} : { error: String(error || "Druck fehlgeschlagen").slice(0, 160) }) };
  });
  return { jobs: out, found };
}

export function reprintJob(jobs, id, by, now, newId) {
  const j = (jobs || []).find((x) => x && x.id === id);
  if (!j) return { jobs, job: null };
  const job = { ...j, id: newId, ts: now, by: String(by || ""), status: "pending", reprint: true, g: withoutContact(j.g) };
  delete job.claimedBy; delete job.claimedTs; delete job.doneTs; delete job.error;
  return { jobs: [...jobs, job], job };
}

/* cutoffTs (optional): Aufträge von vor dem Stichtag fallen immer weg –
   so räumt die tägliche Löschung auch ohne neue Druckaufträge auf. */
export function pruneJobs(jobs, now, cutoffTs = 0) {
  const keep = (jobs || []).filter((j) => j && (j.ts || 0) >= cutoffTs && (
    j.status === "pending" || j.status === "printing" ? now - (j.ts || 0) < PENDING_KEEP_MS : now - (j.doneTs || j.ts || 0) < DONE_KEEP_MS));
  return keep.slice(-MAX_JOBS);
}
