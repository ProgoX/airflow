# Rundflug-Dispatchboard („Airflow")

Browserbasiertes Dispatch-Board für den Rundflugstand (AKAFLIEG Freiburg /
Open Airport). Ein Server hält den zentralen Stand und versorgt alle
verbundenen Browser (Dispatch, Groundcrew, Kasse, Anzeige) in **Echtzeit**:
Tippt jemand etwas (Buchung, Start, Landung, Sperrzeit …), sehen es alle
sofort.

```
                 ┌───────────────────────────┐
                 │      Node-App (Express)   │
                 │   WebSocket-Sync + REST   │
                 │  Stand: data/board.json   │
                 └─────────────┬─────────────┘
            HTTPS / WSS  ┌──────┼───────┬──────────┐
                     ┌───▼───┐ ┌─▼─────┐ ┌─▼─────┐
                     │Browser│ │Browser│ │Browser│  … alle sehen denselben Stand
                     └───────┘ └───────┘ └───────┘
```

Kein Installieren auf den Geräten – einfach die URL im Browser öffnen.

**Bei euch einsetzen?** Schritt für Schritt vom Klonen bis zum ersten Flugtag:
[docs/INSTALLATION.md](docs/INSTALLATION.md)

---

## Funktionsumfang

* **Live-Board** mit frei konfigurierbarer Flotte und eindeutigen Status:
  FREI · BRIEFING · GEBOARDED · IN DER LUFT · AUSSER BETRIEB. Jeder Übergabepunkt = ein Tap.
  Mitgeliefert ist eine **Beispiel-Flotte** (D-KEWW, D-EICC) – W&B-Werte vor
  dem Echtbetrieb durch POH / Wägebericht ersetzen.
* **Farbkodierung** pro Flieger (Rot, Orange, Gelb, Grün, Blau, Lila, Pink,
  Weiß) als Punkt neben dem Kennzeichen – damit Gäste beim Briefing am
  richtigen Platz stehen und die Groundcrew sie findet. Mehrere Flieger dürfen
  dieselbe Farbe haben. Einstellen im Flieger-Editor (Admin).
* **Weight & Balance** pro Flieger (MTOW, Leermasse, Pilotgewicht, Sprit, Sitze
  mit Hebelarmen, CG-Grenzen). Die Buchung zeigt automatisch nur die Flieger,
  die bei den eingegebenen Gästegewichten masse- **und** schwerpunktmäßig
  passen, inkl. vorgeschlagener Sitzverteilung.
* **Pilot-Link** (Admin, *Flotte → Link für Pilot erzeugen*): Link mit
  optionaler Notiz an einen Piloten schicken. Er öffnet `/pilot?t=…` ohne
  Anmeldung, trägt Flieger, Pilotendaten und W&B ein, kann beliebig oft
  zwischenspeichern und sendet final ab (danach gesperrt). In der
  Flottenliste steht bis dahin ein Platzhalter („Wartet auf Eintrag“ →
  „Bereit zur Prüfung“). Der Admin prüft im W&B-Editor, legt Umlaufzeit,
  Flugdauer und Farbe fest und gibt frei – erst dann ist der Flieger in der
  Flotte und auf dem Board. „Zurück an Pilot“ öffnet das Formular wieder.
  Links gelten 30 Tage.
* **Einzelne Flieger exportieren/importieren**: in der Flottenliste pro
  Flieger als `flieger-KENNZEICHEN.json`; *Flieger importieren* legt ihn neu
  an oder aktualisiert bei gleichem Kennzeichen Stammdaten und W&B
  (Buchungen und Statistik bleiben).
* **Sitzverteilung manuell ändern** (nur Dispatch/Admin): im Detail-Dialog
  über „Sitze" – für Gruppen im Backlog und im Briefing, nicht mehr in der
  Luft. Das geht ausdrücklich **auch gegen W&B**: dann ist eine bewusste
  Bestätigung nötig, die Gruppe wird in der Detail-Ansicht rot markiert (der
  Beladeplan bleibt ohne Vermerk), und der Server protokolliert Benutzer,
  Zuordnung und CG im Audit-Log. „Automatisch" stellt den Vorschlag wieder
  her. Wer Gäste dazubucht, entfernt oder die Gruppe verschiebt, bekommt
  wieder die automatische Verteilung.
* **Buchung** mit Pflichtfeldern: Ticketnummer, Name, Gewicht und Kind-Flag
  **je Gast**, dazu ein optionaler Kommentar. Jede **Ticketnummer** darf nur
  einmal vergeben sein – geprüft gegen wartende, aktive und an diesem Tag
  schon geflogene Gäste (im Formular und noch einmal vom Server). Dazubuchen zu bestehenden
  Gruppen ist nur im **Backlog** möglich – Flieger im Briefing oder in der
  Luft lassen sich nicht mehr auffüllen.
* **Flugablauf** Briefing → Geboarded → Start → Landung. „Geboarded“ (Gäste
  sitzen im Flieger) setzt die Groundcrew; erst danach erscheint „Gestartet“. Mit **Überfälligkeits-Warnung**
  (Flug länger als Umlaufzeit + 5 min).
* **Buchungs-Tab mit Lanes:** pro Flieger eine waagerechte Spur, die Gruppen
  in zeitlicher Reihenfolge – laufende Gruppe zuerst, danach die wartenden mit
  Platz-Nummer und voraussichtlicher Zeit; Antippen öffnet die Detail-Ansicht.
* **Warteliste umsortieren** (Recht „Gruppen & Sitze umsetzen“, Standard
  Dispatch): im Buchungs-Tab per Ziehen oder Pfeil links/rechts, in der
  Detail-Ansicht per Ziehen oder Pfeil hoch/runter. Der Server sortiert über die
  Gruppen-id (Aktion `reorderBacklog`), die Slot-Zeiten rechnen sich neu.
