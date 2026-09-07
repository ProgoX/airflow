/* ================================================================== *
 *  loginLimiter.js  ·  Brute-Force-Bremse für /api/login
 *  Reines Modul ohne Server-Abhängigkeiten – damit von node --test
 *  prüfbar. server.js selbst startet beim Import einen Listener und
 *  lässt sich nicht als Einheit testen.
 *
 *  Die Zeit kommt als Parameter herein, nicht aus Date.now() im Inneren:
 *  nur so lassen sich Fensterablauf und Sperrdauer prüfen, ohne im Test
 *  eine Viertelstunde zu warten.
 * ================================================================== */

export const LOGIN_MAX = 8;                    // Fehlversuche bis zur Sperre
export const LOGIN_WINDOW = 15 * 60 * 1000;    // in diesem Zeitfenster gezählt
export const LOGIN_LOCK = 15 * 60 * 1000;      // so lange gesperrt

export function createLoginLimiter({ max = LOGIN_MAX, windowMs = LOGIN_WINDOW, lockMs = LOGIN_LOCK } = {}) {
  const fails = new Map(); // key -> { count, first, lockedUntil }

  return {
    /* Verbleibende Sperrzeit in Sekunden, 0 = nicht gesperrt. */
    blockedSec(key, now = Date.now()) {
      const e = fails.get(key);
      return e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0;
    },

    /* Fehlversuch zählen. Ein neues Fenster beginnt, sobald das alte
       abgelaufen ist. */
    noteFail(key, now = Date.now()) {
      let e = fails.get(key);
      if (!e || now - e.first > windowMs) e = { count: 0, first: now, lockedUntil: 0 };
      e.count++;
      if (e.count >= max) e.lockedUntil = now + lockMs;
      fails.set(key, e);
      return e;
    },

    /* Erfolgreicher Login räumt den Zähler weg. */
    noteOk(key) { fails.delete(key); },

    /* Aufräumen: abgelaufene Einträge verschwinden, aktive Sperren
       bleiben stehen. Ohne das wuchs die Map unbegrenzt weiter. */
    prune(now = Date.now()) {
      for (const [k, e] of fails) {
        if (e.lockedUntil > now) continue;
        if (now - e.first > windowMs) fails.delete(k);
      }
    },

    size: () => fails.size,
  };
}
