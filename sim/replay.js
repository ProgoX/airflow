/* ================================================================== *
 *  sim/replay.js  ·  Aktionen anwenden, prüfen, Folgen verkleinern
 * ================================================================== */

import { applyAction } from "../src/boardLogic.js";
import { checkFleet, track, newLedger, deepFreeze } from "./invariants.js";

/* Nicht deterministisch per Konstruktion: reset erzeugt neue uid()s,
   land ohne ts fällt auf Date.now() zurück. */
const nondeterministic = (a) => a && (a.type === "reset" || (a.type === "land" && !a.ts));

/* Eine Aktion anwenden und alles prüfen, was sich prüfen lässt. */
export function step(fleet, ledger, action) {
  const extra = [];
  track(ledger, fleet, action);
  let next;
  try {
    next = applyAction(deepFreeze(fleet), action);
  } catch (e) {
    const mut = e instanceof TypeError && /read only|not extensible|frozen/i.test(e.message);
    extra.push({ severity: "hart", code: mut ? "mutation" : "absturz", msg: `${action.type}: ${e.message}` });
    return { fleet, violations: extra };
  }
  if (!nondeterministic(action)) {
    const again = applyAction(structuredClone(fleet), action);
    if (JSON.stringify(again) !== JSON.stringify(next))
      extra.push({ severity: "hart", code: "determinismus", msg: `${action.type}: zweimal angewandt, verschiedene Ergebnisse` });
  }
  return { fleet: next, violations: [...extra, ...checkFleet(next, ledger)] };
}

/* Ganze Folge abspielen; liefert die erste Verletzung mit passendem Code. */
export function replay(initial, actions, code) {
  let fleet = structuredClone(initial);
  const ledger = newLedger();
  for (let i = 0; i < actions.length; i++) {
    const r = step(fleet, ledger, actions[i]);
    fleet = r.fleet;
    const hit = r.violations.find((v) => !code || v.code === code);
    if (hit) return { index: i, violation: hit };
  }
  return null;
}

/* Delta-Debugging light: entfernt Blöcke von Aktionen, solange der
   Fehler (gleicher Code) bestehen bleibt. Ergebnis ist meist eine
   Handvoll Schritte statt eines ganzen Flugtags. */
export function minimize(initial, actions, code) {
  const first = replay(initial, actions, code);
  if (!first) return actions;
  let cur = actions.slice(0, first.index + 1);
  for (let chunk = Math.max(1, cur.length >> 1); chunk >= 1; chunk >>= 1) {
    let i = 0;
    while (i < cur.length) {
      const cand = cur.slice(0, i).concat(cur.slice(i + chunk));
      const r = cand.length ? replay(initial, cand, code) : null;
      if (r) cur = cand.slice(0, r.index + 1);
      else i += chunk;
    }
  }
  return cur;
}
