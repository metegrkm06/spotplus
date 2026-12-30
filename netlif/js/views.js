// SpotiPlus Web - Views: every page is rendered from the signed-in account's real Spotify data.

import { state, events, navigateTo, saveSettings, toast } from './state.js';
import { spotify, uriId, uriType, DEFAULT_CLIENT_ID } from './spotify-api.js';
import { audio } from './audio-engine.js';
import { openSettingsScannerModal, openCodeModal } from './qr-pair.js';
import {
  EQ_BANDS,
  EQ_PRESETS,
  WINAMP_PRESET_COUNT,
  formatHz,
  bandsMatch,
  drawEqCurve,
} from './eq-engine.js';
import {
  fetchLinerLyrics,
  selectTrackProvider,
  linerClock,
  applyLyricsOffset,
  calcWordProgress,
  computeActiveLineIndices,
  getTrackOffset,
  saveTrackOffset,
  lyricsCache,
} from './lyrics-engine.js';

const PLACEHOLDER =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><rect width='300' height='300' fill='%231d2127'/><text x='150' y='168' font-size='90' text-anchor='middle' fill='%236e7784'>♪</text></svg>";

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function getPlaylistCustomCover(playlistId) {
  if (!playlistId) return null;
  try {
    return localStorage.getItem(`spotiplus_playlist_cover_${playlistId}`) || null;
  } catch {
    return null;
  }
}

export function pickImage(images, min = 300, playlistId = null) {
  if (playlistId) {
    const custom = getPlaylistCustomCover(playlistId);
    if (custom) return custom;
  }
  if (!images?.length) return PLACEHOLDER;
  const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sorted.find((i) => (i.width || 0) >= min) || sorted[sorted.length - 1]).url;
}

export function formatDuration(ms) {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, '');
const PLAY_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const SHUFFLE_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>';
const HEART_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"></path></svg>';
const QUEUE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="6" x2="15" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="11" y2="18"/><line x1="18" y1="14" x2="18" y2="22"/><line x1="14" y1="18" x2="22" y2="18"/></svg>';

const loading = () => '<div class="loading"><div class="spinner"></div></div>';

function card({ image, title, sub = '', nav, playContext, playUri, round = false }) {
  return `
    <div class="media-card" ${nav ? `data-nav="${esc(nav)}"` : ''}>
      <div class="card-cover-wrap ${round ? 'round' : ''}">
        <img src="${esc(image)}" alt="" class="card-cover-img" loading="lazy" />
        ${
          playContext || playUri
            ? `<button class="play-btn-circle" ${playContext ? `data-play-context="${esc(playContext)}"` : `data-play-uri="${esc(playUri)}"`} title="Play">${PLAY_SVG}</button>`
            : ''
        }
      </div>
      <h3 class="card-title">${esc(title)}</h3>
      <p class="card-desc">${esc(sub)}</p>
    </div>`;
}

const playlistCard = (p) =>
  card({
    image: pickImage(p.images, 300, p.id),
    title: p.name,
    sub: stripHtml(p.description) || `By ${p.owner?.display_name || 'Spotify'}`,
    nav: `playlist:${p.id}`,
    playContext: p.uri,
  });
const albumCard = (a) =>
  card({
    image: pickImage(a.images),
    title: a.name,
    sub: `${(a.release_date || '').slice(0, 4)} • ${a.artists?.map((x) => x.name).join(', ') || a.album_type || ''}`,
    nav: `album:${a.id}`,
    playContext: a.uri,
  });
const artistCard = (a) =>
  card({ image: pickImage(a.images), title: a.name, sub: 'Artist', nav: `artist:${a.id}`, playContext: a.uri, round: true });
const showCard = (s) =>
  card({ image: pickImage(s.images), title: s.name, sub: s.publisher || 'Podcast', nav: `show:${s.id}`, playContext: s.uri });
const trackCard = (t) =>
  card({
    image: pickImage(t.album?.images),
    title: t.name,
    sub: t.artists?.map((a) => a.name).join(', '),
    nav: t.album?.id ? `album:${t.album.id}` : null,
    playUri: t.uri,
  });

const grid = (items) => `<div class="shelf-cards-row">${items.join('')}</div>`;
const section = (title, body, sub = '') =>
  `<section class="shelf-section"><div class="shelf-header"><h2 class="shelf-title">${esc(title)}</h2>${sub ? `<span class="shelf-subtitle">${esc(sub)}</span>` : ''}</div>${body}</section>`;

function errorPanel(e) {
  const status = e?.status;
  let hint = '';
  if (status === 403) {
    hint = `Spotify rejected this request. The built-in Client ID belongs to a Spotify "development mode" app that only allowlisted accounts can use. Create your own free app (see <b>Settings → Spotify app</b>) and sign in with it.`;
  } else if (status === 401) {
    hint = 'Your session expired. Sign out in Settings and sign in again.';
  } else if (status === 429) {
    hint = 'Spotify is rate limiting requests. Wait a few seconds and retry.';
  }
  return `
    <div class="view-content"><div class="error-panel">
      <h2>Couldn't load this page</h2>
      <p class="error-msg">${esc(e?.message || String(e))}${status ? ` (HTTP ${status})` : ''}</p>
      ${hint ? `<p class="error-hint">${hint}</p>` : ''}
      <div class="error-actions">
        <button class="settings-btn btn-primary" data-retry>Retry</button>
        <button class="settings-btn" data-nav="settings:">Open settings</button>
      </div>
    </div></div>`;
}

export async function fetchLyrics(track) {
  return fetchLinerLyrics(track);
}

export class ViewManager {
  constructor() {
    this.container = null;
    this.renderId = 0;
    this.tables = [];
    this.lyrics = null;
    this.lyricsIdx = -1;
    this.lyricsCache = lyricsCache;
  }

  attach(container) {
    this.container = container;
    container.addEventListener('click', (e) => this._onClick(e));
    container.addEventListener('dblclick', (e) => this._onDblClick(e));

    events.on('playback:progress', ({ positionMs }) => this._syncLyrics(positionMs));
    linerClock.subscribe((estimatedMs) => {
      if (state.currentPage.type === 'lyrics') {
        this._syncLyrics(estimatedMs);
      }
    });
    events.on('playback:track', () => {
      if (state.currentPage.type === 'lyrics') this.render(state.currentPage);
      this._markPlaying();
    });
    events.on('playback:state', () => this._markPlaying());
    events.on('queue:changed', () => {
      if (state.currentPage.type === 'queue' && !this._fetchingQueue) this.render(state.currentPage);
    });
    events.on('liked:changed', () => this._refreshHearts());
  }

  // ---------- routing ----------
  async render(page) {
    if (!this.container) return;
    const id = ++this.renderId;
    this.tables = [];
    this.lyrics = null;
    this.container.innerHTML = `<div class="view-content">${loading()}</div>`;
    this.container.scrollTop = 0;
    try {
      const html = await this._build(page);
      if (id !== this.renderId) return;
      this.container.innerHTML = html.html;
      html.after?.();
      this._markPlaying();
      this._refreshHearts();
    } catch (e) {
      if (id !== this.renderId) return;
      console.error(e);
      this.container.innerHTML = errorPanel(e);
    }
  }

  async _build(page) {
    switch (page.type) {
      case 'home': return this.home();
      case 'search': return this.search();
      case 'playlist': return this.playlist(page.id);
      case 'album': return this.album(page.id);
      case 'artist': return this.artist(page.id);
      case 'show': return this.show(page.id);
      case 'liked': return this.liked();
      case 'albums': return this.savedAlbums();
      case 'artists': return this.followedArtists();
      case 'podcasts': return this.savedShows();
      case 'queue': return this.queue();
      case 'lyrics': return this.lyricsView();
      case 'settings': return this.settings();
      default: return this.home();
    }
  }

  // ---------- delegated events ----------
  _onClick(e) {
    const t = e.target;
    if (t.closest('[data-retry]')) return this.render(state.currentPage);

    const playCtx = t.closest('[data-play-context]');
    if (playCtx) {
      e.stopPropagation();
      const total = Number(playCtx.dataset.totalTracks || 0);
      audio.playContext(playCtx.dataset.playContext, undefined, total).catch(() => {});
      return;
    }
    const shuffleCtx = t.closest('[data-shuffle-context]');
    if (shuffleCtx) {
      e.stopPropagation();
      const total = Number(shuffleCtx.dataset.totalTracks || 0);
      audio.shufflePlayContext(shuffleCtx.dataset.shuffleContext, total).catch(() => {});
      return;
    }
    const playUri = t.closest('[data-play-uri]');
    if (playUri) {
      e.stopPropagation();
      audio.playUris([playUri.dataset.playUri]).catch(() => {});
      return;
    }

    const rowPlay = t.closest('.row-play');
    if (rowPlay) return this._playRow(rowPlay.closest('.track-row'));
    const like = t.closest('.row-like');
    if (like) {
      e.stopPropagation();
      const { track } = this._rowTrack(like.closest('.track-row'));
      return audio.toggleLike(track);
    }
    const q = t.closest('.row-queue');
    if (q) {
      e.stopPropagation();
      const { track } = this._rowTrack(q.closest('.track-row'));
      spotify
        .addToQueue(track.uri)
        .then(() => {
          toast(`Added "${track.name}" to the queue`, 'info', 2500);
          audio.refreshQueue();
        })
        .catch((err) => toast(`Could not add to queue: ${err.message}`, 'error'));
      return;
    }

    const nav = t.closest('[data-nav]');
    if (nav) {
      const raw = nav.dataset.nav;
      const i = raw.indexOf(':');
      navigateTo(raw.slice(0, i), raw.slice(i + 1) || null);
    }
  }

  _onDblClick(e) {
    const row = e.target.closest('.track-row');
    if (row && !e.target.closest('[data-nav]')) this._playRow(row);
  }

  _rowTrack(row) {
    const table = this.tables[+row.closest('table').dataset.table];
    return { table, track: table.tracks[+row.dataset.i], index: +row.dataset.i };
  }

  _playRow(row) {
    const { table, track, index } = this._rowTrack(row);
    if (table.contextUri) audio.playContext(table.contextUri, track.uri).catch(() => {});
    else audio.playUris(table.tracks.map((t) => t.uri), index).catch(() => {});
  }

  _markPlaying() {
    const uri = state.playback.currentTrack?.uri;
    this.container?.querySelectorAll('.track-row').forEach((row) => {
      const table = this.tables[+row.closest('table')?.dataset.table];
      const t = table?.tracks[+row.dataset.i];
      row.classList.toggle('playing', !!uri && t?.uri === uri);
    });
  }

  async _refreshHearts() {
    if (!this.container) return;
    const rows = [...this.container.querySelectorAll('.track-row')];
    const need = new Set();
    for (const row of rows) {
      const t = this.tables[+row.closest('table').dataset.table]?.tracks[+row.dataset.i];
      if (t && uriType(t.uri) === 'track' && !state.liked.has(t.uri)) need.add(t.uri);
    }
    if (need.size) {
      const result = await spotify.checkSaved([...need]);
      for (const [u, v] of Object.entries(result)) state.liked.set(u, v);
    }
    for (const row of rows) {
      const t = this.tables[+row.closest('table').dataset.table]?.tracks[+row.dataset.i];
      row.querySelector('.row-like')?.classList.toggle('liked', !!(t && state.liked.get(t.uri)));
    }
  }

