# CoolCanopy feature audit

Baseline before fixes, work commit 4416a44. Inspected published map-data commit 5826c85 and its two release manifests. Status refers to the baseline.

| Item | Status | Evidence and gap |
| --- | --- | --- |
| 1. Heat and low vegetation | Partial | pipeline/landsat.py masks and scales Landsat observations. backend/maps.py hottest_wards selects the hottest tenth including ties. CityMap.tsx maps wards and NDVI. No explicit low-vegetation group or ecological sufficiency standard. |
| 2. Ward land cover | Missing | pipeline/build.py generates temperature and NDVI. Neither released areas.json contains measured built-up, vegetation and water shares. NDVI cannot supply these classes. |
| 3. Planting priority | Partial | pipeline/build.py rankings and site_rankings weight heat and low vegetation equally. WardCards.tsx explains the rule and permission check. Both published sites.json files report no verified planting site polygons. Exact site results must stay unavailable. |
| 4. Participants | Missing | backend/drives.py Registration and DriveForms.tsx have no participant categories. Existing reports provide no basis for inferring who attended. |
| 5. Site cooling | Partial | backend/raster.py compare_seasons compares the same seasons and a surrounding area. change_c uses after minus before. Temperature.tsx needs explicit positive cooling and the relative difference. |
| 6. Follow-up | Partial | backend/drives.py survival records dated checks and distinguishes partial counts. DrivesPage.tsx shows history. No recurring due dates or outstanding checks. |
| 7. Dashboard and downloads | Built | Explore.tsx, Insights.tsx and SinceUpdate.tsx provide interactive map, trends and release changes. Downloads.tsx and backend/maps.py export filtered CSV, GeoJSON and previous-release CSV. Extend exports with verified land cover. |

## Follow-up after implementation

1. Added a selectable list, ward flag and export field for the lowest NDVI tenth, including ties. This relative rule flags 37 of the 369 wards in the inspected current release. No ecological adequacy threshold was supplied.
2. Added a verified [WorldCover baseline workflow](LANDSAT.md#ward-land-cover), validation, details and exports. The 10 m grid intersects every ward. Existing releases lack the baseline. Actual percentages require the first successful non-audit run after merge.
3. Added a separate site list with the ranking explanation when a configured city supplies verified sites. No specific Bengaluru plots can be recommended from the current source files.
4. Added four optional participant categories, planting-time confirmation and public display for approved drives. Older records stay unspecified.
5. Added positive-for-cooling ΔT and the site minus surroundings comparison while retaining existing API fields. Insufficient evidence still yields “Too early to measure”.
6. Added status and survival due dates, an owner’s due count and recurring calendar downloads. The 90-day interval is a scheduling default. Only actual owner surveys contribute survival results.
7. Preserved the dashboard and downloads. Added vegetation screening, land-cover fractions and provenance to ward exports. Historical land cover is independent of the year slider.
