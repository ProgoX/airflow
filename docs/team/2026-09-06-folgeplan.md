# Folgeplan zur Behebung der 13 Review-Befunde

Erstellt: 2026-09-06 · ergänzt 2026-09-07 · Vorgänger: [2026-09-04-review-fixes.md](2026-09-04-review-fixes.md)

Das Vorhaben wurde zunächst nach AP6 beendet und später doch zu Ende geführt — **alle dreizehn
Review-Befunde sind behoben** (siehe Nachtrag). Dieses Dokument hält fest, was fertig ist und **was
die Abnahmen zusätzlich gefunden haben** — damit nichts davon nur in Protokollen steht. Der zweite
Teil ist der eigentlich wertvolle: rund zwanzig Befunde, die niemand gesucht hatte.

Alle Befunde stammen aus den Abnahmen und sind dort jeweils reproduziert worden, sofern nicht anders
vermerkt.

---

## Erledigt

| Paket | Inhalt | Commit |
|---|---|---|
| AP0 | Testbasis mit `node --test`, keine neue Abhängigkeit | `2872985` |
| AP5 | Passwortwechsel verlangt das aktuelle Passwort | `7057821` |
| AP1 | W&B-Editor schreibt keinen Betriebszustand mehr zurück | `5b71ee4` |
| AP2 | Gruppe im Flug nicht verschiebbar, Reducer gegen Altdaten gehärtet | `028216b` |
| AP4 | Admin-Aktionen der Flottenverwaltung für `dispatch` gesperrt | `8961561` |
| AP10 | `GroupRow` gehoistet, Sperrzeit-Feedback, toter Code entfernt | `001f081` |
| AP6 | Benutzernamen normalisiert, Altbestand migriert | *siehe Abnahmestand* |

Damit waren zunächst **elf der dreizehn Review-Befunde** behoben: 1, 2a, 3, 4, 5, 7, 11, 12, 13
vollständig, sowie die Testlücken, die erst durch die Arbeit sichtbar wurden. Die restlichen —
Befund 2b, 6, 8, 9 und 10 — folgten am 2026-09-07, siehe Nachtrag unten.

Außerdem entstanden auf Wunsch zwei Erweiterungen: eine Versionsanzeige aus `git describe` (`f93776e`)
und eine Kopfzeilen-Kachel, die je Gruppengröße zeigt, wann der nächste Platz frei wäre (`fdb5271`).

---

## Nachtrag 2026-09-07: alle vier Arbeitspakete sind erledigt

Der ursprüngliche Umfang ist damit vollständig abgearbeitet — **alle dreizehn Review-Befunde behoben.**

| Commit | Paket | Was daraus wurde |
|---|---|---|
| `5a515eb` | **AP3** | Abgelehnte Aktionen werden gemeldet (`actionRejected`) und der Stand nachgezogen; `applyAction` in `try/catch` plus `uncaughtException`-Handler; `broadcast()` nur noch an angemeldete Sockets und mit aktueller Rolle; `maxPayload` am WebSocket; doppelter WS-Connect nach dem Login beseitigt |
| `9266a96` | **AP9** | `src/csv.js` mit `csvCell`/`toCsv` ersetzt beide `esc`-Duplikate; Zellen mit führendem `= + - @ TAB CR` werden neutralisiert, reine Zahlen bleiben Zahlen |
| `aa38da2` | **AP7** | `TRUST_PROXY` als Umgebungsvariable (Vorgabe aus), Rate-Limit nach `server/loginLimiter.js` ausgelagert und testbar, `prune()` gegen die unbegrenzt wachsende Map, README-Abschnitt „Umgebungsvariablen" |
| `4447689` | **AP8** | Totes `@import` entfernt, drei Schriftrollen als CSS-Variablen mit vollständigen System-Stacks |

Alles im Browser gegengeprüft, nicht nur gelesen. Die Belege stehen in den Commit-Nachrichten.

**Zwei Punkte aus dieser Runde, die du kennen solltest:**

