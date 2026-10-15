// Spotifast Web - View Renderers
// Implements Home, Search, Library, Playlist, Album, Artist, Queue, Lyrics, Settings

import { state, events, navigateTo, saveSettings } from './state.js';
import { spotify } from './spotify-api.js';
import { audio } from './audio-engine.js';
import { DEMO_LYRICS } from './demo-data.js';

export class ViewManager {
  constructor() {
    this.container = null;
  }

  attach(container) {
    this.container = container;
  }

  render(page) {
    if (!this.container) return;
    this.container.innerHTML = '';

    switch (page.type) {
      case 'home':
        this.renderHome();
        break;
      case 'search':
        this.renderSearch();
        break;
      case 'playlist':
        this.renderPlaylist(page.id);
        break;
      case 'album':
        this.renderAlbum(page.id);
        break;
      case 'artist':
        this.renderArtist(page.id);
        break;
      case 'liked':
        this.renderLiked();
        break;
      case 'queue':
        this.renderQueue();
        break;
      case 'lyrics':
        this.renderLyrics();
        break;
      case 'settings':
        this.renderSettings();
        break;
      default:
        this.renderHome();
    }

    // Scroll main viewport to top on page change
    this.container.scrollTop = 0;
  }

  getGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  formatDuration(ms) {
    const sec = Math.floor(ms / 1000);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  async renderHome() {
    const playlists = await spotify.getPlaylists();
    const tracks = await spotify.getLikedSongs();

    const homeHtml = `
      <div class="view-content view-home">
        <h1 class="view-heading">${this.getGreeting()}</h1>

        <!-- Quick Picks Grid -->
        <div class="quick-picks-grid">
          ${playlists.slice(0, 6).map(pl => `
            <div class="quick-pick-card" data-playlist-id="${pl.id}">
              <img src="${pl.images?.[0]?.url || 'assets/skin/main.png'}" alt="${pl.name}" class="quick-pick-img" />
              <span class="quick-pick-title">${pl.name}</span>
              <button class="play-btn-circle" data-play-playlist="${pl.id}" title="Play">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              </button>
            </div>
          `).join('')}
        </div>

        <!-- Shelf: Made For You -->
        <section class="shelf-section">
          <div class="shelf-header">
            <h2 class="shelf-title">Made For Carmine</h2>
            <span class="shelf-subtitle">Curated with Spotifast speed</span>
          </div>
          <div class="shelf-cards-row">
            ${playlists.map(pl => `
              <div class="media-card" data-playlist-id="${pl.id}">
                <div class="card-cover-wrap">
                  <img src="${pl.images?.[0]?.url || ''}" alt="${pl.name}" class="card-cover-img" loading="lazy" />
                  <button class="play-btn-circle" data-play-playlist="${pl.id}">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  </button>
                </div>
                <h3 class="card-title">${pl.name}</h3>
                <p class="card-desc">${pl.description || `By ${pl.owner?.display_name || 'Spotify'}`}</p>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- Shelf: Jump Back In (Top Tracks) -->
        <section class="shelf-section">
          <div class="shelf-header">
            <h2 class="shelf-title">Jump Back In</h2>
            <span class="shelf-subtitle">Your top recent rotations</span>
          </div>
          <div class="shelf-cards-row">
            ${tracks.slice(0, 8).map(trk => `
              <div class="media-card" data-track-id="${trk.id}">
                <div class="card-cover-wrap">
                  <img src="${trk.album?.images?.[0]?.url || ''}" alt="${trk.name}" class="card-cover-img" loading="lazy" />
                  <button class="play-btn-circle" data-play-track="${trk.id}">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  </button>
                </div>
                <h3 class="card-title">${trk.name}</h3>
                <p class="card-desc">${trk.artists?.map(a => a.name).join(', ')}</p>
              </div>
            `).join('')}
          </div>
        </section>
      </div>
    `;

    this.container.innerHTML = homeHtml;
    this._bindHomeClicks();
  }

  _bindHomeClicks() {
    this.container.querySelectorAll('[data-playlist-id]').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.play-btn-circle')) return;
        navigateTo('playlist', el.dataset.playlistId);
      });
    });

    this.container.querySelectorAll('[data-play-playlist]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const pl = await spotify.getPlaylist(btn.dataset.playPlaylist);
        if (pl?.tracks?.items?.[0]) {
          state.queue.next = pl.tracks.items;
          audio.playTrack(pl.tracks.items[0]);
        }
      });
    });

    this.container.querySelectorAll('[data-play-track]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const trkId = btn.dataset.playTrack;
        const tracks = await spotify.getLikedSongs();
        const trk = tracks.find(t => t.id === trkId);
        if (trk) {
          audio.playTrack(trk);
        }
      });
    });
  }

  async renderPlaylist(id) {
    const pl = await spotify.getPlaylist(id);
    if (!pl) return;

    const tracks = pl.tracks?.items || [];
    const totalMs = tracks.reduce((acc, t) => acc + (t.duration_ms || 180000), 0);
    const totalMins = Math.round(totalMs / 60000);

    const html = `
      <div class="view-content view-playlist">
        <!-- Hero Header -->
        <div class="hero-header">
          <img src="${pl.images?.[0]?.url || 'assets/skin/main.png'}" alt="${pl.name}" class="hero-cover-img" />
          <div class="hero-info">
            <span class="hero-type">PLAYLIST</span>
            <h1 class="hero-title">${pl.name}</h1>
            <p class="hero-desc">${pl.description || ''}</p>
            <div class="hero-meta">
              <span class="meta-owner"><strong>${pl.owner?.display_name || 'Spotify'}</strong></span>
              <span class="meta-dot">•</span>
              <span>${tracks.length} songs, about ${totalMins} min</span>
            </div>
          </div>
        </div>

        <!-- Action Bar -->
        <div class="view-action-bar">
          <button class="play-btn-circle-lg" id="btn-playlist-play" title="Play">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </button>
          <button class="action-btn-icon" title="Save to Your Library">
            <img src="assets/icons/heart.svg" width="22" height="22" alt="Like" />
          </button>
        </div>

        <!-- Track Table -->
        <div class="track-table-container">
          <table class="track-table">
            <thead>
              <tr>
                <th style="width: 40px; text-align: center;">#</th>
                <th>Title</th>
                <th>Album</th>
                <th style="width: 140px;">Date added</th>
                <th style="width: 70px; text-align: right;"><img src="assets/icons/audio-lines.svg" width="16" height="16" alt="Duration" /></th>
              </tr>
            </thead>
            <tbody>
              ${tracks.map((t, idx) => `
                <tr class="track-row" data-track-index="${idx}">
                  <td class="col-num">${idx + 1}</td>
                  <td class="col-title">
                    <img src="${t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || ''}" class="track-thumb" />
                    <div class="track-names">
                      <span class="track-name">${t.name}</span>
                      <span class="track-artist">${t.artists?.map(a => a.name).join(', ')}</span>
                    </div>
                  </td>
                  <td class="col-album">${t.album?.name || ''}</td>
                  <td class="col-date">${t.added_at ? new Date(t.added_at).toLocaleDateString() : 'Recently'}</td>
                  <td class="col-dur">${this.formatDuration(t.duration_ms || 180000)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    this.container.querySelector('#btn-playlist-play')?.addEventListener('click', () => {
      if (tracks[0]) {
        state.queue.next = tracks;
        audio.playTrack(tracks[0]);
      }
    });

    this.container.querySelectorAll('.track-row').forEach(row => {
      row.addEventListener('dblclick', () => {
        const idx = parseInt(row.dataset.trackIndex);
        if (tracks[idx]) {
          state.queue.next = tracks.slice(idx);
          audio.playTrack(tracks[idx]);
        }
      });
    });
  }

  async renderAlbum(id) {
    const alb = await spotify.getAlbum(id);
    if (!alb) return;
    const tracks = alb.tracks?.items || [];

    const html = `
      <div class="view-content view-album">
        <div class="hero-header">
          <img src="${alb.images?.[0]?.url || ''}" alt="${alb.name}" class="hero-cover-img" />
          <div class="hero-info">
            <span class="hero-type">ALBUM</span>
            <h1 class="hero-title">${alb.name}</h1>
            <div class="hero-meta">
              <span class="meta-owner"><strong>${alb.artists?.[0]?.name || ''}</strong></span>
              <span class="meta-dot">•</span>
              <span>${alb.release_date?.slice(0, 4) || '2022'}</span>
              <span class="meta-dot">•</span>
              <span>${tracks.length} songs</span>
            </div>
          </div>
        </div>

        <div class="view-action-bar">
          <button class="play-btn-circle-lg" id="btn-album-play">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </button>
        </div>

        <div class="track-table-container">
          <table class="track-table">
            <thead>
              <tr>
                <th style="width: 40px; text-align: center;">#</th>
                <th>Title</th>
                <th style="width: 70px; text-align: right;">Duration</th>
              </tr>
            </thead>
            <tbody>
              ${tracks.map((t, idx) => `
                <tr class="track-row" data-track-index="${idx}">
                  <td class="col-num">${t.track_number || idx + 1}</td>
                  <td class="col-title">
                    <div class="track-names">
                      <span class="track-name">${t.name}</span>
                      <span class="track-artist">${t.artists?.map(a => a.name).join(', ')}</span>
                    </div>
                  </td>
                  <td class="col-dur">${this.formatDuration(t.duration_ms || 180000)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    this.container.querySelector('#btn-album-play')?.addEventListener('click', () => {
      if (tracks[0]) {
        state.queue.next = tracks;
        audio.playTrack(tracks[0]);
      }
    });

    this.container.querySelectorAll('.track-row').forEach(row => {
      row.addEventListener('dblclick', () => {
        const idx = parseInt(row.dataset.trackIndex);
        if (tracks[idx]) {
          state.queue.next = tracks.slice(idx);
          audio.playTrack(tracks[idx]);
        }
      });
    });
  }

  async renderArtist(id) {
    const art = await spotify.getArtist(id);
    if (!art) return;
    const topTracks = art.top_tracks || [];
    const albums = art.albums || [];

    const html = `
      <div class="view-content view-artist">
        <div class="artist-hero-header">
          <img src="${art.images?.[0]?.url || ''}" alt="${art.name}" class="artist-hero-avatar" />
          <div class="artist-hero-info">
            <span class="hero-type">VERIFIED ARTIST</span>
            <h1 class="artist-hero-title">${art.name}</h1>
            <p class="artist-listeners">${(art.followers?.total || art.followers || 1500000).toLocaleString()} monthly listeners</p>
          </div>
        </div>

        <div class="view-action-bar">
          <button class="play-btn-circle-lg" id="btn-artist-play">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </button>
        </div>

        <section class="artist-section">
          <h2 class="section-title">Popular</h2>
          <table class="track-table">
            <tbody>
              ${topTracks.map((t, idx) => `
                <tr class="track-row" data-artist-track-index="${idx}">
                  <td class="col-num">${idx + 1}</td>
                  <td class="col-title">
                    <img src="${t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || ''}" class="track-thumb" />
                    <div class="track-names">
                      <span class="track-name">${t.name}</span>
                    </div>
                  </td>
                  <td class="col-dur">${this.formatDuration(t.duration_ms || 180000)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </section>

        <section class="artist-section">
          <h2 class="section-title">Discography</h2>
          <div class="shelf-cards-row">
            ${albums.map(al => `
              <div class="media-card" data-album-id="${al.id}">
                <div class="card-cover-wrap">
                  <img src="${al.images?.[0]?.url || ''}" class="card-cover-img" />
                </div>
                <h3 class="card-title">${al.name}</h3>
                <p class="card-desc">${al.release_date?.slice(0, 4) || 'Album'}</p>
              </div>
            `).join('')}
          </div>
        </section>
      </div>
    `;

    this.container.innerHTML = html;

    this.container.querySelector('#btn-artist-play')?.addEventListener('click', () => {
      if (topTracks[0]) {
        state.queue.next = topTracks;
        audio.playTrack(topTracks[0]);
      }
    });

    this.container.querySelectorAll('.track-row').forEach(row => {
      row.addEventListener('dblclick', () => {
        const idx = parseInt(row.dataset.artistTrackIndex);
        if (topTracks[idx]) {
          state.queue.next = topTracks.slice(idx);
          audio.playTrack(topTracks[idx]);
        }
      });
    });

    this.container.querySelectorAll('[data-album-id]').forEach(c => {
      c.addEventListener('click', () => navigateTo('album', c.dataset.albumId));
    });
  }

  async renderLiked() {
    const tracks = await spotify.getLikedSongs();

    const html = `
      <div class="view-content view-liked">
        <div class="hero-header liked-hero-header">
          <div class="liked-cover-art">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
          </div>
          <div class="hero-info">
            <span class="hero-type">PLAYLIST</span>
            <h1 class="hero-title">Liked Songs</h1>
            <div class="hero-meta">
              <span class="meta-owner"><strong>Carmine</strong></span>
              <span class="meta-dot">•</span>
              <span>${tracks.length} songs</span>
            </div>
          </div>
        </div>

        <div class="view-action-bar">
          <button class="play-btn-circle-lg" id="btn-liked-play">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </button>
        </div>

        <div class="track-table-container">
          <table class="track-table">
            <thead>
              <tr>
                <th style="width: 40px; text-align: center;">#</th>
                <th>Title</th>
                <th>Album</th>
                <th style="width: 70px; text-align: right;">Duration</th>
              </tr>
            </thead>
            <tbody>
              ${tracks.map((t, idx) => `
                <tr class="track-row" data-liked-track-index="${idx}">
                  <td class="col-num">${idx + 1}</td>
                  <td class="col-title">
                    <img src="${t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || ''}" class="track-thumb" />
                    <div class="track-names">
                      <span class="track-name">${t.name}</span>
                      <span class="track-artist">${t.artists?.map(a => a.name).join(', ')}</span>
                    </div>
                  </td>
                  <td class="col-album">${t.album?.name || ''}</td>
                  <td class="col-dur">${this.formatDuration(t.duration_ms || 180000)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    this.container.querySelector('#btn-liked-play')?.addEventListener('click', () => {
      if (tracks[0]) {
        state.queue.next = tracks;
        audio.playTrack(tracks[0]);
      }
    });

    this.container.querySelectorAll('.track-row').forEach(row => {
      row.addEventListener('dblclick', () => {
        const idx = parseInt(row.dataset.likedTrackIndex);
        if (tracks[idx]) {
          state.queue.next = tracks.slice(idx);
          audio.playTrack(tracks[idx]);
        }
      });
    });
  }

  async renderSearch() {
    const query = state.ui.searchQuery;
    let results = null;
    if (query) {
      results = await spotify.search(query);
    }

    const categories = [
      { name: 'Podcasts', color: '#006450' },
      { name: 'Made For You', color: '#1e3264' },
      { name: 'Charts', color: '#8d67ab' },
      { name: 'New Releases', color: '#e8115b' },
      { name: 'Discover', color: '#8c1932' },
      { name: 'Live Events', color: '#7358ff' },
      { name: 'Electronic', color: '#af2896' },
      { name: 'Hip-Hop', color: '#bc5900' },
      { name: 'Indie', color: '#503750' },
      { name: 'Rock', color: '#e91429' },
      { name: 'Chill', color: '#477d95' },
      { name: 'Focus', color: '#509bf5' }
    ];

    const html = `
      <div class="view-content view-search">
        ${!results ? `
          <h2 class="view-heading">Browse all</h2>
          <div class="genres-grid">
            ${categories.map(c => `
              <div class="genre-card" style="background-color: ${c.color}">
                <h3 class="genre-title">${c.name}</h3>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="search-results-section">
            <h2 class="section-title">Songs</h2>
            <div class="track-table-container">
              <table class="track-table">
                <tbody>
                  ${(results.tracks?.items || []).slice(0, 5).map((t, idx) => `
                    <tr class="track-row" data-search-track-index="${idx}">
                      <td class="col-num">${idx + 1}</td>
                      <td class="col-title">
                        <img src="${t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || ''}" class="track-thumb" />
                        <div class="track-names">
                          <span class="track-name">${t.name}</span>
                          <span class="track-artist">${t.artists?.map(a => a.name).join(', ')}</span>
                        </div>
                      </td>
                      <td class="col-dur">${this.formatDuration(t.duration_ms || 180000)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <h2 class="section-title" style="margin-top: 32px;">Playlists</h2>
            <div class="shelf-cards-row">
              ${(results.playlists?.items || []).map(pl => `
                <div class="media-card" data-playlist-id="${pl.id}">
                  <div class="card-cover-wrap">
                    <img src="${pl.images?.[0]?.url || ''}" class="card-cover-img" />
                  </div>
                  <h3 class="card-title">${pl.name}</h3>
                </div>
              `).join('')}
            </div>
          </div>
        `}
      </div>
    `;

    this.container.innerHTML = html;

    if (results?.tracks?.items) {
      this.container.querySelectorAll('.track-row').forEach(row => {
        row.addEventListener('dblclick', () => {
          const idx = parseInt(row.dataset.searchTrackIndex);
          audio.playTrack(results.tracks.items[idx]);
        });
      });
    }

    this.container.querySelectorAll('[data-playlist-id]').forEach(c => {
      c.addEventListener('click', () => navigateTo('playlist', c.dataset.playlistId));
    });
  }

  renderQueue() {
    const current = state.playback.currentTrack;
    const nextTracks = state.queue.next;

    const html = `
      <div class="view-content view-queue">
        <h1 class="view-heading">Play Queue</h1>

        <section class="queue-section">
          <h2 class="section-title">Now Playing</h2>
          ${current ? `
            <div class="queue-item current">
              <img src="${current.album?.images?.[2]?.url || current.album?.images?.[0]?.url || ''}" class="queue-thumb" />
              <div class="queue-names">
                <span class="queue-title">${current.name}</span>
                <span class="queue-artist">${current.artists?.map(a => a.name).join(', ')}</span>
              </div>
              <span class="queue-dur">${this.formatDuration(current.duration_ms || 180000)}</span>
            </div>
          ` : `<p class="empty-msg">No track currently playing</p>`}
        </section>

        <section class="queue-section" style="margin-top: 32px;">
          <h2 class="section-title">Next Up</h2>
          ${nextTracks.length > 0 ? nextTracks.map((t, idx) => `
            <div class="queue-item" data-queue-index="${idx}">
              <span class="queue-idx">${idx + 1}</span>
              <img src="${t.album?.images?.[2]?.url || t.album?.images?.[0]?.url || ''}" class="queue-thumb" />
              <div class="queue-names">
                <span class="queue-title">${t.name}</span>
                <span class="queue-artist">${t.artists?.map(a => a.name).join(', ')}</span>
              </div>
              <span class="queue-dur">${this.formatDuration(t.duration_ms || 180000)}</span>
            </div>
          `).join('') : `<p class="empty-msg">Queue is empty</p>`}
        </section>
      </div>
    `;

    this.container.innerHTML = html;

    this.container.querySelectorAll('.queue-item[data-queue-index]').forEach(el => {
      el.addEventListener('dblclick', () => {
        const idx = parseInt(el.dataset.queueIndex);
        audio.playTrack(nextTracks[idx]);
      });
    });
  }

  renderLyrics() {
    const current = state.playback.currentTrack;
    const lyricsLines = DEMO_LYRICS.default;

    const html = `
      <div class="view-content view-lyrics">
        <div class="lyrics-container" id="lyrics-scroll-box">
          <div class="lyrics-header">
            <h2>${current?.name || 'Now Playing'}</h2>
            <p>${current?.artists?.map(a => a.name).join(', ') || ''}</p>
          </div>
          <div class="lyrics-lines">
            ${lyricsLines.map((line, idx) => `
              <div class="lyrics-line" data-line-time="${line.time}" data-line-idx="${idx}">
                ${line.text}
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    // Click line to seek
    this.container.querySelectorAll('.lyrics-line').forEach(el => {
      el.addEventListener('click', () => {
        const t = parseInt(el.dataset.lineTime);
        audio.seek(t);
      });
    });

    // Sync line highlighting with progress
    events.on('playback:progress', ({ positionMs }) => {
      let activeIdx = 0;
      for (let i = 0; i < lyricsLines.length; i++) {
        if (positionMs >= lyricsLines[i].time) {
          activeIdx = i;
        }
      }
      this.container.querySelectorAll('.lyrics-line').forEach((el, idx) => {
        if (idx === activeIdx) {
          el.classList.add('active');
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          el.classList.remove('active');
        }
      });
    });
  }

  renderSettings() {
    const s = state.settings;

    const html = `
      <div class="view-content view-settings">
        <h1 class="view-heading">Settings</h1>

        <div class="settings-group">
          <h2 class="settings-group-title">Spotify Account</h2>
          <div class="settings-row">
            <div>
              <strong>Mode</strong>
              <p class="settings-desc">Currently running: <strong>${s.demoMode ? 'Spotifast Demo Mode (Offline)' : 'Live Spotify Account'}</strong></p>
            </div>
            <div>
              ${s.demoMode ? `
                <button class="settings-btn btn-primary" id="btn-spotify-login">Sign in with Spotify</button>
              ` : `
                <button class="settings-btn btn-danger" id="btn-spotify-logout">Sign out</button>
              `}
            </div>
          </div>

          <div class="settings-row">
            <div>
              <strong>Spotify Client ID</strong>
              <p class="settings-desc">Custom registered PKCE Client ID from Spotify Developer Dashboard</p>
            </div>
            <input type="text" id="setting-client-id" class="settings-input" value="${s.clientId || ''}" placeholder="d420a117a32841c2b3474932e49fb54b" />
          </div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Audio & Playback</h2>
          <div class="settings-row">
            <div>
              <strong>Audio Quality</strong>
              <p class="settings-desc">Streaming quality for Spotify playback</p>
            </div>
            <select id="setting-quality" class="settings-select">
              <option value="normal" ${s.audioQuality === 'normal' ? 'selected' : ''}>Normal (96 kbps)</option>
              <option value="high" ${s.audioQuality === 'high' ? 'selected' : ''}>High (160 kbps)</option>
              <option value="very_high" ${s.audioQuality === 'very_high' ? 'selected' : ''}>Very High (320 kbps)</option>
            </select>
          </div>

          <div class="settings-row">
            <div>
              <strong>Volume Normalization</strong>
              <p class="settings-desc">Keep consistent volume between tracks</p>
            </div>
            <input type="checkbox" id="setting-norm" ${s.volumeNormalization ? 'checked' : ''} class="settings-checkbox" />
          </div>

          <div class="settings-row">
            <div>
              <strong>Player Bar Visualizer</strong>
              <p class="settings-desc">Ambient reactive visualizer glowing behind the player footer</p>
            </div>
            <select id="setting-bar-vis" class="settings-select">
              <option value="spectrum" ${s.playerBarVis === 'spectrum' ? 'selected' : ''}>Spectrum Analyzer</option>
              <option value="waveform" ${s.playerBarVis === 'waveform' ? 'selected' : ''}>Waveform</option>
              <option value="off" ${s.playerBarVis === 'off' ? 'selected' : ''}>Off</option>
            </select>
          </div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Appearance & Themes</h2>
          <div class="settings-row">
            <div>
              <strong>Theme</strong>
              <p class="settings-desc">Color palette matching Spotifast desktop</p>
            </div>
            <select id="setting-theme" class="settings-select">
              <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>Spotifast Dark</option>
              <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Spotifast Light</option>
              <option value="custom" ${s.theme === 'custom' ? 'selected' : ''}>Custom Accent</option>
            </select>
          </div>

          <div class="settings-row">
            <div>
              <strong>Accent Color</strong>
              <p class="settings-desc">Primary brand & highlight color</p>
            </div>
            <input type="color" id="setting-accent" value="${s.accentColor || '#1ed760'}" />
          </div>

          <div class="settings-row">
            <div>
              <strong>Winamp Scale</strong>
              <p class="settings-desc">Integer pixel scaling for the Winamp mini player</p>
            </div>
            <select id="setting-winamp-scale" class="settings-select">
              <option value="1" ${s.winampScale === 1 ? 'selected' : ''}>1x (Original 275px)</option>
              <option value="2" ${s.winampScale === 2 ? 'selected' : ''}>2x (Crisp Retina 550px)</option>
              <option value="3" ${s.winampScale === 3 ? 'selected' : ''}>3x (Large 825px)</option>
            </select>
          </div>
        </div>

        <div class="settings-group">
          <h2 class="settings-group-title">Keyboard Shortcuts</h2>
          <table class="shortcuts-table">
            <tr><td><code>Space</code></td><td>Play / Pause</td></tr>
            <tr><td><code>Ctrl+Right</code> / <code>Cmd+Right</code></td><td>Next Track</td></tr>
            <tr><td><code>Ctrl+Left</code> / <code>Cmd+Left</code></td><td>Previous Track</td></tr>
            <tr><td><code>Ctrl+Up</code> / <code>Ctrl+Down</code></td><td>Volume Up / Down</td></tr>
            <tr><td><code>Ctrl+M</code> / <code>Cmd+Shift+M</code></td><td>Toggle Winamp Mini Player</td></tr>
            <tr><td><code>V</code></td><td>Toggle MilkDrop Visualizer</td></tr>
            <tr><td><code>L</code></td><td>Toggle Synced Lyrics</td></tr>
            <tr><td><code>Q</code></td><td>Toggle Queue</td></tr>
            <tr><td><code>/</code> or <code>Ctrl+K</code></td><td>Focus Search</td></tr>
          </table>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    // Login / Logout buttons
    this.container.querySelector('#btn-spotify-login')?.addEventListener('click', () => spotify.login());
    this.container.querySelector('#btn-spotify-logout')?.addEventListener('click', () => {
      spotify.logout();
      this.renderSettings();
    });

    // Inputs
    this.container.querySelector('#setting-client-id')?.addEventListener('change', (e) => {
      s.clientId = e.target.value.trim();
      saveSettings();
    });

    this.container.querySelector('#setting-quality')?.addEventListener('change', (e) => {
      s.audioQuality = e.target.value;
      saveSettings();
    });

    this.container.querySelector('#setting-norm')?.addEventListener('change', (e) => {
      s.volumeNormalization = e.target.checked;
      saveSettings();
    });

    this.container.querySelector('#setting-bar-vis')?.addEventListener('change', (e) => {
      s.playerBarVis = e.target.value;
      saveSettings();
    });

    this.container.querySelector('#setting-theme')?.addEventListener('change', (e) => {
      s.theme = e.target.value;
      document.body.className = `theme-${s.theme}`;
      saveSettings();
    });

    this.container.querySelector('#setting-accent')?.addEventListener('input', (e) => {
      s.accentColor = e.target.value;
      document.documentElement.style.setProperty('--color-accent', s.accentColor);
      saveSettings();
    });

    this.container.querySelector('#setting-winamp-scale')?.addEventListener('change', (e) => {
      const scale = parseInt(e.target.value);
      events.emit('winamp:scale', scale);
    });
  }
}

export const views = new ViewManager();
