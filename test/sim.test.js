/* ================================================================== *
 *  test/sim.test.js  ·  Simulationstests (sim/)
 *
 *  1. Die aus RundflugBoard.jsx gelesene Client-Logik ist vorhanden
 *     und rechnet wie erwartet.
 *  2. Gleicher Seed → exakt gleicher Tag.
 *  3. Die Betriebs-Szenarien ohne Störungen erzeugen keine harten
 *     Verletzungen.
 *  4. Befunde der Chaos-Simulation als minimale Folgen. Sie sind als
 *     todo markiert: sie beschreiben das gewünschte Verhalten und
 *     schlagen heute fehl, ohne `npm test` rot zu machen. Wer einen
 *     davon behebt, nimmt das todo heraus.
 * ================================================================== */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { client } from "../sim/clientLogic.js";
import { runDay, initialFleet, at } from "../sim/day.js";
import { replay, minimize } from "../sim/replay.js";
import { makeRng } from "../sim/rng.js";
import { SCENARIOS } from "../sim/scenarios.js";
import { DEFAULT_FLEET } from "../src/boardLogic.js";

const SEEDS = [1, 2, 3, 4, 5];
const hard = (r) => r.violations.filter((v) => v.severity === "hart");

describe("Client-Logik aus RundflugBoard.jsx", () => {
  test("alle benötigten Funktionen werden gefunden", () => {
    for (const k of ["evaluateWB", "slotTimes", "nextSlotMs", "activeBlock", "upcomingBlock", "hmToMs"])
      assert.equal(typeof client[k], "function", k);
  });
  test("evaluateWB: DR 300 mit drei leichten Gästen ok, mit drei schweren zu schwer", () => {
    const wb = DEFAULT_FLEET.find((f) => f.reg === "D-EICC").wb;
    assert.equal(client.evaluateWB(wb, [70, 70, 70]).state, "ok");
    assert.equal(client.evaluateWB(wb, [110, 110, 110]).state, "weight");
  });
  test("slotTimes legt keinen Slot in eine Sperrzeit", () => {
    const [ac] = initialFleet(makeRng(1));
    const now = at("12:00");
    const blocked = { ...ac, blocks: [{ id: "B1", start: "12:10", end: "13:00", reason: "Tanken" }] };
    const next = client.nextSlotMs(blocked, now);
    assert.equal(next, at("13:00"), "40-min-Umlauf passt nicht vor 12:10 → erst nach der Sperre");
  });
});

describe("Reproduzierbarkeit", () => {
  test("gleicher Seed → gleiche Aktionsfolge", () => {
    const a = runDay(SCENARIOS.chaos, 7), b = runDay(SCENARIOS.chaos, 7);
    assert.equal(JSON.stringify(a.actions), JSON.stringify(b.actions));
  });
  /* Bewusst nicht an einen echten Befund gekoppelt: sonst würde dieser
     Test rot, sobald die Befunde unten behoben sind. Stattdessen wird in
     einen normalen Tag eine Gruppe mit 2 Gästen im Einsitzer D-KEWW
     eingestreut (vom Reducer erlaubt, weicher Befund "kapazitaet"). */
  test("Minimierung schält einen eingestreuten Befund aus einem ganzen Tag", () => {
    const r = runDay(SCENARIOS.normal, 1);
    const kew = r.initial.find((a) => a.reg === "D-KEWW").id;
    const bad = { type: "addBacklog", acId: kew, group: { id: "GX", label: "Sim GX", guests: 2, weights: [70, 70], createdTs: at("12:00") } };
    const mid = r.actions.length >> 1;
    const actions = [...r.actions.slice(0, mid), bad, ...r.actions.slice(mid)];
    assert.equal(replay(r.initial, r.actions, "kapazitaet"), null, "Ausgangstag ohne Kapazitätsbefund");
    assert.ok(actions.length > 100, `ganzer Tag: ${actions.length} Aktionen`);
    const min = minimize(r.initial, actions, "kapazitaet");
    assert.deepEqual(min, [bad]);
    assert.ok(replay(r.initial, min, "kapazitaet"));
  });
});

