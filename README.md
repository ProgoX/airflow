# Rundflug-Dispatchboard – Basis-Station auf dem Raspberry Pi

Der **Pi ist die Basis**: Er hält den zentralen Stand, zeigt das Board auf seinem
eigenen Monitor und versorgt alle **Tablets/Handys** im selben WLAN in Echtzeit.
Tippt jemand etwas (Buchung, Start, Landung, Sperrzeit …), sehen es alle sofort.

```
        ┌─────────────────────────────┐
        │   Raspberry Pi (Basis)      │
        │   Node-Server  +  Monitor   │
        │   Stand: data/board.json    │
        └──────────────┬──────────────┘
            WLAN  ┌─────┴─────┬───────────┐
              ┌───▼───┐   ┌───▼───┐   ┌───▼───┐
              │Tablet │   │Tablet │   │Handy  │   … alle sehen denselben Stand
              └───────┘   └───────┘   └───────┘
```

---

## 1. Voraussetzungen

* Raspberry Pi 3 / 4 / 5 oder Zero 2 W mit **Raspberry Pi OS** (Desktop-Version, wenn der Pi selbst anzeigen soll).
* **Node.js 18+**. Prüfen mit `node -v`. Falls nicht vorhanden:
  ```bash
  sudo apt update && sudo apt install -y nodejs npm
  ```
  (Ist die apt-Version zu alt, NodeSource nutzen: `curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs`.)

## 2. Projekt einrichten

Ordner z. B. nach `/home/pi/rundflug-board` kopieren, dann:

```bash
cd /home/pi/rundflug-board
npm install          # Abhängigkeiten holen (einmalig, braucht Internet)
npm run build        # Frontend bauen -> dist/
npm start            # Server starten
```

Im Terminal erscheint die Adresse. Aufrufen:

* **Auf dem Pi:** `http://localhost:3000`
* **Tablets/Handys:** `http://<PI-IP>:3000` (IP via `hostname -I`)

> Nach `npm run build` braucht der laufende Betrieb **kein Internet** – nur das
> gemeinsame WLAN. Fonts/Code liegen lokal; ohne Internet greifen saubere
> System-Schriften.

## 3. Automatisch beim Booten starten (systemd)

Damit der Server nach Strom-Aus von allein hochkommt:

```bash
sudo cp rundflug-board.service /etc/systemd/system/
# Pfad/Benutzer in der Datei prüfen (Standard: /home/pi/rundflug-board, User pi)
sudo systemctl daemon-reload
sudo systemctl enable --now rundflug-board
sudo systemctl status rundflug-board     # Kontrolle
```

Logs ansehen: `journalctl -u rundflug-board -f`

## 4. Pi als Kiosk-Anzeige (eigener Monitor)

Chromium im Vollbild auf das Board zeigen lassen.

```bash
sudo apt install -y chromium-browser unclutter
```

Autostart-Datei anlegen:

```bash
mkdir -p ~/.config/autostart
cat > ~/.config/autostart/rundflug-kiosk.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Rundflug Kiosk
Exec=chromium-browser --kiosk --noerrdialogs --disable-infobars --incognito --check-for-update-interval=31536000 http://localhost:3000
X-GNOME-Autostart-enabled=true
EOF
```

Bildschirm-Abschaltung verhindern (sonst geht der Monitor in den Standby):

```bash
# Bildschirmschoner/Blanking aus – je nach OS-Version:
xset s off; xset -dpms; xset s noblank      # X11 (Bullseye/älter)
```
Bei neueren Pi-OS-Versionen (Wayland) das Blanking in
**Raspberry-Pi-Konfiguration → Display** bzw. über `raspi-config` deaktivieren.

> Hinweis: Der genaue Autostart-Pfad unterscheidet sich je nach Pi-OS-Version
> (X11 vs. Wayland/labwc). Die `~/.config/autostart`-Methode funktioniert auf den
> Desktop-Images am breitesten. Notfalls den `chromium-browser …`-Befehl manuell
> testen, bevor du ihn in den Autostart legst.

## 5. WLAN am Stand

Zwei Varianten:

* **Vorhandenes WLAN:** Pi und alle Tablets ins selbe Netz. Fertig.
* **Pi als eigener Hotspot** (kein Router am Stand nötig): in Raspberry Pi OS
  unter *Netzwerk → Hotspot* aktivieren, dann verbinden sich die Tablets direkt
  mit dem Pi. Adresse dann typischerweise die Hotspot-IP des Pi (`hostname -I`).

Tipp: Feste IP oder Hostname (`http://rundflug.local:3000` via mDNS) erspart das
IP-Tippen an den Tablets.

