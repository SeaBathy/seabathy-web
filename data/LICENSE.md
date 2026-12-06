# Data files in this folder

These files are made by SeaBathy from open data. They are not covered by the app's GPL-3.0
licence; each keeps its source's licence. SeaBathy simplified them (positions rounded, lines and
areas simplified, types mapped to chart symbols). None of the data owners endorse SeaBathy.
Not for navigation.

| File | Source | Licence |
|---|---|---|
| `ramps.geojson` | Boat ramps: © OpenStreetMap contributors | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/) ([copyright](https://www.openstreetmap.org/copyright)) |
| `navmarks.geojson` | Buoys, beacons and lights: Transport for NSW; WA Department of Transport; Victorian Government (Vicmap Hydro); State of Queensland; AMSA. Some mooring buoys: © OpenStreetMap contributors | Government data: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), WA data [CC BY 3.0 AU](https://creativecommons.org/licenses/by/3.0/au/). OpenStreetMap features (`"src":"OpenStreetMap"`): [ODbL 1.0](https://opendatacommons.org/licenses/odbl/) |
| `navlines.geojson` | Anchorages, mooring areas and marinas: © OpenStreetMap contributors | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/) |
| `zones.geojson` | Marine park zones: DCCEEW (Australian Marine Parks, CAPAD 2024), GBRMPA, Queensland Government, NSW DPI Fisheries, SA Department for Environment and Water, WA DPIRD; Tasmanian marine reserves: the LIST, © State of Tasmania ([CC BY 3.0 AU](https://creativecommons.org/licenses/by/3.0/au/)) | Creative Commons Attribution (CC BY), as each authority publishes it ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [CC BY 3.0 AU](https://creativecommons.org/licenses/by/3.0/au/)) |
| `places.geojson` | Reef and island names: Composite Gazetteer of Australia (Geoscience Australia and the states and territories); Great Barrier Reef Features (GBRMPA) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `ausseabed.json` | List of AusSeabed sources: Geoscience Australia and the AusSeabed survey owners | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

The zones, names and ramps are built by `tools/zones` in the Android app's repository, and the
buoys, beacons and lines by `tools/navmarks` there.

The OpenStreetMap-derived parts are a Produced Work / Derivative Database under the ODbL: the
database they come from is available from OpenStreetMap under the same licence.
