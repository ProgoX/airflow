/* ================================================================== *
 *  passwordPolicy.js  ·  geteilt zwischen Browser-Client und Server
 *  Regeln für jedes neu gesetzte Passwort: mindestens 8 Zeichen, ein
 *  Großbuchstabe, eine Zahl und ein Sonderzeichen. Bestehende
 *  Passwörter bleiben gültig, bis sie das nächste Mal geändert werden.
 * ================================================================== */
export const PASSWORD_MIN = 8;

export const PASSWORD_RULES = [
  { key: "length",  label: `mindestens ${PASSWORD_MIN} Zeichen`, test: (pw) => [...pw].length >= PASSWORD_MIN },
  { key: "upper",   label: "ein Großbuchstabe",                  test: (pw) => /\p{Lu}/u.test(pw) },
  { key: "digit",   label: "eine Zahl",                          test: (pw) => /\p{Nd}/u.test(pw) },
  // Sonderzeichen = alles außer Buchstaben, Ziffern und Leerraum (z. B. ! ? # % - _ .)
  { key: "special", label: "ein Sonderzeichen",                  test: (pw) => /[^\p{L}\p{N}\s]/u.test(pw) },
];

export const PASSWORD_HINT = `Mindestens ${PASSWORD_MIN} Zeichen, davon ein Großbuchstabe, eine Zahl und ein Sonderzeichen`;

/* -> Liste der nicht erfüllten Regeln (leer = Passwort ok). */
export function passwordProblems(pw) {
  if (typeof pw !== "string") return PASSWORD_RULES.map((r) => r.label);
  return PASSWORD_RULES.filter((r) => !r.test(pw)).map((r) => r.label);
}

/* Beim eigenen Passwortwechsel darf das neue nicht das bisherige sein. */
export const SAME_PASSWORD_ERROR = "Das neue Passwort muss sich vom bisherigen unterscheiden.";

/* Fertige Fehlermeldung für Server und Formular, null = ok. */
export function passwordError(pw) {
  const p = passwordProblems(pw);
  return p.length ? `Passwort zu schwach – es fehlt: ${p.join(", ")}.` : null;
}
