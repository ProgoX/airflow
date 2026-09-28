#!/usr/bin/env node
/* ================================================================== *
 *  sim/run.js  ·  npm run sim -- [--scenario name|all] [--seed N]
 *                               [--runs R] [--chaos p] [--verbose]
 *
 *  Spielt jedes Szenario R-mal mit den Seeds N … N+R-1 durch, druckt
 *  eine Tagesbilanz und für jeden Verletzungstyp den ersten Fall als
 *  auf wenige Schritte verkleinerte, reproduzierbare Aktionsfolge.
 *  Details landen in sim/out/<szenario>-<seed>-<code>.json.
 *  Exit-Code 1, sobald eine harte Verletzung auftritt.
 * ================================================================== */

import { mkdirSync, writeFileSync } from "node:fs";
import { runDay, hm } from "./day.js";
import { minimize, replay } from "./replay.js";
import { SCENARIOS } from "./scenarios.js";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const flag = (k) => args.includes(`--${k}`);
const which = opt("scenario", "all");
const seed0 = Number(opt("seed", 1));
const runs = Number(opt("runs", 20));
const chaos = opt("chaos") != null ? Number(opt("chaos")) : undefined;
const verbose = flag("verbose");

const names = which === "all" ? Object.keys(SCENARIOS) : which.split(",");
const OUT = new URL("./out/", import.meta.url);
const f1 = (x) => (Math.round(x * 10) / 10).toLocaleString("de-DE");
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const describe = (a) => {
  const g = a.group ? ` ${a.group.label} (${a.group.guests} P.)` : a.groupId ? ` ${a.groupId}` : "";
  const to = a.toAcId ? ` → ${a.toAcId}/${a.toWhere}` : "";
  const ts = a.ts ? ` @${hm(a.ts)}` : "";
  return `${a.type} ${a.acId || a.fromAcId || (a.ac && a.ac.id) || ""}${g}${to}${a.back ? " back" : ""}${ts}`;
};

let hardTotal = 0;
for (const name of names) {
  const sc = SCENARIOS[name];
  if (!sc) { console.error(`Unbekanntes Szenario '${name}'. Verfügbar: ${Object.keys(SCENARIOS).join(", ")}`); process.exit(2); }
  const results = [];
  for (let s = seed0; s < seed0 + runs; s++) results.push(runDay(sc, s, { chaos }));

  const S = results.map((r) => r.stats);
  const rej = {};
  for (const st of S) for (const [k, n] of Object.entries(st.rejected)) rej[k] = (rej[k] || 0) + n;
  const perAc = {};
  for (const st of S) for (const [k, n] of Object.entries(st.perAc)) perAc[k] = (perAc[k] || 0) + n;
  const pe = S.flatMap((st) => st.predErr);

  console.log(`\n━━ ${name} ━━ ${sc.description}`);
  console.log(`   ${runs} Tage, Seeds ${seed0}–${seed0 + runs - 1}`);
  console.log(`   Gäste/Tag Ø ${f1(avg(S.map((x) => x.guests)))} · geflogen Ø ${f1(avg(S.map((x) => x.flown)))} · abgewiesen Ø ${f1(avg(S.map((x) => x.rejectedGuests)))} · am Ende noch wartend Ø ${f1(avg(S.map((x) => x.leftover)))}`);
  console.log(`   Wartezeit bis Briefing Ø ${f1(avg(S.map((x) => x.waitAvg)))} min, max ${f1(Math.max(...S.map((x) => x.waitMax)))} min`);
  if (pe.length) console.log(`   Slot-Prognose vs. tatsächlich: Ø ${f1(avg(pe))} min, Ø Betrag ${f1(avg(pe.map(Math.abs)))} min, Spanne ${f1(Math.min(...pe))} … +${f1(Math.max(...pe))} min`);
  console.log(`   Flüge je Flieger (Summe): ${Object.entries(perAc).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  if (Object.keys(rej).length) console.log(`   Abweisungsgründe (Gruppen): ${Object.entries(rej).map(([k, n]) => `${k} ${n}`).join(" · ")}`);

  /* Verletzungen: je Code Anzahl betroffener Tage + erster Fall verkleinert */
  const byCode = new Map();
  for (const r of results) for (const v of r.violations) {
    const e = byCode.get(v.code) || { severity: v.severity, days: new Set(), n: 0, first: null };
    e.days.add(r.seed); e.n++; if (!e.first) e.first = { r, v };
    byCode.set(v.code, e);
  }
  if (!byCode.size) { console.log("   ✔ keine Verletzungen"); continue; }
  for (const [code, e] of byCode) {
    const mark = e.severity === "hart" ? "✘" : "⚠";
    if (e.severity === "hart") hardTotal++;
    console.log(`   ${mark} ${e.severity} · ${code}: ${e.n}× an ${e.days.size}/${runs} Tagen`);
    const { r, v } = e.first;
    console.log(`     erster Fall: Seed ${r.seed}, ${v.t}, ${v.actor}: ${v.msg}`);
    if (e.severity !== "hart" && !verbose) continue;
    const min = minimize(r.initial, r.actions, code);
    const check = replay(r.initial, min, code);
    console.log(`     verkleinert auf ${min.length} Schritt(e):`);
    min.forEach((a, i) => console.log(`       ${i + 1}. ${describe(a)}`));
    if (check) console.log(`       ⇒ ${check.violation.msg}`);
    mkdirSync(OUT, { recursive: true });
    const file = new URL(`${name}-${r.seed}-${code}.json`, OUT);
    writeFileSync(file, JSON.stringify({ scenario: name, seed: r.seed, code, violation: v, initial: r.initial, minimal: min, actions: r.actions, meta: r.meta }, null, 2));
  }
}
console.log(hardTotal ? `\n${hardTotal} Arten harter Verletzungen gefunden.` : "\nKeine harten Verletzungen.");
process.exit(hardTotal ? 1 : 0);
