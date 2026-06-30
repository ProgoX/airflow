# Airflow – PHP-Variante (Webhosting, ohne Node.js)

Diese Variante läuft auf **Standard-PHP-Webhosting** (z. B. Hetzner Webhosting)
ohne Node.js / konsoleH. Das Frontend ist dasselbe wie in der Node-Version,
die Echtzeit-Synchronisation läuft hier per **HTTP-Polling** (~1,5 s) statt
WebSocket. Das Backend ist ein PHP-Front-Controller (`api.php`) mit
JSON-Dateien als Speicher.

## Aufbau im Webspace (Document-Root der Subdomain, z. B. `public_html/airflow`)

```
index.html              ← aus dem Frontend-Build (dist/)
assets/                 ← aus dem Frontend-Build (dist/assets)
api.php                 ← dieses Backend
.htaccess               ← Routing + Auth-Header (aus php-backend/.htaccess)
data/                   ← wird automatisch angelegt, muss beschreibbar sein
  └── .htaccess         ← Web-Zugriff sperren (aus php-backend/data.htaccess)
```

## Deployment

1. **Frontend bauen** (lokal oder auf dem Server, falls Node vorhanden):
   ```
   npm install && npm run build
   ```
   Das erzeugt `dist/` mit `index.html` und `assets/`.

2. **Dateien in den Document-Root der Subdomain legen:**
   - Inhalt von `dist/` (also `index.html` + `assets/`) in den Root.
   - `php-backend/api.php` → in den Root.
   - `php-backend/.htaccess` → in den Root (als `.htaccess`).
   - Ordner `data/` anlegen, beschreibbar machen, und
     `php-backend/data.htaccess` dort als `.htaccess` ablegen.

   Beispiel per SSH (im Subdomain-Ordner, Repo liegt z. B. unter ~/src):
   ```
   cd ~/public_html/airflow
   cp -r ~/src/dist/* .
   cp ~/src/php-backend/api.php .
   cp ~/src/php-backend/.htaccess .
   mkdir -p data && chmod 775 data
   cp ~/src/php-backend/data.htaccess data/.htaccess
   ```

3. **Aufrufen:** `https://deine-subdomain/` → Anmeldeseite.
   Erststart: Login **admin / admin** → sofort Passwort ändern.

## Hinweise

- **Kein konsoleH/Node nötig**, nur PHP (8.x) + `.htaccess`/mod_rewrite.
- **Sync** ist Polling: Änderungen erscheinen nach ~1–2 s (nicht „instant").
- **Konflikte:** Bei echt gleichzeitigem Tippen gewinnt die zuletzt gespeicherte
  Aktion; der andere Client lädt automatisch den aktuellen Stand nach.
- **Daten** liegen in `data/board.json` (Stand), `data/users.json` (Benutzer),
  `data/sessions.json` (Anmelde-Token). Sichern = Dateien kopieren.
- **Updates:** neues `dist/` einspielen (und ggf. `api.php`). Der Stand in
  `data/` bleibt erhalten.
