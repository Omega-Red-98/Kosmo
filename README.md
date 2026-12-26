# Kosmo — Living Dashboard PWA

A warm, installable Progressive Web App combining a multi-horizon task tracker (**Day / Week / Month / Year**) with a lightweight personal media & link library. Designed with relative paths and zero build tooling so it works seamlessly on **Netlify**, **Vercel**, or **GitHub Pages** (root domains and subpaths) and installs cleanly via Chrome on Windows and Android.

## File Structure

- `index.html` — Semantic app shell, modals, settings drawer, and PWA metadata
- `styles.css` — Tokenized adaptive themes (`[data-theme="morning" | "day" | "sunset" | "night"]`), glassmorphism, micro-interactions, and responsive 3-tier layout
- `storage.js` — Isolated persistence layer (`living_dashboard_data`, `schemaVersion: 1`), `migrateData()`, local `YYYY-MM-DD` date & streak helpers, quota protection, and validated JSON backup export/import
- `app.js` — Modular vanilla JS UI controller using safe DOM APIs (no unsanitized `innerHTML`)
- `manifest.json` — Standalone PWA manifest using relative paths
- `sw.js` — Network-First Service Worker with automatic old-cache cleanup
- `icons/` — SVG and PNG app icons (`192×192`, `512×512`)

## Running Locally

Because Kosmo uses ES modules and a Service Worker, serve it over a local HTTP server rather than `file://`:

```bash
# Using Python 3
python -m http.server 4173

# Or using Node.js
npx serve . -l 4173
```

Then open `http://localhost:4173` in Chrome.

## Pushing Updates via GitHub (Important!)

Whenever you deploy theme tweaks, bug fixes, or new features to GitHub / Netlify / Vercel:

1. Open [`sw.js`](./sw.js) and bump the `APP_VERSION` constant at the top of the file:
   ```js
   const APP_VERSION = 'v1.0.1'; // increment on each release (e.g. v1.0.1, v1.1.0)
   ```
2. Commit and push your changes.
3. On the next visit, Chrome installs the updated Service Worker in the background and displays the in-app **"New update available — Tap to refresh"** banner. Tapping it activates the new cache and reloads cleanly while deleting older caches automatically.

## Customizing Themes

All theme colors, surfaces, borders, glass blur values, and shadows are defined strictly as CSS custom properties under `[data-theme="..."]` at the top of [`styles.css`](./styles.css). Edit those token blocks to restyle the entire app without touching component CSS or JavaScript.

## Data Backup & Upgrade Safety

- All user data is stored under `localStorage["living_dashboard_data"]` with `schemaVersion: 1`.
- Open **Settings** (gear icon) to **Export JSON Backup** or **Import JSON Backup** (validated before overwriting).
- Every task and library item includes a stable UUID, `createdAt`, `updatedAt`, and `deleted` flag for future cloud-sync compatibility.