* **Nachrichten an Helfer** (Recht „Nachrichten an Helfer“, Standard Dispatch,
  Admin immer): Megafon-Symbol oben rechts – Text an alle oder an ausgewählte
  Rollen. Bei den Empfängern erscheint ein Overlay, das quittiert werden muss;
  der Absender sieht je Nachricht, wer quittiert hat und wer noch nicht.
  „Zurückrufen“ blendet sie bei allen aus, die noch nicht quittiert haben
  (auch sofort auf offenen Tablets); Quittungen bleiben sichtbar.
  Nachrichten bleiben 24 Stunden, der Tagesabschluss löscht sie; im Protokoll
  stehen nur Absender, Rollen und Textlänge.
* **Ansicht als Rolle (Admin):** Auswahlfeld oben rechts – das Board so sehen,
  wie Dispatch, Groundcrew, Spotter, Kasse oder Viewer es sehen (Knöpfe,
  Einstellungen, beim Viewer ohne Gästedaten). Reine Vorschau: Aktionen sind
  gesperrt, ein Band oben zeigt die Vorschau und beendet sie.
* **Gäste-Statusseite** (`/status`, standardmäßig **aus**; Einstellungen →
  Anzeige & Texte): Gäste scannen am Stand einen QR-Code, geben ihre
  Ticketnummer ein und sehen live, ob sie warten (mit geschätzter Zeit und
  Gruppen davor), dran sind, in der Luft sind oder schon gelandet. Die Seite
  zeigt **keine personenbezogenen Daten** – nur Status, Uhrzeiten,
  Kennzeichen/Typ und Personenzahl. Kein Login, Abfragen pro IP gedrosselt
  (120/min). In den Einstellungen gibt es Link, QR-Vorschau und „QR-Schild
  drucken“ (A4). Die geschätzte Zeit kommt aus derselben Slot-Rechnung wie
  das Board (`src/slots.js`).
  Darunter steht „Mehr erfahren“ mit Infos & Links (vorbelegt: Akaflieg
  Freiburg, edtf.info, Open Airport Freiburg). Admins pflegen die Liste unter
  dem Schalter der Statusseite – Titel, kurzer Text, Link; nur `https://`,
  höchstens 8 Einträge (`src/guestLinks.js`).
* **Info-Symbol bei voller Warteliste:** ab einer einstellbaren Zahl wartender
  Gruppen (Einstellungen → Anzeige & Texte, Standard 3) zeigen Kachel und
  Buchungs-Tab ein Info-Symbol; bei der Buchung erscheint ein Hinweis mit der
  voraussichtlichen Zeit.
* **Nächster freier Slot** pro Flieger aus Umlaufzeit (Standard 40 min) +
  Backlog. **Sperrzeiten** pro Flieger (z. B. Tankstopp) mit Schnell-Buttons
  (+5 / +15 / +30 min oder eigene Minuten ab jetzt) und Grund (frei oder per
  Vorschlag Tanken / Pause / Pilotenwechsel / Technik); der Grund steht auf der
  Kachel. Ein **freier Flieger in einer laufenden Sperre** ist bis
  zum Sperr-Ende inaktiv (Kachel „GESPERRT“): keine Buchung, kein Dazubuchen,
  kein „Gäste holen“ – auch serverseitig. Danach ist er von selbst wieder aktiv;
  wartende Gruppen bleiben im Backlog.
* **Zweiseitiger Beladeplan** zum Ausdrucken: Vorderseite mit
  Veranstaltungsname, Sitzen, Gewichten, „Leermasse + Kraftstoff“ als eine
  Summe, Gesamtmasse, Pilotenname, Ticketnummern und Passagier-Briefing als
  Liste untereinander (kein Schwerpunkt);
  Rückseite mit Haftungsbeschränkungserklärung und einem eigenen
  Unterschriftsfeld je Gast (Kind-Hinweis für Erziehungsberechtigte).
  Auto-Druck beim Wechsel ins Briefing ist in den Einstellungen abschaltbar.
  Bucht die **Kasse** direkt ins Briefing, wird nicht gedruckt – den
  Beladeplan druckt die Groundcrew über die Detail-Ansicht.
* **Statistik** je Flieger (Flüge, Gäste, Kinder) und **Detailstatistik-CSV**
  mit Zeitstempeln je Flugabschnitt (Buchung / Briefing / Geboarded / Start / Landung)
  sowie Durchschnittszeiten.
* **Tagesabschluss (DSGVO):** exportiert alle Daten und löscht anschließend
  Buchungen, Sperren, Statistik und Protokoll – Flotte, W&B und Einstellungen
  bleiben erhalten.
* **Hell-/Dunkel-Modus**, konfigurierbare Texte (Untertitel, Veranstaltung;
  der Titel „Airflow“ ist fest), Flotten-Export/-Import als JSON.
  Einstellungen in der Reihenfolge: Anzeige & Texte, Flotte, Sichern &
  Übertragen, SMS.
* **Hinweise & Haftung:** dezente Schaltfläche unten rechts (und auf der
  Anmeldeseite) mit dem Haftungsausschluss: Planungshilfe, es gilt das
  Flughandbuch, der Pilot entscheidet.
* **Admin** sieht per Hover über die Verbindungsanzeige die aktuell
  angemeldeten Nutzer.

> **W&B ist eine Planungshilfe** – verbindlich bleibt der offizielle Beladeplan
> nach POH, der Pilot entscheidet. Die CG-Hülle ist vereinfacht (konstante
> vordere/hintere Grenze).

## Zugang & Rollen

