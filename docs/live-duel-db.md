# Live-Duell (Paket D0) – Datenbank

Zwei Handys gleichzeitig, Spiel `signal` (Spalte `game` ist frei für weitere Spiele), 5 feste Runden, Elo-MMR.
Migration: `supabase/migrations/20261218120000_live_duel.sql` (idempotent). Auth: `auth.uid()` als `authenticated` (Gast oder E-Mail), `players`-Profil nötig (`upsert_player`).
Die JS-Spiegelung der Regeln liegt in `src/lib/liveDuellRules.js` (Tests: `test/liveDuellRules.test.mjs`).

## Tabellen

| Tabelle | Inhalt |
|--------|--------|
| `live_duels` | `code?` (4 Zeichen, nur `open`, 10 min), `seed`, `game`, `stufe`, `rounds` (5), `status`, `winner_id`, `finish_reason`, Stand, MMR vorher/Delta je Seite, `rematch_duel_id`, `creator_last_seen_at` / `opponent_last_seen_at` (Lebenszeichen im Duell), Zeitstempel |
| `live_duel_rounds` | PK `(duel_id, round_no)`, je Seite `*_outcome` (`valid` / `false_start` / `timeout`) und `*_ms` (nur bei `valid`, 100–3000), `winner_side`, `resolved_at` |
| `live_player_stats` | `player_id`, `mmr` (Start 1000, Boden 0), `games_played`, `wins`, `avg_reaction_ms`, `reaction_samples`, `last_seen_at` |

Status: `open` (Code) · `invited` (direkte Herausforderung / Revanche, Ablauf über `code_expires_at`, 10 min) · `active` · `finished` · `cancelled` · `expired`.
Kein direktes Schreiben für `authenticated`/`anon`; nur `SELECT` mit RLS.

## Regeln

- **Runde:** Frühstart einer Seite → Punkt für die andere (auch gegen Timeout). Beide Frühstart → kein Punkt. Beide Timeout → kein Punkt. Nur einer gültig → der gewinnt. Gleiche Millisekunde → kein Punkt. Sonst schnellere Zeit.
- **Elo:** `K = 32`, `E = 1 / (1 + 10^((R_gegner − R_ich) / 400))`, `Δ = round(32 · (S − E))` mit `S` = 1 / 0,5 / 0 (Rundung wie `Math.round`). Neue MMR `greatest(0, mmr + Δ)`; gespeichert wird die tatsächliche Änderung.
- **Abschluss** (`completed` nach Runde 5, `forfeit`, `disconnect`) nur in `_live_finish`: Zeilensperre, Statusprüfung und ein `UPDATE … where status = 'active' and creator_mmr_before is null`. Ein zweiter Aufruf bucht nichts.
- **Ø-Reaktionszeit:** laufender Durchschnitt aller gültigen Zeiten (`reaction_samples` zählt mit).

## RPCs (Client-Vertrag, nur `authenticated`)

| Signatur | Verhalten |
|----------|-----------|
| `create_live_duel(p_game text default 'signal', p_stufe text default 'mittel')` → `live_duels` | Offenes Duell mit Code (10 min). Älterer offener Live-Code desselben Spielers wird `cancelled` |
| `join_live_duel_by_code(p_code text)` → `live_duels` oder **NULL** | Erfolg: `active`, Countdown kann starten. Unbekannt/abgelaufen/eigener Code: NULL. Rate-Limit wie `join_by_code` (gemeinsame `code_attempts`) |
| `challenge_live_opponent(p_opponent_id uuid, p_game, p_stufe)` → `live_duels` | Nur bisherige Gegner (`duels` oder `live_duels`), die online sind (45 s). Status `invited`. Fordern sich beide, wird die Gegen-Einladung `active` |
| `respond_live_invite(p_duel_id uuid, p_accept boolean)` → `live_duels` | Nur Eingeladener. `active` / `cancelled`; abgelaufen → Zeile mit `expired` |
| `submit_live_round(p_duel_id uuid, p_round_no int, p_outcome text, p_ms int default null)` → Status-JSON | Eine Abgabe je Spieler und Runde, nur die nächste offene Runde. Nach beiden Abgaben: `winner_side`, Stand, nach Runde `rounds` Abschluss inkl. Elo |
| `forfeit_live_duel(p_duel_id uuid)` → `live_duels` | `open`/`invited` → `cancelled` (ohne Wertung). `active` → Gegner gewinnt (`forfeit`) |
| `claim_live_disconnect_win(p_duel_id uuid)` → `live_duels` | Sieg (`disconnect`), wenn das letzte Lebenszeichen des Gegners im Duell älter als 15 s ist |
| `request_live_rematch(p_duel_id uuid)` → `live_duels` | Erster Tipp: Einladung (`rematch_duel_id`). Tipp des anderen: `active` |
| `touch_live_presence(p_duel_id uuid default null)` → Serverzeit | Herzschlag für Online-Punkt; mit Duell-ID auch Lebenszeichen für die 15-s-Regel |
| `get_live_opponents()` | Bisherige Gegner mit `mmr`, `avg_reaction_ms`, `games_played`, `wins`, `is_online` (45 s), `last_duel_at` |
| `get_live_duel_state(p_duel_id uuid)` → JSON | `server_time`, `my_side`, `duel`, `creator` / `opponent` (Name, Farbe, MMR, Ø, online), `rounds` |

## Anti-Spoiler und RLS

- **live_duels:** nur Ersteller/Gegner.
- **live_duel_rounds:** nur aufgelöste Runden (`resolved_at is not null`) der eigenen Duelle, auch über Realtime. `get_live_duel_state` zeigt zusätzlich die eigene Abgabe der laufenden Runde, nie die des Gegners.
- **live_player_stats:** eigene Zeile und Spieler mit gemeinsamem Duell (`duels` oder `live_duels`).
- **players:** zusätzliche Policy `players_select_live_shared` für Live-Gegner (bestehende Policy unverändert).
- Realtime: `live_duels` und `live_duel_rounds` in `supabase_realtime`.

## Lokal testen

```bash
psql -d live_duel_test -f supabase/tests/local_bootstrap.sql
psql -d live_duel_test -f supabase/migrations/20261211_remote_duel.sql
psql -d live_duel_test -f supabase/migrations/20261211b_remote_duel_creator_submit_open.sql
psql -d live_duel_test -f supabase/migrations/20261214153930_spielwahl_game_stufe.sql
psql -d live_duel_test -f supabase/migrations/20261218120000_live_duel.sql
psql -d live_duel_test -f supabase/migrations/20261218120000_live_duel.sql   # Idempotenz
psql -d live_duel_test -f supabase/tests/remote_duel_test.sql
psql -d live_duel_test -f supabase/tests/live_duel_test.sql
```
