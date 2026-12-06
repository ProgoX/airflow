# Airflow bei euch einsetzen – Integrations-Guide

Diese Anleitung ist für Vereine und Veranstalter, die Airflow für ihren
eigenen Rundflugstand nutzen wollen und nur dieses Repository haben. Sie
führt vom Code bis zum ersten Flugtag. Details zu einzelnen Themen stehen im
[README](../README.md); hier steht die Reihenfolge und worauf ihr achten
müsst.

> **Kurz gesagt:** Ein kleiner Node.js-Server hält den Stand, alle Helfer
> öffnen nur eine URL im Browser. Ihr braucht einen Server mit Node.js 18+
> (empfohlen 24) und HTTPS, ca. 30 Minuten für die Einrichtung und eure
> echten W&B-Daten.

---

## 1 · Was ihr braucht

| Was | Wofür | Pflicht? |
|---|---|---|
| Zugang zum Repository | Code holen | ja – das Repo ist privat, lasst euch als Collaborator einladen oder bittet um eine Kopie |
| Server mit **Node.js 18+** (empfohlen 24) | läuft dauerhaft während der Veranstaltung | ja |
| **HTTPS** (eigene Domain/Subdomain) | Login, Passwörter, WebSocket (`wss://`) | ja, außer im reinen Offline-Betrieb (siehe 3C) |
| W&B-Daten eurer Flieger (POH / Wägebericht) | Beladeprüfung | ja |
| Tablets/Handys mit aktuellem Browser | Kasse, Groundcrew, Spotter, Anzeige | ja |
| Drucker (optional) | Beladeplan je Flug | nein |
| LOX24-Konto | SMS an Gäste | nein |
| Meta-Business-Konto + eigene Nummer | WhatsApp an Gäste | nein |

Eine Datenbank braucht ihr nicht – alles liegt in JSON-Dateien unter `data/`.

---

## 2 · Lokal ausprobieren (10 Minuten)

Vorher einmal auf dem eigenen Rechner anschauen lohnt sich.

```bash
git clone https://github.com/ProgoX/airflow.git airflow
cd airflow
npm install
npm run build
npm start
```

Dann <http://localhost:3000> öffnen.

**Erster Login:** Beim allerersten Start legt der Server das Konto `admin`
mit einem zufälligen **Einmalpasswort** an. Es steht im Terminal und in
`data/ERSTES-ADMIN-PASSWORT.txt`. Nach dem Login verlangt Airflow ein
eigenes Passwort (mind. 8 Zeichen, Großbuchstabe, Zahl, Sonderzeichen);
danach wird die Datei automatisch gelöscht.

Zum Zurücksetzen auf null: Server stoppen, Ordner `data/` löschen, neu
starten.

---

## 3 · Hosting wählen

### A · Webhosting mit Node.js-Unterstützung (so läuft es beim Original)

Geeignet für Hoster mit Passenger/„Node.js-App“-Menü (z. B. Hetzner
konsoleH ab Webhosting L, Plesk, cPanel „Setup Node.js App“).

1. Per SSH in das Verzeichnis klonen, das euer Hoster für die (Sub-)Domain vorsieht.
2. `npm install && npm run build`
3. Im Node.js-Menü des Hosters eintragen:

   | Einstellung | Wert |
   |---|---|
   | Startdatei | `app.cjs` |
   | Arbeitsverzeichnis | Ordner des Klons |
   | Node-Version | 24 (mind. 18) |
   | Umgebungsvariable | `TRUST_PROXY=1` |

4. SSL/HTTPS für die (Sub-)Domain einschalten, App aktivieren.

`app.cjs` ist nur ein kleiner Wrapper, weil Passenger einen
CommonJS-Einstieg erwartet. Den Port setzt der Hoster selbst.

**Wichtig:** Hinter dem Proxy des Hosters muss `TRUST_PROXY=1` gesetzt sein,
sonst teilen sich alle Geräte einen Login-Zähler (acht Vertipper sperren das
ganze Board) und HSTS fehlt. Siehe README → *Umgebungsvariablen*.

### B · Eigener Server / VPS

Beliebiger Linux-Server mit Node.js. Den Prozess hält z. B. systemd am
Laufen, HTTPS macht ein Reverse-Proxy (Caddy, nginx).

Beispiel `/etc/systemd/system/airflow.service`:

```ini
[Unit]
Description=Airflow
After=network.target

[Service]
WorkingDirectory=/opt/airflow
ExecStart=/usr/bin/node server/server.js
Environment=PORT=3000
Environment=TRUST_PROXY=1
Environment=TZ=Europe/Berlin
# Geheimnisse besser in eine Datei mit Rechten 600 auslagern:
# EnvironmentFile=/etc/airflow.env
Restart=always
User=airflow

[Install]
WantedBy=multi-user.target
```

Beispiel Caddy (holt das Zertifikat selbst, reicht WebSockets durch):

```
airflow.euer-verein.de {
    reverse_proxy localhost:3000
}
```

Bei nginx die WebSocket-Header (`Upgrade`, `Connection`) mit durchreichen,
sonst bleibt das Board auf „getrennt“.

### C · Offline am Flugplatz (Laptop oder Raspberry Pi im lokalen WLAN)

Geht auch ohne Internet: Server auf einem Gerät im Flugplatz-WLAN starten
(`npm start`), die Tablets öffnen `http://<IP-des-Geräts>:3000`.
Einschränkungen: kein HTTPS (nur in einem geschlossenen, verschlüsselten WLAN
vertretbar), **kein SMS/WhatsApp** und keine Gäste-Statusseite von außen.
`TRUST_PROXY` hier **nicht** setzen.

---

## 4 · Umgebungsvariablen

| Variable | Wann | Bedeutung |
|---|---|---|
| `TRUST_PROXY=1` | hinter Proxy/Hoster | echte Client-IP, HSTS, Umleitung `http://` → `https://` |
| `FORCE_HTTPS=0` | nur im Notfall | schaltet die HTTPS-Umleitung ab (z. B. Proxy ohne Zertifikat) |
| `PORT` | eigener Server | Standard `3000` |
| `TZ` | optional | Standard `Europe/Berlin` – Zeitzone für Slots, Sperrzeiten, SMS |
| `AUDIT_RETENTION_DAYS` | optional | Standard 30 |
| `LOX24_API_TOKEN` | SMS | API-Key `<Kundennummer>:<Key>` |
| `SMS_TICK_SECRET` | SMS, wenn der Hoster die App schlafen legt | Secret für den Cron-Aufruf |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | WhatsApp | siehe Abschnitt 7 |

Geheimnisse (Tokens, Secrets) **nur** als Umgebungsvariable setzen – nie ins
Repo, in `board.json` oder in Chats/Tickets kopieren. Nach jeder Änderung die
App neu starten; das Start-Log zeigt, was erkannt wurde (Proxy, SMS,
WhatsApp).

---

## 5 · An euren Verein anpassen

### 5.1 · Flotte ersetzen – sicherheitsrelevant

Eine frische Installation startet mit der **Beispielflotte des
Original-Vereins** (Kennzeichen und W&B-Werte fremder Flugzeuge). Diese Werte
gelten **nicht** für eure Flieger.

1. Als Admin: Zahnrad → **Flotte & W&B**.
2. Fremde Flieger löschen, eigene anlegen („Flieger anlegen“).
3. Je Flieger aus POH/Wägebericht eintragen: MTOW, Leermasse und -arm,
   Pilot, Kraftstoff, Sitze mit Hebelarm, Schwerpunktgrenzen, Einheit.
4. Pilot (Name, Rufnummer), Farbe/Abstellplatz, **Umlaufzeit** und
   **Flugdauer** setzen. Umlauf und Flugdauer gehen auch für alle Flieger auf
   einmal (Flotte → „Für alle Flieger“).
5. W&B jedes Fliegers mit einer bekannten Beladung gegenrechnen.

Airflow ist eine Planungshilfe. Die Verantwortung für Masse und Schwerpunkt
bleibt beim verantwortlichen Piloten.

Tipp: Danach **Flotte exportieren** (JSON). Mit „Flotte importieren“ ist sie
bei einer Neuinstallation sofort wieder da.

Wer die Standardflotte im Code ändern will (z. B. für mehrere Installationen):
`DEFAULT_FLEET` in `src/boardLogic.js`.

### 5.2 · Einstellungen in der Oberfläche

Alles hier geht ohne Code, als Admin unter Zahnrad → Flotte & W&B:

- **Anzeige & Texte:** Untertitel (z. B. Veranstaltungsname), Veranstaltung
  für die Haftungserklärung auf dem Beladeplan, Druckmodus.