Erststart: Der Server legt das Konto **admin** mit einem **zufälligen
Einmalpasswort** an. Es steht im Server-Log (konsoleH → Node.js → Log) und in
`data/ERSTES-ADMIN-PASSWORT.txt` (wird nicht ausgeliefert und nach dem
Passwortwechsel automatisch gelöscht). Der Server erzwingt danach einen
**Passwortwechsel** – erst danach ist das Board nutzbar.
Dasselbe gilt für jeden neu angelegten Benutzer.

**Passwort-Regeln** für jedes neu gesetzte Passwort (Anlegen, Ändern,
Admin-Reset): mindestens 8 Zeichen, ein Großbuchstabe, eine Zahl und ein
Sonderzeichen – Formular zeigt die Regeln live, der Server prüft dieselben
(`src/passwordPolicy.js`). Bestehende Passwörter gelten weiter, bis sie das
nächste Mal geändert werden.

Standardbelegung (im Betrieb änderbar, siehe unten):

| Rolle          | Darf |
| -------------- | ---- |
| **admin**      | alles, inkl. Flotte/W&B bearbeiten, Benutzerverwaltung, Zurücksetzen, Anwesenheitsliste |
| **dispatch**   | buchen, Passagiere bearbeiten, Flugstatus, Gruppen verschieben, Sitzverteilung ändern, Sperrzeiten, Anzeige-Texte, Gästeliste, freie Groundcrew sehen und anstupsen |
| **groundcrew** | Gäste holen und briefen (auch schon die nächste Gruppe kurz vor der Landung), Geboarded, Schritte zurücknehmen, außer Betrieb setzen, Beladeplan drucken, Gästeliste – **kein** Buchen, **kein** Start/Landung (macht der Spotter) |
| **spotter**    | nur Flugstatus „Gestartet“ und „Gelandet“ setzen – sonst nichts (kein Briefing, kein Buchen, kein außer Betrieb) |
| **kasse**      | buchen (nur ins Backlog, auch auf gerade gesperrte Flieger), Passagiere bearbeiten, Beladeplan drucken, SMS senden, Gästeliste – **kein** Flugstatus, kein „Direkt: Briefing“ |
| **viewer**     | nur zusehen |

**Rechte im Betrieb ändern:** Benutzerverwaltung → Reiter **Rechte** (nur Admin).
Eine Tabelle „Recht × Rolle“ mit Häkchen – z. B. „Geboarded setzen“, „Start &
Landung melden“, „Buchen & Gäste bearbeiten“, „Sperrzeiten“, „SMS senden“. Jede
Änderung gilt **sofort auf allen Geräten**, wird in `data/board.json`
(`config.rights`) gespeichert und mit der vollständigen neuen Tabelle im
`audit.log` protokolliert. „Standard wiederherstellen“ setzt alles auf die
obige Belegung zurück. Fest beim Admin bleiben: Flotte/W&B, Benutzer,
Tagesabschluss, Zurücksetzen und die Rechte-Tabelle selbst.

Die Zuordnung Aktion → Recht und die Standardbelegung stehen in
`src/boardLogic.js` (`ACTION_CAP`, `DEFAULT_RIGHTS`). Durchgesetzt wird
**serverseitig** – die UI blendet nur zusätzlich aus.

Benutzernamen werden beim Anlegen getrimmt, müssen 3–32 Zeichen haben und dürfen
– unabhängig von Groß-/Kleinschreibung – nicht doppelt vorkommen.

> **Betriebsnotiz zur Benutzer-Migration:** Beim Serverstart räumt der Server
> `data/users.json` einmalig auf: Namen werden getrimmt, leere oder unbrauchbare
> Namen werden zu `_ungueltig_<id>` bzw. `_ungueltig_p<zeile>`, case-insensitiv
> doppelte Namen zu `<name>~2`, `<name>~3`, `<name>~4` usw. Einträge, die gar kein
> brauchbares Objekt sind (`null`, Text, Zahl, Liste), werden durch einen Platzhalter
> ersetzt, der den Originalwert unter `brokenEntry` behält – sonst scheitert jeder Login
> mit einem Serverfehler. Der Platzhalter hat **kein Passwort**, kann sich also nie
> anmelden, zählt nicht als Admin und ist in der Benutzerverwaltung löschbar.
> Auch die Ersatznamen halten die 32-Zeichen-Grenze ein; sehr lange Namen werden dafür
> vor dem `~2` gekürzt.
> **Gelöscht wird nichts**, vor der ersten Änderung entsteht `data/users.json.bak`.
> Jede Änderung steht als Warnung im Serverlog und als `user_migrate` im Audit-Log.
>
> Bei doppelten Namen behält das Konto den Namen, das sich **vorher unter diesem
> Namen anmelden konnte**; alle weiteren bekommen in Dateireihenfolge `~2`, `~3`, `~4`, …
> **Umbenannte Konten (`~2`, `_ungueltig_*`) sind nachzuarbeiten.** Ein Umbenennen kennt
> die Benutzerverwaltung nicht – möglich sind Rolle ändern, Passwort setzen, löschen und
> neu anlegen. Soll ein Konto wieder den gewohnten Namen tragen, wird es unter diesem
> Namen **neu angelegt** (neue Kennung, neues Passwort, Pflichtwechsel beim ersten Login)
> und die Altlast danach gelöscht. Vor dem Löschen prüfen, ob es sich wirklich um eine
> Altlast handelt: bei ungünstiger Reihenfolge in der Datei kann auch ein benutztes Konto
> ein `~2` bekommen haben.
>
> **Wenn nach dem Start niemand mehr mit dem gewohnten Namen hereinkommt:** Serverlog und
> `data/audit.log` (`user_migrate`) nennen zu jeder Änderung den alten und den neuen Namen
> – dort steht, unter welchem Namen (`<name>~2`, `~3`, …) das gesuchte Konto jetzt zu
> erreichen ist. Das Passwort bleibt dasselbe, Groß-/Kleinschreibung ist egal. Wer den
> alten Zustand komplett zurück will, spielt `data/users.json.bak` zurück (Server stoppen,
> Datei über `data/users.json` kopieren, `.bak` beiseitelegen) – dann ist allerdings auch
> die Ursache wieder da und die Migration läuft beim nächsten Start erneut.
>
> Die Sicherung wird nur **einmal** angelegt: existiert `data/users.json.bak`
> bereits, bleibt sie unverändert und die zweite Migration überschreibt sie nicht –
> die alte `.bak` bildet also weiterhin den Stand vor der *ersten* Migration ab.
> Sie enthält alle Konten inklusive Passwort-Hashes und ist deshalb (wie
> `data/users.json`) von der Versionsverwaltung ausgenommen.
>
> Ist `data/users.json` beschädigt oder enthält kein Array, startet der Server
> **nicht** – die Datei wird bewusst nicht überschrieben; die Fehlermeldung nennt
> Dateigröße und die ersten 80 Zeichen. Eine leere Datei (0 Byte oder nur Leerraum,
> typisch für einen abgebrochenen Upload) gilt dagegen als „nicht vorhanden": der
> Server startet normal und legt `admin` mit einem neuen Einmalpasswort an (siehe oben). Eine UTF-8-Byte-Order-Mark am
> Dateianfang (schreiben manche Windows-Editoren) wird übersprungen.

