# CoolCanopy

Help residents explore heat and green cover across Bengaluru’s entire municipal area, choose where to investigate planting and follow community drives. Use the latest verified official municipal and ward boundaries. Support wider regions and other cities through configuration alone. Boundary releases and datasets still need verification.

## Pages and journeys

| Page | What people can do |
| --- | --- |
| Insights | Compare seasonal trends and drive results. Separately, show changes since the last successful check, both check and newest image dates, hotspot movements and the previous CSV. Suppress deltas for identical imagery. |
| Explore (home) | Search by neighbourhood, ward name or verified alias, choose from a list or tap the Leaflet map. Switch between heat and green cover for a selected period. See the legend, units, coverage, source and observation dates. Select an area for details, drives and a Compare action. |
| Compare | Choose areas within one city. Align dates and metrics, view Recharts charts or a table, and download the selection. Explain gaps where observations cannot be compared. |
| Where to plant | Browse ranked areas on a list or map. Show the measurements behind each rank, exclusions and a short explanation. Open an area to start a drive. Show only approved community planting suggestions as pins in the selected ward. Keep directions available and require permission before registering. |
| Drives | Filter by area, date and status. Open a drive to see reported progress, survival checks and temperature comparisons. Separate planned trees from confirmed planting counts reported by organizers. |
| Register or update | Choose the area, enter a title, planned date and target count, review public fields and submit. After signing in with Google, owners can change status, record actual planting date and count, and add dated survival checks. |
| Downloads and sources | Choose dataset, area, period and permitted format. Show provenance, licence, refresh date, coverage and calculation notes alongside the download. |

Use an original, modern, map-first layout with light and dark modes. Use green through yellow to orange-red for heat, reverse the scale for vegetation and show numeric labels in both themes. Outline the hottest 10% of wards including ties on the heat map. Show observation dates and the last update near the legend. Keep text minimal. On phones, use a collapsible area panel and a list that works without the map. Keep filters in shareable URLs without private details. Provide clear loading, empty, unavailable and retry states. Use short labels and show details on demand.

## Data and architecture

React and TypeScript with Vite, Tailwind CSS and shadcn/ui serve the interface. Python FastAPI owns validation, access control, metrics and exports. PostgreSQL with PostGIS is proposed for durable records and spatial queries.

- **City and region configuration** defines a stable ID, display name, timezone, boundary and area dataset references, field mappings, layer sources, attribution, local season definitions and coverage thresholds. Derive map extent from the boundary. A new city supplies configuration pointing to compatible data through the same import process. No application changes.
- **Geography** uses verified, openly licensed, versioned municipal and ward polygons with stable source IDs, names and verified aliases. Check coordinate systems, invalid geometry, overlaps and gaps against the full approved city extent. Track boundary changes and retain historical versions. Never silently drop uncovered areas. Check official release and effective dates against the issuing authority. Index verified neighbourhood names and aliases separately. Where only a place point is available, show matching wards and label ward statistics explicitly. Never infer a neighbourhood polygon.
- **Observations** store metric, value, unit, area and geometry version, observation window, source release, resolution, valid coverage, quality flags and calculation version. Use Landsat 8 and 9 surface temperature and reflectance for the current map. Validate a green cover method before publishing estimates. Verify availability, rights and accuracy before use. Use only satellite land surface temperature. Label it “ground surface temperature” (°C) across maps, charts, before/after views and downloads. Exclude air temperature. Vegetation indices alone do not measure tree canopy percentage.
- **Imports** accept only verified, openly licensed datasets. Record publisher, source URL, observation or effective date, release date, retrieval date, licence and attribution for every source. Include this information in downloads. Mask unusable pixels, compute area summaries over valid coverage and publish a version only after checks pass. Keep the previous valid release on failure and flag stale data. Store missing values as null with a reason. Preserve attribution for basemaps and layers.
- **Drives** store city, area, private owner ID, public title, planned and actual dates and counts, status and revision history. Proposed states are planned, in progress, planted and cancelled. Record optional participant groups without personal details. Approved drives have a status check on the planned date. Schedule full survival checks every 90 days after actual planting. Keep dated survival reports linked to the original planting cohort. Label community reports clearly. Default public location to area only.

## Access and approval

- Everyone can browse and download public data without signing in.
- Require Google sign-in to register or update drives. FastAPI verifies identity and binds ownership to the stable Google account ID. Only owners can edit their drives or submit survival checks.
- My drives shows the owner their submissions and approval status. New drives start pending, independently of planting status. Only the owner and admins can see pending records through private views. Exclude them from public URLs, maps, lists, counts, caches and exports until approved.
- The admin review queue lets admins approve the reviewed revision and records who approved it and when. Check verified Google emails against the server-only ADMIN_EMAILS environment variable on every admin request. An empty list grants no admin access. Approval privileges never grant editing rights over another owner’s drive.

## Calculation rules

- **Heat and cover** show absolute values with units and a dated legend. Use the same scale for comparisons. Define hot areas only after selecting a documented threshold or city-relative method.
- **Planting priorities** initially rank areas by higher heat and lower green cover within one city and period. Proposed method averages heat percentile and inverse cover percentile with equal weight, sharing ranks for ties. Require comparable valid observations for both inputs. Explain each rank with its heat and green cover values and their contributions. Add population and planting space only when reliable, comparable data covers the areas being ranked. Document any changed weights and never penalize missing factors. Publish the method and coverage criteria before enabling ranks. Show “Check the land on the ground and get permission before planting.” beside rankings.
- **Survival** for a full count equals living original trees divided by actual original trees planted, expressed as a percentage. Require a positive denominator, a check date on or after planting and a living count within bounds. Keep replacements separate. Show partial checks as counts with the number inspected. Never assume unchecked trees died.
- **Before and after** compare the same footprint, metric, source, method and matching calendar windows in the same locally defined season, one wholly before and one wholly after actual planting. Select historical observations independently for each window. Never borrow pixels from outside either window or use the mixed-season current map. For drive reports show both dates, values and ΔT = before − after, with positive values indicating cooling. Compare site ΔT with the 150–500 m surrounding ring. Ward trends keep their signed chronological changes. Suppress differences for inadequate coverage or incompatible observations. Label area-wide changes and avoid causal claims.

