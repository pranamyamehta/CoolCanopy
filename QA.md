# CoolCanopy browser and release checks

Tested locally in headless Chromium with Playwright at 390 × 844 (touch emulation) and 1366 × 844. Also tested comparison at 320 × 700. The browser scripts were temporary. Regression tests in the repository cover frontend and API behaviour.

Used map-data commit `4aae5886d47dc461d11b58d0528f1db12c8252fd`, updated 21 December 2026 UTC. The release had 369 wards, 37 hotspots and two wards with partial data. Test accounts, drive records and damaged imports stayed in isolated local storage.

## Passed on phone and desktop

| Journey | Checks |
| --- | --- |
| Explore | Skip opening, zoom and fit, collapse panel, switch theme, search by number and name, empty results, keyboard selection and dismissal, map selection and ward details |
| Layers | Heat and green cover, hottest colour and outlines, numeric labels, legend and dates, older pixels, point observations, seasonal playback and pause, return to Latest |
| Compare | Select three wards, remove one, reload, switch season, expand yearly data, parse CSV and GeoJSON and match selected IDs and period |
| Where to plant | Ward ranking list, land check guidance, start a drive from a ward, sign-in gate |
| Account | Missing configuration, configuration error and retry, rejected credential, sign in and sign out with a local Google SDK and verifier substitute |
| Drives | Three-step registration, owner updates through planting, partial and full survival checks, public filters and reload, approved marker and report |
| Permissions | Pending records hidden from public lists and detail, non-admin approval denied, admin approval, other user and admin edits denied, duplicate and stale writes rejected, invalid dates and counts rejected, private geometry excluded |
| Insights | Seasonal trend and ward changes, early result message and calculated site versus surroundings using a real ward polygon as a test mask. This only checked the calculation and display. |
| Data quality | Counts, filters, sources, seasonal and vegetation data, filtered CSV |
| Loading and recovery | Delayed season retained previous readings, failed and empty layers, failed boundaries with list search, failed downloads, unavailable priorities, Insights and drives, retries |
| Accessibility | Keyboard search, visible numeric and outline cues under simulated protanopia and deuteranopia. Axe reported no violations on Explore, ward details, priorities, Data quality, Insights, drives, registration and admin in the states scanned. |

## Failed update

Reduced one ward's coverage to 10% in a disposable copy. The local importer rejected it. The previous release pointer remained byte-for-byte identical, including the timestamp. Explore, Data quality and Insights warned about stale data at both widths. A successful refresh from the intact copy cleared the failure flag. Thresholds stayed at 80% recent, 85% total and 75% seasonal.

## Automated checks

- `npm run lint` and `npm run build` passed.
- `npm test` passed 21 frontend and 24 backend tests.
- `uv run --locked --group pipeline python -m pytest backend pipeline -q` passed 39 tests including the same 24 backend tests. Repeated with a local PostgreSQL database for tests supporting TEST_DATABASE_URL. Both runs used TEST_MAP_REPOSITORY pointing to a local clone of map-data.

## Remaining checks

- Real Google consent, credentials and deployed origins. The browser used the real application endpoints with local identity verification substitutes.
- A live Earth Engine refresh, GitHub scheduling and publication, failure notification delivery and production recovery. Only local failure handling and offline pipeline checks ran.
- Real approved drive outcomes, neighbourhood aliases, exact planting sites and a second city. The release lacked the necessary records. Alias matching used a unit test fixture. Boundary accuracy and usage rights were not independently re-audited.
- Physical phones, Safari and Firefox, assistive technology, user testing of both palettes, sustained frame rate and load testing.
- Production monitoring, backup restoration and an independent security review.
