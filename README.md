# Kosmo — Living Dashboard PWA

A calm, installable Progressive Web App combining a multi-horizon task tracker (**Day / Week / Month / Year**) with a lightweight personal media & link library, plus optional offline-first **Firebase Firestore + Google Sign-In** cloud sync across Windows and Android.

## File Structure

- `index.html` — Semantic app shell, modals, settings drawer, and PWA metadata
- `styles.css` — Editorial serif typography (`--font-main`, Source Serif 4) + tokenized adaptive themes (`[data-theme="morning" | "day" | "sunset" | "night"]`), glassmorphism, and responsive layout
- `config.js` — Committed relative-path Firebase Web config for static hosts like GitHub Pages (blank by default for local-only mode)
- `config.example.js` — Documented Firebase config template
- `firestore.rules` — Strict per-user Firestore Security Rules (`request.auth.uid == userId`)
- `storage.js` — Isolated persistence layer (`living_dashboard_data`, `schemaVersion: 1`), `migrateData()`, conflict-safe `mergeStates()`, local `YYYY-MM-DD` streak engine, offline sync queue, and Firebase Firestore sync
- `app.js` — Modular vanilla JS UI controller using safe DOM APIs (no unsanitized `innerHTML`)
- `manifest.json` — Standalone PWA manifest using relative paths
- `sw.js` — Network-First Service Worker + offline Google Fonts caching + automatic old-cache cleanup
- `icons/` — SVG and PNG app icons (`192×192`, `512×512`)

## Running Locally

Serve over a local HTTP server (ES modules and Service Workers require HTTP/HTTPS rather than `file://`):

```bash
# Using Python 3
python -m http.server 4173

# Or using Node.js
npx serve . -l 4173
```

Then open `http://localhost:4173` in Chrome.

---

## Optional Free-Tier Cloud Sync Setup (Firebase + GitHub Pages / Netlify / Vercel)

Kosmo works 100% offline and signed out with zero configuration. To enable real-time sync between Windows and Android on Firebase's free **Spark** plan:

### 1. Create a Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and create a new project (Google Analytics optional).
2. In **Project Overview**, click **Add app → Web (`</>`)**, register a nickname (e.g., `Kosmo`), and copy the `firebaseConfig` object.

### 2. Enable Google Sign-In & Authorized Domains
1. Open **Build → Authentication → Get started**.
2. Under **Sign-in method**, enable **Google**, pick a support email, and save.
3. Under **Authentication → Settings → Authorized domains**, add your hosting domain:
   - GitHub Pages: `<your-username>.github.io`
   - Netlify: `<your-site>.netlify.app` (and custom domain if used)
   - Vercel: `<your-site>.vercel.app`
   - `localhost` is already authorized for local testing.

### 3. Create Cloud Firestore & Lock Down Security Rules
1. Open **Build → Firestore Database → Create database**, choose a region near you, and start in **Production mode**.
2. Open the **Rules** tab and paste the exact rules from [`firestore.rules`](./firestore.rules):
   ```firestore
   rules_version = '2';

   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId}/kosmo/{docId} {
         allow read, write: if request.auth != null && request.auth.uid == userId;
       }
       match /{document=**} {
         allow read, write: if false;
       }
     }
   }
   ```
3. Click **Publish**. This ensures only the authenticated Google user (`request.auth.uid == userId`) can read or write their own Kosmo document (`users/{uid}/kosmo/dashboard`).

### 4. Paste Your Web Config into `./config.js`
1. Open [`config.js`](./config.js) (refer to [`config.example.js`](./config.example.js) if needed) and fill in your `FIREBASE_CONFIG` values (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).
   > **Note:** Firebase Web API keys are public project identifiers designed for client-side apps on static hosts like GitHub Pages; security is enforced by Firebase Authentication and the Firestore Security Rules above.
2. Bump `APP_VERSION` in [`sw.js`](./sw.js) (see below), commit, and push to GitHub.
3. Open Kosmo → **Settings** → **Sign in with Google**. On first sign-in, Kosmo non-destructively merges existing local items with cloud items by UUID (`updatedAt` newest-wins + tombstone respect).

---

## Pushing Updates via GitHub (Important!)

Whenever you push theme tweaks, config changes, bug fixes, or new features:

1. Open [`sw.js`](./sw.js) and bump `APP_VERSION` at the top:
   ```js
   const APP_VERSION = 'v1.3.1'; // increment on each release
   ```
2. Commit and push your changes.
3. On the next visit (or when returning to an open PWA window), Chrome installs the new Service Worker and shows the in-app **"New update available — Tap to refresh"** banner. Tapping it activates the new cache and removes old caches automatically.

## Customizing Themes

All theme colors, surfaces, borders, glass blur values, and shadows live under `[data-theme="..."]` at the top of [`styles.css`](./styles.css). Edit those token blocks to restyle the entire app without touching component CSS or JavaScript.
