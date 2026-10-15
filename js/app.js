// Spotifast Web - Main Application Orchestrator
// Coordinates Navigation, Playback, Visualizers, Keyboard Shortcuts, and Views

import { state, events, navigateTo, navigateBack, navigateForward, saveSettings } from './state.js';
import { spotify } from './spotify-api.js';
import { audio } from './audio-engine.js';
import { visualizer } from './visualizer.js';
import { milkdrop } from './milkdrop.js';
import { winamp } from './winamp.js';
import { views } from './views.js';
import { DEMO_TRACKS, DEMO_PLAYLISTS } from './demo-data.js';

class App {
  async init() {
    console.log('⚡ Initializing Spotifast Web...');

    // 1. Apply theme
    document.body.className = `theme-${state.settings.theme}`;
    document.documentElement.style.setProperty('--color-accent', state.settings.accentColor);

    // 2. Attach UI elements
    views.attach(document.getElementById('main-viewport'));
    winamp.attach(document.getElementById('winamp-container'));
    milkdrop.attach(
      document.getElementById('milkdrop-container'),
      document.getElementById('milkdrop-canvas')
    );

    const playerBarCanvas = document.getElementById('playerbar-vis-canvas');
    if (playerBarCanvas) {
      visualizer.attachPlayerBarCanvas(playerBarCanvas);
      window.addEventListener('resize', () => visualizer.resizePlayerBar());
    }

    // 3. Handle OAuth Callback if returning from Spotify authorize
    await spotify.handleCallback();

    // 4. Load initial library
    const playlists = await spotify.getPlaylists();
    state.library.playlists = playlists;
    state.queue.next = DEMO_TRACKS;

    // Set initial default track
    if (!state.playback.currentTrack && DEMO_TRACKS[0]) {
      state.playback.currentTrack = DEMO_TRACKS[0];
      state.playback.durationMs = DEMO_TRACKS[0].duration_ms;
    }

    // 5. Render Sidebar & Initial View
    this.renderSidebar();
    views.render(state.currentPage);
    this.updatePlayerBar();

    // 6. Bind global event listeners
    this.bindTopbar();
    this.bindSidebar();
    this.bindPlayerBar();
    this.bindKeyboardShortcuts();
    this.bindGlobalEvents();

    // 7. Start visualizer loop
    visualizer.start();

    console.log('🚀 Spotifast Web is ready!');
  }

  renderSidebar() {
    const listEl = document.getElementById('sidebar-playlists');
    if (!listEl) return;

    listEl.innerHTML = '';
    const playlists = state.library.playlists || [];

    playlists.forEach(pl => {
      const item = document.createElement('div');
      item.className = 'sidebar-item playlist-item';
      item.dataset.playlistId = pl.id;
      item.innerHTML = `
        <img src="${pl.images?.[0]?.url || 'assets/skin/main.png'}" class="sidebar-item-thumb" />
        <div class="sidebar-item-info">
          <span class="sidebar-item-name">${pl.name}</span>
          <span class="sidebar-item-sub">Playlist • ${pl.owner?.display_name || 'Spotify'}</span>
        </div>
      `;
      item.addEventListener('click', () => navigateTo('playlist', pl.id));
      listEl.appendChild(item);
    });
  }

  bindTopbar() {
    // History Back / Forward
    const btnBack = document.getElementById('topbar-btn-back');
    const btnFwd = document.getElementById('topbar-btn-forward');

    btnBack?.addEventListener('click', () => navigateBack());
    btnFwd?.addEventListener('click', () => navigateForward());

    // Search Input
    const searchInput = document.getElementById('topbar-search-input');
    searchInput?.addEventListener('input', (e) => {
      state.ui.searchQuery = e.target.value.trim();
      if (state.currentPage.type !== 'search') {
        navigateTo('search');
      } else {
        views.renderSearch();
      }
    });

    // Winamp Toggle Button in Topbar
    document.getElementById('topbar-btn-winamp')?.addEventListener('click', () => {
      winamp.toggle();
    });

    // Milkdrop Toggle Button in Topbar
    document.getElementById('topbar-btn-milkdrop')?.addEventListener('click', () => {
      milkdrop.toggle();
    });

    // Settings Button in Topbar
    document.getElementById('topbar-btn-settings')?.addEventListener('click', () => {
      navigateTo('settings');
    });

    // Account Dropdown / Avatar
    const avatar = document.getElementById('topbar-avatar');
    avatar?.addEventListener('click', () => {
      navigateTo('settings');
    });
  }

