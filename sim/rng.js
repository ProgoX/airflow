/* ================================================================== *
 *  sim/rng.js  ·  seedbarer Zufall für reproduzierbare Simulationen
 *  mulberry32: klein, schnell, gleiche Folge für gleichen Seed.
 *  Math.random() taucht in der Simulation nirgends auf.
 * ================================================================== */

export function makeRng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    /* Gewichtete Auswahl: [[wert, gewicht], ...] */
    weighted: (pairs) => {
      const sum = pairs.reduce((a, [, w]) => a + w, 0);
      let r = next() * sum;
      for (const [v, w] of pairs) { if ((r -= w) < 0) return v; }
      return pairs[pairs.length - 1][0];
    },
    normal: (mean, sd) => {
      const u = 1 - next(), v = next();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    /* Poisson über Knuth – für kleine Raten pro Minute völlig ausreichend */
    poisson: (lambda) => {
      const L = Math.exp(-lambda);
      let k = 0, p = 1;
      do { k++; p *= next(); } while (p > L);
      return k - 1;
    },
  };
  /* Deterministische IDs statt uid() */
  let n = 0;
  rng.id = (prefix) => `${prefix}${String(++n).padStart(4, "0")}`;
  return rng;
}
