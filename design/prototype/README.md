# MediaKit UI prototype

Double-click `Open-MediaKit-Preview.cmd`. It starts a local preview and opens it in your browser. Close its window to stop.

All processing is simulated. Files you open are read by the browser for basic details only, and are never changed or sent anywhere.

**Prototype** in the title bar opens sample files, loads an example queue, makes the next job fail, speeds up processing or starts over.

## For developers

- `corepack pnpm build` type-checks and builds.
- `corepack pnpm test` runs the browser tests with the installed Edge or Chrome. Build first.
- `node tests/shots.mjs` and `node tests/icons.mjs` refresh `design/screenshots/`.
- `src/lib/plan.ts` holds the container, codec and quality rules. They are simplified for this prototype.