  // ---------- shared builders ----------
  trackTable(tracks, { contextUri = null, album = true, art = true, date = false, description = false, isBlend = false } = {}) {
    const n = this.tables.push({ tracks, contextUri }) - 1;
    const currentUserId = state.auth.user?.id;
    const rows = tracks
      .map((t, i) => {
        const artists = (t.artists || [])
          .map((a) => (a.id ? `<a data-nav="artist:${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name)))
          .join(', ');
        const isTrack = uriType(t.uri) === 'track';
        const addedBy = t.added_by;
        const isCurrentUserAdded = addedBy?.id === currentUserId;
        const blendContributor = isBlend && addedBy ? `
          <td class="col-blend" style="width:72px;text-align:center">
            <div class="blend-contributor" title="${esc(addedBy.display_name || 'Unknown')}">
              ${addedBy.images?.length ? `<img src="${esc(pickImage(addedBy.images, 32))}" class="blend-avatar" alt="" />` : `
                <div class="blend-avatar placeholder" style="background: ${this._hashColor(addedBy.id || addedBy.display_name || 'unknown')}"></div>
              `}
              ${isCurrentUserAdded ? `<span class="blend-you-badge">You</span>` : ''}
            </div>
          </td>` : '';
        return `
        <tr class="track-row" data-i="${i}" data-uri="${esc(t.uri || '')}" data-name="${esc(t.name || '')}" data-artist="${esc(t.artists?.[0]?.name || '')}" data-artist-id="${esc(t.artists?.[0]?.id || '')}" data-album="${esc(t.album?.name || '')}" data-album-id="${esc(t.album?.id || '')}">
          <td class="col-num"><span class="num">${i + 1}</span><button class="row-play" title="Play">${PLAY_SVG}</button></td>
          <td class="col-title">
            ${art ? `<img src="${esc(pickImage(t.album?.images, 64))}" class="track-thumb" loading="lazy" />` : ''}
            <div class="track-names">
              <span class="track-name">${esc(t.name)}${t.explicit ? ' <span class="explicit">E</span>' : ''}</span>
              <span class="track-artist">${description ? esc(stripHtml(t.description).slice(0, 140)) : artists}</span>
            </div>
          </td>
          ${album ? `<td class="col-album">${t.album?.id ? `<a data-nav="album:${esc(t.album.id)}">${esc(t.album.name)}</a>` : esc(t.album?.name || '')}</td>` : ''}
          ${date ? `<td class="col-date">${t.added_at || t.release_date ? esc(new Date(t.added_at || t.release_date).toLocaleDateString()) : ''}</td>` : ''}
          ${blendContributor}
          <td class="col-actions">
            ${isTrack ? `<button class="row-like" title="Save to Liked Songs">${HEART_SVG}</button>` : ''}
            <button class="row-queue" title="Add to queue">${QUEUE_SVG}</button>
          </td>
          <td class="col-dur">${formatDuration(t.duration_ms)}</td>
        </tr>`;
      })
      .join('');
    const blendHeader = isBlend ? '<th style="width:72px">Added by</th>' : '';
    return `
      <div class="track-table-container"><table class="track-table" data-table="${n}">
        <thead><tr><th style="width:56px;text-align:center">#</th><th>Title</th>${album ? '<th>Album</th>' : ''}${date ? '<th style="width:130px">Date</th>' : ''}${blendHeader}<th style="width:80px"></th><th style="width:70px;text-align:right">Time</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  _hashColor(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 65%, 45%)`;
  }

  hero({ type, title, image, desc = '', meta = '', round = false, playContext = null, editableCover = false, playlistId = null, totalTracks = 0 }) {
    const coverInner = `
      <img src="${esc(image)}" alt="" class="hero-cover-img ${round ? 'round' : ''}" />
      ${editableCover ? `
        <div class="hero-cover-edit-badge" title="Change playlist cover photo">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span>Change Cover</span>
        </div>
      ` : ''}
    `;

    return `
      <div class="hero-header">
        ${editableCover ? `<div class="hero-cover-wrap editable" data-edit-playlist-cover="${esc(playlistId || '')}">${coverInner}</div>` : `<div class="hero-cover-wrap">${coverInner}</div>`}
        <div class="hero-info">
          <span class="hero-type">${esc(type)}</span>
          <h1 class="hero-title">${esc(title)}</h1>
          ${desc ? `<p class="hero-desc">${esc(desc)}</p>` : ''}
          <div class="hero-meta">${meta}</div>
        </div>
      </div>
      ${playContext ? `<div class="view-action-bar">
        <button class="play-btn-circle-lg" data-play-context="${esc(playContext)}" data-total-tracks="${totalTracks}" title="Play">${PLAY_SVG.replace('width="20" height="20"', 'width="26" height="26"')}</button>
        <button class="shuffle-btn-circle" data-shuffle-context="${esc(playContext)}" data-total-tracks="${totalTracks}" title="Shuffle play all songs">${SHUFFLE_SVG}</button>
      </div>` : ''}`;
  }

  greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  }

  // ---------- pages ----------
  async home() {
    const [recent, topArtists, topTracks] = await Promise.allSettled([
      spotify.recentlyPlayed(),
      spotify.topArtists(),
      spotify.topTracks(),
    ]);
    const playlists = state.library.playlists;
    const name = state.auth.user?.displayName || '';

    const quick = [
      `<div class="quick-pick-card" data-nav="liked:"><div class="quick-pick-img liked-mini">♥</div><span class="quick-pick-title">Liked Songs</span></div>`,
      `<div class="quick-pick-card" data-create-playlist="1"><div class="quick-pick-img liked-mini" style="background:linear-gradient(135deg,#1ed760,#0d7a36);font-size:20px;">＋</div><span class="quick-pick-title">Create Playlist</span></div>`,
      ...playlists.slice(0, 4).map(
        (p) => `<div class="quick-pick-card" data-nav="playlist:${esc(p.id)}">
          <img src="${esc(pickImage(p.images, 64, p.id))}" class="quick-pick-img" alt="" />
          <span class="quick-pick-title">${esc(p.name)}</span>
          <button class="play-btn-circle" data-play-context="${esc(p.uri)}" title="Play">${PLAY_SVG}</button></div>`
      ),
    ].join('');

    let body = `<h1 class="view-heading">${this.greeting()}${name ? `, ${esc(name)}` : ''}</h1><div class="quick-picks-grid">${quick}</div>`;
    if (recent.status === 'fulfilled' && recent.value.length)
      body += section('Recently played', grid(recent.value.slice(0, 12).map(trackCard)));
    if (playlists.length) body += section('Your playlists', grid(playlists.slice(0, 18).map(playlistCard)));
    if (topArtists.status === 'fulfilled' && topArtists.value.length)
      body += section('Your top artists', grid(topArtists.value.slice(0, 12).map(artistCard)), 'Last 6 months');

    let tableTracks = [];
    if (topTracks.status === 'fulfilled' && topTracks.value.length) tableTracks = topTracks.value;
    if (tableTracks.length) {
      body += `<section class="shelf-section"><div class="shelf-header"><h2 class="shelf-title">Your top tracks</h2><span class="shelf-subtitle">Last 6 months</span></div>${this.trackTable(tableTracks.slice(0, 20), { art: true })}</section>`;
    }

    const allFailed = [recent, topArtists, topTracks].every((r) => r.status === 'rejected');
    if (allFailed && !playlists.length) throw recent.reason;
    return { html: `<div class="view-content view-home">${body}</div>` };
  }

  async search() {
    const q = state.ui.searchQuery.trim();
    if (!q) {
      return {
        html: `<div class="view-content view-search"><h1 class="view-heading">Search</h1><p class="empty-msg">Search Spotify's full catalogue: songs, artists, albums, playlists and podcasts — or paste a Spotify playlist / Blend link.</p></div>`,
      };
    }
    const plMatch = q.match(/(?:open\.spotify\.com\/playlist\/|spotify:playlist:)([A-Za-z0-9]+)/);
    if (plMatch) {
      navigateTo('playlist', plMatch[1]);
      return { html: loading() };
    }
    const r = await spotify.search(q);
    const tracks = (r.tracks?.items || []).filter(Boolean);
    const artists = (r.artists?.items || []).filter(Boolean);
    const albums = (r.albums?.items || []).filter(Boolean);
    const playlists = (r.playlists?.items || []).filter(Boolean);
    const shows = (r.shows?.items || []).filter(Boolean);
    let body = `<h1 class="view-heading">Results for “${esc(q)}”</h1>`;
    if (tracks.length) body += `<section class="shelf-section"><h2 class="shelf-title">Songs</h2>${this.trackTable(tracks)}</section>`;
    if (artists.length) body += section('Artists', grid(artists.map(artistCard)));
    if (albums.length) body += section('Albums', grid(albums.map(albumCard)));
    if (playlists.length) body += section('Playlists', grid(playlists.map(playlistCard)));
    if (shows.length) body += section('Podcasts', grid(shows.map(showCard)));
    if (!tracks.length && !artists.length && !albums.length && !playlists.length && !shows.length)
      body += '<p class="empty-msg">Nothing found.</p>';
    return { html: `<div class="view-content view-search">${body}</div>` };
  }

  async playlist(id) {
    const p = await spotify.playlist(id);
    const isOwner = p.owner?.id === state.auth.user?.id || p.collaborative || p.can_modify;
    const isBlend = p.isBlend === true || (p.owner?.id === 'spotify' && p.collaborative);
    // Also show contributors for any playlist where tracks have added_by data
    const hasContributors = p.trackItems.some(t => t.added_by);
    const showContributors = isBlend || hasContributors;
    const totalMs = p.trackItems.reduce((a, t) => a + (t.duration_ms || 0), 0);
    const ownerName = isBlend ? 'Spotify Blend' : (p.owner?.display_name || 'Spotify');
    const meta = `<strong>${esc(ownerName)}</strong><span class="meta-dot">•</span>${p.total} songs${totalMs ? `, ${Math.round(totalMs / 60000)} min` : ''}${p.followers?.total ? `<span class="meta-dot">•</span>${p.followers.total.toLocaleString()} likes` : ''}`;
    const more = p.total > p.trackItems.length ? `<p class="empty-msg">Showing the first ${p.trackItems.length} of ${p.total} songs.</p>` : '';
    return {
      html: `<div class="view-content">${this.hero({ type: isBlend ? 'BLEND' : 'PLAYLIST', title: p.name, image: pickImage(p.images, 300, p.id), desc: stripHtml(p.description), meta, playContext: p.uri, editableCover: isOwner, playlistId: p.id, totalTracks: p.total })}${this.trackTable(p.trackItems, { contextUri: p.uri, date: true, isBlend: showContributors })}${more}</div>`,
    };
  }

  async album(id) {
    const a = await spotify.album(id);
    const artists = (a.artists || []).map((x) => `<a data-nav="artist:${esc(x.id)}"><strong>${esc(x.name)}</strong></a>`).join(', ');
    const meta = `${artists}<span class="meta-dot">•</span>${esc((a.release_date || '').slice(0, 4))}<span class="meta-dot">•</span>${a.total_tracks} songs`;
    return {
      html: `<div class="view-content">${this.hero({ type: (a.album_type || 'album').toUpperCase(), title: a.name, image: pickImage(a.images), meta, playContext: a.uri })}${this.trackTable(a.trackItems, { contextUri: a.uri, album: false, art: false })}${a.label ? `<p class="copyright">${esc(a.label)}</p>` : ''}</div>`,
    };
  }

  async artist(id) {
    const a = await spotify.artist(id);
    const meta = `${(a.followers?.total || 0).toLocaleString()} followers${a.genres?.length ? `<span class="meta-dot">•</span>${esc(a.genres.slice(0, 3).join(', '))}` : ''}`;
    let body = this.hero({ type: 'ARTIST', title: a.name, image: pickImage(a.images), meta, round: true, playContext: a.uri });
    if (a.topTracks.length)
      body += `<section class="artist-section"><h2 class="section-title">Popular</h2>${this.trackTable(a.topTracks.slice(0, 10), { album: false })}</section>`;
    const albums = a.albums.filter((x) => x.album_type === 'album');
    const singles = a.albums.filter((x) => x.album_type !== 'album');
    if (albums.length) body += section('Albums', grid(albums.map(albumCard)));
    if (singles.length) body += section('Singles & EPs', grid(singles.map(albumCard)));
    return { html: `<div class="view-content view-artist">${body}</div>` };
  }

  async show(id) {
    const s = await spotify.show(id);
    const meta = `<strong>${esc(s.publisher)}</strong><span class="meta-dot">•</span>${s.total_episodes} episodes`;
    return {
      html: `<div class="view-content">${this.hero({ type: 'PODCAST', title: s.name, image: pickImage(s.images), desc: stripHtml(s.description).slice(0, 400), meta, playContext: s.uri })}${this.trackTable(s.episodeItems, { contextUri: s.uri, album: false, art: false, date: true, description: true })}</div>`,
    };
  }

  async liked() {
    const first = await spotify.savedTracks(0, 50);
    const all = [...first.items];
    const html = () => `
      <div class="view-content view-liked">
        <div class="hero-header">
          <div class="liked-cover-art"><svg width="64" height="64" viewBox="0 0 24 24" fill="#fff"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></div>
          <div class="hero-info"><span class="hero-type">PLAYLIST</span><h1 class="hero-title">Liked Songs</h1>
          <div class="hero-meta"><strong>${esc(state.auth.user?.displayName || '')}</strong><span class="meta-dot">•</span>${first.total} songs</div></div>
        </div>
        <div class="view-action-bar">
          <button class="play-btn-circle-lg" id="liked-play" title="Play">${PLAY_SVG.replace('width="20" height="20"', 'width="26" height="26"')}</button>
          <button class="shuffle-btn-circle" id="liked-shuffle" title="Shuffle play all Liked Songs">${SHUFFLE_SVG}</button>
          <button class="shuffle-btn-circle" id="liked-heart-easter" title="Liked Songs" style="background:transparent;border:1px solid rgba(255,255,255,0.16);color:var(--color-accent);width:44px;height:44px">${HEART_SVG.replace('width="16" height="16"', 'width="22" height="22"')}</button>
        </div>
        <div id="liked-table">${this.trackTable(all, { date: true })}</div>
        ${all.length < first.total ? `<p id="liked-auto-status" class="empty-msg">Loading all songs (${all.length} / ${first.total})…</p>` : ''}
        <div id="liked-stats-panel" class="hidden"></div>
      </div>`;
    return {
      html: html(),
      after: () => {
        let loadingPromise = null;
        const loadAllRemaining = () => {
          if (loadingPromise) return loadingPromise;
          loadingPromise = (async () => {
            while (all.length < first.total && state.currentPage.type === 'liked') {
              try {
                const next = await spotify.savedTracks(all.length, 50);
                if (!next.items?.length) break;
                all.push(...next.items);
                const tableWrap = document.getElementById('liked-table');
                const tableEl = tableWrap?.querySelector('table');
                if (!tableEl) break;
                const idx = +tableEl.dataset.table;
                this.tables[idx] = { tracks: all, contextUri: null };
                tableWrap.innerHTML = this.trackTable(all, { date: true }).replace(/data-table="\d+"/, `data-table="${idx}"`);
                this.tables.pop();
                this._markPlaying();
                this._refreshHearts();
                const statusEl = document.getElementById('liked-auto-status');
                if (statusEl) {
                  if (all.length >= first.total) statusEl.remove();
                  else statusEl.textContent = `Loading all songs (${all.length} / ${first.total})…`;
                }
              } catch (e) {
                console.warn('Auto-load liked songs paused:', e);
                break;
              }
            }
            document.getElementById('liked-auto-status')?.remove();
          })();
          return loadingPromise;
        };

        if (all.length < first.total) {
          loadAllRemaining();
        }

        document.getElementById('liked-play')?.addEventListener('click', async () => {
          if (state.playback.shuffle && all.length < first.total) {
            toast(`Loading all ${first.total} songs for shuffle…`, 'info', 2000);
            await loadAllRemaining();
          }
          audio.playUris(all.map((t) => t.uri), 0, { respectShuffle: true }).catch(() => {});
        });

        document.getElementById('liked-shuffle')?.addEventListener('click', async () => {
          if (all.length < first.total) {
            toast(`Loading all ${first.total} songs for shuffle…`, 'info', 2200);
            await loadAllRemaining();
          }
          audio.shufflePlayUris(all.map((t) => t.uri)).catch(() => {});
        });

        // Easter egg: 5 clicks on heart button reveals LISTENING HISTORY stats panel
        let heartClicks = 0;
        let heartClickTimer = null;
        document.getElementById('liked-heart-easter')?.addEventListener('click', async () => {
          heartClicks++;
          clearTimeout(heartClickTimer);
          heartClickTimer = setTimeout(() => { heartClicks = 0; }, 1500);

          if (heartClicks === 5) {
            heartClicks = 0;
            const btn = document.getElementById('liked-heart-easter');
            if (btn) {
              btn.style.animation = 'heart-break 0.6s ease';
              setTimeout(() => { btn.style.animation = ''; }, 600);
            }
            await this._showListeningStatsPanel();
          }
        });
      },
    };
  }

  async _showListeningStatsPanel() {
    const panel = document.getElementById('liked-stats-panel');
    panel.classList.remove('hidden');
    panel.innerHTML = '<div class="stats-loading"><div class="spinner"></div><p>Loading your listening history…</p></div>';
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });

    try {
      // Fetch top tracks/artists for all time ranges
      const [shortTracks, medTracks, longTracks, shortArtists, medArtists, longArtists, recentPlayed] = await Promise.allSettled([
        spotify.get('/me/top/tracks', { limit: 50, time_range: 'short_term' }),
        spotify.get('/me/top/tracks', { limit: 50, time_range: 'medium_term' }),
        spotify.get('/me/top/tracks', { limit: 50, time_range: 'long_term' }),
        spotify.get('/me/top/artists', { limit: 50, time_range: 'short_term' }),
        spotify.get('/me/top/artists', { limit: 50, time_range: 'medium_term' }),
        spotify.get('/me/top/artists', { limit: 50, time_range: 'long_term' }),
        spotify.recentlyPlayed(),
      ]);

      const stats = this._computeListeningStats({
        shortTracks: shortTracks.status === 'fulfilled' ? shortTracks.value.items : [],
        medTracks: medTracks.status === 'fulfilled' ? medTracks.value.items : [],
        longTracks: longTracks.status === 'fulfilled' ? longTracks.value.items : [],
        shortArtists: shortArtists.status === 'fulfilled' ? shortArtists.value.items : [],
        medArtists: medArtists.status === 'fulfilled' ? medArtists.value.items : [],
        longArtists: longArtists.status === 'fulfilled' ? longArtists.value.items : [],
        recentPlayed: recentPlayed.status === 'fulfilled' ? recentPlayed.value : [],
      });

      panel.innerHTML = this._renderListeningStatsPanel(stats);
    } catch (e) {
      console.error('Failed to load listening stats:', e);
      panel.innerHTML = `<div class="error-panel"><p class="error-msg">Failed to load stats</p><button class="settings-btn btn-primary" onclick="this.closest('.stats-panel').classList.add('hidden')">Close</button></div>`;
    }

    panel.querySelector('.stats-close')?.addEventListener('click', () => {
      panel.classList.add('hidden');
      panel.innerHTML = '';
    });
  }

  _computeListeningStats(data) {
    const { shortTracks, medTracks, longTracks, shortArtists, medArtists, longArtists, recentPlayed } = data;

    // Helper to count plays from top tracks (popularity as proxy for play count)
    const getTrackKey = (t) => t.uri || `${t.name}-${t.artists?.[0]?.id}`;
    const getArtistKey = (a) => a.uri || a.id || a.name;

    // All-time top tracks (long_term)
    const topTracksAllTime = longTracks.slice(0, 50);
    const topTracks6Months = medTracks.slice(0, 50);
    const topTracks4Weeks = shortTracks.slice(0, 50);

    // All-time top artists
    const topArtistsAllTime = longArtists.slice(0, 30);
    const topArtists6Months = medArtists.slice(0, 30);
    const topArtists4Weeks = shortArtists.slice(0, 30);

    // Aggregate artist play counts across tracks
    const artistCounts = {};
    [...longTracks, ...medTracks, ...shortTracks].forEach((t, i) => {
      const weight = t.popularity || 50;
      (t.artists || []).forEach(a => {
        const key = getArtistKey(a);
        if (!artistCounts[key]) artistCounts[key] = { name: a.name, id: a.id, uri: a.uri, count: 0, genres: a.genres || [], images: a.images };
        artistCounts[key].count += weight;
      });
    });
    const topArtistsAggregated = Object.values(artistCounts)
      .sort((a, b) => b.count - a.count)
      .slice(0, 30);

    // Aggregate album play counts
    const albumCounts = {};
    [...longTracks, ...medTracks, ...shortTracks].forEach(t => {
      if (t.album?.id) {
        const key = t.album.id;
        if (!albumCounts[key]) albumCounts[key] = { name: t.album.name, artist: t.album.artists?.[0]?.name, images: t.album.images, release_date: t.album.release_date, count: 0 };
        albumCounts[key].count += t.popularity || 50;
      }
    });
    const topAlbumsAggregated = Object.values(albumCounts)
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    // Genre distribution (from top artists)
    const genreCounts = {};
    [...longArtists, ...medArtists, ...shortArtists].forEach(a => {
      (a.genres || []).forEach(g => {
        genreCounts[g] = (genreCounts[g] || 0) + (a.popularity || 50);
      });
    });
    const topGenres = Object.entries(genreCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);

    // Decades from top tracks
    const decadeCounts = {};
    [...longTracks, ...medTracks, ...shortTracks].forEach(t => {
      const year = t.album?.release_date?.slice(0, 4);
      if (year) {
        const d = Math.floor(year / 10) * 10;
        decadeCounts[d] = (decadeCounts[d] || 0) + (t.popularity || 50);
      }
    });
    const topDecades = Object.entries(decadeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    // Recent listening (last 50 tracks)
    const recentTracks = recentPlayed.slice(0, 50);

    // Time of day from recent plays
    const hourCounts = Array(24).fill(0);
    recentPlayed.forEach(t => {
      if (t.played_at) {
        const h = new Date(t.played_at).getHours();
        hourCounts[h] += 1;
      }
    });
    const peakHour = hourCounts.indexOf(Math.max(...hourCounts));

    // Day of week
    const dayCounts = Array(7).fill(0);
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    recentPlayed.forEach(t => {
      if (t.played_at) {
        const d = new Date(t.played_at).getDay();
        dayCounts[d] += 1;
      }
    });
    const peakDay = dayNames[dayCounts.indexOf(Math.max(...dayCounts))];

    // Total listening time estimate (sum of track durations * popularity weight)
    const totalMs = longTracks.reduce((sum, t) => sum + (t.duration_ms || 0) * ((t.popularity || 50) / 100), 0);
    const totalHours = (totalMs / 3600000).toFixed(1);

    // Unique counts
    const uniqueArtists = new Set([...longTracks, ...medTracks, ...shortTracks].flatMap(t => (t.artists || []).map(a => a.id))).size;
    const uniqueAlbums = new Set([...longTracks, ...medTracks, ...shortTracks].map(t => t.album?.id).filter(Boolean)).size;
    const uniqueTracks = new Set([...longTracks, ...medTracks, ...shortTracks].map(t => t.id)).size;

    // Explicit %
    const explicitCount = longTracks.filter(t => t.explicit).length;
    const explicitPct = longTracks.length ? Math.round((explicitCount / longTracks.length) * 100) : 0;

    // Average popularity
    const avgPop = longTracks.length ? Math.round(longTracks.reduce((s, t) => s + (t.popularity || 0), 0) / longTracks.length) : 0;

    // First track ever (from long_term tail)
    const firstTrack = longTracks[longTracks.length - 1] || null;

    return {
      // Overview
      totalHours,
      uniqueTracks,
      uniqueArtists,
      uniqueAlbums,
      explicitPct,
      avgPop,
      peakHour,
      peakDay,
      hourCounts,
      dayCounts,
      dayNames,

      // Top lists
      topTracksAllTime,
      topTracks6Months,
      topTracks4Weeks,
      topArtistsAllTime,
      topArtists6Months,
      topArtists4Weeks,
      topArtistsAggregated,
      topAlbumsAggregated,
      topGenres,
      topDecades,
      recentTracks,
      firstTrack,
    };
  }

  _renderListeningStatsPanel(stats) {
    const {
      totalHours, uniqueTracks, uniqueArtists, uniqueAlbums, explicitPct, avgPop,
      peakHour, peakDay, hourCounts, dayCounts, dayNames,
      topTracksAllTime, topTracks6Months, topTracks4Weeks,
      topArtistsAllTime, topArtists6Months, topArtists4Weeks,
      topArtistsAggregated, topAlbumsAggregated, topGenres, topDecades,
      recentTracks, firstTrack
    } = stats;

    const formatHour = h => `${String(h).padStart(2, '0')}:00`;
    const peakHourLabel = `${formatHour(peakHour)}–${formatHour((peakHour + 1) % 24)}`;

    const renderTrackList = (tracks, limit) => tracks.slice(0, limit).map((t, i) => `
      <div class="stat-row track-row-stat" data-uri="${esc(t.uri)}">
        <span class="stat-rank">${i + 1}</span>
        <img src="${esc(pickImage(t.album?.images, 40))}" class="stat-thumb" />
        <div class="stat-info">
          <span class="stat-name">${esc(t.name)}</span>
          <span class="stat-count">${esc(t.artists?.map(a => a.name).join(', '))}</span>
        </div>
        <span class="stat-pop">${t.popularity || '—'}</span>
      </div>
    `).join('');

    const renderArtistList = (artists, limit) => artists.slice(0, limit).map((a, i) => `
      <div class="stat-row artist-row-stat" data-nav="artist:${esc(a.id || '')}">
        <span class="stat-rank">${i + 1}</span>
        ${a.images?.length ? `<img src="${esc(pickImage(a.images, 40))}" class="stat-thumb round" />` : '<div class="stat-thumb round" style="background:var(--color-surface-active);display:flex;align-items:center;justify-content:center;font-size:14px">♪</div>'}
        <div class="stat-info">
          <span class="stat-name">${esc(a.name)}</span>
          <span class="stat-count">${a.genres?.slice(0, 2).join(', ') || 'Artist'}</span>
        </div>
        <span class="stat-pop">${a.popularity || a.count ? Math.round(a.count || a.popularity) : '—'}</span>
      </div>
    `).join('');

    const renderAlbumList = (albums, limit) => albums.slice(0, limit).map((a, i) => `
      <div class="stat-row album-row-stat" data-nav="album:${esc(a.id || '')}">
        <span class="stat-rank">${i + 1}</span>
        <img src="${esc(pickImage(a.images, 40))}" class="stat-thumb" />
        <div class="stat-info">
          <span class="stat-name">${esc(a.name)}</span>
          <span class="stat-count">${esc(a.artist)}</span>
        </div>
        <span class="stat-pop">${Math.round(a.count)}</span>
      </div>
    `).join('');

    return `
      <div class="stats-panel">
        <div class="stats-header">
          <h2 class="stats-title">🎧 Your Listening History</h2>
          <span class="stats-subtitle">Powered by Spotify's Top API (last 4 weeks / 6 months / all time)</span>
          <button class="stats-close" title="Close">✕</button>
        </div>

        <div class="stats-grid">
          <div class="stat-card highlight">
            <span class="stat-value">${totalHours}h</span>
            <span class="stat-label">Est. Listening Time</span>
          </div>
          <div class="stat-card highlight">
            <span class="stat-value">${uniqueTracks.toLocaleString()}</span>
            <span class="stat-label">Unique Tracks</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${uniqueArtists.toLocaleString()}</span>
            <span class="stat-label">Unique Artists</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${uniqueAlbums.toLocaleString()}</span>
            <span class="stat-label">Unique Albums</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${avgPop}</span>
            <span class="stat-label">Avg Popularity</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${explicitPct}%</span>
            <span class="stat-label">Explicit</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${peakHourLabel}</span>
            <span class="stat-label">Peak Listen Hour</span>
          </div>
          <div class="stat-card">
            <span class="stat-value">${peakDay}</span>
            <span class="stat-label">Peak Listen Day</span>
          </div>
        </div>

        <div class="stats-sections">
          <!-- Top Tracks All Time -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎵 Top Tracks — All Time</h3>
            </div>
            <div class="stats-list">${renderTrackList(topTracksAllTime, 25)}</div>
          </section>

          <!-- Top Tracks 6 Months -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎵 Top Tracks — Last 6 Months</h3>
            </div>
            <div class="stats-list">${renderTrackList(topTracks6Months, 25)}</div>
          </section>

          <!-- Top Tracks 4 Weeks -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎵 Top Tracks — Last 4 Weeks</h3>
            </div>
            <div class="stats-list">${renderTrackList(topTracks4Weeks, 25)}</div>
          </section>

          <!-- Top Artists Aggregated -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎤 Top Artists (Aggregated)</h3>
            </div>
            <div class="stats-list">${renderArtistList(topArtistsAggregated, 20)}</div>
          </section>

          <!-- Top Artists All Time -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎤 Top Artists — All Time</h3>
            </div>
            <div class="stats-list">${renderArtistList(topArtistsAllTime, 20)}</div>
          </section>

          <!-- Top Artists 6 Months -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎤 Top Artists — Last 6 Months</h3>
            </div>
            <div class="stats-list">${renderArtistList(topArtists6Months, 20)}</div>
          section>

          <!-- Top Albums -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">💿 Top Albums</h3>
            </div>
            <div class="stats-list">${renderAlbumList(topAlbumsAggregated, 15)}</div>
          </section>

          <!-- Genres -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🎭 Top Genres</h3>
            </div>
            <div class="stats-list">
              ${topGenres.map(([genre, weight], i) => `
                <div class="stat-row genre-row">
                  <span class="stat-rank">${i + 1}</span>
                  <div class="stat-info">
                    <span class="stat-name">${esc(genre)}</span>
                  </div>
                  <div class="stat-bar" style="width: ${(weight / topGenres[0][1]) * 100}%"></div>
                </div>
              `).join('')}
            </div>
          </section>

          <!-- Decades -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">📅 By Decade</h3>
            </div>
            <div class="stats-list">
              ${topDecades.map(([decade, weight], i) => `
                <div class="stat-row">
                  <span class="stat-rank">${i + 1}</span>
                  <div class="stat-info">
                    <span class="stat-name">${decade}s</span>
                  </div>
                  <div class="stat-bar" style="width: ${(weight / topDecades[0][1]) * 100}%"></div>
                </div>
              `).join('')}
            </div>
          </section>

          <!-- Recent Plays -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🕐 Recently Played (Last 50)</h3>
            </div>
            <div class="stats-list">
              ${recentTracks.map((t, i) => `
                <div class="stat-row track-row-stat" data-uri="${esc(t.uri)}">
                  <span class="stat-rank">${i + 1}</span>
                  <img src="${esc(pickImage(t.album?.images, 40))}" class="stat-thumb" />
                  <div class="stat-info">
                    <span class="stat-name">${esc(t.name)}</span>
                    <span class="stat-count">${esc(t.artists?.map(a => a.name).join(', '))}</span>
                  </div>
                  <span class="stat-date">${t.played_at ? new Date(t.played_at).toLocaleString() : ''}</span>
                </div>
              `).join('')}
            </div>
          </section>

          <!-- First Track -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">🌱 First Track in Your History</h3>
            </div>
            <div class="stat-row first-liked" data-uri="${esc(firstTrack?.uri || '')}">
              <img src="${esc(pickImage(firstTrack?.album?.images, 60))}" class="stat-thumb large" />
              <div class="stat-info">
                <span class="stat-name">${esc(firstTrack?.name || 'Unknown')}</span>
                <span class="stat-count">${esc(firstTrack?.artists?.map(a => a.name).join(', '))}</span>
              </div>
              <div class="stat-date">
                <span class="stat-label">From</span>
                ${firstTrack?.album?.release_date ? firstTrack.album.release_date.slice(0, 4) : 'Unknown'}
              </div>
            </div>
          </section>

          <!-- Activity Heatmaps -->
          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">⏰ Listening by Hour</h3>
            </div>
            <div class="heatmap-hour">
              ${hourCounts.map((count, h) => `
                <div class="heatmap-cell" style="--intensity: ${count / Math.max(...hourCounts, 1)}" title="${formatHour(h)}: ${count} plays">
                  <span class="heatmap-hour-label">${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}</span>
                </div>
              `).join('')}
            </div>
          </section>

          <section class="stats-section">
            <div class="stats-section-header">
              <h3 class="stats-section-title">📅 Listening by Day</h3>
            </div>
            <div class="heatmap-day">
              ${dayNames.map((day, i) => `
                <div class="heatmap-cell" style="--intensity: ${dayCounts[i] / Math.max(...dayCounts, 1)}" title="${day}: ${dayCounts[i]} plays">
                  <span class="heatmap-day-label">${day}</span>
                  <span class="heatmap-day-count">${dayCounts[i]}</span>
                </div>
              `).join('')}
            </div>
          </section>
        </div>
      </div>
    `;
  }

  async savedAlbums() {
    const albums = await spotify.savedAlbums();
    state.library.albums = albums;
    return { html: `<div class="view-content"><h1 class="view-heading">Your Albums</h1>${albums.length ? grid(albums.map(albumCard)) : '<p class="empty-msg">You have no saved albums.</p>'}</div>` };
  }

  async followedArtists() {
    const artists = await spotify.followedArtists();
    state.library.artists = artists;
    return { html: `<div class="view-content"><h1 class="view-heading">Followed Artists</h1>${artists.length ? grid(artists.map(artistCard)) : '<p class="empty-msg">You do not follow any artists.</p>'}</div>` };
  }

  async savedShows() {
    const shows = await spotify.savedShows();
    state.library.shows = shows;
    return { html: `<div class="view-content"><h1 class="view-heading">Your Podcasts</h1>${shows.length ? grid(shows.map(showCard)) : '<p class="empty-msg">You have no saved podcasts.</p>'}</div>` };
  }

  async queue() {
    this._fetchingQueue = true;
    try {
      await audio.refreshQueue(false);
    } finally {
      this._fetchingQueue = false;
    }
    const cur = state.queue.current || state.playback.currentTrack;
    const row = (t, i) => `
      <div class="queue-item" data-play-uri="${esc(t.uri)}">
        ${i !== undefined ? `<span class="queue-idx">${i + 1}</span>` : ''}
        <img src="${esc(pickImage(t.album?.images, 64))}" class="queue-thumb" alt="" />
        <div class="queue-names"><span class="queue-title">${esc(t.name)}</span><span class="queue-artist">${esc(t.artists?.map((a) => a.name).join(', '))}</span></div>
        <span class="queue-dur">${formatDuration(t.duration_ms)}</span>
      </div>`;
    return {
      html: `<div class="view-content view-queue"><h1 class="view-heading">Queue</h1>
        <h2 class="section-title">Now playing</h2>${cur ? row(cur) : '<p class="empty-msg">Nothing is playing.</p>'}
        <h2 class="section-title" style="margin-top:32px">Next up</h2>${state.queue.next.length ? state.queue.next.slice(0, 50).map(row).join('') : '<p class="empty-msg">The queue is empty.</p>'}</div>`,
    };
  }

  async fetchLyrics(track) {
    return fetchLyrics(track);
  }

  async lyricsView() {
    const track = state.playback.currentTrack;
    if (!track || track.type !== 'track')
      return { html: '<div class="view-content view-lyrics"><div class="lyrics-container"><p class="empty-msg">Play a song to see its lyrics.</p></div></div>' };

    let lyr = await this.fetchLyrics(track);
    const trackKey = track.uri || track.id;
    let offsetMs = getTrackOffset(trackKey);

    const formatOffset = (ms) => {
      if (ms === 0) return '0.0s';
      const sign = ms > 0 ? '+' : '';
      const abs = Math.abs(ms);
      return abs % 100 === 0 ? `${sign}${(ms / 1000).toFixed(1)}s` : `${sign}${(ms / 1000).toFixed(2)}s`;
    };

    const formatSyncBadge = (sl) => {
      if (sl === 'syllable_level') return 'Syllable';
      if (sl === 'word_level') return 'Word';
      if (sl === 'line_level') return 'Line';
      return 'Plain';
    };

    const getProcessedLines = () => {
      if (!lyr) return [];
      const withOffset = applyLyricsOffset(lyr, offsetMs);
      return withOffset.syncedLines || withOffset.lines || [];
    };

    const renderProviderControls = () => {
      if (!lyr) return '';
      const providers = lyr.availableProviders || [];
      const hasMultiple = providers.length > 1;
      const curIdx = Math.max(0, providers.findIndex((p) => p.provider.toLowerCase() === (lyr.provider || '').toLowerCase()));
      const syncLabel = formatSyncBadge(lyr.syncLevel);

      const dropdownItems = providers
        .map((p, idx) => {
          const isAct = p.provider.toLowerCase() === (lyr.provider || '').toLowerCase();
          const b = formatSyncBadge(p.syncLevel);
          return `
            <button type="button" class="verci-prov-menu-item ${isAct ? 'active' : ''}" data-view-prov="${esc(p.provider)}">
              <span class="verci-prov-dot dot-${p.syncLevel || 'line_level'}"></span>
              <span class="verci-prov-menu-name">${esc(p.provider)}</span>
              <span class="verci-prov-sync-badge sync-${p.syncLevel || 'line_level'}">${esc(b)}</span>
              <span class="verci-prov-menu-idx">${isAct ? '✓' : idx + 1}</span>
            </button>`;
        })
        .join('');

      return `
        <div class="lyrics-island-bar">
          ${lyr.provider ? `
            <div class="lyrics-offset-pill lyrics-provider-pill" style="position:relative" title="Click to choose from all word-sync & syllable-sync providers">
              ${hasMultiple ? '<button class="lyrics-offset-btn" id="view-prov-prev" title="Previous provider">‹</button>' : ''}
              <span class="lyrics-offset-badge" id="view-prov-label" style="cursor:pointer">${esc(lyr.provider)} · ${esc(syncLabel)}${hasMultiple ? ` <small style="opacity:.65">${curIdx + 1}/${providers.length} ▾</small>` : ''}</span>
              ${hasMultiple ? '<button class="lyrics-offset-btn" id="view-prov-next" title="Next provider">›</button>' : ''}
              <div class="verci-prov-dropdown hidden" id="view-prov-dropdown" style="top:calc(100% + 6px);left:0;">${dropdownItems}</div>
            </div>
          ` : ''}
          ${lyr?.synced ? `
            <div class="lyrics-offset-pill" title="Timing offset (Click to reset)">
              <button class="lyrics-offset-btn" id="view-offset-minus" title="Earlier (-0.1s)">−</button>
              <span class="lyrics-offset-badge" id="view-offset-val">${formatOffset(offsetMs)}</span>
              <button class="lyrics-offset-btn" id="view-offset-plus" title="Later (+0.1s)">+</button>
            </div>
          ` : ''}
        </div>`;
    };

    const head = () => `
      <div class="lyrics-header">
        <h2>${esc(track.name)}</h2>
        <p>${esc(track.artists.map((a) => a.name).join(', '))}</p>
        <div id="view-lyrics-island-wrap">${renderProviderControls()}</div>
      </div>`;

    if (!lyr || (!lyr.syncedLines?.length && !lyr.plainLyrics)) {
      return { html: `<div class="view-content view-lyrics"><div class="lyrics-container">${head()}<p class="empty-msg">No lyrics found for this song.</p></div></div>` };
    }

    const renderLines = (lines) => {
      if (!lyr.synced && lyr.plainLyrics) {
        return lyr.plainLyrics.split('\n').map((text) => `<div class="lyrics-line plain">${esc(text) || '&nbsp;'}</div>`).join('');
      }
      return lines
        .map((l, i) => {
          const lineTime = l.timeMs ?? l.time ?? 0;
          if (l.words && l.words.length > 0) {
            const wordsHtml = l.words
              .map((w, wIdx) => {
                const wStart = w.timeMs ?? lineTime;
                const wEnd = w.endMs ?? wStart + 300;
                const bgClass = w.isBackground ? ' liner-word-bg' : '';
                return `<span class="liner-word${bgClass}" data-w-idx="${wIdx}" data-start="${wStart}" data-end="${wEnd}">${esc(w.text)}</span>`;
              })
              .join('');
            return `<div class="lyrics-line word-synced" data-t="${lineTime}" data-i="${i}">${wordsHtml}</div>`;
          }
          return `<div class="lyrics-line ${lyr.synced ? '' : 'plain'}" data-t="${lineTime}" data-i="${i}">${esc(l.text) || '&nbsp;'}</div>`;
        })
        .join('');
    };

    return {
      html: `<div class="view-content view-lyrics"><div class="lyrics-container">${head()}<div class="lyrics-lines" id="view-lyrics-lines">${renderLines(getProcessedLines())}</div></div></div>`,
      after: () => {
        let lines = getProcessedLines();
        this.lyrics = lyr.synced ? { synced: true, lines } : null;
        this.lyricsIdx = -2;

        const bindLinesAndControls = () => {
          this.container.querySelectorAll('.lyrics-line').forEach((el) =>
            el.addEventListener('click', (e) => {
              const wordEl = e.target.closest('.liner-word[data-start]');
              if (wordEl && wordEl.dataset.start !== undefined) {
                const wt = +wordEl.dataset.start;
                linerClock.seek(wt);
                audio.seek(wt);
                return;
              }
              if (lyr.synced && el.dataset.t !== undefined) {
                const t = +el.dataset.t;
                linerClock.seek(t);
                audio.seek(t);
              }
            })
          );

          const minusBtn = document.getElementById('view-offset-minus');
          const plusBtn = document.getElementById('view-offset-plus');
          const badge = document.getElementById('view-offset-val');
          const provPrev = document.getElementById('view-prov-prev');
          const provNext = document.getElementById('view-prov-next');
          const provLabel = document.getElementById('view-prov-label');

          const refreshViewDom = () => {
            lines = getProcessedLines();
            this.lyrics = lyr.synced ? { synced: true, lines } : null;
            this.lyricsIdx = -2;
            const islandWrap = document.getElementById('view-lyrics-island-wrap');
            if (islandWrap) islandWrap.innerHTML = renderProviderControls();
            const linesEl = document.getElementById('view-lyrics-lines');
            if (linesEl) linesEl.innerHTML = renderLines(lines);
            bindLinesAndControls();
            this._syncLyrics(linerClock.getEstimatedTime());
          };

          const updateOffset = (newOffset) => {
            offsetMs = newOffset;
            saveTrackOffset(trackKey, offsetMs);
            refreshViewDom();
          };

          const cycleProv = (dir) => {
            const providers = lyr.availableProviders || [];
            if (providers.length <= 1) return;
            const curIdx = Math.max(0, providers.findIndex((p) => p.provider.toLowerCase() === (lyr.provider || '').toLowerCase()));
            const nextIdx = (curIdx + dir + providers.length) % providers.length;
            const updated = selectTrackProvider(track, providers[nextIdx].provider);
            if (updated) {
              lyr = updated;
              refreshViewDom();
            }
          };

          minusBtn?.addEventListener('click', () => updateOffset(offsetMs - 100));
          plusBtn?.addEventListener('click', () => updateOffset(offsetMs + 100));
          badge?.addEventListener('click', () => updateOffset(0));
          provPrev?.addEventListener('click', () => cycleProv(-1));
          provNext?.addEventListener('click', () => cycleProv(1));
          provLabel?.addEventListener('click', (e) => {
            e.stopPropagation();
            const dd = document.getElementById('view-prov-dropdown');
            if (dd && (lyr.availableProviders?.length || 0) > 1) {
              dd.classList.toggle('hidden');
            } else {
              cycleProv(1);
            }
          });
          document.querySelectorAll('[data-view-prov]').forEach((itemBtn) => {
            itemBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const updated = selectTrackProvider(track, itemBtn.dataset.viewProv);
              if (updated) {
                lyr = updated;
                refreshViewDom();
              }
            });
          });
        };

        bindLinesAndControls();
        this._syncLyrics(linerClock.getEstimatedTime());
      },
    };
  }

