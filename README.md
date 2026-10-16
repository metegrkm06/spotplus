# Spotifast Web

A web port of [crmne/spotifast](https://github.com/crmne/spotifast): your real Spotify library and playback in the browser.

## Run

```powershell
python server.py
```

Open <http://127.0.0.1:8989/> and sign in with Spotify. Playback needs **Spotify Premium** (Web Playback SDK); browsing works on any account.

## Sign-in / "403" errors

Spotify now restricts apps in development mode to allowlisted accounts. If the shared Client ID is rejected for your account:

1. Create an app at <https://developer.spotify.com/dashboard> (tick **Web API** and **Web Playback SDK**).
2. Add the Redirect URI `http://127.0.0.1:8989/login`.
3. Add your account under **User management**.
4. Paste the Client ID on the sign-in screen (or Settings) and sign in.

## Features

- Your playlists, Liked Songs, saved albums, followed artists, podcasts, queue, recently played, top artists/tracks
- Search (songs, artists, albums, playlists, podcasts)
- Real playback on this browser ("Spotifast Web" device) or any Spotify Connect device
- Synced lyrics (lrclib.net), like/unlike, add to queue, shuffle/repeat, volume, seek
- Winamp mini player, MilkDrop-style visualiser, themes

Note: Spotify audio is DRM-protected, so browsers cannot read the real samples. The visualisers are beat-driven animations, and there is no equalizer.

## Shortcuts

`Space` play/pause, `Ctrl+←/→` prev/next, `Ctrl+↑/↓` volume, `Ctrl+M` Winamp, `V` visualiser, `L` lyrics, `Q` queue, `/` or `Ctrl+K` search.
