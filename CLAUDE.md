# CLAUDE.md

Skellefteå KFUM Basket team app (working name "courtside"): Angular 22 standalone/signals/zoneless
PWA, no backend. See `README.md` for features, commands and code map.

- Run tests with `npx ng test --watch=false` (Vitest via the Angular builder — never `npx vitest`).
- `npm install` relies on `.npmrc` (`legacy-peer-deps=true`).
- All UI text goes through i18n: add every key to both `src/app/core/i18n/en.ts` and `sv.ts`
  (Swedish is the default language). Never hardcode user-facing strings.
- Game/clock logic lives in pure functions in `core/game-engine.ts`, match planning checks in
  `core/match-util.ts`; keep their specs in step with any change.
- Data is per-device localStorage (`cs.*` keys) and must survive every update. All loading goes
  through `core/persist.ts`: when a stored shape changes, bump `SCHEMA_VERSION`, teach the
  normalizer to read the old shape too, and add a case to `persist.spec.ts`. Never drop old readings.
- Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`.