  _syncLyrics(positionMs) {
    if (!this.lyrics || state.currentPage.type !== 'lyrics') return;
    const lines = this.lyrics.lines;
    const activeIndices = computeActiveLineIndices(lines, positionMs, 180);
    const idx = activeIndices.length > 0 ? activeIndices[activeIndices.length - 1] : -1;

    const els = this.container.querySelectorAll('.lyrics-line');
    if (idx !== this.lyricsIdx) {
      this.lyricsIdx = idx;
      els.forEach((el, i) => {
        const isAct = activeIndices.includes(i);
        const isPast = idx >= 0 && i < activeIndices[0];
        el.classList.toggle('active', isAct);
        el.classList.toggle('past', isPast);
        if (!isAct) {
          el.querySelectorAll('.liner-word').forEach((wEl) => {
            wEl.classList.toggle('lit', isPast);
            wEl.classList.remove('current');
            wEl.style.setProperty('--word-progress', isPast ? '100%' : '0%');
          });
        }
      });
      els[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Update word-level gradient fills inside active line(s)
    for (const actIdx of activeIndices) {
      const lineData = lines[actIdx];
      const lineEl = els[actIdx];
      if (!lineData?.words?.length || !lineEl) continue;
      const wordEls = lineEl.querySelectorAll('.liner-word');
      lineData.words.forEach((w, wIdx) => {
        const wEl = wordEls[wIdx];
        if (!wEl) return;
        const pct = calcWordProgress(positionMs, w);
        const isPast = positionMs >= w.endMs;
        const isCurrent = positionMs >= w.timeMs && positionMs < w.endMs;
        wEl.classList.toggle('lit', isPast || isCurrent);
        wEl.classList.toggle('current', isCurrent);
        wEl.style.setProperty('--word-progress', `${pct.toFixed(1)}%`);
      });
    }
  }

  async settings() {
    const s = state.settings;
    const u = state.auth.user;
    const redirect = spotify.redirectUri;
    const usingShared = !s.clientId.trim();
    return {
      html: `
      <div class="view-content view-settings">
        <h1 class="view-heading">Settings</h1>

        <div class="settings-group">
          <h2 class="settings-group-title">Account</h2>
          <div class="settings-row"><div><strong>${esc(u?.displayName || '')}</strong>
            <p class="settings-desc">${esc(u?.id || '')} • ${esc(u?.country || '')} • Plan: <b>${esc(u?.product || 'unknown')}</b>${u?.product !== 'premium' ? ' (in-browser playback needs Premium)' : ''}</p></div>
            <button class="settings-btn btn-danger" id="btn-logout">Sign out</button></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Spotify app (Client ID)</h2>
          <p class="settings-desc" style="margin-bottom:12px">Currently using: <b>${usingShared ? 'the shared Spotiplus Client ID' : 'your own Client ID'}</b>.
          If pages fail with HTTP 403, the shared app is not allowing your account: create your own app at
          <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a>,
          add this Redirect URI, tick “Web API” and “Web Playback SDK”, add your Spotify account under <i>User management</i>, paste the Client ID below and sign in again.</p>
          <div class="settings-row"><div><strong>Redirect URI</strong></div><input class="settings-input" readonly value="${esc(redirect)}" onclick="this.select()" /></div>
          <div class="settings-row"><div><strong>Client ID</strong><p class="settings-desc">Leave empty for the shared one (${DEFAULT_CLIENT_ID.slice(0, 6)}…)</p></div>
            <input class="settings-input" id="setting-client-id" value="${esc(s.clientId)}" placeholder="Your Spotify Client ID" /></div>
          <div class="settings-row"><span></span><button class="settings-btn btn-primary" id="btn-save-client">Save &amp; sign in again</button></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Playback &amp; Devices</h2>
          <div class="settings-row">
            <div>
              <strong>Playback device name</strong>
              <p class="settings-desc">Rename this Spotify Connect browser player.</p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <input class="settings-input" id="setting-device-name" value="${esc(s.deviceName || 'SpotiPlus Web')}" placeholder="SpotiPlus Web" style="width:170px" />
              <button class="settings-btn btn-primary" id="btn-save-device-name">Rename</button>
            </div>
          </div>
          <div id="devices-list" class="devices-list">${loading()}</div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Mobile &amp; Fast Sign-in Transfer</h2>
          <p class="settings-desc" style="margin-bottom:12px">
            Instantly transfer your login session to your phone, tablet, or another browser without typing your Spotify password or developer keys again.
          </p>
          <div class="settings-row">
            <div>
              <strong>Scan QR Code</strong>
              <p class="settings-desc">Open camera to scan the QR code displayed on the sign-in screen.</p>
            </div>
            <button class="settings-btn btn-primary" id="btn-open-qr-modal">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:6px"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Scan QR Code
            </button>
          </div>
          <div class="settings-row">
            <div>
              <strong>5-Letter Pairing Code</strong>
              <p class="settings-desc">Generate a 5-letter code (rotates and expires every 10 seconds).</p>
            </div>
            <button class="settings-btn" id="btn-open-code-modal">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:6px"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="8" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="16" cy="12" r="1"/></svg>
              Sign in by code
            </button>
          </div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Appearance</h2>
          <div class="settings-row"><div><strong>Theme</strong></div>
            <select id="setting-theme" class="settings-select"><option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${s.theme === 'light' ? 'selected' : ''}>Light</option></select></div>
          <div class="settings-row"><div><strong>Accent colour</strong></div><input type="color" id="setting-accent" value="${esc(s.accentColor)}" /></div>
          <div class="settings-row"><div><strong>Player bar visualiser</strong></div>
            <select id="setting-bar-vis" class="settings-select"><option value="spectrum" ${s.playerBarVis === 'spectrum' ? 'selected' : ''}>Spectrum</option><option value="waveform" ${s.playerBarVis === 'waveform' ? 'selected' : ''}>Waveform</option><option value="off" ${s.playerBarVis === 'off' ? 'selected' : ''}>Off</option></select></div>
          <div class="settings-row"><div><strong>Lyrics++ lyrics style</strong></div>
            <select id="setting-verci-style" class="settings-select">
              <option value="fisheye-v2" ${s.verciStyle === 'fisheye-v2' ? 'selected' : ''}>Fisheye V2 (Cinematic Sticker Lens)</option>
              <option value="apple-glow" ${s.verciStyle === 'apple-glow' ? 'selected' : ''}>Apple Music Glow (Spring Cascade)</option>
              <option value="kinetic-bounce" ${s.verciStyle === 'kinetic-bounce' ? 'selected' : ''}>Kinetic Bounce (Word Wave)</option>
              <option value="neon-capsule" ${s.verciStyle === 'neon-capsule' ? 'selected' : ''}>Neon Capsule (Cybernetic Pill)</option>
              <option value="hologram-3d" ${s.verciStyle === 'hologram-3d' ? 'selected' : ''}>Hologram 3D (Prism Tunnel)</option>
              <option value="spotlight-stage" ${s.verciStyle === 'spotlight-stage' ? 'selected' : ''}>Spotlight Stage (Center Cinema)</option>
              <option value="brat" ${s.verciStyle === 'brat' ? 'selected' : ''}>Brat (White / Custom Justified)</option>
              <option value="vinyl-spin" ${s.verciStyle === 'vinyl-spin' ? 'selected' : ''}>Vinyl Spin (Analog Classic)</option>
              <option value="typewriter" ${s.verciStyle === 'typewriter' ? 'selected' : ''}>Typewriter (Mono Cursor)</option>
              <option value="karaoke-bar" ${s.verciStyle === 'karaoke-bar' ? 'selected' : ''}>Karaoke Bar (Fill Sweep)</option>
              <option value="aurora-wave" ${s.verciStyle === 'aurora-wave' ? 'selected' : ''}>Aurora Wave (Gradient Shimmer)</option>
              <option value="editorial" ${s.verciStyle === 'editorial' ? 'selected' : ''}>Editorial (Magazine Serif)</option>
              <option value="pulse-prism" ${s.verciStyle === 'pulse-prism' ? 'selected' : ''}>Pulse Prism (Original 3D Glass)</option>
              <option value="visual" ${s.verciStyle === 'visual' ? 'selected' : ''}>Visual (Classic SF/Emoji)</option>
            </select></div>
          <div class="settings-row"><div><strong>Brat background colour</strong><p class="settings-desc">Background colour for Brat lyrics style (default white).</p></div>
            <input type="color" id="setting-verci-brat-bg" value="${esc(s.verciBratBg || '#ffffff')}" /></div>
          <div class="settings-row"><div><strong>Brat text colour</strong><p class="settings-desc">Text colour for Brat lyrics style (default black).</p></div>
            <input type="color" id="setting-verci-brat-text" value="${esc(s.verciBratText || '#000000')}" /></div>
          <div class="settings-row"><div><strong>Lyrics++ color palette</strong></div>
            <select id="setting-verci-palette" class="settings-select">
              <option value="auto" ${s.verciPalette === 'auto' ? 'selected' : ''}>Auto Sync (Album Art)</option>
              <option value="verci" ${s.verciPalette === 'verci' ? 'selected' : ''}>Lyrics++ Signature Pink</option>
              <option value="cyan" ${s.verciPalette === 'cyan' ? 'selected' : ''}>Neon Cyan</option>
              <option value="amber" ${s.verciPalette === 'amber' ? 'selected' : ''}>Sunset Amber</option>
              <option value="violet" ${s.verciPalette === 'violet' ? 'selected' : ''}>Cyber Violet</option>
              <option value="monochrome" ${s.verciPalette === 'monochrome' ? 'selected' : ''}>Monochrome (Black & White)</option>
              <option value="emerald" ${s.verciPalette === 'emerald' ? 'selected' : ''}>Emerald Mint</option>
              <option value="ruby" ${s.verciPalette === 'ruby' ? 'selected' : ''}>Crimson Ruby</option>
              <option value="oled" ${s.verciPalette === 'oled' ? 'selected' : ''}>OLED Pure Minimal</option>
            </select></div>
          <div class="settings-row"><div><strong>Lyrics++ background style</strong></div>
            <select id="setting-verci-bg" class="settings-select">
              <option value="default" ${s.verciBg === 'default' ? 'selected' : ''}>Aura Gradient (Default)</option>
              <option value="album" ${s.verciBg === 'album' ? 'selected' : ''}>Album Artwork Background</option>
              <option value="black" ${s.verciBg === 'black' ? 'selected' : ''}>Plain Black</option>
            </select></div>
          <div class="settings-row"><div><strong>Show clock in full screen</strong><p class="settings-desc">Display time and date widget in Lyrics++ full screen mode.</p></div>
            <select id="setting-lock-clock" class="settings-select">
              <option value="yes" ${s.showLockscreenClock !== false ? 'selected' : ''}>Enabled</option>
              <option value="no" ${s.showLockscreenClock === false ? 'selected' : ''}>Disabled</option>
            </select></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Lyrics &amp; Word-Sync Providers</h2>
          <div class="settings-row">
            <div>
              <strong>Preferred Word-Sync Lyrics Provider</strong>
              <p class="settings-desc">Choose your default lyrics engine. Auto selects the highest-ranked Syllable / Word Sync provider for each song.</p>
            </div>
            <select id="setting-lyrics-provider" class="settings-select">
              <option value="auto" ${(s.preferredLyricsProvider || 'auto') === 'auto' ? 'selected' : ''}>Auto (Best Syllable / Word Sync)</option>
              <option value="Apple Music TTML" ${s.preferredLyricsProvider === 'Apple Music TTML' ? 'selected' : ''}>Apple Music TTML (Boidu Syllable/Word)</option>
              <option value="Binimum" ${s.preferredLyricsProvider === 'Binimum' ? 'selected' : ''}>Binimum TTML (Apple Music Word/Syllable)</option>
              <option value="Kugou KRC" ${s.preferredLyricsProvider === 'Kugou KRC' ? 'selected' : ''}>Kugou KRC (Word Sync)</option>
              <option value="Kugou KRC v2" ${s.preferredLyricsProvider === 'Kugou KRC v2' ? 'selected' : ''}>Kugou KRC v2 (Alt Word Sync)</option>
              <option value="NetEase YRC" ${s.preferredLyricsProvider === 'NetEase YRC' ? 'selected' : ''}>NetEase YRC (Word Sync)</option>
              <option value="NetEase Karaoke" ${s.preferredLyricsProvider === 'NetEase Karaoke' ? 'selected' : ''}>NetEase Karaoke (KLyric Word Sync)</option>
              <option value="LRCLib Word" ${s.preferredLyricsProvider === 'LRCLib Word' ? 'selected' : ''}>LRCLib Word (Enhanced Word Sync)</option>
              <option value="Portato QQ" ${s.preferredLyricsProvider === 'Portato QQ' ? 'selected' : ''}>Better Lyrics Portato (QQ Word QRC)</option>
              <option value="Legato Kugou" ${s.preferredLyricsProvider === 'Legato Kugou' ? 'selected' : ''}>Better Lyrics Legato (Kugou Word LRC)</option>
              <option value="Unison" ${s.preferredLyricsProvider === 'Unison' ? 'selected' : ''}>Unison (TTML / Word LRC)</option>
              <option value="Cadence Word" ${s.preferredLyricsProvider === 'Cadence Word' ? 'selected' : ''}>Cadence Word (Acoustic Rhythm Word Sync)</option>
              <option value="Polaris Syllable" ${s.preferredLyricsProvider === 'Polaris Syllable' ? 'selected' : ''}>Polaris Syllable (Phonetic Syllable Sync)</option>
              <option value="QQ Music" ${s.preferredLyricsProvider === 'QQ Music' ? 'selected' : ''}>QQ Music</option>
              <option value="LRCLib" ${s.preferredLyricsProvider === 'LRCLib' ? 'selected' : ''}>LRCLib (Standard Line Sync)</option>
            </select>
          </div>
          <div class="settings-row">
            <div><strong>Default Liner timing offset</strong>
              <p class="settings-desc">Global lyrics timing offset in milliseconds (negative = earlier, positive = later). Applied to tracks without custom offsets.</p></div>
            <div style="display:flex;align-items:center;gap:8px">
              <input type="number" id="setting-default-lyrics-offset" class="settings-input" style="width:105px" step="50" min="-5000" max="5000" value="${s.defaultLyricsOffsetMs ?? 0}" />
              <span style="font-size:12px;color:rgba(255,255,255,0.6)">ms</span>
            </div>
          </div>
          <div class="settings-row">
            <div><strong>Low RAM / Performance Mode</strong>
              <p class="settings-desc">Optimizes memory and GPU: halts canvas visualizers, disables heavy blur filters, and minimizes animations.</p></div>
            <select id="setting-low-ram" class="settings-select">
              <option value="no" ${!s.lowRamMode ? 'selected' : ''}>Off (High Fidelity)</option>
              <option value="yes" ${s.lowRamMode ? 'selected' : ''}>On (Ultra Low RAM)</option>
            </select>
          </div>
          <div class="settings-row" style="margin-top:8px;">
            <div>
              <strong>Save Preferences</strong>
              <p class="settings-desc">Settings are saved automatically when changed, or click Save All Settings below.</p>
            </div>
            <button class="settings-btn btn-primary" id="btn-save-all-settings">Save All Settings</button>
          </div>
        </div>

        <div class="settings-group" id="settings-eq-section">
          <h2 class="settings-group-title">Equalizer (10-Band &amp; Premade Presets)</h2>
          <div class="settings-row">
            <div>
              <strong>Enable Equalizer</strong>
              <p class="settings-desc">Shapes the solved EQ curve and visualizer frequency response across 10 bands (60 Hz – 16 kHz).</p>
            </div>
            <select id="setting-eq-on" class="settings-select">
              <option value="no" ${!s.eqOn ? 'selected' : ''}>Off</option>
              <option value="yes" ${s.eqOn ? 'selected' : ''}>On</option>
            </select>
          </div>
          <p class="settings-desc" style="margin:4px 0 12px;color:rgba(255,255,255,0.62);">
            Note: Spotify's browser Web Playback SDK uses DRM-protected audio inside a cross-origin iframe, so browser JavaScript cannot filter Spotify's speaker stream directly. Presets &amp; response curve shape the built-in visualizers; for speaker-level DSP on Windows, pair with Equalizer APO or a browser EQ extension.
          </p>

          <div class="eq-presets-wrap" id="eq-presets-wrap"></div>

          <div class="eq-save-row">
            <input type="text" id="eq-preset-name-input" class="settings-input" style="max-width:220px;" placeholder="Custom preset name…" />
            <button type="button" class="settings-btn" id="btn-eq-save-preset">Save preset</button>
            <button type="button" class="settings-btn" id="btn-eq-delete-preset" style="display:none;color:#f87171;">Delete preset</button>
            <button type="button" class="settings-btn" id="btn-eq-reset-flat">Reset Flat</button>
          </div>

          <div class="eq-curve-box">
            <canvas id="eq-curve-canvas" height="110"></canvas>
          </div>

          <div class="eq-sliders-grid" id="eq-sliders-grid"></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Keyboard shortcuts</h2>
          <table class="shortcuts-table">
            <tr><td><code>Space</code></td><td>Play / Pause</td></tr>
            <tr><td><code>Ctrl+→</code> / <code>Ctrl+←</code></td><td>Next / Previous</td></tr>
            <tr><td><code>Ctrl+↑</code> / <code>Ctrl+↓</code></td><td>Volume</td></tr>
            <tr><td><code>Ctrl+M</code></td><td>Lyrics++ floating lyrics</td></tr>
            <tr><td><code>H</code></td><td>Hide / Unhide all UIs (Pure Lyrics mode)</td></tr>
            <tr><td><code>F</code></td><td>Toggle Full Screen (Lyrics++)</td></tr>
            <tr><td><code>V</code></td><td>MilkDrop visualiser</td></tr>
            <tr><td><code>L</code></td><td>Lyrics</td></tr>
            <tr><td><code>Q</code></td><td>Queue</td></tr>
            <tr><td><code>/</code> or <code>Ctrl+K</code></td><td>Search</td></tr>
          </table>
        </div>
      </div>`,
      after: () => {
        const $ = (id) => document.getElementById(id);
        $('btn-logout').onclick = () => spotify.logout();
        $('btn-save-client').onclick = () => {
          s.clientId = $('setting-client-id').value.trim();
          saveSettings();
          spotify.logout();
          spotify.login();
        };
        $('setting-theme').onchange = (e) => {
          s.theme = e.target.value;
          document.body.className = `theme-${s.theme}`;
          saveSettings();
        };
        $('setting-accent').oninput = (e) => {
          s.accentColor = e.target.value;
          document.documentElement.style.setProperty('--color-accent', s.accentColor);
          saveSettings();
        };
        $('setting-bar-vis').onchange = (e) => {
          s.playerBarVis = e.target.value;
          saveSettings();
        };
        $('setting-verci-style').onchange = (e) => {
          s.verciStyle = e.target.value;
          saveSettings();
          events.emit('verci:style', s.verciStyle);
        };
        $('setting-verci-palette').onchange = (e) => {
          s.verciPalette = e.target.value;
          saveSettings();
          events.emit('verci:palette', s.verciPalette);
        };
        $('setting-verci-bg').onchange = (e) => {
          s.verciBg = e.target.value;
          saveSettings();
          events.emit('verci:bg', s.verciBg);
        };
        $('setting-verci-brat-bg').oninput = (e) => {
          s.verciBratBg = e.target.value;
          saveSettings();
          events.emit('settings:changed');
        };
        $('setting-verci-brat-text').oninput = (e) => {
          s.verciBratText = e.target.value;
          saveSettings();
          events.emit('settings:changed');
        };
        $('setting-lock-clock').onchange = (e) => {
          s.showLockscreenClock = e.target.value === 'yes';
          saveSettings();
          events.emit('settings:changed');
        };
        $('setting-default-lyrics-offset').onchange = (e) => {
          s.defaultLyricsOffsetMs = parseInt(e.target.value, 10) || 0;
          saveSettings();
          toast('Default timing offset saved', 'success', 1800);
        };
        $('setting-lyrics-provider').onchange = (e) => {
          s.preferredLyricsProvider = e.target.value;
          saveSettings();
          if (state.playback.currentTrack && s.preferredLyricsProvider !== 'auto') {
            selectTrackProvider(state.playback.currentTrack, s.preferredLyricsProvider);
          }
          toast(`Preferred lyrics provider saved: ${s.preferredLyricsProvider === 'auto' ? 'Auto (Best Word Sync)' : s.preferredLyricsProvider}`, 'success', 2000);
        };
        $('setting-low-ram').onchange = (e) => {
          s.lowRamMode = e.target.value === 'yes';
          document.body.classList.toggle('low-ram-mode', s.lowRamMode);
          saveSettings();
          toast('Performance setting saved', 'success', 1800);
        };
        $('btn-save-all-settings')?.addEventListener('click', async () => {
          s.theme = $('setting-theme').value;
          s.accentColor = $('setting-accent').value;
          s.playerBarVis = $('setting-bar-vis').value;
          s.verciStyle = $('setting-verci-style').value;
          s.verciPalette = $('setting-verci-palette').value;
          s.verciBg = $('setting-verci-bg').value;
          s.verciBratBg = $('setting-verci-brat-bg').value;
          s.verciBratText = $('setting-verci-brat-text').value;
          s.showLockscreenClock = $('setting-lock-clock').value === 'yes';
          s.preferredLyricsProvider = $('setting-lyrics-provider').value;
          s.defaultLyricsOffsetMs = parseInt($('setting-default-lyrics-offset').value, 10) || 0;
          s.lowRamMode = $('setting-low-ram').value === 'yes';
          const devNameVal = ($('setting-device-name')?.value || '').trim();
          if (devNameVal && devNameVal !== s.deviceName) {
            s.deviceName = devNameVal;
            await spotify.updateDeviceName(devNameVal);
          }
          document.body.className = `theme-${s.theme}${s.lowRamMode ? ' low-ram-mode' : ''}`;
          document.documentElement.style.setProperty('--color-accent', s.accentColor);
          saveSettings();
          events.emit('verci:style', s.verciStyle);
          events.emit('verci:palette', s.verciPalette);
          events.emit('verci:bg', s.verciBg);
          events.emit('settings:changed');
          toast('All settings saved!', 'success', 2200);
        });
        $('btn-save-device-name')?.addEventListener('click', async () => {
          const val = ($('setting-device-name').value || '').trim() || 'SpotiPlus Web';
          s.deviceName = val;
          saveSettings();
          await spotify.updateDeviceName(val);
          toast(`Device name updated: ${val}`, 'success');
          this.loadDevices($('devices-list'));
        });
        $('btn-open-qr-modal')?.addEventListener('click', () => openSettingsScannerModal());
        $('btn-open-code-modal')?.addEventListener('click', () => openCodeModal());

        // Equalizer initialization & wiring (26 premade presets + custom presets + live curve)
        if (!Array.isArray(s.eqBandsDb) || s.eqBandsDb.length !== 10) s.eqBandsDb = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        if (!Array.isArray(s.eqUserPresets)) s.eqUserPresets = [];

        const renderEqUi = () => {
          const wrap = $('eq-presets-wrap');
          const grid = $('eq-sliders-grid');
          const delBtn = $('btn-eq-delete-preset');
          const canvas = $('eq-curve-canvas');
          if (!wrap || !grid) return;

          const curUserIdx = s.eqUserPresets.findIndex(
            (p) => bandsMatch(p.bandsDb, s.eqBandsDb) && Math.abs((p.preampDb || 0) - (s.eqPreampDb || 0)) <= 0.05
          );
          const curBuiltInIdx = curUserIdx === -1
            ? EQ_PRESETS.findIndex((p) => bandsMatch(p.bandsDb, s.eqBandsDb))
            : -1;

          const winampChips = EQ_PRESETS.slice(0, WINAMP_PRESET_COUNT)
            .map((p, i) => `<button type="button" class="eq-preset-chip ${curBuiltInIdx === i ? 'active' : ''}" data-eq-builtin="${i}">${esc(p.name)}</button>`)
            .join('');
          const extraChips = EQ_PRESETS.slice(WINAMP_PRESET_COUNT)
            .map((p, idx) => {
              const i = WINAMP_PRESET_COUNT + idx;
              return `<button type="button" class="eq-preset-chip ${curBuiltInIdx === i ? 'active' : ''}" data-eq-builtin="${i}">${esc(p.name)}</button>`;
            })
            .join('');
          const userChips = s.eqUserPresets
            .map((p, i) => `<button type="button" class="eq-preset-chip eq-preset-user ${curUserIdx === i ? 'active' : ''}" data-eq-user="${i}">${esc(p.name)}</button>`)
            .join('');

          wrap.innerHTML = `
            <div class="eq-chip-group">${winampChips}</div>
            <div class="eq-chip-group eq-chip-extra">${extraChips}${userChips}</div>
          `;

          if (delBtn) {
            delBtn.style.display = curUserIdx >= 0 ? 'inline-block' : 'none';
            delBtn.dataset.userIdx = String(curUserIdx);
          }

          wrap.querySelectorAll('[data-eq-builtin]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const preset = EQ_PRESETS[+btn.dataset.eqBuiltin];
              if (!preset) return;
              s.eqBandsDb = [...preset.bandsDb];
              saveSettings();
              events.emit('eq:changed');
              renderEqUi();
            });
          });
          wrap.querySelectorAll('[data-eq-user]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const preset = s.eqUserPresets[+btn.dataset.eqUser];
              if (!preset) return;
              s.eqBandsDb = [...preset.bandsDb];
              s.eqPreampDb = preset.preampDb ?? 0;
              saveSettings();
              events.emit('eq:changed');
              renderEqUi();
            });
          });

