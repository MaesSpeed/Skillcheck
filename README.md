# Skillcheck

Deutschsprachige, mobile-first PWA mit kurzen Reaktions- und Kopfrechn-Spielen (Paket 1).

## Lokal starten

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

Die App ist für GitHub Pages unter `/Skillcheck/` gebaut (`base` in `vite.config.js`).

## Paket 1

- **Spielmodus** mit Allgemein und gesperrter Rangliste
- **Auswahl** mit Signal und Grundrechnen (9 Level je Spiel)
- Fortschritt wird in `localStorage` auf dem Gerät gespeichert
- Level-Schwellen und Spielparameter: `src/config/levels.js`

## GitHub Pages

Nach dem Merge in `main` deployt die Action `.github/workflows/deploy.yml` automatisch.

**Manuell im Repository:** *Settings → Pages → Build and deployment → Source: **GitHub Actions*** (einmalig aktivieren).

## Remote-Duell (Paket D0, Datenbank)

Supabase-Migration und SQL-Ablauf-Test für asynchrone Remote-Duelle (Spiel **signal**). Kein Client-Code in diesem Paket.

Details: [docs/remote-duel-db.md](docs/remote-duel-db.md)