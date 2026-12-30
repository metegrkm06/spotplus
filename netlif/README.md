# Spotiplus Web — Netlify Deployment

This folder (`netlif`) contains everything ready to deploy Spotiplus Web & Lyrics++ to Netlify.

---

## Important Notice for Netlify Deploys

Because Netlify sites run on custom domains (`https://<your-site>.netlify.app`), the shared Client ID cannot be used (Spotify requires the exact Redirect URI to match the app settings in Spotify Developer Dashboard).

When opening Spotiplus Web on Netlify:
1. The sign-in screen will highlight the **Client ID** field and show your site's exact **Redirect URI** (`https://<your-site>.netlify.app/login`).
2. Click **Copy** next to the Redirect URI.
3. Open **[Spotify Developer Dashboard](https://developer.spotify.com/dashboard)**:
   - Create an app (or open your existing app)
   - In Settings, paste the copied Redirect URI into **Redirect URIs** and click **Save**
   - In **User management**, ensure your Spotify account email is added
   - Copy your **Client ID**
4. Paste your Client ID into the Spotiplus Web sign-in box and click **Sign in with Spotify**!

---

## Option 1: Drag & Drop (Instant Deployment)

1. Open **[app.netlify.com/drop](https://app.netlify.com/drop)** in your browser.
2. Sign in to your Netlify account (free).
3. Drag and drop this entire `netlif` folder directly into the upload area on Netlify.
4. Netlify will publish your site in a few seconds and give you a live URL (e.g. `https://your-site-name.netlify.app`).

---

## Option 2: Connect via GitHub / Git

1. Push your repository to GitHub.
2. In Netlify, click **"Add new site"** > **"Import an existing project"**.
3. Choose your repository.
4. Set:
   - **Base directory**: `netlif`
   - **Publish directory**: `netlif`
5. Click **Deploy**.

---

## Included in this folder:
- `index.html` — Main Spotiplus application shell with auto-detecting Netlify Client ID gate
- `css/` — Complete stylesheets including Lyrics++ (`verci.css`), visualizer, and main UI
- `js/` — Modular application scripts (audio engine, lyrics engine, Spotify API, visualizers)
- `assets/` — Winamp skins, icons, branding, and default assets
- `_redirects` — Netlify SPA routing rules so `/login` redirects cleanly to `index.html` with status 200
- `netlify.toml` — Security headers, cache rules, and function proxies
- `functions/lyrics.js` — Netlify serverless function for multi-provider word-by-word lyrics aggregation