**AP8 hat das Aussehen verändert — absichtlich.** Das `@import` hatte nie gewirkt, die Schriften waren
nie geladen. Kennzeichen, Uhr und Gewichte rendern seit jeher in Times New Roman statt monospace
(nachgemessen: alle drei Schriftbreiten identisch mit `serif`, `document.fonts` leer). Jetzt stehen
Zahlen in echtem Monospace untereinander und Überschriften in einer kondensierten serifenlosen
Schrift. Wer die Originalschriften will, legt sie lokal ab — die Namen stehen in den Variablen schon
vorn und greifen dann ohne weitere Änderung.

**`TRUST_PROXY=1` muss in konsoleH gesetzt werden.** Ohne die Variable zählt das Login-Limit alle
Nutzer auf einen gemeinsamen Zähler — acht Vertipper am Stand sperren dann das ganze Board — und der
HSTS-Header entfällt. Der Startlog nennt den aktiven Modus.

**Mit AP3 gilt die frühere Warnung nicht mehr,** AP4 nicht ohne AP3 auszurollen: der Rückkanal
existiert jetzt.

## Weitere Befunde aus den Abnahmen

Nach Schwere, innerhalb der Stufen nach Fundort.

### Wichtig

**Eine Gruppe kann sich verdoppeln.** `moveGroup` mit `fromWhere:"backlog"` prüft nicht, ob die Gruppe
inzwischen fliegt. Ablauf: Tablet A öffnet „Verschieben" für eine Backlog-Gruppe, Tablet B landet, holt
sie ins Briefing und startet, dann sendet A ab. Danach steht die Gruppe gleichzeitig in der Luft und im
Ziel-Backlog und kann nach der Landung ein zweites Mal fliegen — doppelte Zählung. Das AP2-No-op greift
nicht, weil es an `fromWhere === "active"` hängt. Ort: `src/boardLogic.js`, `moveGroup`.

**Die UI-Ebene wurde von keinem Tester im Browser geprüft.** Keiner hatte ein Browser-Werkzeug. Zwei
Abnahmen haben das über SSR-Rendering mit `react-dom/server` weitgehend aufgefangen — AP4 und AP10 sind
dadurch besser belegt als üblich. Ein **einfacher Rauchtest wurde nachträglich vom Koordinator
durchgeführt** (siehe unten); der Zwei-Browser-Test steht weiterhin aus.

### Rauchtest vom 2026-09-06 (ein Browser, frischer Build, leeres `data/`)

Bestanden:

| Schritt | Ergebnis |
|---|---|
| Anmeldung `admin/admin` | Zwangswechsel erscheint, mit dem Feld „Aktuelles Passwort" |
| Falsches altes Passwort | „Aktuelles Passwort falsch", abgelehnt |
| Placeholder im Feld „Neues Passwort" | „mind. 8 Zeichen" |
| Board nach dem Wechsel | lädt, WebSocket verbunden, beide Beispielflieger sichtbar |
| W&B-Rechnung | 82-kg-Gast → D-KEWW 757/770 kg (98 %), Empfehlung zuerst, beide Flieger als Option |
| Buchung → Briefing → Start → Landung | vollständig, Zähler auf 1 Flug / 1 Gast |
| `data/board.json` | `flightLog` mit `createdTs`, `briefingTs`, `takeoffTs`, `landTs`; Umlaute erhalten |
| `data/audit.log` | vollständig, inklusive `user_password_fail` |
| Rolle `dispatch` (AP4) | Zahnrad da, Benutzerverwaltung weg, Anlegen/Löschen/Import weg, alle drei Exporte da, W&B-Editor 16/16 Felder `disabled`, kein Speichern-Button, Hinweis „Nur Admins können W&B-Werte ändern." |

Genau ein Konsolenfehler: ein `403` während des erzwungenen Passwortwechsels — das ist die Sperre, die
greifen soll.

**Im Produktivbetrieb bestätigt (2026-09-08, durch den Betreiber):**

* **Beladeplan-Druck funktioniert.** Der einzige Kernpfad ohne jede automatisierte Absicherung —
  `printLoadSheet` öffnet ein eigenes Dokument im iframe, was sich weder per SSR noch mit
  Browser-Automatisierung sinnvoll prüfen ließ.
