# SpotiPlus Web — Claude Code Handoff Prompt

Copy and paste the prompt below into **Claude Code** inside `c:\Users\Administrator\Documents\antigravity\eager-bose`:

---

```markdown
You are continuing development on **SpotiPlus Web** (`c:\Users\Administrator\Documents\antigravity\eager-bose`), a browser-based Spotify Web Playback SDK + Web API client with a multi-provider word-synced Lyrics++ engine, MilkDrop visualizers, and a Netlify deployment bundle.

## Core Rules & Constraints
1. **Branding**: The app is strictly named **SpotiPlus Web** (never use `spotifast` anywhere in UI/text).
2. **Netlify Parity**: Whenever you edit `index.html`, `css/*`, `js/*`, or `assets/*`, ALWAYS sync them to `netlif/` (`netlif/index.html`, `netlif/css/`, `netlif/js/`, `netlif/assets/`).
3. **Local Dev Server**: Run `python server.py --no-browser` (serves on `http://127.0.0.1:8989` with `/api/lyrics` proxy endpoints). Note: Spotify OAuth requires `127.0.0.1` on localhost (never `localhost`).
4. **Browser DRM Reality**: Spotify Web Playback SDK (`sdk.scdn.co/spotify-player.js`) plays Widevine DRM audio inside a cross-origin `<iframe>`, so browser JS cannot tap raw speaker audio directly for DSP/EQ.

## Project Structure
- `index.html` — Main app shell, login gate, player bar, context menu (`#context-menu`), Lyrics++ container (`#verci-container`), MilkDrop container.
- `server.py` — Local Python HTTP server + `/api/lyrics` multi-provider lyrics proxy.
- `js/state.js` — Global `state`, `events` bus, `DEFAULT_SETTINGS`, `navigateTo`/`Back`/`Forward`, `saveSettings`, `toast`.
- `js/spotify-api.js` — `SpotifyClient`: OAuth PKCE (with `ugc-image-upload` scope), `playlist(id)` (paginates up to 10,000 tracks), `uploadPlaylistCoverImage`, Web Playback SDK setup.
- `js/audio-engine.js` — `PlaybackController`: playback state polling, `playContext` (supports random offset when shuffle is on), `playUris` / `shufflePlayContext` / `shufflePlayUris`, and `getFrequencyData()` (shaped by active EQ curve).
- `js/lyrics-engine.js` — Multi-provider word/syllable sync (`Apple Music TTML`, `Binimum`, `Kugou KRC`, `NetEase YRC`, `NetEase Karaoke`, `LRCLib Word`, `Portato QQ`, `Legato Kugou`, `Unison`, `Cadence Word`, `Polaris Syllable`, `QQ Music`, `LRCLib`), `linerClock`, `selectTrackProvider`, `applyLyricsOffset`.
- `js/verci.js` & `css/verci.css` — **Lyrics++**:
  - 8 display styles: `fisheye-v2` (do not break), `apple-glow`, `kinetic-bounce`, `neon-capsule`, `hologram-3d`, `spotlight-stage`, `brat` (white/customizable justified condensed typography, unsung words hidden, full background), `visual`.
  - Floating window, minimized float bar, Full Screen Lock Screen mode, Zen / Pure Lyrics mode (`H`), Customizer popover (font size, blur, emojis, clock, track banner, provider switcher, timing offset, PiP toggle, Brat bg/text colors + presets).
  - **390×390 Picture-in-Picture (PiP)** mode (`togglePip`, `openPip`, `closePip`) via `documentPictureInPicture` with a `780×780` Canvas + `<video>` fallback; PiP button (`#verci-btn-pip`) hides in lockscreen mode and is togglable in Customizer.
- `js/views.js` — All pages (`home`, `search`, `playlist`, `album`, `artist`, `show`, `liked` with automatic background loading of all tracks + full Shuffle Play, `queue`, `settings` with 10-band Equalizer & 26 Winamp/Spotifast premade presets).
- `js/eq-engine.js` — 10-band (`60 Hz – 16 kHz`) biquad solver, 26 `EQ_PRESETS`, and `drawEqCurve` canvas renderer.
- `js/app.js` — App bootstrap, sidebar, topbar, keyboard shortcuts, `openCreatePlaylistModal` (with drag-and-drop cover image picker & JPEG compression), `openChangePlaylistCoverModal`, and universal right-click `bindContextMenu()` (tracks, cards, sidebar, and general background navigation).
- `js/qr-pair.js` — QR code & 5-letter pairing code sign-in.
- `netlif/` — Mirror of static files for Netlify deployment.

Please read the relevant files before making changes, keep `netlif/` in sync, and let me know when you're ready for my next task.
```
