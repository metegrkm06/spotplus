# Spotifast Web ⚡

> **Spotify, native, lightweight, and fast — ported to the modern Web.**  
> A faithful web port of [crmne/spotifast](https://github.com/crmne/spotifast) (the acclaimed native Spotify client written in Rust).

Spotifast Web brings the high-performance desktop music experience into any web browser with **zero build steps, instant startup, full Spotify Web API integration, Spotify Web Playback SDK, an authentic Winamp 2 mini player, a 10-band graphic equalizer, and a music-reactive MilkDrop visualizer**.

---

## 🌟 Key Features

### 1. Dual Interface
- **Modern Spotifast Interface**: Clean, fast, zero-bloat Spotify player matching Spotifast's signature dark/light palette (`#0f1114`, `#15181c`, `#1d2127`, `#1ed760`) with dynamic header tints extracted from album art.
  - **Home**: Time-of-day greetings, quick picks grid, Made For You shelves, and recent rotations.
  - **Search**: Instant catalog search across Tracks, Artists, Albums, Playlists, plus genre cards.
  - **Your Library**: Playlists, Saved Albums, Followed Artists, and Liked Songs with quick filters.
  - **Collection & Track Views**: Rich tables with track numbers, durations, like buttons, and album artwork.
  - **Live Synced Lyrics**: Karaoke-style synced lyrics view (`L`) that scrolls with the music and seeks on click.
  - **Play Queue**: Current playing track and upcoming queue management (`Q`).
  - **Bottom Player Bar**: Subtle ambient audio spectrum visualizer glowing behind the footer controls (`player_bar.rs` feature!).

### 2. The Iconic Winamp Mini Player (`Ctrl+M`)
- Authentic **Winamp 2** interface using Spotifast's custom `spotifast.wsz` skin graphics:
  - Scrolling green LED track title marquee.
  - Green digital clock (elapsed or remaining time).
  - Bitrate (`320 kbps`), sample rate (`44 kHz`), and stereo indicators.
  - **19-Band Spectrum Analyzer & Oscilloscope**: 60 FPS real-time audio visualization with falling white peak caps matching `viscolor.txt` and `vis.rs`.
  - **10-Band Graphic Equalizer (`EQ`)**: Real Web Audio API `BiquadFilterNode` filters (`60Hz`, `170Hz`, `310Hz`, `600Hz`, `1kHz`, `3kHz`, `6kHz`, `12kHz`, `14kHz`, `16kHz`) + Preamp with built-in presets (Rock, Pop, Bass Boost, Club, Techno, Classical).
  - **Playlist Window (`PL`)**: Tracklist with pixel text, track durations, and total playlist time.
  - Draggable windows, integer scaling (1x, 2x, 3x), and shade roll-up mode.

### 3. Fullscreen MilkDrop Visualizer (`V`)
- High-performance procedural music-reactive visualizer with 5 built-in presets:
  - *Neon Warp Tunnel*
  - *Cosmic Bloom Mandala*
  - *Audio Nebula Vortex*
  - *Liquid Ribbon Wave*
  - *Synthwave Sunset Grid*
- HUD with preset switching (`Space`), FPS counter, and track title overlay.

### 4. Spotify Integration & Instant Demo Mode
- **Spotify OAuth 2.0 PKCE**: Direct browser authorization with no server-side secrets required.
- **Spotify Web Playback SDK**: Connects directly to Spotify streaming for Spotify Premium users as a recognized Spotify Connect device (`Spotifast Web`).
- **Instant Demo Mode**: Populated out of the box with Carmine's full Spotifast demo library (Bonobo, Khruangbin, Nils Frahm, Little Simz, etc.) and synthesized audio tracks for instant offline listening and visualizer testing with zero setup.

---

## 🚀 Quick Start

### 1. Launch with Python (Recommended)
Spotifast includes a zero-configuration local server with audio streaming support:

```bash
python server.py
```

This starts Spotifast Web on **`http://127.0.0.1:8989/`** (matching Spotifast's default redirect port) and opens your browser automatically.

### 2. Static Hosting
Spotifast Web has **no build step** (pure modern ES modules and HTML5/CSS3). You can deploy it to:
- **GitHub Pages**
- **Vercel** (`vercel --prod`)
- **Netlify**
- **Cloudflare Pages**
- Any static web server (Nginx, Caddy, Apache, etc.)

---

## 🔑 Connecting with Spotify

### Using Live Spotify Accounts
1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and create an application.
2. In the app settings, add `http://127.0.0.1:8989/` (or your hosting domain) to **Redirect URIs**.
3. Open Spotifast Web, navigate to **Settings**, paste your **Client ID**, and click **Sign in with Spotify**.
4. Authorize in Spotify, and Spotifast Web will securely store your tokens in browser storage with automatic PKCE refresh.
5. If you have Spotify Premium, Spotifast Web will automatically initialize the Web Playback SDK for full track streaming!

### Using Demo Mode
- Click **Settings** or use the app immediately: Demo Mode is active by default with rich sample playlists, albums, artists, podcasts, and audio preview playback.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Ctrl+Right` / `Cmd+Right` | Next Track |
| `Ctrl+Left` / `Cmd+Left` | Previous Track |
| `Ctrl+Up` / `Ctrl+Down` | Volume Up / Down |
| `Ctrl+M` / `Cmd+Shift+M` | Toggle Winamp Mini Player |
| `V` | Toggle Fullscreen MilkDrop Visualizer |
| `L` | Toggle Synced Lyrics View |
| `Q` | Toggle Play Queue |
| `/` or `Ctrl+K` | Focus Search Input |
| `Escape` | Close Mini Player / MilkDrop / Modals |

---

## 📂 Project Architecture

```
├── index.html            # Main web entrypoint
├── server.py             # Local streaming server (port 8989)
├── css/
│   ├── style.css         # Modern Spotifast UI styling & dark/light themes
│   ├── winamp.css        # Pixel-perfect Winamp 2 mini player layout
│   └── visualizer.css    # Fullscreen MilkDrop overlay & HUD
├── js/
│   ├── app.js            # Main application orchestrator & keyboard binds
│   ├── state.js          # Reactive store, history, settings, and event bus
│   ├── spotify-api.js    # PKCE Auth, Web API client & Web Playback SDK
│   ├── audio-engine.js   # 10-band EQ, Web Audio AnalyserNode & DSP
│   ├── visualizer.js     # 19-band Winamp spectrum analyzer & player bar glow
│   ├── milkdrop.js       # Procedural music-reactive visualizer engine
│   ├── winamp.js         # Winamp mini player controller & EQ presets
│   ├── views.js          # View renderers (Home, Search, Playlist, Album, etc.)
│   └── demo-data.js      # Spotifast upstream sample catalog (demo.rs)
└── assets/
    ├── icons/            # 56 SVG icons from Spotifast upstream
    ├── skin/             # Extracted Spotifast Winamp skin bitmaps & colors
    └── audio/            # Synthesized demo audio tracks for preview mode
```

---

## 📜 Acknowledgements & License

- Original desktop client by [Carmine](https://github.com/crmne/spotifast).
- Winamp skin and layout concepts by Nullsoft & Webamp.
- Visualizer algorithms inspired by MilkDrop and libprojectM.
- Licensed under the [MIT License](LICENSE).
