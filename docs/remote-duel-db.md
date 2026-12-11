# Remote-Duell (Paket D0) – Datenbank

Asynchrones Quizduell für **signal** (fest: `game = 'signal'`, `rounds = 5`). Auth: `auth.uid()` als `authenticated` (Gast oder E-Mail).

## Tabellen

| Tabelle | Inhalt |
|--------|--------|
| `players` | `id`, `name` (1–12, getrimmt), `color?`, `created_at` |
| `duels` | `code?` (4 Zeichen, nur `open`), `seed`, `status`, `creator_seen` / `opponent_seen`, Zeitstempel |
| `duel_results` | `(duel_id, player_id)`, `round_ms[5]`, `avg_ms` |
| `code_attempts` | Fehlversuche für Rate-Limits (nicht lesbar) |

Kein direktes Schreiben für `authenticated`/`anon`; nur `SELECT` auf `players`, `duels`, `duel_results` (RLS).

## RPCs (Client-Vertrag, nur `authenticated`)

| Signatur | Verhalten |
|----------|-----------|
| `upsert_player(p_name text, p_color text default null)` | Profil anlegen/ändern |
| `create_duel()` → `id, code, seed` | Offenes Duell, Code 48 h (`extensions.gen_random_bytes`) |
| `join_by_code(p_code text)` → `duels` oder **NULL** | Erfolg: `active`, Code weg. Fehler/ungültig: NULL (Client: „Code unbekannt oder vergeben“). Abgelaufen: NULL + `expired`. Rate-Limit: 10/h/Spieler, 200/min global → dann Exception |
| `challenge_player(p_opponent_id uuid)` | Direktd duell ohne Code (nach gemeinsamem Duell) |
| `submit_result(p_duel_id uuid, p_round_ms int[])` | Einmal pro Spieler; `-1` oder 100–5000, kein NULL. Erlaubt bei `active` (Ersteller oder Gegner) oder bei `open` nur für den Ersteller (`creator_id`). Abschließender Submit: eigener `seen` unverändert/false je Rolle, Gegner `seen` false |
| `mark_seen(p_duel_id uuid)` | Eigenen Seen-Marker `true` |
| `last_opponents(p_limit int default 10)` | Bekannte Gegner |
| `my_duels()` | Liste inkl. effektivem Status (`open`+ablauf → `expired` via `_sync_expired_duels`) |
| `my_counts()` → `dran`, `neu` | `dran`: aktiv ohne eigenes Ergebnis; `neu`: `done` ohne eigenen Seen |

## Lese-RLS

- **players:** eigenes Profil + Duellpartner
- **duels:** nur Ersteller/Gegner
- **duel_results:** `player_id = auth.uid()` oder `_i_submitted(duel_id)` (keine rekursive Policy)

## Lokal testen

```bash
psql -d remote_duel_test -f supabase/tests/local_bootstrap.sql
psql -d remote_duel_test -f supabase/migrations/20261211_remote_duel.sql
psql -d remote_duel_test -f supabase/migrations/20261211_remote_duel.sql   # Idempotenz
psql -d remote_duel_test -f supabase/tests/remote_duel_test.sql
```