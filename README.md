# Terrain Lab

Terrain Lab is a standalone terrain editor and a collection of restoration and geology experiments for Scrapworks. It includes a 192 × 192 m mountain valley and the original 128 × 128 m comparisons of vegetation placement and cliff joins. See [experiment findings](docs/findings.md).

## Standalone map authoring

Open the [hosted authoring tool](https://googlproxer.github.io/Terrain-Lab/), or run `npm run author`, to paint a LibreTerrain heightfield and place a Scrapworks spawn and deposits of each Scrapworks resource. Its tree brushes mark dense forests, meadows and thinned paths. A live map check, travel times from the spawn and a garden preview help plan the layout. The [authoring guide](authoring/README.md) covers the LibreTerrain and Scrapworks handoffs.

## Run locally

Node 26 and npm were used on Windows. From the Terrain Lab folder:

```powershell
npm ci
npm run dev
```

Open the loopback URL printed by Vite. **Authoring** opens first. The editor works directly from the heightmap and cliff strokes in your project.

## Paint terrain

- Open **New terrain** for a flat 128, 192 or 256 m square or the Mountain Valley starter. The starter copies the valley’s height samples so you can sculpt them and paint your own cliffs. Heightmaps use a 2 m sample grid.
- Use **Generate terrain** for rolling hills, a basin with ridges, or a terraced plateau. Choose a size, seed and vertical relief, then edit the generated heightmap with the same brushes. Identical settings generate the same starting surface. Undo restores the previous project.
- Select **Raise**, **Lower**, **Flatten** or **Smooth** and drag in the viewport. Radius sets the area of the brush and strength sets its effect. **Flatten to** sets the target elevation. **Sample** fills this field from the last brush location.
- Select **Paint cliff**, set the height, angle, drop side and crest, and draw a line of at least 6 m. The drop side is relative to the direction you paint. At an existing edge, the brush fits the face between samples of the upper and lower terrain and uses the height setting as the maximum drop. On flat ground it creates the requested drop. The editor supports cliff angles from 45° to 88°. Leave room between cliff shoulders so the surfaces can join cleanly.
- Select a stroke or click it with **Edit cliff** active. Drag a handle to move a point and drag the line itself to move the whole cliff. Change its settings in the sidebar to rebuild the mesh. Undo and redo cover brush strokes, cliff edits and project replacements.
- Use **Top down** for precise strokes and **Perspective** to inspect relief. Right-drag orbits, Shift + right-drag pans and the scroll wheel zooms. With the viewport focused, arrow keys move the brush and Space paints. In **Paint cliff**, Space adds a control point and Enter completes the line. In **Edit cliff**, Shift + arrows move the selected cliff and Ctrl + arrows move the handle nearest the cursor.

The editor keeps a local draft in the browser. **Save project** downloads the editable height samples, settings and cliff control points. **Open project** reopens that file. **Export terrain** downloads a separate neutral, indexed surface with the cliffs baked into the mesh in gameplay metres. Keep the project JSON for subsequent editing.

## Open the experiments

Run `npm run compare`, then select **Restoration** to see the Mountain Valley and earlier comparisons. **Cliff detail** frames the east face and its dry crest notch, and **Gameplay scale** places the camera by the shore. Switch between **Integrated cliff** and **Rolling terrain** to compare the earlier fixture at the same health and camera pose. **Suitability overlay** marks the joins and chunk seam. The separate **Cliff geometry** view shows the isolated fixture and cross-section.

`npm run compare` bakes seeds 42 and 137 twice for each terrain, compares their SHA-256 hashes and writes neutral data and separate fixture metrics under `public/bakes/`. The valley always uses the native authored masks. The earlier comparisons also use the optional TopoTopo adapter. Use `npm run compare -- --native-only` to skip the adapter deliberately. Rerun `npm run compare` to restore the full comparison.

```powershell
npm test
npm run build
npx playwright install chromium --only-shell
npm run test:editor
npm run test:author
npm run capture
```

The local capture command serves the app for the duration of the run and writes the matched views under `docs/evidence/`. Set `TERRAIN_LAB_CHROMIUM` to use an existing Chromium executable. Pass an existing viewer URL to capture against that server.

GitHub Actions runs the tests, both builds and the browser checks of the terrain editor and the map authoring tool on every pull request and every push to `main`. `npm run compare` and `npm run capture` stay local. After a push to `main` passes, it publishes the map authoring tool to GitHub Pages. Put `[skip ci]` in the commit message of a documentation-only change to save the run.

### Keep up with Scrapworks

The planning tools in the map authoring tool follow Scrapworks' rules for water, highland, building ground, trees and greenhouses. Compare them with a Scrapworks checkout that has its packages installed:

```powershell
npm run check:game -- "../scrapworks"
```

It rebuilds the map that the game ships and compares every tile, and the trees of about 150 gardens, with the game's own code. Run it after changing [game-rules.ts](shared/game-rules.ts) or the matching rules in Scrapworks. It stays local, because CI has no Scrapworks checkout.

### Coverage

`npm run test:coverage` runs the unit tests and both browser checks, prints a table for Terrain Lab, the map authoring tool and the tools, and writes a browsable report to `coverage/report/index.html`. Each CI run shows the same table in its summary and keeps the report for seven days as the `coverage-report` download.

A line counts as covered when either the unit tests or a browser check runs it. Files that none of them loads count as uncovered. The local-only capture and SeedRock scripts and the test scripts themselves are left out. Coverage is informational and has no minimum.

### SeedRock samples

The rock experiment uses the pinned upstream 1.3.0 source, Three.js 0.184.0 and the upstream GLB exporter. The source checkout stays in the ignored scratch directory.

```powershell
git clone https://github.com/reed-soul/SeedRock.git .work/SeedRock
git -C .work/SeedRock checkout --detach ba753d551db27356f650e82af07ba095e4bbd605
npm run seedrock
```

This writes six geometry-only GLBs and their checks to `public/bakes/seedrock/`. Pass a path after `npm run seedrock --` to use a different checkout of the pinned revision.

## Data and assets

The offline bake owns generation. The viewer consumes height samples, masks, plant transforms and indexed geometry, in metres with X east, Y up and Z north. Plants keep their IDs and roots while local preview health controls visibility and scale. Scrapworks' [world compiler conventions](<L:/Angular/scrapworks/tools/world/README.md>) informed the 2 m terrain and 64 m chunk spacing. The cliff and ecology data are lab formats.

All panels use the same KayKit Forest Nature Pack meshes by Kay Lousberg. The standalone copies of the [Scrapworks mesh derivatives](<L:/Angular/scrapworks/art/world/kaykit-forest-v1/README.md>) retain the [CC0 licence](src/art/KayKit-LICENSE.txt). The viewer applies its own matte colour palette to those meshes.
