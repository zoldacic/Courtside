# Skellefteå KFUM Basket — team app

A phone-first, offline web app (installable PWA) for Skellefteå KFUM Basket, in the club's blue and
white. The coach keeps the team's players, plans each match (date, time, location, home/away, which
players are called up, kiosk and score-table volunteers for home games, cars and seats for away
games) and, on game day, tracks fair playing time. Swedish by default, English available.
(The folder is still called `courtside`, the app's working name.)

**Live app:** https://zoldacic.github.io/Courtside/ — every push to `main` is tested, built and
published by `.github/workflows/pages.yml`. On Android: open it in Chrome → *Add to Home screen*.

## Features
- **Laget (Team)** — everyone in the team, added once (number + name), each marked **Spelare** (player), **Tränare** (coach) or **Spelare & tränare** (both). Only players get playing time.
- **Matcher (Matches)** — upcoming and played matches. Each card shows date/time, home/away, location,
  number of players and anything still missing (no players, no location, kiosk or score table not
  staffed, no cars / seats missing).
- **Match page** — opponent, date, time, location, home/away; pick the players for the match from the
  team. *Home*: two lists of people with optional task — **Kiosk & fika** and **Sekretariat** (score
  sheet, game clock, shot clock). *Away*: **Skjuts** — each driver and how many players their car
  takes, compared with the number of picked players (green when everyone has a seat, red with how
  many seats are missing). Coaches going to the match are picked too; anyone getting there on their own can be marked "Åker själv" and needs no seat; a player-coach counts once.
- **Rotation plan (Bytesschema)** — on the match page's game day: a grid of players × shifts
  (1–4 shifts per period, and "Byten per pass": how many players change at each change, default 2 in / 2 out;
  the generator looks ahead so minutes stay even, and warns when the settings make that impossible).
  The starting five is drawn at random ("Slumpa start" draws again). Work shift by shift: adjust a shift,
  "Lås och planera resten" locks it (and all before it) and re-plans everything after it evenly,
  counting the locked shifts; "Gör om olåsta" never touches locked shifts; "Lås upp" releases them. generated with even minutes (players who started/played least this season
  get any extra shift), editable by tapping squares, with per-player minutes and an on-court count per
  shift. During the game the plan drives the sub suggestions ("Byte enligt schemat!" at each shift
  change, with In/Out lists and a countdown to the next change), and "Planera om resten" re-plans the
  remaining shifts from the minutes actually played (injury, late arrival, plan not followed).
  "+ Lägg till byte" (live) adds one more change after the last shift: the time left is shared evenly
  from now and the new lineup follows the usual rules; "Ta bort sista bytet" removes an added one before it starts.
  "Visa & ändra schema" on the game screen shows the plan from the current shift on and lets the
  coach change it by tapping names; a game started without a plan can get one ("Skapa schema för resten").
- **Game day** — from the match page: uncheck no-shows, set periods × minutes, players on court and
  the sub reminder, then start playing-time tracking. Afterwards the match links to its summary.
- **Fair starting lineup** — suggested from the season: fewest starts first, then fewest average minutes.
- **Live game** — big period clock with one Start/Pause button that stops every player clock at once.
  Court and bench cards show minutes played, the current stint / wait, and ± versus the team average.
  Tap a court player then a bench player (or the reverse) to swap. Undo the last sub.
- **Sub reminder** — every N minutes of game time: vibration + a "Time to sub!" panel with suggested
  swaps (most-played off, least-played on) and "Swap all". Suggestions also show during pauses and
  period breaks.
- **Injured / left / late** — mark a bench player as not playing (they stop accruing bench time and
  aren't suggested), bring them back, or add a late arrival.
- **Safe to close** — state is saved on every change and the clock catches up from wall-clock time,
  so a reload, a phone call or the app being killed doesn't lose minutes.
- **Summary** — minutes per player (total and per period), who started, share text for parents (Android share sheet or clipboard).
- **Season** — games, average and total minutes, starts per player. JSON backup export/import.
- Screen kept awake during a game (Wake Lock API where supported), light/dark theme.

All data stays on the device (localStorage). No account, no server.

### Your data across updates
Updates replace only the app's code; what the coach has entered stays on the phone.
- `core/persist.ts` loads every saved record through normalizers, so data saved by any older version
  keeps working (missing fields get defaults). Stored data carries a schema version (`cs.schema`);
  before an upgrade the untouched data is copied to `cs.snapshot.v<old>` (last 3 kept).
- A value that can't be read is moved to `cs.corrupt.<key>.<time>` instead of being overwritten.
- The app asks the browser for persistent storage, so Android won't clear it when space runs low.
- New versions load by themselves at start-up; during a game (or once the coach is using the app) a
  banner offers *Uppdatera* instead, so nothing is interrupted.
- Only clearing Chrome's site data or uninstalling the app (and choosing to delete its data) removes
  it — use *Säsong → Säkerhetskopia → Exportera* now and then.

## Commands (run from this folder)
```bash
npm install          # .npmrc sets legacy-peer-deps (npm's peer resolver chokes on this tree otherwise)
npx ng serve         # http://localhost:4200, also reachable on your LAN at http://<PC-IP>:4200
npx ng test          # Vitest via the Angular builder (don't call vitest directly)
npx ng build         # production build + service worker -> dist/courtside/browser
node scripts/make-icons.cjs   # regenerate PNG icons from public/favicon.svg (uses Playwright)
```

The Pages workflow builds with `--base-href /<repo-name>/` — the service worker's file list uses the
base href, so a build for another host or path needs its own `--base-href`. Over plain-http LAN the app works in the
browser but can't be installed or run offline — that needs HTTPS.

## Code map
- `src/app/core/game-engine.ts` — all clock/substitution/fairness logic as pure functions taking `now`;
  fully covered by `game-engine.spec.ts`.
- `src/app/core/court.store.ts` — signal store: persistence, 250 ms tick, vibration, wake lock, archive.
- `src/app/core/i18n/` — `en.ts` / `sv.ts` (a missing SV key is a type error).
- `src/app/core/rotation.ts` — rotation plan generator and helpers (`rotation.spec.ts`).
- `src/app/core/match-util.ts` — seat check, upcoming/past split, "still missing" checks (`match-util.spec.ts`).
- `src/app/features/` — `team`, `match-list`, `match-detail`, `helper-list`, `live`, `summary`, `history`.
- `src/app/core/dialog.service.ts` — in-app confirm/alert (native dialogs are suppressed in some hosts).

## Ideas for next versions
- Pre-planned rotation chart for the whole game (printable), re-planned after injuries.
- Minimum-minutes rule per league (e.g. every player ≥ 1 full period), with warnings.
- Optional per-player stats (points, fouls) and foul-trouble hints.
- Multiple teams; sync between two phones (assistant coach) via a small backend.
