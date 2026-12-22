# CoolCanopy contributor rules

- Build a production-quality urban heat map and community tree-planting tracker. Cover all of Bengaluru. Read PLAN.md for scope and unresolved choices.
- Use React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Leaflet and Recharts on the frontend and Python with FastAPI on the backend.
- Add cities through configuration only. Keep city names, IDs, map bounds, coordinates, area names, source references and defaults out of application code. Load them from validated configuration and real datasets. Avoid city-specific branches in imports, queries and UI.
- Never invent data, boundaries, drives or results. Do not seed examples, draw substitute boundaries, fill gaps with zero or fabricate fallback rankings. Preserve source, date, units, quality and usage rights. Show missing or insufficient evidence clearly.
- Distinguish observed measurements, derived estimates and community reports. Never claim that a drive caused an observed temperature change or that a high rank grants planting permission.
- Support area search and selection, heat and green cover, area comparisons, planting priorities, drive registration and updates, survival tracking, before/after comparisons and downloads.
- Write short, plain English. Keep project descriptions, college or course material, team details and presentation content off the site. Retain essential data attribution and limitations.
- Design for phones first. Provide keyboard access, readable labels, alternatives to map interaction and charts, and cues beyond colour.
- Validate writes and enforce ownership on the server. Keep private fields out of public responses, exports and logs.
- Check affected workflows on phones and desktop. Verify calculations, missing data, permissions, exports and configuration-only city loading. Report checks run and gaps honestly.

## Confirmed product decisions

- Cover the entire municipal area using the latest official boundaries you can verify. Support wider regions through configuration alone. Search both neighbourhoods and wards. Never invent neighbourhood outlines.
- Source verified, openly licensed datasets. Record the source URL, date, version and licence for each. Check rights before publishing or exporting.
- Use satellite land surface temperature only. Label it “ground surface temperature” everywhere. Exclude air temperature.
- Rank by heat and green cover first. Add population and planting space only where reliable data supports comparison. Explain every rank and tell users to check land on the ground before planting.
- Allow public browsing and downloads without sign-in. Require Google sign-in for drive registration and updates. Only owners may edit their drives or record survival.
- Keep new drives hidden from all public views, APIs, counts and downloads until admin approval. Authorize admins server-side using verified Google emails in the ADMIN_EMAILS environment variable. Never expose the list. Admins may approve but cannot edit other users’ drives.
- Use an original, modern, map-first design with light and dark modes. Use a colour-blind-safe light yellow to dark red scale for heat. Reserve green for vegetation on the map. Outline the hottest 10% including ties and keep numeric labels. Test both themes.

## Automatic data updates

- Run the same GitHub Actions workflow weekly and through the manual Run workflow button. Query Google Earth Engine using a service account with credentials stored only in GitHub Secrets. Never expose credentials in logs, artifacts or the frontend.
- Build the current map from the newest valid cloud-free Landsat 8/9 observation per pixel over a rolling 90 days. Fill gaps only with the newest valid older observations up to 12 months from the run cutoff. Leave remaining gaps missing.
- Mark fallback pixels and show their age. Display observation dates separately from the last successful update. Preserve source and acquisition date per pixel.
- Check recent and total coverage separately before publication. On failure or poor coverage, retain the last good release and timestamp, mark it stale and notify the site owner. Verify alert delivery.
- Compare only matching windows in the same locally defined season before and after actual planting. Never use mixed-season map pixels or fill across seasonal boundaries. Withhold the difference when evidence is insufficient.