## Sicherheit

Umgesetzt:

* Erzwungener Passwortwechsel, serverseitig durchgesetzt (REST antwortet 403,
  WS-Aktionen sind blockiert, bis das Passwort geändert wurde)
* Login-Rate-Limit: 8 Fehlversuche in 15 min pro IP → 15 min Sperre;
  zusätzlich 20 Fehlversuche in 15 min pro Benutzername → 15 min Sperre
  für dieses Konto
* Security-Header (X-Frame-Options, nosniff, Referrer-Policy,
  Permissions-Policy) sowie HSTS, sobald über HTTPS ausgeliefert
* WS-Token steht **nicht** in der URL, sondern wird als erste WebSocket-
  Nachricht gesendet
* Atomares Speichern (temp + rename) für `board.json` / `users.json`
* Audit-Log nach `data/audit.log` (Login, Logout, Benutzerverwaltung, Aktionen) mit
  **Löschfrist**: Einträge älter als 30 Tage werden beim Start und stündlich
  entfernt (`AUDIT_RETENTION_DAYS`), die Kürzung selbst wird protokolliert
* **Content-Security-Policy**: Skripte nur von der eigenen Adresse, keine
  Fremd-Einbettung (`frame-ancestors none`, `object-src none`); Inline-Styles
  und `blob:`-Frames bleiben für React und den Beladeplan-Druck erlaubt
* **Zwei-Faktor-Anmeldung (freiwillig, jedes Konto)**: Code aus einer
  Authenticator-App (TOTP nach RFC 6238, 30 s, 6 Ziffern; ohne Fremdpaket).
  Einrichten über das Schild-Symbol oben rechts (mit Passwort-Bestätigung); aktiv erst nach einem
  gültigen Bestätigungscode. Ein Code gilt nur einmal. Ausschalten mit
  Passwort; Handy verloren → Admin schaltet 2FA in der Benutzerverwaltung ab
  und beendet dabei die offenen Sitzungen des Kontos
* **Viewer sieht keine Gästedaten**: Der Server schickt der Rolle Viewer
  einen bereinigten Stand ohne Namen, Tickets, Telefonnummern, Kommentare,
  Gewichte, Sitzverteilung, Pilotendaten und SMS-Protokoll
* Passwortwechsel verlangt das bisherige Passwort – auch beim erzwungenen
  Erstwechsel (dort also das Einmalpasswort eintippen). Das neue Passwort muss
  sich vom bisherigen unterscheiden. Nur der Admin-Reset für ein
  **fremdes** Konto kommt ohne aus und verwirft dabei dessen Sitzungen
* Abgelehnte Aktionen werden dem Client gemeldet und der Stand nachgezogen,
  statt sie stumm zu verwerfen (`action_denied` im Audit-Log)
* WebSocket-Komprimierung (permessage-deflate): der Board-Stand geht nach
  jeder Aktion komplett an jedes Tablet; komprimiert spart das bei vielen
  Buchungen etwa 80 % der Daten (Lasttest: 1000 Buchungen, 16 Tablets →
  ca. 100 statt 590 MB pro Tablet und Tag). Ohne Unterstützung im Browser
  oder Proxy läuft es unkomprimiert weiter
* Der Board-Stand geht nur an angemeldete WebSocket-Verbindungen mit
  **gültiger Sitzung**: nach Logout, Admin-Passwort-Reset, Löschen des Kontos
  oder Ablauf (12 h) schließt der Server offene Verbindungen. Konten, die ihr
  Passwort noch ändern müssen, bekommen das Board erst danach
* **Inhaltsprüfung der Board-Aktionen** (`checkAction` in `src/boardLogic.js`):
  Sperrzeiten nur als „HH:MM“, Anzeige-Texte nur als Text (max. 120 Zeichen),
  Gruppen- und SMS-Regel-Felder mit festem Typ, SMS-Texte max. 1530 Zeichen.
  Die Kasse kann die manuelle Sitzverteilung (Dispatch) nicht mitschicken.
  Abgelehnt wird mit `actionRejected: invalid`
