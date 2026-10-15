// Spotifast Web - Spotify Web API & PKCE Auth & Web Playback SDK
// Faithfully matches Spotifast's upstream src/auth.rs & src/api/

import { state, events, saveSettings } from './state.js';
import {
  DEMO_PLAYLISTS,
  DEMO_TRACKS,
  DEMO_ALBUMS,
  DEMO_ARTISTS,
  DEMO_PODCASTS
} from './demo-data.js';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const SPOTIFY_SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-public',
  'playlist-modify-private',
  'user-library-read',
  'user-library-modify',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-recently-played',
  'user-top-read'
].join(' ');

// Generate PKCE Code Verifier (random string 64 chars)
function generateRandomString(length = 64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  let result = '';
  const randomValues = new Uint8Array(length);
  window.crypto.getRandomValues(randomValues);
  for (let i = 0; i < length; i++) {
    result += chars[randomValues[i] % chars.length];
  }
  return result;
}

// SHA-256 hash helper
async function sha256(plain) {
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  return window.crypto.subtle.digest('SHA-256', data);
}

// Base64-URL encoder
function base64UrlEncode(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class SpotifyClient {
  constructor() {
    this.player = null;
    this.deviceId = null;
    this._loadStoredAuth();
  }

  _loadStoredAuth() {
    try {
      const stored = localStorage.getItem('spotifast_auth');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.accessToken && parsed.tokenExpiresAt > Date.now()) {
          state.auth.accessToken = parsed.accessToken;
          state.auth.tokenExpiresAt = parsed.tokenExpiresAt;
          state.auth.refreshToken = parsed.refreshToken;
          state.auth.status = 'connected';
          state.settings.demoMode = false;
        }
      }
    } catch (e) {
      console.warn('Could not restore auth session:', e);
    }
  }

  getRedirectUri(clientId) {
    const id = clientId || state.settings.clientId || 'd420a117a32841c2b3474932e49fb54b';
    // The shared public client ID d420a117a32841c2b3474932e49fb54b requires exact redirect_uri http://127.0.0.1:8989/login
    if (id === 'd420a117a32841c2b3474932e49fb54b' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') {
      return 'http://127.0.0.1:8989/login';
    }
    return `${window.location.origin}/login`;
  }

  async login() {
    const clientId = state.settings.clientId || 'd420a117a32841c2b3474932e49fb54b';
    const redirectUri = this.getRedirectUri(clientId);
    const verifier = generateRandomString(64);
    const hashed = await sha256(verifier);
    const challenge = base64UrlEncode(hashed);

    // Save verifier to both sessionStorage and localStorage for resilience across redirects
    sessionStorage.setItem('spotifast_pkce_verifier', verifier);
    localStorage.setItem('spotifast_pkce_verifier', verifier);

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SPOTIFY_SCOPES,
      show_dialog: 'true'
    });

    window.location.href = `${SPOTIFY_AUTH_URL}?${params.toString()}`;
  }

  async handleCallback() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const error = params.get('error');

    if (error) {
      console.error('Spotify Auth Error:', error);
      sessionStorage.removeItem('spotifast_pkce_verifier');
      localStorage.removeItem('spotifast_pkce_verifier');
      window.history.replaceState({}, document.title, '/');
      return false;
    }

    if (!code) return false;

    const verifier = sessionStorage.getItem('spotifast_pkce_verifier') || localStorage.getItem('spotifast_pkce_verifier');
    if (!verifier) {
      console.warn('No PKCE verifier found in storage');
      window.history.replaceState({}, document.title, '/');
      return false;
    }

    const clientId = state.settings.clientId || 'd420a117a32841c2b3474932e49fb54b';
    const redirectUri = this.getRedirectUri(clientId);

    try {
      const response = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier
        })
      });

      const data = await response.json();
      if (data.access_token) {
        state.auth.accessToken = data.access_token;
        state.auth.tokenExpiresAt = Date.now() + (data.expires_in * 1000);
        state.auth.refreshToken = data.refresh_token || null;
        state.auth.status = 'connected';
        state.settings.demoMode = false;
        saveSettings();

        localStorage.setItem('spotifast_auth', JSON.stringify({
          accessToken: state.auth.accessToken,
          tokenExpiresAt: state.auth.tokenExpiresAt,
          refreshToken: state.auth.refreshToken
        }));

        sessionStorage.removeItem('spotifast_pkce_verifier');
        localStorage.removeItem('spotifast_pkce_verifier');
        window.history.replaceState({}, document.title, '/');

        await this.loadUserProfile();
        this.initWebPlaybackSdk();
        events.emit('auth:changed', state.auth);
        return true;
      }
    } catch (err) {
      console.error('Token exchange error:', err);
    }

    sessionStorage.removeItem('spotifast_pkce_verifier');
    localStorage.removeItem('spotifast_pkce_verifier');
    window.history.replaceState({}, document.title, '/');
    return false;
  }

  logout() {
    state.auth.accessToken = null;
    state.auth.tokenExpiresAt = 0;
    state.auth.refreshToken = null;
    state.auth.status = 'demo';
    state.settings.demoMode = true;
    localStorage.removeItem('spotifast_auth');
    saveSettings();
    events.emit('auth:changed', state.auth);
  }

  async _request(endpoint, options = {}) {
    if (state.settings.demoMode || !state.auth.accessToken) {
      return null;
    }

    const headers = {
      'Authorization': `Bearer ${state.auth.accessToken}`,
      'Content-Type': 'application/json',
      ...options.headers
    };

    const res = await fetch(`${SPOTIFY_API_BASE}${endpoint}`, { ...options, headers });
    if (res.status === 401) {
      // Token expired, attempt refresh
      this.logout();
      return null;
    }
    if (res.status === 204) return null;
    return res.json();
  }

  async loadUserProfile() {
    if (state.settings.demoMode) {
      return state.auth.user;
    }
    const data = await this._request('/me');
    if (data) {
      state.auth.user = {
        id: data.id,
        displayName: data.display_name,
        product: data.product,
        country: data.country,
        avatarUrl: data.images?.[0]?.url || 'https://picsum.photos/seed/spotifast1/300/300'
      };
      events.emit('auth:user_loaded', state.auth.user);
      return state.auth.user;
    }
    return state.auth.user;
  }

  async getPlaylists() {
    if (state.settings.demoMode) {
      return DEMO_PLAYLISTS;
    }
    const data = await this._request('/me/playlists?limit=50');
    return data?.items || DEMO_PLAYLISTS;
  }

  async getPlaylist(id) {
    if (state.settings.demoMode || id.startsWith('pl')) {
      const found = DEMO_PLAYLISTS.find(p => p.id === id);
      return found || DEMO_PLAYLISTS[0];
    }
    return this._request(`/playlists/${id}`);
  }

  async getAlbum(id) {
    if (state.settings.demoMode || id.startsWith('alb')) {
      const found = DEMO_ALBUMS.find(a => a.id === id);
      if (found) {
        return {
          ...found,
          tracks: {
            items: DEMO_TRACKS.filter((_, i) => i % DEMO_ALBUMS.length === found.artistIndex)
          }
        };
      }
      return DEMO_ALBUMS[0];
    }
    return this._request(`/albums/${id}`);
  }

  async getArtist(id) {
    if (state.settings.demoMode || id.startsWith('art')) {
      const found = DEMO_ARTISTS.find(a => a.id === id);
      if (found) {
        const topTracks = DEMO_TRACKS.slice(0, 5);
        const albums = DEMO_ALBUMS.filter(al => al.artistIndex === 0 || al.id === 'alb0');
        return { ...found, top_tracks: topTracks, albums };
      }
      return DEMO_ARTISTS[0];
    }
    const [artist, topTracks, albums] = await Promise.all([
      this._request(`/artists/${id}`),
      this._request(`/artists/${id}/top-tracks?market=from_token`),
      this._request(`/artists/${id}/albums?limit=20`)
    ]);
    return { ...artist, top_tracks: topTracks?.tracks || [], albums: albums?.items || [] };
  }

  async getLikedSongs() {
    if (state.settings.demoMode) {
      return DEMO_TRACKS.slice(0, 15);
    }
    const data = await this._request('/me/tracks?limit=50');
    return data?.items?.map(i => i.track) || DEMO_TRACKS;
  }

  async search(query, type = 'track,artist,album,playlist') {
    if (!query || !query.trim()) return null;

    if (state.settings.demoMode) {
      const q = query.toLowerCase();
      const tracks = DEMO_TRACKS.filter(t => t.name.toLowerCase().includes(q) || t.artists[0]?.name.toLowerCase().includes(q));
      const artists = DEMO_ARTISTS.filter(a => a.name.toLowerCase().includes(q));
      const albums = DEMO_ALBUMS.filter(al => al.name.toLowerCase().includes(q));
      const playlists = DEMO_PLAYLISTS.filter(p => p.name.toLowerCase().includes(q));
      return { tracks: { items: tracks }, artists: { items: artists }, albums: { items: albums }, playlists: { items: playlists } };
    }

    return this._request(`/search?q=${encodeURIComponent(query)}&type=${type}&limit=20`);
  }

  initWebPlaybackSdk() {
    if (state.settings.demoMode || !state.auth.accessToken) return;

    if (!window.onSpotifyWebPlaybackSDKReady) {
      window.onSpotifyWebPlaybackSDKReady = () => {
        this._setupPlayer();
      };
      if (!document.getElementById('spotify-player-sdk')) {
        const script = document.createElement('script');
        script.id = 'spotify-player-sdk';
        script.src = 'https://sdk.scdn.co/spotify-player.js';
        script.async = true;
        document.body.appendChild(script);
      }
    } else {
      this._setupPlayer();
    }
  }

  _setupPlayer() {
    if (!window.Spotify || this.player) return;

    this.player = new window.Spotify.Player({
      name: 'Spotifast Web',
      getOAuthToken: cb => cb(state.auth.accessToken),
      volume: state.playback.volume
    });

    this.player.addListener('ready', ({ device_id }) => {
      this.deviceId = device_id;
      state.playback.activeDeviceId = device_id;
      state.playback.devices = [
        { id: device_id, name: 'Spotifast Web (This Browser)', type: 'Computer', is_active: true }
      ];
      events.emit('playback:devices', state.playback.devices);
    });

    this.player.addListener('player_state_changed', (sdkState) => {
      if (!sdkState) return;
      state.playback.isPlaying = !sdkState.paused;
      state.playback.positionMs = sdkState.position;
      state.playback.durationMs = sdkState.duration;

      const track = sdkState.track_window?.current_track;
      if (track) {
        state.playback.currentTrack = {
          id: track.id,
          name: track.name,
          uri: track.uri,
          duration_ms: track.duration_ms,
          artists: track.artists,
          album: {
            id: track.album.uri.split(':')[2],
            name: track.album.name,
            images: track.album.images
          }
        };
      }
      events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    });

    this.player.connect();
  }
}

export const spotify = new SpotifyClient();
