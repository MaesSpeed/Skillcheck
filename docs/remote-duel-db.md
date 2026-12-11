# Remote-Duell (Paket D0) – Datenbank

Backend für asynchrone Remote-Duelle im Quizduell-Stil. Erstes Spiel: **signal** (Reaktionstest). Clients nutzen Supabase Auth (Gast: anonymous, sonst E-Mail); in der DB arbeitet alles über `auth.uid()` als Rolle `authenticated`.

## Tabellen (`public`, RLS aktiv)

| Tabelle | Zweck |
|--------|--------|
| `players` | Profil pro `auth.users`: `name` (1–12 Zeichen, getrimmt), optional `color` |
| `duels` | Duell-Metadaten: `code` (4 Zeichen, nur bei `open`), `seed`, `game`, `rounds`, `status` (`open` → `active` → `done` / `expired`), `creator_seen` / `opponent_seen` |
| `duel_results` | Pro Spieler ein Satz: `round_ms` (Länge = `rounds`, `-1` = Frühstart, sonst 100–5000), `avg_ms` (ohne Frühstarts) |
| `code_attempts` | Fehlgeschlagene Code-Eingaben (Rate-Limit, nicht lesbar für Clients) |

Direktes `INSERT`/`UPDATE`/`DELETE` für `anon`/`authenticated` ist entzogen; Schreiben nur über RPCs (`SECURITY DEFINER`, `search_path = public`).

## RPCs (alle `GRANT EXECUTE` an `authenticated`)

| Funktion | Kurzbeschreibung |
|----------|------------------|
| `upsert_player(name)` | Eigenes Spielerprofil anlegen/aktualisieren |
| `create_duel(game, rounds)` | Offenes Duell + zufälliger `seed`, Code gültig 48 h; Ersteller spielt zuerst (clientseitig) |
| `join_by_code(code)` | Atomar Gegner werden, `active`, Code ungültig; max. 10 Fehlversuche/Stunde |
| `challenge_player(opponent_id, …)` | Direktd duell ohne Code, nur nach früherem gemeinsamen Duell |
| `submit_result(duel_id, round_ms)` | Einmaliges Ergebnis; bei beiden fertig → `done`; setzt gegnerischen `*_seen` auf `false` |
| `mark_seen(duel_id)` | Eigenen Seen-Marker auf `true` |
| `last_opponents(limit)` | Bekannte Gegner mit letztem Duell-Datum |
| `my_duels()` | Eigene Duelle inkl. Gegnername, Status, `i_played`, `seen` |
| `my_counts()` | `dran` (aktiv, noch nicht gespielt), `neu` (`done`, eigener Seen = false) |
| `expire_old_duels()` | Setzt abgelaufene `open`-Duelle auf `expired` (wird bei `create_duel` / `join_by_code` mit aufgerufen) |

## Lese-RLS

- **players:** eigene Zeile + Spieler, mit denen man ein Duell teilt
- **duels:** nur Ersteller oder Gegner (offene Duelle für Fremde unsichtbar)
- **duel_results:** eigenes Ergebnis immer; Gegner-Ergebnis erst nach eigenem Submit für dieses Duell

## Migration & Test

```bash
supabase db reset   # oder Migration einspielen
psql "$DATABASE_URL" -f supabase/tests/remote_duel_test.sql
```

Der Test legt zwei Auth-Nutzer an, simuliert JWT per `set_config('request.jwt.claims', …)` und `SET LOCAL ROLE authenticated`, prüft Code-Join, Sichtbarkeit und `my_counts`, und beendet mit `ROLLBACK`.