# Deploy CoolCanopy with one web address

Use one **Render Web Service** for FastAPI, React and the API. Use **Neon Postgres** for organizers’ drive records, approvals and survival checks. GitHub Actions builds satellite data separately. The web service needs outbound HTTPS to GitHub and Google and a connection to Neon.

## Free plan limits

- [Render Free](https://render.com/docs/free) is suitable for a low-traffic pilot. Budget for 512 MB RAM, 0.1 CPU, 750 free instance hours per workspace per month and sleep after 15 idle minutes. These Render limits could not be independently rechecked during setup. Check the [current plan](https://render.com/pricing) for bandwidth and build allowances before creating the service. Cold starts can take a minute or longer with the map download. Local files can disappear on sleep, restart or redeploy. Free web services have no persistent disk. Use a paid always-on instance if you need predictable latency or uptime.
- [Neon Free](https://neon.com/docs/introduction/plans) includes 1 GB storage, 100 CU-hours of compute and 5 GB public transfer per project per month, subject to account limits. Compute sleeps when idle. Data persists. Restore history is limited to six hours or 1 GB of changes, whichever comes first. Keep independent database backups. Avoid Render’s expiring free database for drive records.

## 1. Prepare GitHub

1. In **GitHub → CoolCanopy → Code**, select **main**. Confirm that the Dockerfile is present and **.github → workflows → landsat.yml** has the daily schedule. If the changes are local, run `git push origin work` from the updated checkout. Click **Pull requests → New pull request**, set **base** to **main** and **compare** to **work**, then click **Create pull request**. Review and merge before deploying. Scheduled runs use the default branch.
2. Open **Actions → Refresh Landsat**. Check that the workflow is enabled. Keep the existing Earth Engine credential only in **Settings → Secrets and variables → Actions**. See [Landsat setup](LANDSAT.md) for first-time configuration.
3. Select **Code → branch selector → map-data → latest.json**. The current and previous releases are already there. Do not deploy the data branch.

## 2. Create the persistent database

1. Open [Neon Console](https://console.neon.tech/), sign in and click **New project**. Name it **CoolCanopy**. Choose a region close to the web service, for example Singapore if offered by both. Confirm **Free** and click **Create project**.
2. On the project dashboard click **Connect**. Choose the production branch, database and owner role. Select **Connection string**, turn **Connection pooling** off for this single instance and copy the complete PostgreSQL URL including the SSL options. It contains a password. Paste it only into Render’s secret environment settings.
3. Reuse this project across deployments. The application creates missing tables on startup. Existing local SQLite records are not transferred automatically.

## 3. Deploy one web service

1. Open [Render Dashboard](https://dashboard.render.com/). Click **New + → Web Service → Git Provider → GitHub**. Authorize access to **CoolCanopy** and click **Connect**.
2. Enter a unique name. Select the region near Neon, **main**, **Docker** and **Free**. Leave **Root Directory** blank. Use **./Dockerfile** and the repository root as the build context. Leave Docker Command blank. Keep automatic deployment on commits enabled.
3. Under **Environment Variables**, click **Add Environment Variable** for each row. Enter values without quotes. Keep these in Render, outside the repository.

| Name | Value |
| --- | --- |
| DATABASE_URL | Full Neon connection string including SSL options |
| GOOGLE_CLIENT_ID | Existing Google web client ID ending in .apps.googleusercontent.com |
| ADMIN_EMAILS | Comma-separated verified administrator emails, or empty for no admins |

4. Under **Advanced**, set **Health Check Path** to **/healthz**. Leave PORT, MAP_REPOSITORY and MAP_DATA_DIR at their defaults. No GitHub token, Google client secret, Earth Engine key or local Postgres password belongs on Render.
5. Click **Deploy Web Service**. Open **Logs** and wait for **Live**. Copy the actual HTTPS address shown on the service dashboard. Use the hostname Render assigned, including any suffix.
6. Open that address with **/healthz** appended. Expect status **ok** and **map_loaded** true. A false value means the app is up but still lacks a verified map. Check the logs for a map sync failure and GitHub access.

## 4. Authorize the exact live address

1. Open [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients). Select the project that owns GOOGLE_CLIENT_ID. Click the matching **Web application** client.
2. Under **Authorized JavaScript origins**, click **Add URI**. Paste the Render address from step 3, starting with https and ending at the hostname. Remove the trailing slash, path and query string. Keep your existing local origins. Leave **Authorized redirect URIs** unchanged. Click **Save**.
3. If using a custom domain, authorize its exact HTTPS origin too. In **Audience**, add test users if the app is still in Testing. Allow time for the change to propagate.
4. Open the live address in a private window. Click **Sign in → Sign in with Google**. Verify the role in **Account**. If Google reports an origin mismatch, compare the browser origin and client ID with the selected Google client. See [Google sign-in](GOOGLE_SIGN_IN.md).

## 5. Verify daily updates

- At 03:17 UTC (08:47 India time) every day, GitHub Actions requests a validated publication even when Render sleeps. GitHub may delay scheduled runs or disable schedules after prolonged repository inactivity. Check **Actions → Refresh Landsat** and GitHub issue notifications.
- On cold start FastAPI fetches the published pair. A warm process checks on startup and every 15 minutes, retrying failed imports every minute. It keeps the last verified pair on a failed import. If a free host discards the cache during a GitHub outage, the map must wait for GitHub to recover. Drive records stay in Neon.
- Open **Insights → Since last update**. Compare the two check dates with the manifest, then click **Previous release CSV**. Identical scenes display **No new imagery since the last update**. When the scenes change, check the ward filters. Reload an already-open tab to see a newly imported release.
- For a manual publication, click **Actions → Refresh Landsat → Run workflow → main**, uncheck **Measure coverage only**, leave the cutoff blank and click **Run workflow**. Check the run summary. Failed validation preserves both releases. No manual data copying or redeploy is required.

## Optional local Docker test

Install Docker Desktop. In the repository root, create a private .env if needed. Set POSTGRES_PASSWORD to a fresh random 64-character hex value generated with a password manager. Keep the same password while using the same database volume. Run `docker compose up --build -d` and open http://localhost:8000. For Google login add that origin to your web client. Compose runs the single web service plus a private Postgres container. Run `docker compose down` to stop them while keeping the volumes. Removing the postgres volume deletes its records. Hosted deployment uses Neon directly and does not use Compose.