* **Die Benutzer-Migration lief folgenlos.** Gegen die echte `users.json` gab es nichts umzubenennen
  und nichts zu reparieren — der Bestand war bereits sauber. Der Fall, vor dem am meisten zu
  respektieren war, ist damit ohne Zutun vorbeigegangen. Für Installationen mit gewachsenem
  Benutzerbestand gilt die Warnung unverändert.

**Weiterhin ungeprüft:** Live-Sync unter echter Gleichzeitigkeit (zwei Geräte), Fokuserhalt über den
Sekundentakt, das Verhalten auf einem Tablet-Viewport, die Zahnrad-Sichtbarkeit für
`kasse`/`groundcrew`/`viewer` und die realen CSV-Downloads.

Der Live-Sync ist davon der einzige, der den Betrieb treffen kann: Das Board lebt davon, dass mehrere
Tablets denselben Stand sehen. Er lässt sich nebenbei erledigen — zwei Geräte öffnen, auf einem eine
Buchung anlegen, auf dem anderen zusehen, ob sie erscheint.

### Gering

**`startNow` ohne Gruppe erzeugt einen Phantomflug in der Statistik.** `startNow` → `takeoff` → `land`
ergibt `flights: 1` und einen `flightLog`-Eintrag mit leeren Feldern — eine leere Zeile in der
Detailstatistik-CSV. Nur über eine gefälschte WS-Nachricht erreichbar (`dispatch`/`kasse`), die UI
sendet immer eine Gruppe.

**Client und Server rechnen bei `undefined`-Werten unterschiedlich.** `pickEditableAircraft` legt einen
Schlüssel immer an, auch wenn der Wert `undefined` ist. `JSON.stringify` wirft ihn beim Senden raus —
clientseitig ist `k in a.ac` also `true`, serverseitig `false`. Heilt sich beim nächsten Broadcast,
wird aber scharf, sobald ein optionales Feld in die Whitelist kommt.

**Sperrzeit mit leerem Zeitfeld.** Startfeld leer, Ende `14:25` → `onAddBlock({start:"",end:"14:25"})`.
`hmToMs("")` fällt auf `"0:0"` zurück, die Prüfung greift nicht, und daraus wird eine Sperre
`00:00–14:25`, die den Flieger für den halben Tag blockiert. Vorbestehend.

**Fehlermeldung der Sperrzeit bleibt stehen**, wenn danach `+5/+15/+30 min` erfolgreich sperrt oder die
Werte korrigiert werden — `bError` wird nur auf dem regulären Erfolgspfad zurückgesetzt.

**`await r.json()` im `ChangePasswordModal` ohne `try`.** Antwortet der Server oder ein vorgelagerter
Proxy mit HTML, wirft `json()`, `setError` wird nie erreicht und der „Speichern"-Knopf wirkt tot. Über
die normale UI nicht auslösbar.

**Sperrzeiten über Mitternacht sind konstruktionsbedingt nicht darstellbar.** `hmToMs` legt beide Zeiten
auf den heutigen Tag. AP10 macht die Grenze in der Fehlermeldung sichtbar; der Hinweis im README unter
„Gut zu wissen" fehlt noch.

**`role`-Prop von `DetailModal` wird nicht verwendet.** Vorbestehend, trivial.

**Die Kopfzeile läuft bei rund 768 px Breite horizontal über.** Gemessen: bei einem 768-px-Viewport ist
`document.documentElement.scrollWidth` 867, Verursacher ist `.rb-actions` (Ansichtsumschalter, Uhr,
Verbindungsanzeige, Rollen-Chip und sechs Symbolbuttons) mit 835 px. Die Media Query, die den Kopf
umbricht, greift erst bei `max-width: 760px` — dazwischen liegt ein Bereich, in dem sich die Leiste
weder umbricht noch passt. Betrifft Tablets im Hochformat. Vorbestehend, unabhängig von den hier
behobenen Befunden; gegengeprüft, indem derselbe Viewport mit und ohne die spätere Versionsanzeige
gemessen wurde (ohne sie war der Überlauf mit 867 px sogar größer).

