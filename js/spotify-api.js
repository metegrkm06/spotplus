// Spotiplus Web - Spotify Web API client (OAuth PKCE, token refresh, library, search, playback control)
// No demo data: everything comes from the signed-in Spotify account.

import { state, events, saveSettings } from './state.js';

export const DEFAULT_CLIENT_ID = 'd420a117a32841c2b3474932e49fb54b';
const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';

export const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-read-playback-position',
  'user-top-read',
  'user-library-read',
  'user-library-modify',
  'user-follow-read',
  'user-follow-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-public',
  'playlist-modify-private',
  'ugc-image-upload',
].join(' ');

export class SpotifyError extends Error {
  constructor(status, message, path = '') {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.path = path;
  }
}

function randomString(length = 64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (v) => chars[v % chars.length]).join('');
}

async function sha256(text) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
}

function b64url(buffer) {
  let bin = '';
  for (const b of new Uint8Array(buffer)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function uriId(uri) {
  return uri ? uri.split(':').pop() : null;
}

export function uriType(uri) {
  return uri ? uri.split(':')[1] : null;
}

class SpotifyClient {
  constructor() {
    this.auth = this._loadAuth();
    this._refreshing = null;
  }

  // ---------- Auth ----------
  _loadAuth() {
    try {
      const raw = localStorage.getItem('spotiplus_auth');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _saveAuth() {
    if (this.auth) {
      localStorage.setItem('spotiplus_auth', JSON.stringify(this.auth));
    } else {
      localStorage.removeItem('spotiplus_auth');
    }
  }

  get clientId() {
    return (state.settings.clientId || '').trim() || DEFAULT_CLIENT_ID;
  }

  get redirectUri() {
    return `${window.location.origin}/login`;
  }

  isSignedIn() {
    return !!(this.auth && (this.auth.refreshToken || this.auth.expiresAt > Date.now()));
  }

  async login() {
    const verifier = randomString(96);
    const challenge = b64url(await sha256(verifier));
    const stateParam = randomString(24);
    localStorage.setItem('spotiplus_pkce', JSON.stringify({ verifier, state: stateParam, clientId: this.clientId, redirectUri: this.redirectUri }));
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state: stateParam,
      scope: SCOPES,
    });
    window.location.href = `${AUTH_URL}?${params}`;
  }

  async _tokenRequest(params) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new SpotifyError(res.status, data.error_description || data.error || 'Token request failed');
    return data;
  }

  /** Finishes the sign-in if the page was opened by Spotify's redirect. Throws on failure. */
  async handleCallback() {
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code');
    const error = q.get('error');
    if (!code && !error) return false;

    const saved = JSON.parse(localStorage.getItem('spotiplus_pkce') || 'null');
    localStorage.removeItem('spotiplus_pkce');
    window.history.replaceState({}, document.title, '/');

    if (error) throw new SpotifyError(400, `Spotify refused the sign-in (${error}).`);
    if (!saved) throw new SpotifyError(400, 'Sign-in session expired. Try again.');
    if (saved.state !== q.get('state')) throw new SpotifyError(400, 'Sign-in state mismatch. Try again.');

    const data = await this._tokenRequest({
      client_id: saved.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: saved.redirectUri,
      code_verifier: saved.verifier,
    });
    this.auth = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1000,
      clientId: saved.clientId,
    };
    this._saveAuth();
    return true;
  }

  logout() {
    this.auth = null;
    this._saveAuth();
    state.auth.status = 'disconnected';
    state.auth.user = null;
    events.emit('auth:changed', state.auth);
  }

  async getToken(force = false) {
    if (!this.auth) throw new SpotifyError(401, 'Not signed in');
    if (!force && this.auth.accessToken && this.auth.expiresAt - Date.now() > 60_000) return this.auth.accessToken;
    if (!this.auth.refreshToken) throw new SpotifyError(401, 'Session expired. Sign in again.');
    if (!this._refreshing) {
      this._refreshing = this._tokenRequest({
        client_id: this.auth.clientId || this.clientId,
        grant_type: 'refresh_token',
        refresh_token: this.auth.refreshToken,
      })
        .then((data) => {
          this.auth.accessToken = data.access_token;
          this.auth.expiresAt = Date.now() + data.expires_in * 1000;
          if (data.refresh_token) this.auth.refreshToken = data.refresh_token;
          this._saveAuth();
          return this.auth.accessToken;
        })
        .finally(() => {
          this._refreshing = null;
        });
    }
    return this._refreshing;
  }

  // ---------- HTTP ----------
  async request(method, path, { query, body, retry = true } = {}) {
    const token = await this.getToken();
    let url = path.startsWith('http') ? path : API + path;
    if (query) {
      const clean = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null));
      url += (url.includes('?') ? '&' : '?') + new URLSearchParams(clean);
    }
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    if (res.status === 429 && retry) {
      await sleep((parseInt(res.headers.get('Retry-After') || '1', 10) + 0.5) * 1000);
      return this.request(method, path, { query, body, retry: false });
    }
    if (res.status === 401 && retry) {
      await this.getToken(true);
      return this.request(method, path, { query, body, retry: false });
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) throw new SpotifyError(res.status, data?.error?.message || text || res.statusText, path);
    return data;
  }

  get(path, query) {
    return this.request('GET', path, { query });
  }

  /** Follows `next` links until `max` items are collected. */
  async pageAll(path, query = {}, max = 1000, pick = (d) => d) {
    let data = pick(await this.get(path, { limit: 50, ...query }));
    const items = [...(data.items || [])];
    while (data.next && items.length < max) {
      data = pick(await this.request('GET', data.next));
      items.push(...(data.items || []));
    }
    return { items: items.slice(0, max), total: data.total ?? items.length };
  }

  // ---------- Profile & library ----------
  async me() {
    const d = await this.get('/me');
    return {
      id: d.id,
      displayName: d.display_name || d.id,
      product: d.product,
      country: d.country,
      avatarUrl: d.images?.[0]?.url || null,
    };
  }

  async myPlaylists() {
    return (await this.pageAll('/me/playlists', { fields: 'items(id,name,description,images,owner,uri,public,collaborative,followers,tracks.total),total,next' })).items.filter(Boolean);
  }

  async userProfile(userId) {
    if (!userId || userId === 'spotify') return null;
    this._userCache ??= new Map();
    if (this._userCache.has(userId)) return this._userCache.get(userId);
    try {
      const u = await this.get(`/users/${encodeURIComponent(userId)}`);
      this._userCache.set(userId, u);
      return u;
    } catch {
      this._userCache.set(userId, null);
      return null;
    }
  }

  async savedAlbums() {
    return (await this.pageAll('/me/albums')).items.map((i) => i.album).filter(Boolean);
  }

  async followedArtists() {
    const pick = (d) => d.artists;
    return (await this.pageAll('/me/following', { type: 'artist' }, 1000, pick)).items;
  }

  async savedShows() {
    return (await this.pageAll('/me/shows')).items.map((i) => i.show).filter(Boolean);
  }

  async savedTracks(offset = 0, limit = 50) {
    const d = await this.get('/me/tracks', { limit, offset });
    return { items: d.items.map((i) => ({ ...i.track, added_at: i.added_at })).filter((t) => t?.uri), total: d.total };
  }

  async recentlyPlayed() {
    const d = await this.get('/me/player/recently-played', { limit: 50 });
    const seen = new Set();
    const out = [];
    for (const i of d.items || []) {
      if (i.track && !seen.has(i.track.uri)) {
        seen.add(i.track.uri);
        out.push(i.track);
      }
    }
    return out;
  }

  async topArtists() {
    return (await this.get('/me/top/artists', { limit: 20, time_range: 'medium_term' })).items;
  }

  async topTracks() {
    return (await this.get('/me/top/tracks', { limit: 30, time_range: 'medium_term' })).items;
  }

  // ---------- Catalog ----------
  async playlist(id) {
    const meta = await this.get(`/playlists/${id}`, {
      fields: 'id,name,description,images,owner,uri,public,collaborative,followers,snapshot_id',
    });
    let res;
    try {
      res = await this.pageAll(`/playlists/${id}/items`, { limit: 100, additional_types: 'track,episode' }, 10000);
    } catch (e) {
      if (![400, 404].includes(e.status)) throw e;
      res = await this.pageAll(`/playlists/${id}/tracks`, { limit: 100, additional_types: 'track,episode' }, 10000);
    }
    const items = res.items
      .map((e) => {
        const t = e.item || e.track;
        return t && t.uri && !t.is_local ? { ...t, added_at: e.added_at, added_by: e.added_by } : null;
      })
      .filter(Boolean);
    const ownerId = meta.owner?.id?.toLowerCase() || '';
    const ownerName = meta.owner?.display_name?.toLowerCase() || '';
    const isBlend = (ownerId === 'spotify' || ownerName === 'spotify' || meta.name?.toLowerCase().includes('blend')) && meta.collaborative;
    if (isBlend || meta.collaborative) {
      const userIds = [...new Set(items.map((t) => t.added_by?.id).filter((uid) => uid && uid !== 'spotify'))];
      const profiles = await Promise.all(userIds.map((uid) => this.userProfile(uid)));
      const profileMap = new Map(userIds.map((uid, idx) => [uid, profiles[idx]]));
      for (const t of items) {
        const p = t.added_by?.id ? profileMap.get(t.added_by.id) : null;
        if (p) {
          t.added_by = { ...t.added_by, display_name: p.display_name || t.added_by.id, images: p.images || [] };
        }
      }
    }
    return { ...meta, trackItems: items, total: res.total, isBlend };
  }

  async album(id) {
    const a = await this.get(`/albums/${id}`);
    let tracks = a.tracks.items;
    if (a.tracks.next) {
      const rest = await this.pageAll(`/albums/${id}/tracks`, { offset: tracks.length });
      tracks = [...tracks, ...rest.items];
    }
    const slim = { id: a.id, name: a.name, uri: a.uri, images: a.images };
    return { ...a, trackItems: tracks.map((t) => ({ ...t, album: slim })) };
  }

  async artist(id) {
    const [artist, albums, top] = await Promise.all([
      this.get(`/artists/${id}`),
      this.pageAll(`/artists/${id}/albums`, { include_groups: 'album,single', limit: 50 }, 100).catch(() => ({ items: [] })),
      this.get(`/artists/${id}/top-tracks`).then((d) => d.tracks).catch(() => []),
    ]);
    return { ...artist, albums: albums.items, topTracks: top };
  }

  async show(id) {
    const [show, eps] = await Promise.all([
      this.get(`/shows/${id}`),
      this.pageAll(`/shows/${id}/episodes`, { limit: 50 }, 300),
    ]);
    return { ...show, episodeItems: eps.items.map((e) => ({ ...e, show: { id: show.id, name: show.name, images: show.images } })) };
  }

  async search(q, limit = 10) {
    return this.get('/search', { q, type: 'track,artist,album,playlist,show', limit });
  }

  // ---------- Playlist Creation & Management ----------
  async createPlaylist(name, { description = '', isPublic = false } = {}) {
    const cleanName = (name || '').trim() || 'My SpotiPlus Playlist';
    const body = {
      name: cleanName,
      description: (description || '').trim(),
      public: Boolean(isPublic),
    };
    let created;
    try {
      const userId = state.auth.user?.id || (await this.me())?.id;
      if (userId) {
        created = await this.request('POST', `/users/${encodeURIComponent(userId)}/playlists`, { body });
      } else {
        created = await this.request('POST', '/me/playlists', { body });
      }
    } catch {
      created = await this.request('POST', '/me/playlists', { body });
    }
    if (created && created.id) {
      state.library.playlists = [created, ...(state.library.playlists || []).filter((p) => p.id !== created.id)];
      events.emit('library:loaded');
    }
    return created;
  }

  async addTracksToPlaylist(playlistId, uris) {
    const uriList = (Array.isArray(uris) ? uris : [uris]).filter(Boolean);
    if (!playlistId || !uriList.length) return null;
    try {
      return await this.request('POST', `/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        body: { uris: uriList },
      });
    } catch {
      return await this.request('POST', `/playlists/${encodeURIComponent(playlistId)}/items`, {
        body: { uris: uriList },
      });
    }
  }

  async removeTracksFromPlaylist(playlistId, uris) {
    const uriList = (Array.isArray(uris) ? uris : [uris]).filter(Boolean);
    if (!playlistId || !uriList.length) return null;
    const tracks = uriList.map((uri) => ({ uri }));
    return await this.request('DELETE', `/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      body: { tracks },
    });
  }

  async unfollowPlaylist(playlistId) {
    if (!playlistId) return;
    await this.request('DELETE', `/playlists/${encodeURIComponent(playlistId)}/followers`);
    state.library.playlists = (state.library.playlists || []).filter((p) => p.id !== playlistId);
    events.emit('library:loaded');
  }

  async uploadPlaylistCoverImage(playlistId, base64Jpeg) {
    if (!playlistId || !base64Jpeg) return false;
    const cleanBase64 = base64Jpeg.replace(/^data:image\/[a-zA-Z0-9.+_-]+;base64,/, '');
    try {
      const token = await this.getToken();
      const res = await fetch(`${API}/playlists/${encodeURIComponent(playlistId)}/images`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'image/jpeg',
        },
        body: cleanBase64,
      });
      return res.ok;
    } catch (e) {
      console.warn('Spotify cover image upload error:', e);
      return false;
    }
  }

  // ---------- Saved state ----------
  async checkSaved(uris) {
    const out = {};
    const trackUris = uris.filter((u) => uriType(u) === 'track');
    for (let i = 0; i < trackUris.length; i += 40) {
      const chunk = trackUris.slice(i, i + 40);
      let flags;
      try {
        flags = await this.get('/me/library/contains', { uris: chunk.join(',') });
      } catch {
        try {
          flags = await this.get('/me/tracks/contains', { ids: chunk.map(uriId).join(',') });
        } catch {
          flags = [];
        }
      }
      chunk.forEach((u, idx) => {
        if (flags[idx] !== undefined) out[u] = !!flags[idx];
      });
    }
    return out;
  }

  async setSaved(uri, saved) {
    const method = saved ? 'PUT' : 'DELETE';
    try {
      await this.request(method, '/me/library', { query: { uris: uri } });
    } catch (e) {
      if (![400, 404, 405].includes(e.status)) throw e;
      await this.request(method, '/me/tracks', { query: { ids: uriId(uri) } });
    }
    state.liked.set(uri, saved);
  }

  // ---------- Player ----------
  devices() {
    return this.get('/me/player/devices').then((d) => d.devices || []);
  }

  playerState() {
    return this.get('/me/player', { additional_types: 'track,episode' });
  }

  queueInfo() {
    return this.get('/me/player/queue');
  }

  addToQueue(uri) {
    return this.request('POST', '/me/player/queue', { query: { uri, device_id: this.target() } });
  }

  target() {
    return state.playback.activeDeviceId || state.playback.deviceId || undefined;
  }

  transfer(deviceId, play = true) {
    return this.request('PUT', '/me/player', { body: { device_ids: [deviceId], play } });
  }

  play({ contextUri, uris, offset, positionMs } = {}) {
    const body = {};
    if (contextUri) body.context_uri = contextUri;
    if (uris) body.uris = uris;
    if (offset !== undefined) body.offset = typeof offset === 'number' ? { position: offset } : { uri: offset };
    if (positionMs) body.position_ms = positionMs;
    return this.request('PUT', '/me/player/play', { query: { device_id: this.target() }, body: Object.keys(body).length ? body : undefined });
  }

  pause() {
    return this.request('PUT', '/me/player/pause', { query: { device_id: this.target() } });
  }

  next() {
    return this.request('POST', '/me/player/next', { query: { device_id: this.target() } });
  }

  previous() {
    return this.request('POST', '/me/player/previous', { query: { device_id: this.target() } });
  }

  seek(ms) {
    return this.request('PUT', '/me/player/seek', { query: { position_ms: Math.floor(ms), device_id: this.target() } });
  }

  setVolume(percent) {
    return this.request('PUT', '/me/player/volume', { query: { volume_percent: Math.round(percent), device_id: this.target() } });
  }

  setShuffle(on) {
    return this.request('PUT', '/me/player/shuffle', { query: { state: on, device_id: this.target() } });
  }

  setRepeat(mode) {
    return this.request('PUT', '/me/player/repeat', { query: { state: mode === 'off' ? 'off' : mode, device_id: this.target() } });
  }

  // ---------- Web Playback SDK ----------
  initWebPlayer() {
    if (this.player || document.getElementById('spotify-player-sdk')) return;
    window.onSpotifyWebPlaybackSDKReady = () => this._createPlayer();
    const s = document.createElement('script');
    s.id = 'spotify-player-sdk';
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.async = true;
    document.body.appendChild(s);
  }

  _createPlayer() {
    const devName = (state.settings.deviceName || '').trim() || 'SpotiPlus Web';
    this.player = new window.Spotify.Player({
      name: devName,
      getOAuthToken: (cb) => this.getToken().then(cb).catch(() => cb('')),
      volume: state.playback.volume,
    });
    const err = (kind) => ({ message }) => events.emit('player:error', { kind, message });
    this.player.addListener('initialization_error', err('initialization'));
    this.player.addListener('authentication_error', err('authentication'));
    this.player.addListener('account_error', err('account'));
    this.player.addListener('playback_error', err('playback'));
    this.player.addListener('ready', ({ device_id }) => {
      state.playback.deviceId = device_id;
      events.emit('player:ready', device_id);
    });
    this.player.addListener('not_ready', () => {
      state.playback.deviceId = null;
      events.emit('player:not_ready');
    });
    this.player.addListener('player_state_changed', (s) => events.emit('player:state', s));
    this.player.connect();
  }

  async updateDeviceName(newName) {
    const name = (newName || '').trim() || 'SpotiPlus Web';
    if (!this.player) return;
    if (typeof this.player.setName === 'function') {
      try {
        await this.player.setName(name);
        return;
      } catch {}
    }
    try { this.player.disconnect(); } catch {}
    this.player = null;
    this._createPlayer();
  }

  activateElement() {
    this.player?.activateElement?.();
  }
}

export const spotify = new SpotifyClient();
