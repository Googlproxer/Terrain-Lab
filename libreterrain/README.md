# Fernwater Basin for Scrapworks

[Open the terrain project](<Fernwater Basin.lterrain>) in LibreTerrain. Open the Build tab, choose **129 × 129** samples, and export to `fernwater-2m`. Keep the final **Sea → Height** and **Sea → Sea** outputs marked as **PNG 16**. The build is 256 × 256 m at 2 m spacing.

Run this from the Scrapworks checkout where you want to author or preview Fernwater.

```powershell
node tools/world/import-terrain.ts --profile "L:/Angular/terrain lab/libreterrain/Fernwater Basin import.json" --scene assets/game.scene
```

The [import profile](<Fernwater Basin import.json>) supplies the initial scene layout from [the Fernwater marker files](fernwater-scrapworks/nodes/). The importer configures the Game scene, including its world bounds, meadow spawn, sample deposits, and tree clearances. Add `--dry-run` to check the proposed scene before saving it. Start `yarn dev` and open a new game. The sample deposits support terrain and placement checks. Their locations and quantities are provisional.

The profile shifts ground and lake surface up by 4 m to fit Scrapworks' elevation range. The lake surface moves from 4.8 m to 8.8 m, preserving water depth and terrain grades. If you replace the Sea node, update its node ID in the profile from the new [build manifest](fernwater-2m/build.json).

After editing the terrain, rebake it in LibreTerrain and rerun the same command. If Fernwater is already the selected scene, the importer keeps the saved gameplay placements in that checkout. See the [Scrapworks authoring guide](../../scrapworks/tools/world/README.md#import-a-libreterrain-landscape) for layout authoring, terrain-only conversion, and restoring a backup.

# Release Basin draft

A 1024 × 1024 m base map for a possible release world. In the [authoring tool](../docs/authoring-guide.md), choose **Open project** and pick [Release Basin.project.json](<Release Basin.project.json>). It includes three lake pins and a provisional spawn in Hearth Valley. Opening the `release-basin-2m` build folder also works, but its unrounded heights are too large for the browser autosave.

| Region | Position | Floor | Water |
| --- | --- | --- | --- |
| Hearth Valley (start) | South-west | 14 m | Hearth Lake, 12.2 m |
| Lowmere | South-east | 10 m | Lowmere Lake, 8.2 m |
| Rustwood | West | 26 m, with a 33 m bench | None |
| Red Shelves | East | 36 m, with a 43 m step | None |
| The Crown | Centre | 46 m | None |
| High Tableland | North-west | 46 m | Small tarn, 44 m |
| Cinder Flats | North-east | 20 m, with a 13 m sink | None |

[Release Basin.lterrain](<Release Basin.lterrain>) holds the regions, passes and lake beds as labelled polygon nodes. Build at **513 × 513** samples. Heights already fit the game's 0–80 m range, so the [import profile](<Release Basin import.json>) has no vertical offset. Export a **Scrapworks layout** from Terrain Lab and pass it with `--layout` when importing.
