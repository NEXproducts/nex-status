# NEXtickets Status

Öffentliche Statusseite für NEXtickets, NEXverein und das NEX-Konto, im Stil von githubstatus.com.

**Dashboard:** https://nexproducts.github.io/nex-status/

## So funktioniert es

```
GitHub Actions (Kette, alle 5 min)            dieses Repo                         GitHub Pages
scripts/check.mjs ──probes──▶ nex-tickets.de …
        │
        ├─ data/<env>/checks/YYYY/MM/…csv       jede einzelne Messung (roh)
        ├─ data/<env>/daily/YYYY-MM.json        Tageswerte je System
        ├─ data/<env>/state.json                aktueller Zustand, offene Issues
        ├─ data/incidents.json                  Meldungen aus Issues
        └─ data/status.json  ◀──── fetch (raw.githubusercontent.com) ──── site/
```

- **check** (`.github/workflows/check.yml`, `scripts/run-loop.sh`) prüft alle aktiven Systeme nacheinander, mit einer Wiederholung nach 5 s, und committet die Daten. Ein Lauf prüft alle 5 Minuten, gut 5,5 Stunden lang, und startet dann selbst den nächsten Lauf (`workflow_dispatch`). Grund: GitHubs Cron feuert seit Ende 2026 nur wenige Male am Tag, Stunden zu spät, auch in alten Repos (siehe GitHub-Community-Diskussionen #215049, #214219). Der Cron bleibt als Neustart, falls die Kette reißt. Kette anhalten: laufenden `check`-Lauf abbrechen; dann startet sie erst der nächste Cron-Lauf wieder.
- **pages** veröffentlicht nur `site/`. Die Seite liest die Daten direkt aus dem Repo, deshalb braucht es keinen Deploy pro Messung.
- **test** führt `node --test scripts/lib.test.mjs` aus.

Alles läuft auf kostenlosen GitHub-Runnern; dafür muss das Repo öffentlich sein.

## Rohdaten

`data/<env>/checks/…csv`: `time,component,status,http,ms,error`, Zeit in UTC, Dateien nach Kalendertag Europe/Berlin.
`status` ist hier der gemessene Wert (`up`, `degraded` = langsamer als `degradedMs`, `down`).

`data/<env>/daily/…json`: je Tag und System `n`, `up`, `degraded`, `down`, `msSum`, `msN`, `msMax`. Diese Werte zählen den **geglätteten** Status, den auch die Seite zeigt: ein einzelner fehlgeschlagener Lauf gilt als „eingeschränkt“, erst `downAfterFailures` (2) Fehlschläge hintereinander gelten als Störung. So erzeugen Aussetzer bei GitHub-Runnern keine falschen Ausfälle.

## Umgebung (dev → prod)

`status.config.json` → `"environment"` legt fest, welche Umgebung die Seite prüft. Zurzeit `dev` (Staging, neuester Stand), denn prod läuft noch auf v1.91.0 und hat weder NEXverein noch das NEX-Konto. Solange nicht `prod` eingestellt ist, zeigt die Seite einen Hinweis „Testbetrieb“.

Umstellen, sobald prod ausgerollt ist:
1. Unter `environments.prod.hosts` `verein` und `account` eintragen (`nex-verein.de`, `account.nex-products.de`).
2. `"environment": "prod"` setzen, committen.

Messungen, Tageswerte und Zustand liegen je Umgebung unter `data/<env>/`. Der Wechsel beginnt also einen sauberen Verlauf, und der dev-Verlauf bleibt erhalten. Automatische Issues tragen `env:<env>`; Meldungen ohne `env:`-Label gelten für die gerade geprüfte Umgebung. `data/prod/` enthält schon die ersten Messungen gegen prod vom 14.12.

Ein Host mit `null` gilt in dieser Umgebung als „nicht vorhanden“: Seine Systeme werden nicht geprüft und erscheinen unter „Bald hier“.

## Systeme ändern

`status.config.json`: Gruppen und Systeme mit `host` (Schlüssel aus `environments.*.hosts`) und `path`, optional `headers`, `expectStatus`, optional `expectBody` (Teilstring der Antwort) und `degradedMs`. `"enabled": false` schaltet ein System ab. Die `id` nie umbenennen, sonst reißt der Verlauf ab.

Was die Prüfungen bedeuten:

| System | Pfad | Was sie zeigt |
|---|---|---|
| Website | tickets `/` | Next liefert Seiten aus |
| Ticketshop & Veranstalterbereich | tickets `/api/health` | Next-Prozess lebt (ohne DB) |
| API & Datenbank | tickets `/api/public/statistics` | Backend antwortet **und** liest aus der DB (prod v1.91: noch Next-Route, danach Rust; die Prüfung passt für beide) |
| Mobile App & Scanner | tickets `/api/public/mobile-config` | Endpunkt, den die App beim Start holt; mit `X-Nex-App-Version: 99.0.0`, sonst antwortet die neue Version mit 426 |
| Vereinsverwaltung | verein `/api/health` | Next auf dem Verein-Host (ohne DB) |
| Anmeldung NEXverein | verein `/auth/login` | 303 zum Konto-Host: Verein-App und OIDC-Client stimmen |
| Konto | account `/api/health` | Konto-App lebt |
| Anmeldung | account `/.well-known/openid-configuration` | OIDC-Anbieter (Hydra) antwortet |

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

1. **Domain:** läuft unter `nexproducts.github.io/nex-status`. Für `status.nex-tickets.de`: CNAME bei Cloudflare auf `nexproducts.github.io` (nur DNS, ohne Proxy) und die Domain in den Pages-Einstellungen eintragen.
2. **Sprache:** Deutsch wie die Produkte.
3. **Umfang:** ntfy, Logs und Demo sind nicht enthalten; die Seite prüft genau eine Umgebung (siehe oben).
4. **Rust-Gesundheit:** `/api/health` geht öffentlich an Next. Prod läuft noch auf v1.91.0, dort sind auch Statistik und Mobile-Config Next-Routen. Als Stellvertreter für Backend und DB dient `/api/public/statistics`. Ein eigener öffentlicher Rust-Health-Pfad (z. B. `/api/public/health`) wäre sauberer.
5. **Benachrichtigung:** Automatische Issues lösen die normale GitHub-Benachrichtigung aus. Ein Push auf ntfy wäre ein kleiner Zusatz.
6. **Repo-Größe:** etwa 288 Commits und rund 70 KB CSV pro Tag. Das ist für Jahre unkritisch; bei Bedarf alte Monate zu `.csv.gz` packen.
7. **60-Tage-Regel:** GitHub schaltet Cron-Workflows in öffentlichen Repos nach 60 Tagen ohne Aktivität ab. Die Daten-Commits zählen als Aktivität. Falls `check` trotzdem stoppt, unter Actions wieder einschalten.
8. **Messpunkt:** GitHub-Runner stehen meist in den USA. Die Antwortzeiten enthalten also den Weg über den Atlantik und sind höher als bei Nutzern in Deutschland. Sie eignen sich für Trends, nicht als absolute Werte.
9. **Startseite:** `/` wird von Next aus dem ISR-Cache geliefert (`s-maxage=3600`). Sie bleibt grün, solange Next läuft, auch wenn die DB fehlt; dafür gibt es „API & Datenbank“.
10. **NEXverein hat keinen öffentlichen Gesundheits-Endpunkt.** Alle `/api/verein/*` brauchen eine Anmeldung, auch `/api/verein/health` (Stand des täglichen Laufs). Backend, DB und Tageslauf von NEXverein werden deshalb noch nicht geprüft. Vorschlag: ein öffentlicher, anonymer Rust-Endpunkt (z. B. `GET /api/public/health`), der je Produkt nur `ok`/`degraded`/`down` meldet (DB, Job-Queue, Tageslauf NEXverein), ohne Zahlen oder Namen.