- **Datenschutzseite** (`/datenschutz`): Verantwortlicher (Verein, Anschrift),
  Kontakt-E-Mail, SMS-Dienstleister. Text im Verein prüfen lassen.
- **Gäste-Statusseite** (`/status`) an/aus.
- **SMS / WhatsApp:** Kanäle, Regeln („X Minuten vorher“), Texte.

### 5.3 · Benutzer und Rechte

Benutzerverwaltung (Personen-Symbol):

- Ein Konto pro Person oder pro Gerät anlegen. Rollen: dispatch, kasse,
  groundcrew, spotter, viewer. Jeder muss beim ersten Login ein eigenes
  Passwort setzen.
- Reiter **Rechte**: Tabelle „Recht × Rolle“. Standard: Die Kasse bucht nur
  ins Backlog, die Groundcrew holt die Gäste ins Briefing.
- Für das Admin-Konto 2FA einrichten (Schild-Symbol).

### 5.4 · Branding im Code (optional)

Ein paar Stellen sind fest auf den Original-Verein eingestellt. Wer sie
ändern will, passt sie im eigenen Fork an und baut neu (`npm run build`):

| Was | Datei |
|---|---|
| Copyright-Zeile in der Fußzeile | `src/RundflugBoard.jsx` (`COPYRIGHT`) |
| Logo auf der Anmeldeseite | `src/assets/wir-fliegen-freiburg.svg` (gleicher Dateiname oder Import anpassen) |
| Standard-Untertitel | `src/boardLogic.js` (`DEFAULT_CONFIG.subtitle`) – auch in der Oberfläche änderbar |
| SMS-Absender (Standard und Rückfall) | `src/boardLogic.js` (`DEFAULT_SMS.sender`), `server/sms.js` – auch in der Oberfläche änderbar |
| Standardflotte | `src/boardLogic.js` (`DEFAULT_FLEET`) |

Der Name „Airflow“ ist bewusst fest (`APP_TITLE`).

---

## 6 · SMS an Gäste (optional, LOX24)

1. Konto bei LOX24 anlegen, API-Key (v2) erzeugen.
2. `LOX24_API_TOKEN` setzen, App neu starten.
3. In den SMS-Einstellungen zuerst mit **Testmodus** arbeiten (es geht nichts
   raus, das Protokoll zeigt, was gesendet würde).
4. Wenn alles passt: Testmodus aus. Ab dann kosten SMS Geld.
5. Legt euer Hoster die App ohne Besucher schlafen, einen Cronjob für
   `/api/sms/tick` einrichten (README → *Optional: Cronjob*).

Gäste bekommen SMS nur, wenn die Kasse eine Nummer einträgt **und** „SMS OK“
anhakt. Nummern werden am Folgetag gelöscht.

---

## 7 · WhatsApp an Gäste (optional, Meta Cloud API)

Der Gast scannt am Stand einen QR-Code, schickt die vorausgefüllte
Nachricht und dann seine Ticketnummer. Ab da bekommt er Erinnerungen per
WhatsApp. Ihr braucht dafür eine **eigene Telefonnummer**, die noch nicht in
WhatsApp registriert ist.

1. **Meta Business-Portfolio** anlegen (business.facebook.com).
2. Auf developers.facebook.com eine **App** vom Typ *Business* erstellen und
   das Produkt **WhatsApp** hinzufügen.
3. Unter WhatsApp → API-Setup die eigene Nummer hinzufügen und verifizieren.
   Die **Telefonnummer-ID** notieren.
4. Nummer registrieren (6-stellige PIN frei wählen):
   ```bash
   curl -X POST "https://graph.facebook.com/v23.0/<PHONE_NUMBER_ID>/register" \
     -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
     -d '{"messaging_product":"whatsapp","pin":"123456"}'
   ```
5. **Systemnutzer** in den Business-Einstellungen anlegen, ihm die App und
   das WhatsApp-Konto zuweisen und ein **dauerhaftes Token** mit den Rechten
   `whatsapp_business_messaging` und `whatsapp_business_management`
   erzeugen. Das Token muss zur **selben App** gehören (sonst Fehler 190).
6. App-Geheimcode notieren (App-Einstellungen → Allgemeines) und ein langes
   Zufallswort als Verify-Token ausdenken.
