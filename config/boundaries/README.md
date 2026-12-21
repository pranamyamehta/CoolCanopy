# Greater Bengaluru Authority boundaries

The December 2025 final ward map is the latest openly catalogued version verified for this import. [OpenCity / Oorvani Foundation](https://data.opencity.in/dataset/gba-wards-delimitation-2025) distributes the [December KML](https://data.opencity.in/dataset/863209cb-4ced-4f51-b5c5-156939c50922/resource/9013d656-8051-4e2d-9648-46efd0d86d3d/download/gba-369-wards-december-2025.kml). The [Bharatlas catalogue](https://github.com/urbanmorph/geodata/blob/c5c6e2cb8bb6ac1121a1cf6e51326ddda6dd0ca7/catalog.json) describes the November 2025 notification and lists the OpenCity layer **wards_bengaluru_gba** as [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/), fetched May 26, 2026. This licence attribution refers to that catalogue entry. Direct access to the government and OpenCity sites was unavailable during import.

The [Bharatlas GeoJSON](https://data.bharatlas.com/admin/wards-bengaluru-gba/wards_bengaluru_gba.a181f1d8.geojson) was retrieved December 21, 2026 through a [pinned GitHub mirror](https://raw.githubusercontent.com/rajesh25ci-commits/Civicpulse/1e21b4fd1b0ce2d92f0f14a904be75f3785308db/backend/data/gba_wards.geojson). Its 4,623,478 bytes and MD5 prefix a181f1d8 match the catalogue. A second copy in nrrahulurs-cmyk/civicpulse-bengaluru matched byte for byte. The import script checks the complete SHA-256.

- **gba-wards.geojson** contains 369 wards across West (112), North (72), South (72), Central (63) and East (50). IDs combine the corporation and ward numbers. The import retains the original feature ID and drops unrelated attributes.
- Eight source polygons have self-intersections. GEOS make_valid uses the existing linework, splitting segments where they intersect. Every polygonal piece is kept. Zero-area retraced lines are excluded. No smoothing, snapping, buffering, coordinate rounding or simplification is used.
- **gba-municipality.geojson** is the geometric union of the ward polygons, retaining holes and disconnected pieces. It represents the combined coverage of the five corporations. It is a derived extent, not an independently surveyed boundary. The projected comparison checks internal consistency only. Extremely small pieces can collapse during projection. The pipeline checks source validity first and limits any projected topology correction by area.
- These same boundaries are applied to earlier imagery for consistent comparisons. They do not establish historical ward jurisdictions.

To reproduce, download the pinned mirror to a local file and run from the repository root:

```sh
uv run --locked --group pipeline python config/boundaries/import_gba.py /path/to/gba_wards.geojson
uv run --locked --group pipeline python -m pytest pipeline
```

Compare both output checksums to config/bengaluru.pipeline.json. Review the source, licence and count again before replacing a boundary release.
