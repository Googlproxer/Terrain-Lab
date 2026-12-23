# Terrain Authoring

Use the [hosted authoring tool](https://googlproxer.github.io/Terrain-Lab/), which updates after each change to `main` passes its checks. It runs entirely in your browser and uploads nothing.

Each address keeps its own draft in the browser. To move work between the hosted and local tools, use **Save project** in one and **Open project** in the other.

To run it locally, use the Terrain Lab checkout with Node 24 or newer.

```powershell
npm ci
npm run author
```

Open [the local authoring tool](http://127.0.0.1:4321/). It opens with Fernwater and its current spawn, scrap and coal markers on a fresh browser. **Save project** downloads the editable source heights, painted heights, tree areas and markers. Use **Open project** to pick up where you left off. `npm run build:author` builds the standalone app to `authoring/dist`.

## Paint a LibreTerrain landscape

1. In LibreTerrain, mark the heightfield feeding your final **Sea** or **Lakes** node for **PNG 16** export. Build an untiled export with 2 m between height samples. For a 256 m world that is **129 × 129 samples**, including both edges. Keep `build.json` with the PNG.
2. Choose **Open LibreTerrain build**, select the export folder, and pick the pre-water height output if the build contains more than one. Set the **Scrapworks map ID** to the ID in your scene marker profile, or choose a new ID for a map without a template.
3. Paint with **Raise**, **Lower**, **Flatten** or **Smooth**. **Sample elevation** sets the flatten target from the map. Use **Original elevation** to compare with the starting heightfield, and **Undo** or **Redo** to revisit edits.
4. Download **Elevation changes**. Put the EXR beside the LibreTerrain project, load it with a **File** node set to **Metres**, and connect its output to **B** of a **Combine** node in **Add** mode at ratio **1**. Connect the original pre-water heightfield to **A** and the combined result to the water node. Use the existing File node to load the updated patch on later edits. If you reopen the File node with the same filename after an update, reload the project to refresh the input. The EXR contains signed changes in metres on the original 2 m grid.
5. Rebuild the final heightfield for Scrapworks. If the import uses water masks from the profile, export those masks from the same final bake.

## Set water levels

Choose **Add water body** and click the floor of a basin. Select the water pin and set **Water level (m)** in LibreTerrain's elevation units. The lake fills the connected low ground around its pin. Add another pin and set a different level for a separate basin, such as a hilltop lake. Drag a water pin to move it. The lake shape and any warnings update when you release the pin.

The bundled Fernwater preview starts with Fernwater Lake. Editing a pin or level, adding a lake, or removing one makes the **Scrapworks layout** carry the map's complete water body list. Include every body you want in the imported map. Scrapworks fills each basin on the final LibreTerrain heightfield and applies the profile's elevation offset. Layouts with gameplay marker edits alone keep using the profile's water masks.

## Paint forests, meadows and paths

Pick a brush under **Trees**, set **Tree brush radius** and drag across the map. The brushes paint over pins, so you can clear the ground around the spawn or a deposit.

| Brush | On restored land in Scrapworks |
| --- | --- |
| **Forest** | Dense trees, about 12 times the usual valley density |
| **Meadow** | No trees |
| **Path** | A few scattered trees, about half the usual valley density |
| **Erase** | Back to the game's own scattering |

Unpainted ground keeps the game's scattering: open woodland in valleys, fewer trees along shores, and none on rocky highlands. In Scrapworks, highland starts at about 14.6 m of elevation and lower on slopes. **Forest** and **Path** grow trees on highlands too. Painting **Path** across bare highland therefore adds a few trees, so use **Meadow** there to keep a route clear.

Trees never grow in water or on ground steeper than about 20°, and the map fades **Forest** and **Path** paint there. Turn off **Tree areas** under **View** to see the terrain alone.

Tree areas are saved in the project and exported with the **Scrapworks layout**. Importing the layout replaces the painted areas in the scene. Repainting trees does not invalidate existing saves.

## Place spawn and resources

Choose **Place spawn** or a deposit resource and click the map. The deposit tools match the Scrapworks resources: **Scrap**, **Coal**, **Iron ore**, **Copper ore**, **Silica**, **Lithium salt** and **Tourmaline**. In Scrapworks, silica and lithium salt deposits stay shut until the land around them is restored, so place them where the player can bring restoration (and water) to them. Click a marker on the map or in the list to select it. Drag a map marker to move it, or select it and use **Move**. Placement checks run when you release the marker. Select a deposit to edit its **Quantity**. Deposits snap to 2 m tile centres and reserve a 4 × 4 m footprint. The preview flags overlaps, steep ground, and locations in a water body. Scrapworks does the final checks against the baked water and ground.

Download **Scrapworks layout**, then run this from Scrapworks with your own paths:

```powershell
node tools/world/import-terrain.ts --profile "<map import profile.json>" --scene assets/game.scene --layout "<downloaded layout.json>" --dry-run
```

After checking the output, rerun without `--dry-run` to apply the terrain, spawn and deposits. With an existing world ID, the layout updates the spawn and deposits together. The optional `sceneMarkers` directory supplies settings and other gameplay markers when switching maps. For a new map without a marker template, the importer centres the landscape and uses the map ID from the layout. Start a new game to preview the updated world.
