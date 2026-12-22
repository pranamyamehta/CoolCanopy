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