7. Die vier Variablen setzen (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`), App neu starten.
8. Webhook eintragen: Callback-URL `https://<eure-domain>/api/whatsapp/webhook`,
   Verify-Token wie oben, Feld **messages** abonnieren.
9. App beim WhatsApp-Konto abonnieren (wird gern vergessen – dann kommt
   nichts an):
   ```bash
   curl -X POST "https://graph.facebook.com/v23.0/<WABA_ID>/subscribed_apps" \
     -H "Authorization: Bearer <TOKEN>"
   ```
   (Platzhalter ohne spitze Klammern einsetzen.)
10. Datenschutzseite in Airflow ausfüllen und `https://<eure-domain>/datenschutz`
    in der Meta-App als Datenschutz-URL eintragen, dann die App auf **Live**
    stellen.
11. In Airflow: Einstellungen → SMS → WhatsApp → QR-Schild drucken und am
    Stand aushängen. Mit einem fremden Handy testen.

Kosten: Antworten innerhalb von 24 Stunden nach der Nachricht des Gastes sind
nach den meisten Angaben kostenlos. Meta ist Auftragsverarbeiter (inkl.
USA-Übermittlung) – das gehört in euren Datenschutzhinweis.

---

## 8 · Drucken (optional)

- **Auf dem eigenen Gerät:** Jedes Gerät druckt über den Druckdialog.
- **Druckstation:** Ein Gerät mit Drucker übernimmt alle Ausdrucke. Dort oben
  auf das Drucker-Symbol tippen. Ohne Druckdialog druckt es, wenn Chrome/Edge
  mit `--kiosk-printing` gestartet wird (README → *Druckstation*).

---

## 9 · Vor und am Veranstaltungstag

Der Admin sieht oben ein Badge **„Checkliste x/22“**. Es führt durch alles
Nötige – von W&B über Druck und WhatsApp bis zum Probelauf – und wird grün,
wenn alles erledigt ist. Einen Probelauf mit einer Testbuchung (Buchen → Holen
→ Druck → Start → Landung) unbedingt vor dem ersten echten Gast machen.

**Nach dem Flugtag:** Flotte → **Tagesabschluss**. Exportiert Statistik und
Flotte und löscht Buchungen, Gästedaten und Protokoll des Tages. Flotte und
Einstellungen bleiben.

---

## 10 · Updates und Backup

Update:

```bash
cd <ordner>
git pull
npm install
npm run build
```

Danach die App neu starten (beim Hoster deaktivieren/aktivieren bzw.
`systemctl restart airflow`) und im Browser Strg+F5.

Backup: den Ordner `data/` kopieren (`board.json` = Stand, Flotte,
Einstellungen; `users.json` = Benutzer mit gehashten Passwörtern;
`audit.log` = Protokoll). Diese Dateien gehören nie ins Repository.

---

## 11 · Fehlersuche

| Problem | Ursache / Lösung |
|---|---|
| Board zeigt „getrennt“ | WebSocket wird nicht durchgereicht → Proxy-Konfiguration (Upgrade-Header), HTTPS prüfen |
| Alle werden nach ein paar Fehlversuchen gesperrt | `TRUST_PROXY=1` fehlt hinter dem Hoster-Proxy |
| Einmalpasswort unbekannt | Start-Log oder `data/ERSTES-ADMIN-PASSWORT.txt` |
| Uhrzeiten um 1–2 Stunden verschoben | `TZ=Europe/Berlin` setzen |
| Port 3000 belegt | alte Instanz läuft noch (`pm2 delete …` / Prozess beenden) |
| SMS gehen nicht raus | Token gesetzt? Testmodus aus? Häkchen „SMS OK“ an der Buchung? |
| WhatsApp antwortet nicht | Start-Log auf „WhatsApp“ prüfen; App beim WABA abonniert (`subscribed_apps`)? Token zur richtigen App (Fehler 190)? App auf Live? |
| Änderung nicht sichtbar | `npm run build` vergessen oder Browser-Cache (Strg+F5); bei Server-Änderungen App neu starten |

---

## 12 · Datenschutz & Haftung

Airflow speichert Namen, Gewichte, Ticketnummern und optional
Telefonnummern der Gäste. Ihr seid dafür Verantwortliche im Sinne der DSGVO.
Möglichst wenig erfassen, die Datenschutzseite ausfüllen, nach der
Veranstaltung den Tagesabschluss machen. Nummern und WhatsApp-Verknüpfungen
löscht Airflow am Folgetag selbst. Diese Anleitung ist kein Rechtsrat – im
Zweifel im Verein klären.