## 6. Daten & Backup

* Der gesamte Stand liegt in **`data/board.json`** und übersteht Neustarts.
* Sichern = diese Datei kopieren. Zurücksetzen = Datei löschen (oder im Board
  über *Flotte → Zurücksetzen*), dann startet die Beispiel-Flotte neu.
* **Flotte/W&B** werden ebenfalls dort gespeichert – einmal die echten Werte
  eurer Flieger eintragen, dann bleiben sie erhalten.

## 7. Gut zu wissen

* **Konfliktregel:** Alle Geräte ändern denselben Stand; bei echt gleichzeitigen
  Taps gewinnt die zuletzt eingegangene Aktion. Für einen Stand mit ein paar
  Leuten in der Praxis unkritisch.
* **Offline-Anzeige:** Verliert ein Tablet die Verbindung, zeigt es oben rechts
  „offline"; sobald das WLAN zurück ist, synchronisiert es automatisch.
* **W&B ist eine Planungshilfe** – verbindlich bleibt der offizielle Beladeplan
  nach POH, der Pilot entscheidet. CG-Hülle ist vereinfacht (konstante vordere/
  hintere Grenze), Pilot + Sprit als Standardwerte je Flieger.

## Web-Hosting auf einem Server (öffentlich erreichbar)

Die App läuft unverändert auf jedem Linux-Server (VPS/Cloud). Fürs öffentliche
Web kommen zwei Dinge dazu: **HTTPS** (Reverse-Proxy) und **Zugriffsschutz**.

> ⚠️ **Datenschutz (DSGVO):** Das Board speichert Gäste-Namen und -Gewichte in
> `data/board.json`. Auf einem öffentlich erreichbaren Server sind das
> personenbezogene Daten. Mindestens: **Passwortschutz aktivieren** (s. u.),
> nur das Nötigste erfassen (Name optional lassen, Kürzel statt Klarname geht
> auch) und den Stand **nach der Veranstaltung löschen** (`data/board.json`
> entfernen oder im Board *Flotte → Zurücksetzen*). Das ist kein Rechtsrat –
> im Zweifel kurz mit eurem Verein/Datenschutzbeauftragten abklären.

### Variante A – Docker + Caddy (empfohlen, Auto-HTTPS)

Voraussetzung: Server mit Docker + Docker-Compose und eine **Domain**, deren
DNS-A-Record auf den Server zeigt.

1. In `Caddyfile` die Domain eintragen (statt `rundflug.example.com`).
2. Passwortschutz setzen (dringend empfohlen):
   ```bash
   docker run --rm caddy:2 caddy hash-password --plaintext 'DEINPASSWORT'
   ```
   Den Hash in der `Caddyfile` im `basicauth`-Block einsetzen und den Block
   einkommentieren.
3. Starten:
   ```bash
   docker compose up -d --build
   ```
Caddy holt automatisch ein Let's-Encrypt-Zertifikat und reicht auch die
WebSocket-Verbindung (wss) durch. Erreichbar dann unter `https://<deine-domain>`.

Updaten: Dateien austauschen → `docker compose up -d --build`. Der Stand bleibt
im Volume `board-data` erhalten.

### Variante B – ohne Docker (systemd + Reverse-Proxy)

1. Projekt auf den Server, dann `npm install && npm run build`.
2. Als Dienst starten (siehe Abschnitt 3 oben, `rundflug-board.service`,
   Pfad/User anpassen). Der Node-Server lauscht auf `127.0.0.1:3000`.
3. Reverse-Proxy mit TLS davorsetzen. Mit **Caddy** (eigenständig installiert)
   reicht eine Caddyfile-Zeile `reverse_proxy localhost:3000`. Mit **nginx**
   muss der WebSocket-Upgrade durchgereicht werden:
   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
   }
   ```
   TLS-Zertifikat z. B. via `certbot --nginx`. Passwortschutz per
   `auth_basic` / `.htpasswd`.

### Hinweis zur Internet-Abhängigkeit am Stand

Ein gehosteter Server heißt: Der Stand braucht **Internet**, damit die Tablets
das Board erreichen. Die Pi-Variante (Abschnitte 1–5) läuft dagegen komplett
**offline** im eigenen WLAN. Beides ist kombinierbar – z. B. Server als
Backup/Fern-Zugriff, Pi als Ausfallsicherung am Stand.

## Entwicklung (optional, am PC)

```bash
npm run dev        # Vite-Dev-Server (Port 5173)
node server/server.js   # parallel der Sync-Server (Port 3000)
```
Im Dev-Modus verbindet sich das Frontend automatisch zu `ws://localhost:3000`.
