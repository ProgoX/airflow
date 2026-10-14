/* ================================================================== *
 *  totp.js  ·  Zwei-Faktor-Codes (TOTP, RFC 6238) ohne Fremdpaket
 *  Kompatibel mit üblichen Authenticator-Apps (Google, Microsoft,
 *  Aegis, 2FAS …): HMAC-SHA1, 30-Sekunden-Takt, 6 Ziffern.
 *  Reines Modul – die Zeit kommt als Parameter herein (testbar).
 * ================================================================== */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const s = String(str || "").toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("Ungültiges Base32");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/* 20 Byte Zufall = 160 Bit, wie von RFC 4226 empfohlen. */
export const newSecret = () => base32Encode(randomBytes(20));

export function hotp(secretB32, counter, digits = TOTP_DIGITS) {
  const key = base32Decode(secretB32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const counterAt = (nowMs) => Math.floor(nowMs / 1000 / TOTP_STEP);

/* Prüft einen Code mit ±1 Takt Toleranz (Uhren gehen auseinander).
   lastCounter verhindert, dass derselbe Code zweimal genutzt wird.
   -> der verwendete Zähler (für lastCounter) oder null. */
export function verifyTotp(secretB32, code, nowMs, lastCounter = -1) {
  const c = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const now = counterAt(nowMs);
  for (const k of [now - 1, now, now + 1]) {
    if (k <= lastCounter) continue;
    const expect = hotp(secretB32, k);
    if (timingSafeEqual(Buffer.from(expect), Buffer.from(c))) return k;
  }
  return null;
}

/* otpauth-Link: auf dem Handy antippen öffnet die Authenticator-App. */
export function otpauthUri(secretB32, account, issuer = "Airflow") {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP}`;
}
