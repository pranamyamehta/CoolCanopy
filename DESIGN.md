# CoolCanopy design system

Use the shared theme in [style.css](frontend/src/style.css) and the [Button component](frontend/src/components/ui/button.tsx). The Home page pairs a Leaflet map with a searchable, keyboard-accessible list. The two views share selection, period and layer.

## Visual language

- Use Manrope for headings, labels and measurements. Use bold headings, regular sentence case and tabular figures for comparisons.
- Use `--surface` for panels, `--canvas` for the map background, `--ink` and `--sub` for text, and `--line` for dividers. Use `--accent` for primary actions and `--warm` for heat readings. The night theme overrides these values.
- Pair Lucide icons with short labels. Give icon-only buttons accessible names. Use visible focus outlines and keep the search and list usable when boundaries cannot load.
- Keep movement short. Respect reduced motion for entrances, transitions and map zoom. At 800 px and below the information panel collapses under the map.
- The skyline is decorative. Only the verified ward polygons and their interior label points describe geography.

## Map and measurement rules

Use the shared [measurement helpers](frontend/src/wardMetrics.ts). The legend spans the current period’s ward means. Heat runs from green through yellow to orange-red. Vegetation reverses the scale, with the greenest wards at the green end. The legend and ward fills use the same colour stops. Dark outlines mark the hottest 10% including ties on the heat map. Read the numeric labels when comparing periods because the endpoints change. Dashed outlines and text identify partial coverage. A ward fill represents the whole ward average and cannot identify a particular street or planting site.

Show current observation dates separately from publication time. Seasonal views use the published composite window. NDVI is a vegetation index. Avoid interpreting it as a percentage or inferring why a particular ward is hot from a single observation.

Use the published priority order. Explain the equal weighting of heat and low greenness. Require a ground check and permission before planting. Home previews the hottest ward and can expand to the full list. Use the API’s ordered ward IDs for the hottest 10% in each period. Round the count up and include all wards tied at the cutoff using unrounded measurements.

## Opening map

The opening uses [Natural Earth 1:110m physical land, v5.1.2](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_110m_land.geojson), downloaded 22 December 2026 under the [public domain terms](https://www.naturalearthdata.com/about/terms-of-use/). The unmodified file in frontend/public/land-110m.geojson supplies coastline context only. The country label and framing in config/intro.json are presentation settings. The destination and reveal use the verified ward geometry and measured temperatures. A city without intro settings opens directly on its map.
