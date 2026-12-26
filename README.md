# Terrain Lab

Terrain Lab is a map editor for Scrapworks. It takes a heightfield from LibreTerrain, lets you shape it and place water, trees, the spawn and deposits, and exports a layout that Scrapworks can import.

**[Open the editor](https://googlproxer.github.io/Terrain-Lab/)**

- [Authoring guide](docs/authoring-guide.md): how to make a map and bring it into Scrapworks
- [Project guide](docs/project-guide.md): how this Next.js project fits together and how to change it
- [LibreTerrain projects](libreterrain/README.md): the Fernwater and Release Basin source maps

## Run it

You need Node 24 or newer.

```powershell
npm ci
npm run dev
```

Open <http://127.0.0.1:4321/>. The page updates as you save changes to the code. Your draft is saved in the browser for each address, so the local editor and the hosted one keep separate drafts.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the editor for development |
| `npm run build` | Typechecks everything and writes the finished site to `out/` |
| `npm start` | Serves `out/` at the same local address, to try the finished site |
| `npm run lint` | Checks the code for common React and Next.js mistakes |
| `npm test` | Runs the unit tests |
| `npm run test:app` | Drives the built site in Chromium, with accessibility checks. Run `npm run build` first. |
| `npm run test:coverage` | Runs both kinds of test and writes a report to `coverage/report/index.html`. Run `npm run build` first. |
| `npm run check:game -- "../scrapworks"` | Compares the planning tools with the game's own code |

The browser tests need `npx playwright install chromium --only-shell` once. To use another Chromium, set `TERRAIN_LAB_CHROMIUM` to its path.

## Tests and publishing

GitHub Actions runs the lint, unit tests, build and browser check on every pull request and every push to `main`. After a push to `main` passes, it publishes that same build to GitHub Pages. Each run shows test coverage in its summary and keeps the full report for seven days. Coverage is informational and has no minimum. Put `[skip ci]` in the commit message of a documentation-only change to save the run.

## Keep up with Scrapworks

The map check, planning views and garden preview follow Scrapworks' rules for water, highland, building ground, trees and greenhouses. `npm run check:game` rebuilds the map that the game ships, then compares every tile, and the trees of about 150 gardens, with the game's own code. It needs a Scrapworks checkout with its packages installed, so it stays local. Run it after changing [game-rules.ts](lib/game-rules.ts) or the matching rules in Scrapworks.

## Earlier experiments

Terrain Lab began as a set of restoration and geology experiments: a 3D terrain and cliff editor, comparisons of vegetation and cliff joins, and rock samples. They are kept as they were, with their findings, on the [lab-experiments branch](https://github.com/Googlproxer/Terrain-Lab/tree/lab-experiments).
