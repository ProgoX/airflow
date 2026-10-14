/* ================================================================== *
 *  sim/scenarios.js  ·  Tagesprofile
 *  rate(hh:mm) = erwartete neue Gruppen pro Minute
 * ================================================================== */

const between = (t, a, b) => t >= a && t < b;
const grund = (t) => (between(t, "10:00", "11:00") ? 0.06 : between(t, "11:00", "16:00") ? 0.11 : 0.07);

export const SCENARIOS = {
  normal: {
    name: "normal", description: "Normaler Eventtag, 10–17 Uhr Buchung, gleichmäßiger Andrang",
    rate: grund,
  },
  ansturm: {
    name: "ansturm", description: "Ansturm 14:00–15:30 (dreifacher Andrang), viele Familien",
    rate: (t) => (between(t, "14:00", "15:30") ? 0.33 : grund(t)),
    sizes: [[1, 40], [2, 35], [3, 25]],
  },
  wetterpause: {
    name: "wetterpause", description: "Gewitterzelle: alle Flieger 13:15–14:15 gesperrt",
    rate: grund,
    events: [{ at: "13:00", kind: "sperre", start: "13:15", end: "14:15", reason: "Wetter" }],
  },
  ausfall: {
    name: "ausfall", description: "D-EICC (einziger Dreisitzer) fällt 12:30 aus, Backlog wird umverteilt",
    rate: grund,
    events: [{ at: "12:30", kind: "ausfall", reg: "D-EICC" }],
  },
  chaos: {
    name: "chaos", description: "Normaler Tag plus Störungen durch mehrere Tablets (veralteter Stand, doppelte Zustellung)",
    rate: grund, chaos: 0.15,
  },
};