describe("Betriebs-Szenarien ohne Störungen: keine harten Verletzungen", () => {
  for (const name of ["normal", "ansturm", "wetterpause", "ausfall"]) {
    test(name, () => {
      for (const s of SEEDS) {
        const r = runDay(SCENARIOS[name], s);
        assert.deepEqual(hard(r), [], `Seed ${s}`);
        assert.ok(r.stats.flights > 0, `Seed ${s}: es wird geflogen`);
      }
    });
  }
});

describe("Szenario ausfall", () => {
  test("D-EICC ist am Tagesende abgemeldet, ohne Gruppe und ohne Backlog – auch wenn sie beim Ausfall in der Luft war", () => {
    for (let s = 1; s <= 10; s++) {
      const r = runDay(SCENARIOS.ausfall, s);
      const a = r.fleet.find((x) => x.reg === "D-EICC");
      assert.equal(a.status, "aus", `Seed ${s}`);
      assert.equal(a.active, null, `Seed ${s}`);
      assert.deepEqual(a.backlog, [], `Seed ${s}`);
    }
  });
});

/* ---- Befunde als minimale Folgen ---------------------------------- */
const fleet0 = () => initialFleet(makeRng(99));
const G = (id) => ({ id, label: `Sim ${id}`, name: `Sim ${id}`, guests: 1, weights: [60], passengers: [{ id: `${id}-P1`, weight: 60 }], createdTs: at("10:00"), durationMin: 20 });
const ok = (actions, code) => assert.equal(replay(fleet0(), actions, code), null);

describe("Befunde der Chaos-Simulation", () => {
  const A = () => fleet0()[0].id;

  test("zwei Dispatcher buchen denselben freien Flieger: erste Gruppe darf nicht verschwinden",
    { todo: "startNow überschreibt eine aktive Gruppe" }, () => {
      ok([
        { type: "startNow", acId: A(), group: G("G1"), ts: at("10:05") },
        { type: "startNow", acId: A(), group: G("G2"), ts: at("10:05") },
      ], "gruppe-verloren");
    });

  test("zweite Groundcrew holt auf altem Stand: Gruppe im Briefing darf nicht verschwinden",
    { todo: "pullToBriefing überschreibt eine aktive Gruppe" }, () => {
      ok([
        { type: "addBacklog", acId: A(), group: G("G1") },
        { type: "addBacklog", acId: A(), group: G("G2") },
        { type: "pullToBriefing", acId: A(), groupId: "G1", ts: at("10:05") },
        { type: "pullToBriefing", acId: A(), groupId: "G2", ts: at("10:06") },
      ], "gruppe-verloren");
    });

  test("Landung auf altem Stand trifft die nächste Gruppe im Briefing: kein Flug ohne Start",
    { todo: "land prüft nicht, ob der Flieger in der Luft ist" }, () => {
      ok([
        { type: "startNow", acId: A(), group: G("G1"), ts: at("10:05") },
        { type: "land", acId: A(), ts: at("10:08") },
      ], "flug-ohne-start");
    });

  test("verspätet zugestellter startNow nach der Landung: Gruppe darf nicht zweimal fliegen",
    { todo: "startNow ist nicht idempotent (Offline-Warteschlange, Doppel-Tap)" }, () => {
      const g = G("G1");
      ok([
        { type: "startNow", acId: A(), group: g, ts: at("10:05") },
        { type: "takeoff", acId: A(), ts: at("10:15") },
        { type: "land", acId: A(), ts: at("10:35") },
        { type: "startNow", acId: A(), group: g, ts: at("10:05") },
      ], "gruppe-doppelt");
    });

  test("doppelt zugestelltes addBacklog: Gruppe darf nur einmal im Backlog stehen",
    { todo: "addBacklog ist nicht idempotent" }, () => {
      const g = G("G1");
      ok([
        { type: "addBacklog", acId: A(), group: g },
        { type: "addBacklog", acId: A(), group: g },
      ], "gruppe-doppelt");
    });

  test("verspätete Landung mit älterem Zeitstempel: Protokollzeiten bleiben aufsteigend",
    { todo: "Zeitstempel kommen ungeprüft vom Gerät" }, () => {
      ok([
        { type: "startNow", acId: A(), group: G("G1"), ts: at("10:05") },
        { type: "takeoff", acId: A(), ts: at("10:15") },
        { type: "land", acId: A(), ts: at("10:10") },
      ], "zeitfolge");
    });
});