**Keine Sperre gegen gleichzeitige Migrationen.** Zwei Serverprozesse, die gleichzeitig starten, können
beide migrieren. Das Ergebnis ist wegen der Determinismus-Eigenschaft identisch, und der `.tmp`-Name ist
seit der AP6-Nacharbeit prozesseindeutig — eine echte Lock-Logik gibt es aber nicht.

**`kannAnmelden` hält kaputte, aber `:`-haltige Hashes für anmeldbar.** Ein Konto mit
`passwordHash: "abc:"`, `":"`, `":abc"` oder `"a:b:c"` zählt als vollwertiger Admin, obwohl es sich
nicht anmelden kann — der Schutz „letzter Admin kann nicht herabgestuft werden" greift dann nicht, und
danach gibt es keinen administrationsfähigen Zugang mehr. Die Gegenrichtung ist sauber: ein Konto, das
sich anmelden *kann*, wird nie fälschlich aussortiert, weil `verifyPwd` strengere Anforderungen stellt
als `kannAnmelden`. Solche Hashes erzeugt der Server nie selbst — sie entstehen nur durch Handeditieren
oder eine abgeschnittene Datei. Ort: `server/server.js`, `kannAnmelden`.

**Die Antwortzeit von `POST /api/login` verrät, ob ein Benutzername existiert.** Gemessen: 13,4 ms bei
existierendem Namen gegen 1,0 ms bei unbekanntem, weil PBKDF2 nur im ersten Fall gerechnet wird. Der
Statuscode ist seit AP6 identisch, der Zeitunterschied bleibt. Vorbestehend; durch die IP-Sperre
(8 Versuche pro 15 min) praktisch gedeckelt, und Benutzernamen sind auf einem Vereins-Board ohnehin
kein Geheimnis. Ort: `server/server.js`, Kurzschluss in der Login-Route.

**Kein Mindest-Passwort beim Anlegen.** `POST /api/users` prüft nur `typeof password === "string" &&
password`. Ein Admin kann ein Konto mit dem Passwort `"1"` anlegen; die 8-Zeichen-Regel gilt nur beim
Wechsel. Bis zum erzwungenen Erstwechsel steht das Konto mit einem Ein-Zeichen-Passwort im Netz,
geschützt nur durch die IP-Sperre.

**Keine `maxPayload` am WebSocketServer.** `setConfig` ist für `dispatch` erlaubt, und `applyConfig`
merged den Patch **ohne Whitelist** — ein Client kann beliebige Schlüssel in `config` schreiben, die
persistiert und an alle Tablets verteilt werden. Ohne `maxPayload` gilt die ws-Voreinstellung von
100 MiB; auch ein noch nicht authentifizierter Socket darf innerhalb der 5-Sekunden-Frist so viel
senden. Zwei kleine Gegenmaßnahmen: `maxPayload` setzen und `applyConfig` auf bekannte Schlüssel
beschränken.

**`pickEditableAircraft` ist ungleichmäßig abgesichert.** Die Funktion fängt `(d && d.wb)` ab,
dereferenziert zwei Zeilen später aber `d.cycleMin` ungeschützt — `pickEditableAircraft(null)` wirft.
Aktuell nicht erreichbar, aber genau die Ungleichmäßigkeit, die anderswo bewusst geschlossen wurde.

**Das README erwähnt den geänderten Passwortwechsel nicht.** Weder, dass der Selbstwechsel jetzt das
bisherige Passwort verlangt, noch dass beim erzwungenen Erstwechsel `admin` einzutippen ist. Das war
ein Punkt aus der Definition of Done von AP5 und ist offen geblieben.