  bindSidebar() {
    // Navigation Links
    document.getElementById('nav-home')?.addEventListener('click', () => navigateTo('home'));
    document.getElementById('nav-search')?.addEventListener('click', () => {
      document.getElementById('topbar-search-input')?.focus();
      navigateTo('search');
    });
    document.getElementById('nav-liked')?.addEventListener('click', () => navigateTo('liked'));

    // Filter Chips
    document.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        state.ui.activeFilter = chip.dataset.filter;
      });
    });
  }

  bindPlayerBar() {
    // Play / Pause
    const btnPlay = document.getElementById('player-btn-play');
    btnPlay?.addEventListener('click', () => {
      if (state.playback.isPlaying) {
        audio.pause();
      } else {
        if (state.playback.currentTrack) {
          audio.resume();
        } else if (state.queue.next[0]) {
          audio.playTrack(state.queue.next[0]);
        }
      }
    });

    // Previous / Next
    document.getElementById('player-btn-prev')?.addEventListener('click', () => {
      this.playPreviousTrack();
    });

    document.getElementById('player-btn-next')?.addEventListener('click', () => {
      this.playNextTrack();
    });

    // Scrubber
    const scrubber = document.getElementById('player-scrubber');
    if (scrubber) {
      scrubber.addEventListener('input', (e) => {
        const pct = parseFloat(e.target.value) / 100;
        const posMs = pct * (state.playback.durationMs || 180000);
        audio.seek(posMs);
      });
    }

    // Volume
    const volSlider = document.getElementById('player-vol-slider');
    volSlider?.addEventListener('input', (e) => {
      audio.setVolume(parseFloat(e.target.value));
    });

    const volMuteBtn = document.getElementById('player-btn-vol');
    volMuteBtn?.addEventListener('click', () => {
      audio.setMuted(!state.playback.isMuted);
    });

    // Lyrics Button
    document.getElementById('player-btn-lyrics')?.addEventListener('click', () => {
      if (state.currentPage.type === 'lyrics') {
        navigateBack();
      } else {
        navigateTo('lyrics');
      }
    });

    // Queue Button
    document.getElementById('player-btn-queue')?.addEventListener('click', () => {
      if (state.currentPage.type === 'queue') {
        navigateBack();
      } else {
        navigateTo('queue');
      }
    });

    // Mini Player Button (Winamp)
    document.getElementById('player-btn-miniplayer')?.addEventListener('click', () => {
      winamp.toggle();
    });

    // Milkdrop Fullscreen Button
    document.getElementById('player-btn-visualizer')?.addEventListener('click', () => {
      milkdrop.toggle();
    });

    // Ambient Player Bar Canvas Click to cycle mode
    const playerBarCanvas = document.getElementById('playerbar-vis-canvas');
    playerBarCanvas?.addEventListener('click', () => {
      const modes = ['spectrum', 'waveform', 'off'];
      const nextIdx = (modes.indexOf(state.settings.playerBarVis) + 1) % modes.length;
      state.settings.playerBarVis = modes[nextIdx];
      saveSettings();
    });
  }

  playNextTrack() {
    if (state.queue.next.length > 0) {
      const next = state.queue.next.shift();
      state.queue.history.push(state.playback.currentTrack);
      audio.playTrack(next);
      winamp.renderPlaylist();
    }
  }

  playPreviousTrack() {
    if (state.queue.history.length > 0) {
      const prev = state.queue.history.pop();
      if (state.playback.currentTrack) {
        state.queue.next.unshift(state.playback.currentTrack);
      }
      audio.playTrack(prev);
      winamp.renderPlaylist();
    } else {
      audio.seek(0);
    }
  }

  updatePlayerBar() {
    const track = state.playback.currentTrack;
    if (!track) return;

    // Artwork
    const coverEl = document.getElementById('player-cover-img');
    if (coverEl) {
      coverEl.src = track.album?.images?.[0]?.url || 'assets/skin/main.png';
    }

    // Title & Artist
    const titleEl = document.getElementById('player-track-name');
    if (titleEl) titleEl.textContent = track.name;

    const artistEl = document.getElementById('player-track-artist');
    if (artistEl) artistEl.textContent = track.artists?.map(a => a.name).join(', ') || '';

    // Play/Pause icon
    const playBtn = document.getElementById('player-btn-play');
    if (playBtn) {
      playBtn.innerHTML = state.playback.isPlaying
        ? `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>`
        : `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
    }

    // Timestamps
    const curTimeEl = document.getElementById('player-time-current');
    const totTimeEl = document.getElementById('player-time-total');
    if (curTimeEl) curTimeEl.textContent = views.formatDuration(state.playback.positionMs);
    if (totTimeEl) totTimeEl.textContent = views.formatDuration(state.playback.durationMs || 180000);

    // Scrubber
    const scrubber = document.getElementById('player-scrubber');
    if (scrubber && state.playback.durationMs > 0) {
      const pct = (state.playback.positionMs / state.playback.durationMs) * 100;
      scrubber.value = pct;
      scrubber.style.setProperty('--seek-before-width', `${pct}%`);
    }
  }

  bindGlobalEvents() {
    events.on('navigation:changed', (page) => {
      views.render(page);
      // Update active nav styling
      document.querySelectorAll('.sidebar-item').forEach(i => i.classList.remove('active'));
      if (page.type === 'home') document.getElementById('nav-home')?.classList.add('active');
      if (page.type === 'search') document.getElementById('nav-search')?.classList.add('active');
      if (page.type === 'liked') document.getElementById('nav-liked')?.classList.add('active');
      if (page.type === 'playlist') {
        document.querySelector(`.playlist-item[data-playlist-id="${page.id}"]`)?.classList.add('active');
      }
    });

    events.on('playback:state', () => {
      this.updatePlayerBar();
    });

    events.on('playback:progress', () => {
      this.updatePlayerBar();
    });

    events.on('playback:ended', () => {
      this.playNextTrack();
    });

    events.on('auth:changed', async () => {
      const user = state.auth.user;
      const avatarImg = document.querySelector('#topbar-avatar img');
      if (avatarImg && user?.avatarUrl) {
        avatarImg.src = user.avatarUrl;
      }
      const playlists = await spotify.getPlaylists();
      state.library.playlists = playlists;
      this.renderSidebar();
      views.render(state.currentPage);
    });

    events.on('winamp:scale', (scale) => {
      winamp.applyScale(scale);
    });

    events.on('playback:prev', () => this.playPreviousTrack());
    events.on('playback:next', () => this.playNextTrack());
    events.on('playback:play', () => audio.resume());
    events.on('playback:pause', () => audio.pause());
    events.on('playback:stop', () => {
      audio.pause();
      audio.seek(0);
    });
  }

  bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      // Don't intercept if user is typing in an input
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        if (e.key === 'Escape') {
          document.activeElement.blur();
        }
        return;
      }

      // Space: Play / Pause
      if (e.code === 'Space') {
        e.preventDefault();
        if (state.playback.isPlaying) audio.pause();
        else audio.resume();
        return;
      }

      // Ctrl+Right / Cmd+Right: Next
      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') {
        e.preventDefault();
        this.playNextTrack();
        return;
      }

      // Ctrl+Left / Cmd+Left: Prev
      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowLeft') {
        e.preventDefault();
        this.playPreviousTrack();
        return;
      }

      // Ctrl+Up / Ctrl+Down: Volume
      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowUp') {
        e.preventDefault();
        audio.setVolume(Math.min(1.0, state.playback.volume + 0.05));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowDown') {
        e.preventDefault();
        audio.setVolume(Math.max(0.0, state.playback.volume - 0.05));
        return;
      }

      // Ctrl+M or Cmd+Shift+M: Winamp Mini Player
      if ((e.ctrlKey || e.metaKey) && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        winamp.toggle();
        return;
      }

      // V: Toggle MilkDrop Visualizer
      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        milkdrop.toggle();
        return;
      }

      // L: Toggle Lyrics
      if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        if (state.currentPage.type === 'lyrics') navigateBack();
        else navigateTo('lyrics');
        return;
      }

      // Q: Toggle Queue
      if (e.key === 'q' || e.key === 'Q') {
        e.preventDefault();
        if (state.currentPage.type === 'queue') navigateBack();
        else navigateTo('queue');
        return;
      }

      // / or Ctrl+K: Focus Search
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'k')) {
        e.preventDefault();
        document.getElementById('topbar-search-input')?.focus();
        navigateTo('search');
        return;
      }

      // Escape: Close MilkDrop or Winamp
      if (e.key === 'Escape') {
        if (state.ui.milkdropOpen) {
          milkdrop.close();
        } else if (state.ui.miniPlayerOpen) {
          winamp.close();
        }
      }
    });
  }
}

const app = new App();
window.addEventListener('DOMContentLoaded', () => app.init());
export default app;
