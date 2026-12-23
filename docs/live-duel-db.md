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
| `submit_live_round(p_duel_id uuid, p_round_no int, p_outcome text, p_ms int default null, p_payload jsonb default null)` → Status-JSON | Eine Abgabe je Spieler und Runde, nur die nächste offene Runde. Nach beiden Abgaben: `winner_side`, Stand, nach Runde `rounds` Abschluss inkl. Elo |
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

## Geo Guess (Migration `20261223010000_geoguess_live_and_group_duel.sql`)

Gilt für das 1v1-Live-Duell (`game = 'geoguess'`) und die Gruppen-Räume (`game_id = 'geoguess'`). Signal/Reaktion bleibt unverändert.

- **Payload:** `{ lat, lon, dist_km }` (lat −90…90, lon −180…180, dist_km 0…20040; serverseitig auf 5 bzw. 1 Nachkommastelle gerundet). `*_ms` bleibt bei Geo `NULL`.
- **1v1:** `live_duel_rounds.creator_payload` / `opponent_payload`. `submit_live_round(..., p_ms int default null, p_payload jsonb default null)`: `valid` = Pin gesetzt, `timeout` = kein Pin, kein `false_start`. Sichtbarkeit wie bei `*_ms` (eigener Pin sofort, gegnerischer erst nach Auflösung).
- **Runde:** kleinere Distanz gewinnt. Timeout verliert gegen jeden Pin. Beide Timeout oder gleiche km → kein Punkt. Ø-Reaktionszeit zählt nur Signal-Runden.
- **Gruppe:** `group_rooms.seed`, `stufe` (`leicht`/`mittel`/`schwer`). `create_group_room(p_mode, p_display_name, p_game_id default 'reaktion', p_stufe default 'mittel')`, `set_group_room_game(p_room_id, p_game_id, p_stufe)` (Gastgeber, Lobby), `rematch_group_room(p_room_id, p_game_id default null, p_stufe default null)` (ohne Angabe: Spiel und Stufe des alten Raums), `submit_group_round_result(..., p_payload jsonb default null)`. Pins liegen bis zur Auflösung verdeckt in `group_round_pins` (für Clients gesperrt); `round_state.submissions` zeigt nur `{ submitted: true }`, `get_group_room_state` liefert den eigenen Pin als `my_submission`. Wertung: Punkte `max(0, n − Rang)` nach Distanz, LMS wirft die größte Distanz (Timeout zuerst) raus. Timeout 30 s (Reaktion 12 s) ab `round_state.started_at`, das bei Geo auf das Ende des Countdowns zeigt.

## Codes, Wertung, Verlassen (Migration `20261224120000_live_fairness_and_codes.sql`)

Abwärtskompatibel: bestehende RPCs behalten Signatur und Rückgabe, die laufende App funktioniert vor und nach dem Einspielen.

- **Codes:** `create_live_duel`, `create_group_room` und `rematch_group_room` vergeben nur Codes, die weder in `live_duels`, `group_rooms` noch `duels` vorkommen.
- **Ein Codefeld:** `join_live_code(p_code, p_display_name default null)` liefert `{ kind: 'group', state }` (Gruppen-Lobby oder Raum, in dem man schon ist), `{ kind: 'duel', duel }` (1v1 beigetreten) oder `NULL` (unbekannt, zählt einmal als Fehlversuch).
- **Wertung Gruppe:** „Kein Tipp“ bzw. keine Reaktion gibt immer 0 Punkte. Gleichstand (Punkte-Sieger, LMS-Ausscheiden, Reihenfolge) entscheidet ein Tie-Break pro Raum und Runde statt des Sitzplatzes.
- **Verlassen:** `leave_group_room` nimmt den Spieler aus der laufenden Runde; haben alle Übrigen abgegeben, wird sofort aufgelöst.
- **Geo-Vorlauf:** Runde 1 startet 4 s nach `start_group_room` (Versus-Bild + Countdown).

## Einspielen

Nach dem Test den Inhalt von `supabase/migrations/20261224120000_live_fairness_and_codes.sql` im Supabase-Dashboard (SQL Editor) ausführen oder `supabase db push`. Die Datei ist idempotent und kann erneut laufen.

## Lokal testen

```bash
psql -d live_duel_test -f supabase/tests/local_bootstrap.sql
psql -d live_duel_test -f supabase/migrations/20261211_remote_duel.sql
psql -d live_duel_test -f supabase/migrations/20261211b_remote_duel_creator_submit_open.sql
psql -d live_duel_test -f supabase/migrations/20261214153930_spielwahl_game_stufe.sql
psql -d live_duel_test -f supabase/migrations/20261218120000_live_duel.sql
psql -d live_duel_test -f supabase/migrations/20261218120000_live_duel.sql   # Idempotenz
psql -d live_duel_test -f supabase/migrations/20261219140000_group_live_rooms.sql
psql -d live_duel_test -f supabase/migrations/20261219180000_fix_group_rooms_rls_recursion.sql
psql -d live_duel_test -f supabase/migrations/20261221120000_live_duel_early_win.sql
psql -d live_duel_test -f supabase/migrations/20261223010000_geoguess_live_and_group_duel.sql
psql -d live_duel_test -f supabase/migrations/20261223010000_geoguess_live_and_group_duel.sql   # Idempotenz
psql -d live_duel_test -f supabase/migrations/20261224120000_live_fairness_and_codes.sql
psql -d live_duel_test -f supabase/migrations/20261224120000_live_fairness_and_codes.sql   # Idempotenz
psql -d live_duel_test -f supabase/tests/remote_duel_test.sql
psql -d live_duel_test -f supabase/tests/live_duel_test.sql
psql -d live_duel_test -f supabase/tests/geoguess_live_group_test.sql
psql -d live_duel_test -f supabase/tests/live_fairness_test.sql
```