## Proposed FastAPI contract

Use GET /api/v1/cities for discovery. Scope the following routes under /api/v1/cities/{cityId}. Validate that every requested record belongs to that city.

| Method and path | Purpose |
| --- | --- |
| GET /areas and /areas/{areaId} | Search or list areas and fetch details, geometry references and dated summaries. |
| GET /layers and /layers/{layerId}/tiles/{z}/{x}/{y} | Return periods, legends, units, attribution, observation date range, age layers, coverage, last successful update and stale status. Load visible map tiles by release and period. |
| GET /compare | Return aligned measurements for selected area IDs, metrics and period. |
| GET /priorities | Return ranks, inputs, method version and reasons for exclusions. |
| GET /drives and /drives/{driveId} | List approved drives or fetch one approved drive with its reporting history. |
| POST /drives and PATCH /drives/{driveId} | Create a pending drive or update owner-editable fields with revision checks. |
| GET /drives/{driveId}/checks.ics | Download a recurring survival calendar for an approved planted drive. |
| POST /drives/{driveId}/survival | Append a validated observation and return the calculated result when eligible. |
| GET /drives/{driveId}/temperature | Return same-season windows and change or a reason comparison is unavailable. |
| GET /me/drives and /me/drives/{driveId} | Return only the signed-in owner’s records, including pending drives. |
| GET /admin/drives and POST /admin/drives/{driveId}/approve | Restrict review and approval to listed admins. |
| GET /insights | Return seasonal trends and the latest two-release comparison in `update`. Return null for the first release. |
| GET /sources and /exports | List dataset metadata and stream filtered CSV or licensed GeoJSON with release and source references. Use `previous=true&release=<previous-id>` for the previous ward CSV. |

Paginate lists, limit query sizes, rate-limit writes and exports, and return actionable validation errors. Require Google sign-in for writes, authorize changes by owner and prevent duplicate submissions. Apply the same privacy and licensing rules to maps, lists and downloads.

## Delivery and release checks

1. Verify municipal extent, open licences, metrics and quality thresholds. Audit coverage across the entire city. Verify another real compatible city can load from configuration before claiming multi-city support.
2. Build exploration, comparisons, priorities and downloads. Cross-check measurements and ranks against source records. Verify exported rows match filters and gaps remain visible.
3. Add drive registration, updates and history. Test anonymous downloads, pending-drive privacy, admin approval, owner-only edits, concurrent edits, invalid dates and counts, partial surveys and missing temperature windows.
4. Check colour-blind readability in both themes, keyboard and phone workflows, slow connections, accessible tables, map performance and failed imports. Verify database recovery, monitoring and privacy before launch.

## Automatic map updates

1. **Run daily or on demand.** Use one GitHub Actions workflow with a daily schedule and a manual **Run workflow** button (`workflow_dispatch`). Query Google Earth Engine with a dedicated, least-privilege service account. Store credentials in GitHub Secrets and keep them out of logs, artifacts and browser responses.
2. **Select pixels.** Fix a cutoff time for the run. For each layer and pixel, select the newest valid cloud-free Landsat 8 or 9 observation in the rolling 90 days ending at that cutoff. Mask clouds, cloud shadows, fill and invalid measurements using source quality flags. Fill only remaining gaps with the newest valid older pixel within 12 calendar months of the same cutoff. Leave anything else missing.
3. **Show freshness.** Retain each pixel’s acquisition date, sensor, source scene and fallback flag. Mark older pixels with a pattern and legend. Show observation date and age on tap or click, area date ranges and the last successful update on the map. Include freshness and coverage in downloads. Keep the last attempted run separate from the publication timestamp.
4. **Check coverage before publishing.** Stage a complete version. Measure valid area within 90 days and total valid area after gap filling against the full mapped extent for each layer, city and ward. Report older and missing shares separately. Set minimums for both coverage measures from verified historical runs before enabling publication. A full layer of older pixels must never hide poor recent coverage.
5. **Publish or alert.** Switch tiles, summaries, rankings and exports together only after all checks pass. Retain the current and immediately preceding successful release together on map-data. Remove the older snapshot on successful rotation. On failure or poor coverage, fail the run, keep the last good version and its timestamp, flag it as stale and notify the site owner with the affected city, reason, coverage if available and a link to the run. If no good release exists, show data unavailable. Configure and test the owner’s notification channel before launch.

### Refresh acceptance checks

Verify both triggers, the 90-day and 12-month boundaries, newest clear pixel selection, missing pixels, age labels and independent publication dates. Test failed queries and insufficient coverage for release retention and alert delivery. Confirm that cross-season comparisons return an explanation without a temperature difference.

## Ward field tools

See [the field guide](FIELD_GUIDE.md) for user flows and [the pipeline](LANDSAT.md) for imagery. New routes under each city include release-scoped backdrop frames, a ward field guide, suggestions and reviews, private evidence galleries, volunteer counts, membership and attendance. Public map suggestions never imply planting permission. Drive locations, evidence and individual volunteer names stay out of public responses. One admin can approve a location after confirming inspection, safety and permission, including their own submission. Photo review still requires another administrator when the uploader is an admin.