* **Statusregeln auf dem Server**: Gestartet nur aus „Geboarded“, Gelandet nur
  aus „in der Luft“, „Sofort ins Briefing“/„Gäste holen“ nur bei freiem
  Flieger, „Zurück in Backlog“ nur aus Briefing/Geboarded, Verschieben ins
  Briefing nur auf einen freien Flieger – „außer Betrieb“ verlässt ein
  Flieger nur über den Aus-Knopf
* CSV-Exporte neutralisieren Zellen, die Excel als Formel lesen würde
* Passwortvergleich in konstanter Zeit; auch für unbekannte Benutzernamen
  wird PBKDF2 gerechnet, damit die Antwortzeit nichts verrät
* Eigene Fehlerbehandlung: kaputtes JSON / zu große Anfragen ergeben eine
  kurze JSON-Fehlermeldung (400/413), nie einen Stacktrace mit Serverpfaden

Offen / optional:

* **Verschlüsselung der Daten „at rest"** – aktuell organisatorisch über den
  Tagesabschluss gelöst

## Schnellstart (lokal testen)

Voraussetzung: **Node.js 18+** (`node -v`).

```bash
npm install
npm run build      # Frontend bauen -> dist/
npm start          # Server starten -> http://localhost:3000
```

## Betrieb: Hetzner-Webhosting (konsoleH)

> ⚠️ **Datenschutz (DSGVO):** Das Board speichert Gäste-Namen, -Gewichte und
> Ticketnummern in `data/board.json` – auf einem öffentlich erreichbaren Server
> also personenbezogene Daten. Möglichst wenig erfassen und den Stand **nach
> der Veranstaltung über den Tagesabschluss löschen**. Das ist kein Rechtsrat –
> im Zweifel im Verein abklären.

Die App läuft als **Node.js-Anwendung auf dem Hetzner-Webhosting**, verwaltet
über konsoleH. HTTPS liefert das Webhosting selbst.

| Einstellung        | Wert                     |
| ------------------ | ------------------------ |
| Startdatei         | `app.cjs`                |
| Arbeitsverzeichnis | Ordner des Klons (vom Hoster für die Subdomain vorgesehen) |
| Node-Version       | 24                       |
| Domain             | eure (Sub-)Domain        |
| Umgebungsvariable  | `TRUST_PROXY=1`          |

`app.cjs` ist nur ein CommonJS-Wrapper, der den eigentlichen ESM-Server
(`server/server.js`) per dynamischem `import()` lädt – konsoleH/Passenger
erwartet einen CommonJS-Einstiegspunkt.

### Umgebungsvariablen

| Variable      | Vorgabe | Bedeutung |
| ------------- | ------- | --------- |
| `PORT`        | `3000`  | Port, auf dem der Server lauscht |
| `AUDIT_RETENTION_DAYS` | `30` | Nach so vielen Tagen werden Einträge aus `data/audit.log` gelöscht |
| `TRUST_PROXY` | aus     | `1`, wenn ein Proxy davorsteht (Webhosting). Dann kommt die Client-IP aus `X-Forwarded-For` und HTTPS wird über `X-Forwarded-Proto` erkannt. Ohne die Variable hätten auch alle Gäste der Statusseite ein gemeinsames Abfragelimit. Schaltet außerdem die Umleitung HTTP → HTTPS ein. |
| `FORCE_HTTPS` | an (mit `TRUST_PROXY`) | `0` schaltet die Umleitung HTTP → HTTPS ab – nur nötig, wenn der Proxy selbst kein HTTPS kann |
| `TZ` | `Europe/Berlin` | Zeitzone für Sperrzeiten, SMS und die Zeiten auf der Gäste-Statusseite (wird gesetzt, falls leer) |

**`TRUST_PROXY=1` gehört auf dem Webhosting gesetzt.** Ohne die Variable
ignoriert der Server `X-Forwarded-For` – dann sieht er nur die IP des Proxys,
und das Login-Limit von 8 Fehlversuchen pro 15 Minuten zählt **alle** Nutzer
auf einen gemeinsamen Zähler: acht Vertipper am Stand sperren dann das ganze
Board. Außerdem entfällt der HSTS-Header, weil `req.secure` ohne den Header
`false` bleibt, und Aufrufe über `http://` werden nicht auf `https://`
umgeleitet – Passwörter gingen dann im Klartext übers Netz.

Umgekehrt darf sie **nicht** gesetzt sein, wenn der Server direkt erreichbar
ist (etwa beim lokalen `npm start`): dann könnte jeder `X-Forwarded-For` frei
setzen und das Login-Limit mit jedem Versuch umgehen. Deshalb ist die Vorgabe
aus.

Welcher Modus läuft, steht beim Start im Log:

```
trust proxy: AN – Client-IP aus X-Forwarded-For, HSTS über X-Forwarded-Proto
```

Nach dem Ausrollen einmal prüfen, dass HSTS wirklich ankommt:

```bash
curl -sI https://<eure-domain> | grep -i strict-transport
```

**Erstinstallation:** Repo in das Verzeichnis der Subdomain klonen,
`npm install && npm run build`, dann in konsoleH unter *Einstellungen →
Node.js-Konfiguration* der Subdomain die Werte aus der Tabelle eintragen und
die App aktivieren. SSL in konsoleH einschalten.

> Das Menü „Node.js-Konfiguration" gibt es pro **Subdomain** und erst ab
> Webhosting **L/XL** bzw. beim Managed Server nach Freischaltung über die
> Resellerfunktionen.

### Update-Routine

1. Per SSH:
   ```bash
   cd <ordner-des-klons>
   git pull
   npm install        # neue Abhängigkeiten, z. B. qrcode
   npm run build
   ```
