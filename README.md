# Spotiplus Web

Your real Spotify library and playback in the browser with rich multi-provider synchronized lyrics, customizable themes, and full Spotify Connect support.

## Run

```powershell
python server.py
```

Open <http://127.0.0.1:8989/> and sign in with Spotify. Playback needs **Spotify Premium** (Web Playback SDK); browsing works on any account.

## Sign-in / "403" errors / Netlify Setup

Spotify restricts apps in development mode to allowlisted accounts. If the shared Client ID is rejected for your account (or when deploying on Netlify):

1. Create an app at <https://developer.spotify.com/dashboard> (tick **Web API** and **Web Playback SDK**).
2. Add your Redirect URI:
   - For local development: `http://127.0.0.1:8989/login`
   - For Netlify: `https://<your-site>.netlify.app/login`
3. Add your account under **User management**.
4. Paste the Client ID on the sign-in screen (or Settings) and sign in.

## Features

- Your playlists, Liked Songs, saved albums, followed artists, podcasts, queue, recently played, top artists/tracks
- Search (songs, artists, albums, playlists, podcasts)
- Real playback on this browser ("Spotiplus Web" device) or any Spotify Connect device
- Multi-provider synchronized lyrics (Liner Desktop engine with word-by-word sync from Apple Music TTML, Kugou KRC, NetEase YRC, LRCLib)
- **Lyrics++ / Verci Floating & Fullscreen Mode (`Ctrl+M`)**: word-by-word synchronized lyrics with 5 display styles (Fisheye V2, Visual, Ship 3D stack, Fisheye lens, Fisheye Visual), album art auto-sync palette, customizable lyrics size, background options (album / default / OLED black), draggable floating window, and immersive lock-screen fullscreen mode
- Winamp 2 classic skin & mini player, MilkDrop procedural visualizer, customizable themes & low-RAM mode
- Native Spotiplus right-click context menu

Note: Spotify audio is DRM-protected, so browsers cannot read the raw audio samples. The visualizers are beat-driven animations.

## Shortcuts

`Space` play/pause, `Ctrl+←/→` prev/next, `Ctrl+↑/↓` volume, `Ctrl+M` Lyrics++, `V` visualizer, `L` standard lyrics view, `Q` queue, `/` or `Ctrl+K` search.
