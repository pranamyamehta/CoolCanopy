# CoolCanopy

A map-first web app for exploring urban heat, green cover and community planting drives.

This scaffold connects a React interface to a FastAPI city catalogue. You can switch layers, change themes and retry failed requests. An empty map is expected until verified observations are published. Leaflet and Recharts are installed for future map and chart views. See [PLAN.md](PLAN.md) for the remaining work, including sign-in, drive moderation and weekly Earth Engine imports.

## First run on Windows, macOS or Linux

1. Install [Node.js 24 LTS](https://nodejs.org/) with npm and [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python. Reopen your terminal. On Windows use Command Prompt if PowerShell blocks npm scripts.
2. Download or clone this repository. Open a terminal in the CoolCanopy folder containing package.json. In VS Code use **Terminal → New Terminal**.
3. Check that both tools are available.

   ```sh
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

6. Wait for both servers to start. Open [CoolCanopy](http://127.0.0.1:5173) in your browser. The configured city and a message about missing temperature data confirm the connection. Try **Green cover** or the theme button. Press **Ctrl+C** in the terminal to stop both servers.

## Configuration

No account, database or credentials are required. To override defaults, copy .env.example to .env in the repository root using your file manager. Restart both servers after changing configuration. Keep secrets out of Git and frontend variables.

- CITY_CONFIG selects a JSON array of cities. See [config/cities.json](config/cities.json) for the format. Each city needs a unique lowercase ID, a display name and a timezone. The first city is the default.
- GOOGLE_CLIENT_ID and ADMIN_EMAILS are reserved for future authentication. Earth Engine credentials belong in GitHub Secrets only.

## Development checks

Run these from the repository root in a second terminal.

| Command | Purpose |
| --- | --- |
| `npm test` | Run Vitest and React Testing Library, then pytest for the API. |
| `npm run lint` | Check the frontend with ESLint and TypeScript and the backend with Ruff. |
| `npm run build` | Type-check and build the frontend into frontend/dist. |

The frontend lives in frontend/src. Vite forwards /api to FastAPI on port 8000. Explore the [API docs](http://127.0.0.1:8000/docs) or check [city discovery](http://127.0.0.1:5173/api/v1/cities) through the proxy. A production host must also route /api to the backend.

If a port is busy, stop the previous server using port 5173 or 8000 and restart. If the map service is unreachable, check the api messages in the terminal and verify CITY_CONFIG points to a readable file. After pulling dependency changes, repeat step 4.

## Weekly Landsat refresh

Follow the [Earth Engine and GitHub setup guide](LANDSAT.md) before enabling publication.
The pipeline is optional for local app development. Run its offline checks from the repository root.

```sh
uv run --locked --group pipeline python -m pytest backend pipeline
uv run --locked --group pipeline ruff check backend pipeline
```
