# Terrain Lab findings

**Carry forward the native mask-weighted scatter as the starting point.** It produced two readable groves and a distinct meadow at both seeds. TopoTopo 0.5.3 also produced that composition, with slightly denser groves and a few more trees across the site. Keeping the adapter available makes sense for a later experiment that needs its broader terrain or geometry graph. [TopoTopo heightfield and scatter nodes](https://topotopo.dev/nodes/)

## Mountain valley

The 192 × 192 m fixture has one central lake, ridges to the west, north and east, and a low southern opening. The highest summit is 89.8 m and the lake surface is 5.8 m in the same coordinate system. Broad lower benches step up from the shore, with sloping risers between them and forest on all four shores. The 16–32 m band now supports 66–74 trees per hectare, up from 17–24 before the terrace pass. Sparse trees reach higher shelves, with bare summits above.

| Elevation | Seed 42 trees/ha | Seed 137 trees/ha |
| --- | ---: | ---: |
| Valley floor, below 16 m | 230.4 | 234.0 |
| Lower slopes, 16–32 m | 66.3 | 74.3 |
| High ground, 32 m and above | 4.8 | 9.7 |

The east face has level crest shelves, a lower dry notch and a bevel that eases the foot into the lakeside slope. Recessed vertical joints break up the steep wall. At the notch’s central section the steep portion rises 24.25 m at about 87.4°. The 792 replacement triangles share their perimeter vertices with the surrounding heightfield. Both use the same slope and elevation based colour field and share normals through the joins. The interior planes use partly faceted lighting to give the rock definition. The combined audit found no internal open edges, degenerate triangles, inconsistent winding or self-intersections. Both native scatter bakes reproduced byte for byte and reported zero placement exclusion violations. [Valley bake metrics](../public/bakes/metrics-valley.json)

![Mountains and forest around the central lake](evidence/14-valley-overview.png)

[East cliff and dry crest](evidence/15-valley-cliff.png) · [Lakeshore at gameplay scale](evidence/16-valley-lakeshore.png)

## Integrated cliff and recovery

A 56 m escarpment now cuts into the plateau above the eastern grove. The bake reshapes the heightfield around it, removes 112 base quads and stitches 224 cliff triangles into the resulting opening. Both ends taper back to the surrounding terrain. The undercut extends over the lower ground, and the upper shoulder continues into the plateau. All three scatter methods use the modified terrain and conservatively exclude plants around the full cliff footprint, with clearance based on plant size.

The combined surface has 8,192 triangles. The mesh audit found zero self-intersections, degenerate triangles, inconsistent winding or non-manifold edges. Its 256 boundary edges match the map perimeter, and all four cliff edges at the 64 m chunk seam have a triangle on each side. A vertical probe at **X = 87 m, Z = 64 m** found the ground, the underside and the upper surface, with **3.04 m** from ground to underside at that point. The protected route retained its original heights and stayed outside the cliff footprint.

All three scatter methods reproduced at both seeds with zero placement exclusion violations. The native authored-mask runs had 99–102 trees, compared with 109–113 on the original rolling terrain. The placement buffer leaves the face clear while retaining the grove below and scattered growth on higher ground. This checks the geometry, placement and recovery preview in the lab. In-game traversal remains unverified. [Combined metrics and hashes](../public/bakes/metrics-cliff.json)

![Cliff integrated into the recovered landscape at gameplay scale](evidence/10-integrated-detail.png)

[Restored overview](evidence/09-integrated-restored.png) · [Same camera on the original heightfield](evidence/13-rolling-detail.png) · [Cliff joins and seam overlay](evidence/11-integrated-joins.png) · [Patchy recovery](evidence/12-integrated-patchy.png)

## Restored landscape

| Method | Grove trees/ha | Meadow trees/ha | Median nearest tree | Trees across the site | Placement JSON |
| --- | ---: | ---: | ---: | ---: | ---: |
| Slope only | 194–213 | 194–206 | 4.55–4.62 m | 235–260 | 383–388 kB |
| Native authored masks | 395–407 | 0–23 | 4.08–4.10 m | 109–113 | 279–287 kB |
| TopoTopo, same masks | 420–432 | 11.4 | 4.03–4.20 m | 136–140 | 297–298 kB |

Ranges cover seeds 42 and 137. Grove and meadow rates use each region’s suitable area. Both bakes reproduced byte for byte and all six comparisons had zero water, slope or route exclusion violations. Minimum tree separation was 2.90–2.96 m. The local sample took about 6–17 ms per native cook, 13–21 ms per subsequent TopoTopo cook and 328 ms for its first cook, including module load. These are measurements for one fixture and machine. [Raw scatter metrics and hashes](../public/bakes/metrics.json)

The slope-only pass puts trees throughout the meadow. The two masked passes leave room for the route and show stronger forest edges at gameplay scale. The close view uses the 48 m maximum camera radius from Scrapworks’ Basin and a 0.8 radian field of view. The patchy view makes the grove on the recovering side appear first, with plants growing in the same locations as the full recovery view. The baseline also has more trees overall. This comparison measures each recipe as authored. [Basin camera limits](<L:/Angular/scrapworks/src/game/views/camera-controller.ts>)

![Three methods at full recovery](evidence/01-restored.png)

[Barren](evidence/02-barren.png) · [50% recovery](evidence/03-recovering.png) · [Patchy recovery at 50%](evidence/04-patchy.png) · [Suitability overlay](evidence/05-suitability.png) · [Gameplay scale](evidence/06-gameplay.png)

## Structural geology

| Geometry | Triangles | Open edges | Result |
| --- | ---: | ---: | --- |
| Native swept escarpment | 800 | 80 | Open outer perimeter. All 20 seam edges shared by exactly two triangles. |
| SeedRock granite cliff export | 2,304 | 144 per seed | The boundary is the perimeter of the exported cliff sheet. |
| SeedRock granite boulder export | 500 | 32 per seed | Both eroded boulders have open edges. |
| SeedRock boulder with all erosion passes disabled | 500 | 0 per seed | Both control boulders close under the same check. |

The audit found zero invalid vertices, invalid indices, degenerate triangles, non-manifold edges, inconsistent winding or triangle intersections in these samples. It identifies coincident positions at 10 µm quantisation and measures geometric topology after the exported GLB is read back. The boulder control reproduces an erosion-related continuity problem for these two seeds. It leaves the responsible erosion pass and behaviour of other species open. Use the SeedRock cliff sheet as a shape reference; use the native swept profile for precise ground joins and authored undercuts. [SeedRock source at the tested revision](https://github.com/reed-soul/SeedRock/tree/ba753d551db27356f650e82af07ba095e4bbd605), [Raw export metrics](../public/bakes/seedrock/metrics.json)

The native cliff replaces 40 base quads. At the seam, its cross-section gives **2.65 m minimum headroom across a 2 m strip**. That measurement is geometric. Character-controller traversal and Scrapworks import remain future checks. [Cliff and cross-section](evidence/07-cliff.png), [Wireframe](evidence/08-wireframe.png)

## External authoring candidate

LibreTerrain documents export of metre-scale EXR heightfields, masks and CSV or JSON plant points, with a build manifest. This makes it a candidate for authoring terrain or suitability masks outside the lab and then testing the exported data against the same fixture. This pass reviewed the documented interface. [LibreTerrain export formats](https://libreterrain.org/docs/guide/export), [LibreTerrain vegetation outputs](https://www.libreterrain.org/docs/guide/vegetation)
