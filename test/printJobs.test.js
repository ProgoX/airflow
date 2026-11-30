import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { makeJob, claimJob, finishJob, reprintJob, pruneJobs, printModeOf, CLAIM_TIMEOUT_MS } from "../src/printJobs.js";
import { applyConfig, DEFAULT_CONFIG, configValueOk } from "../src/boardLogic.js";

const NOW = new Date(2026, 5, 20, 12, 0, 0).getTime();
const MIN = 60000;
const g = (id) => ({ id, label: "Familie Test", guests: 1, passengers: [{ id: "p", name: "Erika", weight: 70, ticket: "1" }] });
const fleet = [{ id: "A", reg: "D-EULL", type: "DA20", status: "briefing", active: g("ga"), backlog: [g("g1")], flightLog: [{ ticket: "x" }], seats: [{}] }];

describe("Druckstation: Aufträge", () => {
  test("Auftrag für aktive und wartende Gruppe, Momentaufnahme ohne Warteliste", () => {
    const j = makeJob({ fleet, acId: "A", groupId: "ga", by: "crew", now: NOW, id: "j1" });
    assert.equal(j.status, "pending");
    assert.equal(j.reg, "D-EULL");
    assert.equal(j.g.id, "ga");
    assert.ok(!("backlog" in j.ac) && !("flightLog" in j.ac) && !("active" in j.ac));
    assert.deepEqual(j.ac.seats, [{}]);
    assert.equal(makeJob({ fleet, acId: "A", groupId: "g1", by: "crew", now: NOW, id: "j2" }).g.id, "g1");
    assert.equal(makeJob({ fleet, acId: "A", groupId: "zz", by: "crew", now: NOW, id: "j3" }), null);
    assert.equal(makeJob({ fleet, acId: "B", groupId: "ga", by: "crew", now: NOW, id: "j3" }), null);
  });

  test("nur eine Station übernimmt; nach Zeitüberschreitung darf eine andere", () => {
    const jobs = [makeJob({ fleet, acId: "A", groupId: "ga", by: "crew", now: NOW, id: "j1" })];
    const a = claimJob(jobs, "j1", "laptop", NOW);
    assert.equal(a.ok, true);
    assert.equal(a.jobs[0].status, "printing");
    assert.equal(claimJob(a.jobs, "j1", "tab2", NOW + MIN).ok, false);
    assert.equal(claimJob(a.jobs, "j1", "tab2", NOW + CLAIM_TIMEOUT_MS + 1).ok, true);
    assert.equal(claimJob(a.jobs, "nix", "x", NOW).ok, false);
  });

  test("fertig, Fehler, nochmal drucken", () => {
    let jobs = claimJob([makeJob({ fleet, acId: "A", groupId: "ga", by: "crew", now: NOW, id: "j1" })], "j1", "s", NOW).jobs;
    jobs = finishJob(jobs, "j1", true, "", NOW + MIN).jobs;
    assert.equal(jobs[0].status, "done");
    assert.equal(claimJob(jobs, "j1", "s", NOW + 10 * MIN).ok, false); // fertige nicht nochmal
    const r = reprintJob(jobs, "j1", "dispatch", NOW + 2 * MIN, "j2");
    assert.equal(r.job.status, "pending");
    assert.equal(r.job.reprint, true);
    assert.ok(!("doneTs" in r.job) && !("claimedBy" in r.job));
    assert.equal(r.jobs.length, 2);
    const e = finishJob(r.jobs, "j2", false, "Papier leer", NOW + 3 * MIN);
    assert.equal(e.jobs[1].status, "error");
    assert.equal(e.jobs[1].error, "Papier leer");
    assert.equal(finishJob(jobs, "nix", true, "", NOW).found, false);
  });

  test("Aufräumen: alte erledigte weg, offene bleiben länger, höchstens 50", () => {
    const old = { id: "a", ts: NOW - 5 * 3600 * 1000, status: "done", doneTs: NOW - 4 * 3600 * 1000 };
    const pend = { id: "b", ts: NOW - 5 * 3600 * 1000, status: "pending" };
    const ancient = { id: "c", ts: NOW - 7 * 3600 * 1000, status: "pending" };
    assert.deepEqual(pruneJobs([old, pend, ancient, null], NOW).map((j) => j.id), ["b"]);
    const many = Array.from({ length: 70 }, (_, i) => ({ id: "x" + i, ts: NOW, status: "pending" }));
    const p = pruneJobs(many, NOW);
    assert.equal(p.length, 50);
    assert.equal(p[49].id, "x69");
  });

  test("Einstellung printMode: nur local/station, Standard local", () => {
    assert.equal(printModeOf(DEFAULT_CONFIG), "local");
    assert.equal(printModeOf({ printMode: "station" }), "station");
    assert.ok(configValueOk("printMode", "station"));
    assert.ok(!configValueOk("printMode", "drucker"));
    assert.equal(applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { printMode: "station" } }).printMode, "station");
  });
});