**Der Hinweis zur Mitternachtsgrenze bei Sperrzeiten fehlt im README** (unter „Gut zu wissen"). AP10
macht die Grenze in der Fehlermeldung der Oberfläche sichtbar, die Dokumentation zieht nicht nach.

---

## Ein Fehler in der Commit-Aufteilung

`7057821` (AP5) enthält **nur die Server-Hälfte** des Passwortwechsels. Die Client-Hälfte — das Feld
„Aktuelles Passwort", `currentPassword` im Request-Body, der korrigierte Placeholder — liegt in
`5b71ee4` (AP1), weil beide Pakete dieselbe Datei angefasst haben und der Koordinator sie nicht
getrennt gestaged hat.

Am Branch-Tip ist alles konsistent. Aber **jeder Zwischenstand zwischen `7057821` und `5b71ee4` ist
kaputt**: Der Server verlangt `currentPassword`, der Client sendet keines — jeder Selbstwechsel endet
mit 400, auch der erzwungene Erstwechsel. Niemand käme über den Erststart hinaus.

Folgen:
- **Nur den Branch-Tip ausrollen**, nie einen einzelnen Commit.
- Die im Arbeitsplan vorgesehene Aufteilung „Release A = AP0–AP4, Release B = AP5–AP10" ist so nicht
  mehr durchführbar. Wer sie will, muss die beiden Commits vorher auseinandersortieren.

---

## Grundsätzliches, das über einzelne Befunde hinausgeht

**Das Sync-Modell hat keinen Konfliktnachweis.** „Optimistisch anwenden, letzte Aktion gewinnt, kein
Versionsstempel" ist die gemeinsame Ursache hinter Befund 1 und 2. AP1 und AP2 haben die konkreten
Schäden beseitigt, AP3 würde Divergenzen selbstheilend machen — beseitigt ist das Modellproblem damit
nicht. Sequenznummern oder Versionsstempel je Flugzeug wären der nächste Schritt, sind aber ein eigenes
Vorhaben.

**`src/RundflugBoard.jsx` hat rund 2100 Zeilen** und enthält UI, W&B-Rechnung, Druckansicht,
WebSocket-Client und das komplette CSS als Template-String. Ein Aufteilen wurde bewusst zurückgestellt,
weil ein Diff über die ganze Datei mit praktisch jedem Arbeitspaket kollidiert hätte. Nach diesem
Vorhaben ist der richtige Zeitpunkt.

**Es gibt keine Error Boundary.** Ein Fehler beim Rendern führt zur weißen Seite statt zu einem
kaputten Teilbereich. Bei einem Board, das am Flugplatz auf Tablets läuft, ist das der Unterschied
zwischen „ein Dialog geht nicht auf" und „das Board ist weg".

**`dispatch` darf weiterhin Gästedaten als CSV exportieren.** Die Exportbuttons sind kein Server-Recht,
sondern rein clientseitig. Ob das so gewollt ist, ist eine Frage an den Verein, keine technische.

**Versionsstände passen nicht zusammen:** `package.json` steht auf `3.0.0`, der neueste Tag ist
`v3.7.0`, das README nennt `v3.6.1` als Abzweigpunkt des PHP-Branches. Vor dem nächsten Tag klären.

**Branch `php-webhosting`** zweigt bei `v3.6.1` ab und enthält **keinen** der hier behobenen Befunde.
Falls er je reaktiviert wird, sind alle dreizehn dort erneut zu prüfen.

---

## Empfehlung für das Ausrollen

Vor jedem Release `data/board.json` und `data/users.json` sichern.

1. ~~Nicht ohne AP3 ausrollen~~ — **erledigt**, AP3 ist seit `5a515eb` drin. Dafür neu:
   **`TRUST_PROXY=1` in konsoleH setzen**, sonst zählt das Login-Limit alle Nutzer auf einen
   gemeinsamen Zähler und HSTS entfällt.
2. **AP6 nicht am Veranstaltungstag ausrollen.** Die Migration benennt Konten um. Sie löscht nichts und
   legt vorher eine Sicherung an, aber der erste Start nach dem Deploy ist der falsche Moment für
   Überraschungen.
3. Nach dem Ausrollen **alle Tablets einmal neu laden** — `boardLogic.js` und `server.js` haben sich
   geändert, und ein alter Tab rechnet sonst anders als der Server.
4. Den Zwei-Browser-Rauchtest über den vollen Zyklus nachholen: Buchung mit Ticket, Namen und
   Kind-Flag → Backlog → Briefing mit Beladeplan-Druck → Start → Landung → Statistik und beide
   CSV-Exporte prüfen.