2. **Neustart über konsoleH**: in der Node.js-Konfiguration der Subdomain
   deaktivieren → aktivieren.
   * Der Prozess wird von konsoleH verwaltet; ein `pm2 restart` per SSH
     steuert ihn **nicht**.
   * Läuft doch eine manuell gestartete Instanz herum: `pm2 delete airflow`
     (sonst Konflikt auf Port 3000).
3. Im Browser **Strg+F5**.

Der Neustart aus Schritt 2 ist nur nötig, wenn sich etwas unter `server/`,
`src/boardLogic.js`, `src/smsLogic.js`, `src/slots.js`, `src/guestStatus.js` oder
`src/messageLogic.js` geändert hat. Bei reinen Frontend-Änderungen genügen
`npm run build` + Strg+F5.

### Andere Deployment-Varianten

Frühere Docker-/Caddy- und systemd-Setups werden **nicht mehr verwendet** und
wurden aus dem Repo entfernt; sie liegen bei Bedarf noch in der Git-History
(vor dem Aufräumcommit). Für ein Webhosting ohne Node-Tarif existiert der
pausierte Branch `php-webhosting` mit einem PHP-Backend und HTTP-Polling statt
WebSocket – **Achtung:** dieser Branch zweigt bei `v3.6.1` ab und enthält
keine der oben genannten Sicherheits-Härtungen.

## SMS (LOX24)

