/* ================================================================== *
 *  sim/clientLogic.js  ·  echte W&B- und Slot-Logik aus dem Client
 *
 *  evaluateWB, slotTimes & Co. leben in src/RundflugBoard.jsx und sind
 *  nicht exportiert. Statt sie hier nachzubauen (dann testete die
 *  Simulation ihre eigene Kopie), wird der Quelltext der benötigten
 *  Funktionen aus der JSX-Datei gelesen und ausgeführt. Ändert sich
 *  dort die Form so, dass eine Funktion nicht mehr gefunden wird,
 *  bricht das hier laut ab – kein stilles Auseinanderlaufen.
 *
 *  Sauberer wäre, diese Funktionen nach src/ in ein eigenes Modul
 *  auszulagern (siehe PR-Beschreibung). Dann entfällt diese Datei.
 * ================================================================== */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { num, fixedLoad, seatingFor } from "../src/boardLogic.js";

const SRC = fileURLToPath(new URL("../src/RundflugBoard.jsx", import.meta.url));

/* Benötigte Bausteine in Abhängigkeitsreihenfolge */
const NEEDED = ["permIdx", "wbComplete", "usefulForGuests", "evaluateWB", "capOf",
  "groupWeights", "hmToMs", "blockRanges", "activeBlock", "upcomingBlock", "slotTimes", "nextSlotMs", "nextFreeForSize"];

/* Liest `function name(...) {...}`, `function* name`, oder `const name = ...;`
   (einzeilig bzw. bis zur schließenden Klammer) aus dem Quelltext. */
export function extract(src, name) {
  const re = new RegExp(`^(function\\*?\\s+${name}\\s*\\(|const\\s+${name}\\s*=)`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`clientLogic: '${name}' nicht in RundflugBoard.jsx gefunden – Struktur geändert?`);
  const start = m.index;
  if (m[1].startsWith("const")) {
    /* Bis zum Semikolon auf Klammerebene 0 */
    let depth = 0;
    for (let i = start; i < src.length; i++) {
      const c = src[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth--;
      else if (c === ";" && depth === 0) return src.slice(start, i + 1);
    }
  } else {
    const open = src.indexOf("{", src.indexOf(")", start));
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`clientLogic: Ende von '${name}' nicht gefunden`);
}

export function loadClientLogic(src = readFileSync(SRC, "utf8")) {
  const body = NEEDED.map((n) => extract(src, n)).join("\n\n") + `\nreturn { ${NEEDED.join(", ")} };`;
  // eslint-disable-next-line no-new-func
  return new Function("num", "fixedLoad", "seatingFor", body)(num, fixedLoad, seatingFor);
}

export const client = loadClientLogic();