          const preVal = Number(s.eqPreampDb || 0).toFixed(1);
          const preSliderHtml = `
            <div class="eq-band-col eq-preamp-col">
              <span class="eq-band-db" id="eq-val-pre">${preVal > 0 ? '+' : ''}${preVal}</span>
              <input type="range" class="eq-vert-slider" id="eq-slider-pre" min="-12" max="12" step="0.5" value="${s.eqPreampDb || 0}" title="Preamp (double-click to reset)" />
              <span class="eq-band-hz">Pre</span>
            </div>`;
          const bandSlidersHtml = EQ_BANDS.map((hz, i) => {
            const v = Number(s.eqBandsDb[i] || 0);
            return `
              <div class="eq-band-col">
                <span class="eq-band-db" id="eq-val-band-${i}">${v > 0 ? '+' : ''}${v.toFixed(1)}</span>
                <input type="range" class="eq-vert-slider" data-eq-band="${i}" min="-12" max="12" step="0.4" value="${v}" title="${formatHz(hz)} Hz (double-click to reset)" />
                <span class="eq-band-hz">${formatHz(hz)}</span>
              </div>`;
          }).join('');
          grid.innerHTML = preSliderHtml + bandSlidersHtml;

          const redrawCurve = () => {
            drawEqCurve(canvas, {
              on: !!s.eqOn,
              preampDb: s.eqPreampDb || 0,
              bandsDb: s.eqBandsDb,
            }, s.accentColor || '#1ed760');
          };