Fluggäste können per SMS über [LOX24](https://doc.lox24.eu) benachrichtigt
werden – **manuell** pro Buchung („SMS senden" an der Buchung, mit Vorlage
oder Freitext) und **automatisch** nach Regeln. Alles wird unter
*Zahnrad → SMS-Benachrichtigung* eingestellt und ist auf allen Geräten sofort
synchron (Rolle Dispatch oder Admin).

* **Testmodus (Standard: AN):** Es wird **kein** API-Aufruf gemacht; die SMS
  wird nur protokolliert und an der Buchung mit „TEST" angezeigt.
* **Auto-SMS (Standard: AUS):** Ein Server-Intervall prüft jede Minute alle
  wartenden Buchungen gegen die aktiven Regeln – immer gegen die **aktuell
  berechnete Slotzeit**, nicht die ursprünglich gebuchte.
  * *X Minuten vor Slot* (Standardregel: 10 Min).
  * *Slot verschoben um mehr als Y Minuten* – nur, wenn zu dieser Buchung
    schon eine SMS rausging.
  * Jede Regel feuert höchstens **einmal pro Buchung**. Test- und Echtversand
    zählen getrennt: nach dem Umschalten auf echten Versand bekommt eine
    Buchung die echte SMS, auch wenn vorher schon eine Test-SMS protokolliert
    wurde.
* **Platzhalter** in Regeln und Vorlagen: `{name}`, `{zeit}`, `{flugzeug}`,
  `{minuten}` (bei „Verschiebung" die Verschiebung, sonst Minuten bis zum
  Slot). Die Vorschau zeigt Zeichen und SMS-Teile (160 Zeichen, mehrteilig
  153; mit Sonderzeichen außerhalb GSM 70/67).
* **Einwilligung:** Nummer und Häkchen „SMS-Benachrichtigung OK" werden bei
  der Buchung erfasst. Ohne Häkchen keine automatische SMS (manuell ist
  möglich). Ungültige Nummern werden abgelehnt, nicht gesendet; `0171…` wird
  zu `+49171…`.
* **Protokoll:** Versandvermerke (Zeit, Regel/manuell, Text, Status
  Test/echt/Fehler) stehen in `data/board.json` unter `smsLog`. Jeder Eintrag
  wird **vor** dem API-Aufruf gespeichert – nach einem Neustart geht nichts
  doppelt raus. Ins `audit.log` kommen weder Nummer noch Text.
* **Datenschutz:** Telefonnummern und SMS-Protokoll werden **am Folgetag
  automatisch gelöscht** (Stichtag 00:00 Uhr deutscher Zeit), beim
  Tagesabschluss sofort.

### Umgebungsvariablen für SMS

| Variable          | Bedeutung |
| ----------------- | --------- |
| `LOX24_API_TOKEN` | API-Key (v2) aus dem LOX24-Konto, Format `<Kundennummer>:<Key>`. Nur hier – nie ins Repo, ins Frontend oder in `board.json`. Fehlt sie, ist echter Versand deaktiviert (das Board zeigt eine Warnung); der Testmodus funktioniert trotzdem. |
| `SMS_TICK_SECRET` | Langes Zufalls-Secret für den Cron-Endpoint `/api/sms/tick`. Ohne die Variable ist der Endpoint abgeschaltet (404). |

In konsoleH unter *Node.js-Konfiguration* der Subdomain eintragen und die App
neu starten. Beim Start steht im Log z. B.:

```
SMS (LOX24): Testmodus · Auto-SMS AUS · Token gesetzt · Tick-Endpoint aktiv
```

### Optional: Cronjob in konsoleH

Schläft die Node-App auf dem Webhosting (kein Besucher → Prozess pausiert),
läuft auch das Minuten-Intervall nicht. Dann einen Cronjob anlegen, der jede
Minute den Tick auslöst – er macht dieselbe Prüfung wie das Intervall und weckt
die App dabei auf:

```bash
curl -fsS -X POST -H "X-SMS-Tick-Secret: <SMS_TICK_SECRET>" https://<eure-domain>/api/sms/tick
```

Kann der Cronjob nur eine URL aufrufen, geht auch
`https://<eure-domain>/api/sms/tick?secret=<SMS_TICK_SECRET>` –
dann steht das Secret allerdings in Server-Logs, deshalb ist der Header
vorzuziehen. Antwort z. B. `{"ok":true,"due":1,"sent":1,"test":true}`.
Falsche Secrets werden nach 8 Fehlversuchen für 15 Minuten gesperrt.

### Umschalten auf echten Versand

1. `LOX24_API_TOKEN` in konsoleH setzen, App neu starten; im Log muss
   „Token gesetzt" stehen.
2. Absendername prüfen (max. 11 Zeichen, nur Buchstaben/Ziffern/Leerzeichen).
3. Eine manuelle SMS an die eigene Nummer im **Testmodus** prüfen (Text,
   Zeichenzahl), dann *Testmodus* ausschalten (Sicherheitsabfrage) und eine
   echte SMS an die eigene Nummer schicken. An der Buchung muss
   „ECHT · GESENDET" erscheinen, bei Fehlern steht der LOX24-Grund daneben
   (z. B. `402 Guthaben aufgebraucht`).
4. Erst dann *Auto-SMS nach Regeln* einschalten.

## Druckstation (Beladeplan zentral drucken)

Helfer arbeiten oft am eigenen Handy, das keinen Drucker kennt. Mit der
Druckstation druckt **ein Gerät am Drucker** die Beladepläne für alle.

1. Einstellungen → Texte → **Beladeplan drucken: „an der Druckstation“**.
2. Am Laptop mit Drucker in Airflow anmelden (Rolle mit Druckrecht) und oben
   auf das **Drucker-Symbol** tippen („Dieses Gerät als Druckstation nutzen“).
   Die Einstellung gilt nur für diesen Browser. Den Tab offen und im
   Vordergrund lassen, der Bildschirm wird wach gehalten.
3. „Gäste holen“, „Direkt ins Briefing“ oder „Beladeplan“ auf einem Helfer-Gerät
   legt einen Auftrag an. Die Station druckt ihn und zeigt die letzten
   Aufträge mit „Nochmal“-Knopf.
4. Ist keine Station verbunden, warten die Aufträge und werden gedruckt,
   sobald sie wieder online ist. Die Helfer sehen einen Hinweis und können zur
   Not „Hier drucken“ wählen.

Mehrere Stationen oder doppelt geöffnete Tabs drucken nicht doppelt: Ein
Auftrag wird immer nur von einer Station übernommen.

### Ohne Druckdialog drucken (Chrome/Edge)

Normal fragt der Browser vor jedem Druck nach. Mit dem Startparameter
`--kiosk-printing` druckt Chrome bzw. Edge sofort auf den **Standarddrucker**.
Unter Windows eine Verknüpfung anlegen (Rechtsklick auf dem Desktop → Neu →
Verknüpfung) mit diesem Ziel:

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --user-data-dir="%LOCALAPPDATA%\AirflowDruckstation" https://<eure-domain>
```

Für Edge stattdessen `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"`.
Das eigene `--user-data-dir` sorgt dafür, dass der Parameter auch dann greift,
wenn schon ein anderes Chrome-Fenster offen ist. In den Windows-Einstellungen
den richtigen Drucker als **Standarddrucker** setzen (und „Windows verwaltet
Standarddrucker“ ausschalten). Unter macOS:
`open -na "Google Chrome" --args --kiosk-printing --user-data-dir="$HOME/AirflowDruckstation"`.

Auf iPad/Android gibt es diesen Modus nicht. Dort fragt der Druckdialog
weiterhin einmal pro Beladeplan.

## WhatsApp (Meta Cloud API)

Ergänzt die SMS, ersetzt sie nicht. **Der Gast schreibt zuerst**, z. B. über
den QR-Code „Per WhatsApp erinnern lassen“ (Einstellungen → SMS → WhatsApp):
„Ticket 1234“. Airflow verknüpft den Chat mit der Buchung und antwortet mit
dem Stand. Damit ist das 24-Stunden-Fenster von WhatsApp offen. Darin sind
Antworten an den Gast nach den meisten Angaben kostenlos.

- **Erinnerungen** laufen über dieselben Regeln wie die Auto-SMS. Hat eine
  Buchung einen offenen WhatsApp-Chat, geht die Nachricht per WhatsApp raus,
  sonst wie bisher per SMS (Häkchen „SMS OK“ + Nummer). Jede Regel feuert
  einmal pro Buchung, egal über welchen Kanal. WhatsApp und SMS sind getrennt
  schaltbar (WhatsApp standardmäßig an). Der **Testmodus** gilt nur für SMS –
  WhatsApp-Erinnerungen gehen immer echt raus.
- **Antworten des Bots** auf eine Nachricht des Gastes („Ticket …“, „Status“,
  „Stopp“) gehen immer raus, auch im Testmodus. Sie erreichen nur, wer selbst
  geschrieben hat. Antworten enthalten keine Namen, nur Status, Uhrzeit und
  Kennzeichen.
- **Datenschutz:** Die WhatsApp-Kennung (= Telefonnummer) liegt in
  `board.json` unter `waLinks`. Sie wird am Folgetag gelöscht, ebenso bei
  Tagesabschluss und Zurücksetzen. Im Board erscheint sie nur gekürzt, im
  Log und Audit gar nicht. Meta ist Auftragsverarbeiter, inklusive Übermittlung
  in die USA. Das gehört in den Datenschutzhinweis.

### Umgebungsvariablen für WhatsApp

| Variable | Bedeutung |
|---|---|
| `WHATSAPP_TOKEN` | Dauerhaftes Token des Systemnutzers (Business-Einstellungen → Systemnutzer). Geheim. |
| `WHATSAPP_PHONE_NUMBER_ID` | ID der Absendernummer (WhatsApp → API-Setup). Nicht geheim. |
| `WHATSAPP_APP_SECRET` | App-Geheimcode (App-Einstellungen → Allgemeines). Prüft die Signatur eingehender Nachrichten. Geheim. |
| `WHATSAPP_VERIFY_TOKEN` | Selbst gewähltes, langes Zufallswort. Wird beim Eintragen des Webhooks bei Meta abgefragt. |
| `WHATSAPP_API_VERSION` | Optional, Standard `v23.0`. |

Ohne `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` ist WhatsApp aus. Ohne
die beiden anderen ist der Webhook abgeschaltet (404). Im Start-Log steht
der Zustand („WhatsApp: …“).

### Webhook bei Meta eintragen

1. Die vier Variablen in konsoleH setzen und die App neu starten.
2. developers.facebook.com → App → WhatsApp → Konfiguration → Webhook:
   Callback-URL `https://<eure-domain>/api/whatsapp/webhook`,
   Verify-Token = `WHATSAPP_VERIFY_TOKEN`.
3. Unter „Webhook-Felder“ **messages** abonnieren.
4. Mit einem eingetragenen Testempfänger „Ticket <Nummer einer wartenden
   Buchung>“ an die Testnummer schicken. Der Bot muss antworten, und an der
   Buchung erscheint „WhatsApp: … · Chat offen“.

Solange die App bei Meta im Entwicklungsmodus ist, kommen nur Nachrichten der
eingetragenen Testnummern an. Für echte Gäste muss die App auf **Live** gestellt
werden (verlangt eine Datenschutz-URL) und eine eigene Nummer eingetragen sein.

## Daten & Backup

* Der gesamte Stand liegt in **`data/board.json`** und übersteht Neustarts.
  Benutzer in `data/users.json` (Passwörter gehasht), Protokoll in
  `data/audit.log`. Alle drei sind bewusst **nicht** im Repo.
* Sichern = Dateien kopieren. Zurücksetzen = Datei löschen oder im Board
  *Flotte → Zurücksetzen* (nur Admin, mit Bestätigungsdialog).
* **Flotte/W&B** werden ebenfalls in `board.json` gespeichert – einmal die
  echten Werte eurer Flieger eintragen, dann bleiben sie erhalten.
* Eine Datenbank gibt es nicht; alles sind JSON-Dateien.
* `data/users.json.bak` entsteht einmalig vor der Benutzer-Migration (siehe
  *Zugang & Rollen*) und wird nie überschrieben – erst löschen, wenn die
  umbenannten Konten nachbereitet sind.

## Gut zu wissen

* **Konfliktregel:** Alle Browser ändern denselben Stand; bei echt
  gleichzeitigen Taps gewinnt die zuletzt eingegangene Aktion. Für einen Stand
  mit ein paar Leuten in der Praxis unkritisch.
* **Verbindungsanzeige:** Verliert ein Browser die Verbindung, zeigt er oben
  rechts „offline"; sobald sie zurück ist, synchronisiert er automatisch.

## Architektur / Dateien

```
src/RundflugBoard.jsx   Browser-Client (UI, WebSocket, W&B-Berechnung, Druck)
src/boardLogic.js       geteilter Reducer + Seed-Flotte (Client & Server)
src/slots.js            Slot-Berechnung (Sperrzeiten, Wartezeiten) für Board, Auto-SMS, Gästeseite
src/guestStatus.js      Status zu einer Ticketnummer ohne personenbezogene Daten
src/GuestStatus.jsx     öffentliche Gäste-Statusseite /status (eigener Chunk)
src/messageLogic.js     Nachrichten an Helfer (Push mit Quittung)
src/smsLogic.js         geteilte SMS-Logik: Nummern, Platzhalter, Regeln, Löschfrist
server/sms.js           LOX24-Versand (nur Server, Token aus Env)
src/main.jsx            Einstiegspunkt: /status → Gästeseite, sonst Board (je eigener Chunk)
server/server.js        Express + WebSocket-Sync, Auth, Rollen, JSON-Persistenz
app.cjs                 CommonJS-Startwrapper für konsoleH
index.html              Vite-Einstiegspunkt
public/                 Favicon (SVG/PNG), Apple-Touch-Icon, Web-Manifest – Vite kopiert sie nach dist/
vite.config.js          Build-Konfiguration (Ausgabe nach dist/)
data/                   Laufzeitdaten (nicht im Repo)
```

Client und Server nutzen **denselben Reducer** (`boardLogic.js`), damit beide
Seiten exakt gleich rechnen. Aktionen werden lokal sofort angezeigt
(optimistisch) und vom Server bestätigt/verteilt (autoritativ).

## Entwicklung

```bash
npm run dev             # Vite-Dev-Server (Port 5173)
node server/server.js   # parallel der Sync-Server (Port 3000)
```
Im Dev-Modus verbindet sich das Frontend automatisch zu `ws://localhost:3000`.

### Tests

```bash
npm test                # Node-eigener Testrunner, keine Zusatzpakete
```
Automatisiert geprüft werden nur `src/boardLogic.js` und die reinen Helfer
(Tests unter `test/`). Oberfläche und Server sind Handtest.

## Lizenz

Airflow steht unter der **[PolyForm Noncommercial License 1.0.0](LICENSE)**.
Der Code ist offen einsehbar ("source available") und darf für **nicht
kommerzielle Zwecke** frei genutzt, verändert und weitergegeben werden.
Gemeinnützige Vereine und Bildungseinrichtungen dürfen Airflow ausdrücklich
nutzen, auch wenn sie damit bezahlte Rundflüge abwickeln. **Kommerzielle
Nutzung ist nicht erlaubt**, also etwa der Verkauf oder das Anbieten als
Bezahldienst.

Copyright (c) 2026 Silvan Hausmann, Akaflieg Freiburg. Versionen bis
einschließlich Commit `7087f13` wurden unter der MIT-Lizenz veröffentlicht.
