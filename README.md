# NEXtickets Status

Öffentliche Statusseite für NEXtickets, NEXverein und das NEX-Konto, im Stil von githubstatus.com.

**Dashboard:** https://jochern.github.io/nex-status/

## So funktioniert es

```
GitHub Actions (cron */5)            dieses Repo                         GitHub Pages
scripts/check.mjs ──probes──▶ nex-tickets.de …
        │
        ├─ data/checks/YYYY/MM/YYYY-MM-DD.csv   jede einzelne Messung (roh)
        ├─ data/daily/YYYY-MM.json              Tageswerte je System
        ├─ data/state.json                      aktueller Zustand, offene Issues
        ├─ data/incidents.json                  Meldungen aus Issues
        └─ data/status.json  ◀──── fetch (raw.githubusercontent.com) ──── site/
```

- **check** (`.github/workflows/check.yml`) prüft alle aktiven Systeme nacheinander, mit einer Wiederholung nach 5 s, und committet die Daten. GitHub startet geplante Läufe unter Last verspätet; die echten Abstände liegen oft zwischen 5 und 15 Minuten. Jede Zeile trägt ihren eigenen Zeitstempel.
- **pages** veröffentlicht nur `site/`. Die Seite liest die Daten direkt aus dem Repo, deshalb braucht es keinen Deploy pro Messung.
- **test** führt `node --test scripts/lib.test.mjs` aus.

Alles läuft auf kostenlosen GitHub-Runnern; dafür muss das Repo öffentlich sein.

## Rohdaten

`data/checks/…csv`: `time,component,status,http,ms,error`, Zeit in UTC, Dateien nach Kalendertag Europe/Berlin.
`status` ist hier der gemessene Wert (`up`, `degraded` = langsamer als `degradedMs`, `down`).

`data/daily/…json`: je Tag und System `n`, `up`, `degraded`, `down`, `msSum`, `msN`, `msMax`. Diese Werte zählen den **geglätteten** Status, den auch die Seite zeigt: ein einzelner fehlgeschlagener Lauf gilt als „eingeschränkt“, erst `downAfterFailures` (2) Fehlschläge hintereinander gelten als Störung. So erzeugen Aussetzer bei GitHub-Runnern keine falschen Ausfälle.

## Systeme ändern

`status.config.json`: Gruppen und Systeme mit `url`, `expectStatus`, optional `expectBody` (Teilstring der Antwort) und `degradedMs`. `"enabled": false` zeigt ein System nur als „Bald hier“ an. Die `id` nie umbenennen, sonst reißt der Verlauf ab.

Was die Prüfungen bedeuten:

| System | URL | Was sie zeigt |
|---|---|---|
| Website | `/` | Next liefert Seiten aus |
| Ticketshop & Veranstalterbereich | `/api/health` | Next-Prozess lebt (ohne DB) |
| API & Datenbank | `/api/public/statistics` | Backend antwortet **und** liest aus der DB (prod v1.91: noch Next-Route, ab dem nächsten Release Rust; die Prüfung passt für beide) |
| Mobile App & Scanner | `/api/public/mobile-config` | Endpunkt, den die App beim Start holt |
| Demo-Umgebung | demo…/`api/public/statistics` | wie API & Datenbank, auf demo |

## Meldungen (Incidents)

Meldungen sind Issues mit dem Label `incident` (Störung) oder `maintenance` (Wartung).

- **Automatisch:** fällt ein System zweimal hintereinander aus, legt `check` ein Issue an (`incident`, `auto`, `major`, `component:<id>`) und schließt es mit einem Kommentar, sobald die Prüfung wieder gelingt.
- **Von Hand:** Issue anlegen, Labels `incident` oder `maintenance`, `minor` oder `major` und `component:<id>` setzen. Updates als Kommentar schreiben, zum Beenden schließen. Der nächste Lauf übernimmt die Meldung.
- Auf der Seite erscheinen nur Issues mit diesen Labels; Labels können nur Personen mit Schreibrechten setzen. Kommentare von Außenstehenden werden ausgefiltert. Text wird ohne HTML angezeigt, nur `**fett**` und Zeilenumbrüche.

## Lokal

```bash
node scripts/check.mjs              # eine Messung, schreibt nach data/ (ohne Token: keine Issues)
node scripts/check.mjs --no-probe   # nur status.json neu bauen
python3 -m http.server 8000         # dann http://localhost:8000/site/ (liest ../data/)
node --test scripts/lib.test.mjs
```

## Offene Fragen (Annahmen beim Bau)

1. **Domain:** läuft unter `jochern.github.io/nex-status`. Für `status.nex-tickets.de`: CNAME bei Cloudflare auf `jochern.github.io` (nur DNS, ohne Proxy) und die Domain in den Pages-Einstellungen eintragen.
2. **Sprache:** Deutsch wie die Produkte.
3. **Umfang:** dev/staging, ntfy und Logs sind intern und nicht enthalten. Demo ist enthalten. NEXverein und Konto sind angelegt, aber aus, bis `nex-verein.de` und `account.nex-products.de` im DNS stehen; dann `enabled` entfernen.
4. **Rust-Gesundheit:** `/api/health` geht öffentlich an Next. Prod läuft noch auf v1.91.0, dort sind auch Statistik und Mobile-Config Next-Routen. Als Stellvertreter für Backend und DB dient `/api/public/statistics`. Ein eigener öffentlicher Rust-Health-Pfad (z. B. `/api/public/health`) wäre sauberer.
5. **Benachrichtigung:** Automatische Issues lösen die normale GitHub-Benachrichtigung aus. Ein Push auf ntfy wäre ein kleiner Zusatz.
6. **Repo-Größe:** etwa 288 Commits und rund 70 KB CSV pro Tag. Das ist für Jahre unkritisch; bei Bedarf alte Monate zu `.csv.gz` packen.
7. **60-Tage-Regel:** GitHub schaltet Cron-Workflows in öffentlichen Repos nach 60 Tagen ohne Aktivität ab. Die Daten-Commits zählen als Aktivität. Falls `check` trotzdem stoppt, unter Actions wieder einschalten.
8. **Messpunkt:** GitHub-Runner stehen meist in den USA. Die Antwortzeiten enthalten also den Weg über den Atlantik und sind höher als bei Nutzern in Deutschland. Sie eignen sich für Trends, nicht als absolute Werte.
9. **Startseite:** `/` wird von Next aus dem ISR-Cache geliefert (`s-maxage=3600`). Sie bleibt grün, solange Next läuft, auch wenn die DB fehlt; dafür gibt es „API & Datenbank“.