          const preEl = $('eq-slider-pre');
          preEl?.addEventListener('input', () => {
            const val = parseFloat(preEl.value) || 0;
            s.eqPreampDb = val;
            const lbl = $('eq-val-pre');
            if (lbl) lbl.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)}`;
            saveSettings();
            events.emit('eq:changed');
            redrawCurve();
          });
          preEl?.addEventListener('dblclick', () => {
            s.eqPreampDb = 0;
            saveSettings();
            events.emit('eq:changed');
            renderEqUi();
          });

          grid.querySelectorAll('[data-eq-band]').forEach((inp) => {
            const i = +inp.dataset.eqBand;
            inp.addEventListener('input', () => {
              const val = parseFloat(inp.value) || 0;
              s.eqBandsDb[i] = val;
              const lbl = $(`eq-val-band-${i}`);
              if (lbl) lbl.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)}`;
              saveSettings();
              events.emit('eq:changed');
              redrawCurve();
              wrap.querySelectorAll('.eq-preset-chip').forEach((c) => c.classList.remove('active'));
            });
            inp.addEventListener('dblclick', () => {
              s.eqBandsDb[i] = 0;
              saveSettings();
              events.emit('eq:changed');
              renderEqUi();
            });
          });

          redrawCurve();
        };

        $('setting-eq-on')?.addEventListener('change', (e) => {
          s.eqOn = e.target.value === 'yes';
          saveSettings();
          events.emit('eq:changed');
          renderEqUi();
        });
        $('btn-eq-reset-flat')?.addEventListener('click', () => {
          s.eqPreampDb = 0;
          s.eqBandsDb = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          saveSettings();
          events.emit('eq:changed');
          renderEqUi();
        });
        $('btn-eq-save-preset')?.addEventListener('click', () => {
          const name = ($('eq-preset-name-input')?.value || '').trim();
          if (!name) {
            toast('Enter a name for the custom preset', 'error');
            return;
          }
          const existingIdx = s.eqUserPresets.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
          const entry = { name, preampDb: s.eqPreampDb || 0, bandsDb: [...s.eqBandsDb] };
          if (existingIdx >= 0) s.eqUserPresets[existingIdx] = entry;
          else s.eqUserPresets.push(entry);
          saveSettings();
          if ($('eq-preset-name-input')) $('eq-preset-name-input').value = '';
          toast(`Saved EQ preset "${name}"`, 'success', 2000);
          renderEqUi();
        });
        $('btn-eq-delete-preset')?.addEventListener('click', (e) => {
          const idx = +e.target.dataset.userIdx;
          if (idx >= 0 && idx < s.eqUserPresets.length) {
            const removed = s.eqUserPresets.splice(idx, 1)[0];
            saveSettings();
            toast(`Deleted preset "${removed.name}"`, 'info', 2000);
            renderEqUi();
          }
        });
        renderEqUi();

        this.loadDevices($('devices-list'));
      },
    };
  }

  async loadDevices(el) {
    try {
      const devices = await spotify.devices();
      const myDev = (state.settings.deviceName || '').trim() || 'SpotiPlus Web';
      if (!devices.length) {
        el.innerHTML = `<p class="settings-desc">No devices found. The “${esc(myDev)}” device appears here once the browser player is ready (Spotify Premium required).</p>`;
        return;
      }
      el.innerHTML = devices
        .map(
          (d) => `<div class="settings-row"><div><strong>${esc(d.name)}</strong><p class="settings-desc">${esc(d.type)}${d.is_active ? ' • playing now' : ''}</p></div>
          <button class="settings-btn ${d.is_active ? '' : 'btn-primary'}" data-device="${esc(d.id)}">${d.is_active ? 'Active' : 'Play here'}</button></div>`
        )
        .join('');
      el.querySelectorAll('[data-device]').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await spotify.transfer(b.dataset.device, true);
            state.playback.activeDeviceId = b.dataset.device;
            toast('Playback moved', 'info', 2000);
            setTimeout(() => this.loadDevices(el), 800);
          } catch (e) {
            toast(`Could not switch device: ${e.message}`, 'error');
          }
        })
      );
    } catch (e) {
      el.innerHTML = `<p class="settings-desc">Could not load devices: ${esc(e.message)}</p>`;
    }
  }
}

export const views = new ViewManager();
