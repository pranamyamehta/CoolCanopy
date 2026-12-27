# CoolCanopy

A map-first web app for exploring urban heat, green cover and community planting drives.

FastAPI loads the published satellite data automatically. The website shows ward measurements, observation dates and coverage. The API also supports drive registration, review and seasonal comparisons. See [PLAN.md](PLAN.md) for the full scope.

## Find places to check

See [satellite and community setup](FIELD_GUIDE.md) for the free-service limits, location reviews, private photos, volunteers and impact reports.

Choose **Latest**, select a ward and open **Potential planting sites**. Select a numbered spot for its coordinates, satellite readings and directions. Pins are places to inspect. Check access, safety, ecology and permission locally. When registering from a pin, confirm your visit and permission. Only the owner and administrators see which pin is attached to a drive.

The first successful full **Refresh Landsat** run with this version adds the screening layer. Older releases and wards without qualifying spots show a message. Current `/areas` rows expose `candidates` when screened, with dates and sources under `/layers` → `screening`. See [the screening rules](LANDSAT.md#field-checks-inside-a-ward).

## First run on Windows, macOS or Linux

1. Install [Git](https://git-scm.com/downloads), [Node.js 24 LTS](https://nodejs.org/) with npm and [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python. Reopen your terminal. On Windows use Command Prompt if PowerShell blocks npm scripts.
2. Download or clone this repository. Open a terminal in the CoolCanopy folder containing package.json. In VS Code use **Terminal → New Terminal**.
3. Check that all three tools are available.

   ```sh
   git --version
   node --version
   uv --version
   ```

4. Install the locked dependencies. uv creates a private Python environment in .venv and can download a compatible Python version (3.11 or newer) if needed.

   ```sh
   npm ci
   uv sync --locked
   ```

5. Start both servers with one command. Use this same command whenever you return.

   ```sh
   npm run dev
   ```

6. Wait for both servers to start. Open [CoolCanopy](http://127.0.0.1:5173) in your browser. The first launch downloads the published release. Check that ward coverage appears. Try **Green cover** or the theme button. Press **Ctrl+C** in the terminal to stop both servers.

## Configuration

No account, database or credentials are required. To override defaults, copy .env.example to .env in the repository root using your file manager. Restart both servers after changing configuration. Keep secrets out of Git and frontend variables.

- CITY_CONFIG selects a JSON array of cities. See [config/cities.json](config/cities.json) for the format. Each city needs a unique lowercase ID, a display name and a timezone. The first city is the default.
- GOOGLE_CLIENT_ID and ADMIN_EMAILS enable [Google authentication](GOOGLE_SIGN_IN.md) and administrator access. Earth Engine credentials belong in GitHub Secrets only.

## Development checks

Run these from the repository root in a second terminal.

| Command | Purpose |
| --- | --- |
| `npm test` | Run Vitest and React Testing Library, then pytest for the API. |
| `npm run lint` | Check the frontend with ESLint and TypeScript and the backend with Ruff. |
| `npm run build` | Type-check and build the frontend into frontend/dist. |

The frontend lives in frontend/src. Vite forwards /api to FastAPI on port 8000. Explore the [API docs](http://127.0.0.1:8000/docs) or check [city discovery](http://127.0.0.1:5173/api/v1/cities) through the proxy. A production host must also route /api to the backend.

If port 8000 is busy, set UVICORN_PORT in the terminal before starting both servers, for example `UVICORN_PORT=8010 npm run dev` on macOS/Linux or `$env:UVICORN_PORT=8010; npm run dev` in PowerShell. If the map service is unreachable, check the api messages in the terminal and verify CITY_CONFIG points to a readable file. After pulling dependency changes, repeat step 4.

## Daily Landsat refresh

Follow the [Earth Engine and GitHub setup guide](LANDSAT.md) before enabling publication.
The pipeline is optional for local app development. Run its offline checks from the repository root.

```sh
uv run --locked --group pipeline python -m pytest backend pipeline
uv run --locked --group pipeline ruff check backend pipeline
```

## API and sign-in

[Set up Google sign-in and the administrator list](GOOGLE_SIGN_IN.md). A dedicated Google web client verifies identity. The Earth Engine key never signs in users. Public requests need no credentials.

The backend creates tables on startup. With DATABASE_URL empty it stores local drives in the ignored coolcanopy.sqlite3 file. For PostgreSQL set DATABASE_URL to your provider's postgresql:// connection URL and restart the server. Use a private database, TLS on remote connections, a least-privilege role with permission to create the initial tables and regular backups. Switching URLs does not migrate existing rows.

Open [interactive API docs](http://127.0.0.1:8000/docs). Discover city IDs at GET /api/v1/cities. Prefix city routes with /api/v1/cities/{city_id}.

| Public GET route | Result |
| --- | --- |
| /areas?q=… and /areas/{area_id} | Search real ward names, numbers, corporations and available aliases. Detail includes boundary geometry. |
| /compare?ids=…&ids=… | Compare 2–10 wards in one period. |
| /layers and /layers/{layer}/tiles/{z}/{x}/{y}?release=… | Release metadata and XYZ PNG tiles. Layer names are temperature and ndvi. Append _day for age or _older for fallback masks on the current map. |
| /hotspots and /green-cover?area_id=… | Hottest 10% of wards by average ground surface temperature for the selected period, with the count rounded up and all ties included before display rounding. The green cover route returns vegetation-index summaries. No validated canopy percentage is available. |
| /priorities and /sites | Ward priorities and separately verified planting sites. Missing site polygons yield no site recommendations. |
| /sources and /exports?format=geojson | Attribution and CSV or GeoJSON exports. Repeat ids to filter wards. |
| /drives and /drives/{key} | Approved drives and their public reports. Filter by area_id, status, planned_from or planned_to. |
| /drives/{key}/temperature | Matched seasonal ground surface temperature changes for the site and nearby land. |

Use period=current or a listed year for measurements and limit and offset for paged lists. Authentication uses an Authorization header with Bearer followed by the Google ID token. POST /api/v1/auth/google verifies the token and returns the role. Supply the same valid token on each private request. Never send an email as proof of identity.

1. POST /drives accepts a unique request_id (UUID), title, area_id, planned_on (YYYY-MM-DD), positive target and optional private footprint (a closed GeoJSON Polygon with one ring in longitude, latitude order, contained in the selected ward). New submissions are private. Retry with the same request_id to avoid duplicates.
2. Owners read /me/drives and /me/drives/{key}. Admins read /admin/drives and POST the reviewed revision to /admin/drives/{key}/approve. A stale revision returns HTTP 409. Fetch the current revision before retrying.
3. Owners PATCH /drives/{key} with revision and status. Move from planned to in_progress, planted or cancelled. The planted transition requires planted_on and the actual planted count. Planted and cancelled are final.
4. POST /drives/{key}/survival with revision, checked_on, inspected and living. Reports are append-only. Only full surveys get a survival percentage. Admin privileges never grant editing rights to another user's drive.
5. The temperature endpoint selects the closest complete matching seasons before and after actual planting within a single release. It pairs valid pixel centres across years within the submitted footprint and a 150–500 metre surrounding ring. Both need at least one hectare of matched pixels and the configured seasonal coverage. The result subtracts the surrounding change from the site's change. It cannot establish causation. Missing dates, footprint or insufficient evidence return “Too early to measure”. The ring and minimum area are analysis defaults, subject to local validation.

### Automatic map updates and deployment

Follow the [one-service Docker deployment guide](DEPLOY.md) for Render, persistent Neon Postgres, daily releases and Google sign-in. The steps below describe a separate manual setup.

**Insights → Since last update** compares the last two successful publications. Each shows when it was checked (UTC) and the newest Landsat image used. Search by ward or filter for wards that entered or left the hottest 10%, including ties. Changes are latest minus previous in ground surface temperature (°C) and green cover (unitless NDVI). Partial data means either metric in either release had less than 90% coverage. These rolling snapshots can mix observation dates and do not measure a planting effect.

Use **Previous release CSV** to download all previous ward measurements without signing in. The first publication has no comparison. Identical imagery shows a message and keeps the download available. See [retention and workflow permissions](LANDSAT.md#two-release-retention).

The local and hosted FastAPI app use the same startup process. The first launch fetches the public map-data branch from [the configured repository](config/map-source.json). Every 15 minutes the service checks for a new commit. It validates city boundaries, periods, coverage, measurement dates, ward rankings and tile checksums before switching the release pointer. A failed sync leaves the prior data and update time intact, marks the data stale and retries in one minute. An upstream failure marker also marks the retained release stale. A cached startup serves immediately while checking for changes.

1. Install Git, Python 3.11+ and uv on the backend host. Allow outbound HTTPS to GitHub. Include the backend and config directories, pyproject.toml and uv.lock. Run `uv sync --locked --no-dev`.
2. Set MAP_DATA_DIR to a dedicated, writable persistent directory outside the public web root. It defaults to data/ in the project. Allow room for the staged clone and two releases. Use a separate cache per replica unless the shared filesystem supports file locking and atomic renames. No GitHub token or Earth Engine key is required.
3. Configure DATABASE_URL and the Google variables. Start `uv run --no-sync uvicorn backend.main:app --host 0.0.0.0 --port 8000` using the host's required port. Keep ASGI lifespan enabled. Use a running service for periodic checks.
4. Build the frontend with `npm ci` and `npm run build`. Serve frontend/dist over HTTPS and proxy /api to the backend. Check /layers for the release ID, last_updated and stale flag. Current ward metrics include first and last observation dates. Seasonal responses give the composite window only.

To test against the public branch, set TEST_MAP_REPOSITORY to the repository URL in config/map-source.json and run the integration tests below. This downloads a temporary copy.

### Coverage audits

A successful coverage-only audit does not publish measurements. Inspect a downloaded artifact without extracting it using `uv run python -m pipeline.report coverage-audit.zip`. Future workflow runs also write dates, recent and total coverage, older and missing shares, and minimum ward coverage to the run summary. Follow [the release procedure](LANDSAT.md) to review thresholds and publish a map-data branch. Without data/latest.json the API exposes real ward boundaries, empty layer metadata and explicit unavailability for satellite-dependent requests. Never rename an audit into a published release.

For integration tests run `uv run --locked --group pipeline python -m pytest backend pipeline`. The drive tests use temporary SQLite by default. Set TEST_DATABASE_URL only to a disposable PostgreSQL database for service tests. Tests write isolated test records there. The built-in write and export limit is per client IP per process. Configure trusted forwarding and shared rate limits at the edge when deploying multiple workers.

## Ward screening and drive follow-up

- **Explore → Low vegetation** shows the lowest tenth of ward-average NDVI for the selected period, rounding up and including ties. This is a relative screening rule. It cannot establish whether a ward meets an ecological standard. Open a ward for the independently dated [land-cover baseline](LANDSAT.md#ward-land-cover).
- **Where to plant** shows ward priorities and, when verified site boundaries exist, separate site priorities. Both weigh heat and low vegetation equally. Check the land and get permission first.
- In **Drives**, select any applicable participant groups during registration and confirm them when recording planting. Unreported groups stay unspecified. No names or attendance counts are collected.
- **My drives** puts upcoming or overdue checks first. Approved plans have a status check on the planned date. After planting, full checks recur every 90 days from the actual planting date. A full report covers the latest elapsed milestone. Early and partial reports remain in the history. Import **Calendar reminders** once to add the recurring events. Calendar alert support depends on the calendar app. The service never submits a survival report automatically.
- Drive reports use ΔT = before − after in °C. Positive values mean cooling. Relative cooling is site ΔT minus surroundings ΔT. The API fields are `delta_t_c` for both locations and `relative_cooling_c`. Legacy `change_c` and `difference_in_changes_c` retain the opposite sign for existing clients. Ward trends still use after minus before.
