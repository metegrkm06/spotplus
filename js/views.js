// Spotifast Web - Views: every page is rendered from the signed-in account's real Spotify data.

import { state, events, navigateTo, saveSettings, toast } from './state.js';
import { spotify, uriId, uriType, DEFAULT_CLIENT_ID } from './spotify-api.js';
import { audio } from './audio-engine.js';
import {
  fetchLinerLyrics,
  linerClock,
  applyLyricsOffset,
  getTrackOffset,
  saveTrackOffset,
  lyricsCache,
} from './lyrics-engine.js';

const PLACEHOLDER =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><rect width='300' height='300' fill='%231d2127'/><text x='150' y='168' font-size='90' text-anchor='middle' fill='%236e7784'>♪</text></svg>";

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function pickImage(images, min = 300) {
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
    image: pickImage(p.images),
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
      if (state.currentPage.type === 'queue') this.render(state.currentPage);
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
      audio.playContext(playCtx.dataset.playContext).catch(() => {});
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
  trackTable(tracks, { contextUri = null, album = true, art = true, date = false, description = false } = {}) {
    const n = this.tables.push({ tracks, contextUri }) - 1;
    const rows = tracks
      .map((t, i) => {
        const artists = (t.artists || [])
          .map((a) => (a.id ? `<a data-nav="artist:${esc(a.id)}">${esc(a.name)}</a>` : esc(a.name)))
          .join(', ');
        const isTrack = uriType(t.uri) === 'track';
        return `
        <tr class="track-row" data-i="${i}">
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
          <td class="col-actions">
            ${isTrack ? `<button class="row-like" title="Save to Liked Songs">${HEART_SVG}</button>` : ''}
            <button class="row-queue" title="Add to queue">${QUEUE_SVG}</button>
          </td>
          <td class="col-dur">${formatDuration(t.duration_ms)}</td>
        </tr>`;
      })
      .join('');
    return `
      <div class="track-table-container"><table class="track-table" data-table="${n}">
        <thead><tr><th style="width:56px;text-align:center">#</th><th>Title</th>${album ? '<th>Album</th>' : ''}${date ? '<th style="width:130px">Date</th>' : ''}<th style="width:80px"></th><th style="width:70px;text-align:right">Time</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  hero({ type, title, image, desc = '', meta = '', round = false, playContext = null }) {
    return `
      <div class="hero-header">
        <img src="${esc(image)}" alt="" class="hero-cover-img ${round ? 'round' : ''}" />
        <div class="hero-info">
          <span class="hero-type">${esc(type)}</span>
          <h1 class="hero-title">${esc(title)}</h1>
          ${desc ? `<p class="hero-desc">${esc(desc)}</p>` : ''}
          <div class="hero-meta">${meta}</div>
        </div>
      </div>
      ${playContext ? `<div class="view-action-bar"><button class="play-btn-circle-lg" data-play-context="${esc(playContext)}" title="Play">${PLAY_SVG.replace('width="20" height="20"', 'width="26" height="26"')}</button></div>` : ''}`;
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
      ...playlists.slice(0, 5).map(
        (p) => `<div class="quick-pick-card" data-nav="playlist:${esc(p.id)}">
          <img src="${esc(pickImage(p.images, 64))}" class="quick-pick-img" alt="" />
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
        html: `<div class="view-content view-search"><h1 class="view-heading">Search</h1><p class="empty-msg">Search Spotify's full catalogue: songs, artists, albums, playlists and podcasts.</p></div>`,
      };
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
    const totalMs = p.trackItems.reduce((a, t) => a + (t.duration_ms || 0), 0);
    const meta = `<strong>${esc(p.owner?.display_name || 'Spotify')}</strong><span class="meta-dot">•</span>${p.total} songs${totalMs ? `, ${Math.round(totalMs / 60000)} min` : ''}${p.followers?.total ? `<span class="meta-dot">•</span>${p.followers.total.toLocaleString()} likes` : ''}`;
    const more = p.total > p.trackItems.length ? `<p class="empty-msg">Showing the first ${p.trackItems.length} of ${p.total} songs.</p>` : '';
    return {
      html: `<div class="view-content">${this.hero({ type: 'PLAYLIST', title: p.name, image: pickImage(p.images), desc: stripHtml(p.description), meta, playContext: p.uri })}${this.trackTable(p.trackItems, { contextUri: p.uri, date: true })}${more}</div>`,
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
        <div class="view-action-bar"><button class="play-btn-circle-lg" id="liked-play" title="Play">${PLAY_SVG.replace('width="20" height="20"', 'width="26" height="26"')}</button></div>
        <div id="liked-table">${this.trackTable(all, { date: true })}</div>
        ${all.length < first.total ? '<div style="text-align:center;margin-top:20px"><button class="settings-btn btn-primary" id="liked-more">Load more</button></div>' : ''}
      </div>`;
    return {
      html: html(),
      after: () => {
        document.getElementById('liked-play')?.addEventListener('click', () => audio.playUris(all.map((t) => t.uri), 0).catch(() => {}));
        const btn = document.getElementById('liked-more');
        btn?.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Loading…';
          try {
            const next = await spotify.savedTracks(all.length, 50);
            all.push(...next.items);
            const idx = +document.querySelector('#liked-table table').dataset.table;
            this.tables[idx] = { tracks: all, contextUri: null };
            document.getElementById('liked-table').innerHTML = this.trackTable(all, { date: true }).replace(/data-table="\d+"/, `data-table="${idx}"`);
            this.tables.pop();
            this._markPlaying();
            this._refreshHearts();
            if (all.length >= first.total) btn.remove();
            else {
              btn.disabled = false;
              btn.textContent = 'Load more';
            }
          } catch (e) {
            toast(`Could not load more: ${e.message}`, 'error');
            btn.disabled = false;
            btn.textContent = 'Load more';
          }
        });
      },
    };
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
    await audio.refreshQueue();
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

    const lyr = await this.fetchLyrics(track);
    const trackKey = track.uri || track.id;
    let offsetMs = getTrackOffset(trackKey);

    const formatOffset = (ms) => {
      if (ms === 0) return '0.0s';
      const sign = ms > 0 ? '+' : '';
      const abs = Math.abs(ms);
      return abs % 100 === 0 ? `${sign}${(ms / 1000).toFixed(1)}s` : `${sign}${(ms / 1000).toFixed(2)}s`;
    };

    const getProcessedLines = () => {
      if (!lyr) return [];
      const withOffset = applyLyricsOffset(lyr, offsetMs);
      return withOffset.syncedLines || withOffset.lines || [];
    };

    const head = () => `
      <div class="lyrics-header">
        <h2>${esc(track.name)}</h2>
        <p>${esc(track.artists.map((a) => a.name).join(', '))}</p>
        ${lyr?.synced ? `
          <div class="lyrics-offset-pill" title="Timing offset (Click to reset)">
            <button class="lyrics-offset-btn" id="view-offset-minus" title="Earlier (-0.1s)">−</button>
            <span class="lyrics-offset-badge" id="view-offset-val">${formatOffset(offsetMs)}</span>
            <button class="lyrics-offset-btn" id="view-offset-plus" title="Later (+0.1s)">+</button>
          </div>
        ` : ''}
      </div>`;

    if (!lyr || (!lyr.syncedLines?.length && !lyr.plainLyrics)) {
      return { html: `<div class="view-content view-lyrics"><div class="lyrics-container">${head()}<p class="empty-msg">No lyrics found for this song.</p></div></div>` };
    }

    const renderLines = (lines) => {
      if (!lyr.synced && lyr.plainLyrics) {
        return lyr.plainLyrics.split('\n').map((text) => `<div class="lyrics-line plain">${esc(text) || '&nbsp;'}</div>`).join('');
      }
      return lines
        .map((l, i) => `<div class="lyrics-line ${lyr.synced ? '' : 'plain'}" data-t="${l.timeMs ?? l.time}" data-i="${i}">${esc(l.text) || '&nbsp;'}</div>`)
        .join('');
    };

    return {
      html: `<div class="view-content view-lyrics"><div class="lyrics-container">${head()}<div class="lyrics-lines" id="view-lyrics-lines">${renderLines(getProcessedLines())}</div></div></div>`,
      after: () => {
        let lines = getProcessedLines();
        this.lyrics = lyr.synced ? { synced: true, lines } : null;
        this.lyricsIdx = -1;

        const bindLines = () => {
          this.container.querySelectorAll('.lyrics-line').forEach((el) =>
            el.addEventListener('click', () => {
              if (lyr.synced && el.dataset.t !== undefined) {
                const t = +el.dataset.t;
                linerClock.seek(t);
                audio.seek(t);
              }
            })
          );
        };
        bindLines();

        const minusBtn = document.getElementById('view-offset-minus');
        const plusBtn = document.getElementById('view-offset-plus');
        const badge = document.getElementById('view-offset-val');

        const updateOffset = (newOffset) => {
          offsetMs = newOffset;
          saveTrackOffset(trackKey, offsetMs);
          if (badge) badge.textContent = formatOffset(offsetMs);
          lines = getProcessedLines();
          this.lyrics = { synced: true, lines };
          const linesEl = document.getElementById('view-lyrics-lines');
          if (linesEl) {
            linesEl.innerHTML = renderLines(lines);
            bindLines();
          }
          this._syncLyrics(linerClock.getEstimatedTime());
        };

        minusBtn?.addEventListener('click', () => updateOffset(offsetMs - 100));
        plusBtn?.addEventListener('click', () => updateOffset(offsetMs + 100));
        badge?.addEventListener('click', () => updateOffset(0));

        this._syncLyrics(linerClock.getEstimatedTime());
      },
    };
  }

  _syncLyrics(positionMs) {
    if (!this.lyrics || state.currentPage.type !== 'lyrics') return;
    let idx = -1;
    const lines = this.lyrics.lines;
    for (let i = 0; i < lines.length; i++) {
      const lineTime = lines[i].timeMs ?? lines[i].time;
      const prevEnd = i > 0 && lines[i - 1].words?.length
        ? lines[i - 1].words[lines[i - 1].words.length - 1].endMs
        : (i > 0 ? (lines[i - 1].timeMs ?? lines[i - 1].time) : 0);
      const targetEarlyMs = Math.max(prevEnd, lineTime - 450);
      if (positionMs >= targetEarlyMs) {
        idx = i;
      } else {
        break;
      }
    }
    if (idx === this.lyricsIdx) return;
    this.lyricsIdx = idx;
    const els = this.container.querySelectorAll('.lyrics-line');
    els.forEach((el, i) => el.classList.toggle('active', i === idx));
    els[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
          <p class="settings-desc" style="margin-bottom:12px">Currently using: <b>${usingShared ? 'the shared Spotifast Client ID' : 'your own Client ID'}</b>.
          If pages fail with HTTP 403, the shared app is not allowing your account: create your own app at
          <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a>,
          add this Redirect URI, tick “Web API” and “Web Playback SDK”, add your Spotify account under <i>User management</i>, paste the Client ID below and sign in again.</p>
          <div class="settings-row"><div><strong>Redirect URI</strong></div><input class="settings-input" readonly value="${esc(redirect)}" onclick="this.select()" /></div>
          <div class="settings-row"><div><strong>Client ID</strong><p class="settings-desc">Leave empty for the shared one (${DEFAULT_CLIENT_ID.slice(0, 6)}…)</p></div>
            <input class="settings-input" id="setting-client-id" value="${esc(s.clientId)}" placeholder="Your Spotify Client ID" /></div>
          <div class="settings-row"><span></span><button class="settings-btn btn-primary" id="btn-save-client">Save &amp; sign in again</button></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Playback devices</h2>
          <div id="devices-list" class="devices-list">${loading()}</div>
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
              <option value="fisheye-v2" ${s.verciStyle === 'fisheye-v2' ? 'selected' : ''}>Fisheye V2 (Photo 2)</option>
              <option value="visual" ${s.verciStyle === 'visual' ? 'selected' : ''}>Visual (SF/Emoji)</option>
              <option value="ship" ${s.verciStyle === 'ship' ? 'selected' : ''}>Ship (3D Stack)</option>
              <option value="fisheye" ${s.verciStyle === 'fisheye' ? 'selected' : ''}>Fisheye (Lens)</option>
              <option value="fisheye-visual" ${s.verciStyle === 'fisheye-visual' ? 'selected' : ''}>Fisheye Visual</option>
            </select></div>
          <div class="settings-row"><div><strong>Lyrics++ color palette</strong></div>
            <select id="setting-verci-palette" class="settings-select">
              <option value="auto" ${s.verciPalette === 'auto' ? 'selected' : ''}>Auto Sync (Album Art)</option>
              <option value="verci" ${s.verciPalette === 'verci' ? 'selected' : ''}>Lyrics++ Signature Pink</option>
              <option value="cyan" ${s.verciPalette === 'cyan' ? 'selected' : ''}>Neon Cyan</option>
              <option value="amber" ${s.verciPalette === 'amber' ? 'selected' : ''}>Sunset Amber</option>
              <option value="violet" ${s.verciPalette === 'violet' ? 'selected' : ''}>Cyber Violet</option>
            </select></div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Keyboard shortcuts</h2>
          <table class="shortcuts-table">
            <tr><td><code>Space</code></td><td>Play / Pause</td></tr>
            <tr><td><code>Ctrl+→</code> / <code>Ctrl+←</code></td><td>Next / Previous</td></tr>
            <tr><td><code>Ctrl+↑</code> / <code>Ctrl+↓</code></td><td>Volume</td></tr>
            <tr><td><code>Ctrl+M</code></td><td>Lyrics++ floating lyrics</td></tr>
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
        this.loadDevices($('devices-list'));
      },
    };
  }

  async loadDevices(el) {
    try {
      const devices = await spotify.devices();
      if (!devices.length) {
        el.innerHTML = '<p class="settings-desc">No devices found. The “Spotifast Web” device appears here once the browser player is ready (Spotify Premium required).</p>';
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
