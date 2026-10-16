// Spotifast Web - Application orchestrator (real Spotify account only, no demo data)

import { state, events, navigateTo, navigateBack, navigateForward, saveSettings, toast } from './state.js';
import { spotify, DEFAULT_CLIENT_ID } from './spotify-api.js';
import { audio } from './audio-engine.js';
import { visualizer } from './visualizer.js';
import { milkdrop } from './milkdrop.js';
import { verci } from './verci.js';
import { views, esc, pickImage, formatDuration } from './views.js';

const $ = (id) => document.getElementById(id);

class App {
  constructor() {
    this.dragging = false;
    this.booted = false;
    this.searchTimer = null;
  }

  async init() {
    if (location.hostname === 'localhost') {
      // Spotify only accepts loopback IP redirect URIs.
      location.replace(location.href.replace('localhost', '127.0.0.1'));
      return;
    }

    document.body.className = `theme-${state.settings.theme}`;
    document.documentElement.style.setProperty('--color-accent', state.settings.accentColor);

    views.attach($('main-viewport'));
    verci.attach($('verci-container'));
    milkdrop.attach($('milkdrop-container'), $('milkdrop-canvas'));
    const barCanvas = $('playerbar-vis-canvas');
    if (barCanvas) {
      visualizer.attachPlayerBarCanvas(barCanvas);
      window.addEventListener('resize', () => visualizer.resizePlayerBar());
    }

    this.bindTopbar();
    this.bindSidebar();
    this.bindPlayerBar();
    this.bindKeyboard();
    this.bindEvents();
    this.bindGate();
    visualizer.start();

    let callbackError = null;
    try {
      await spotify.handleCallback();
    } catch (e) {
      callbackError = e.message;
    }

    if (!spotify.isSignedIn()) {
      this.showGate(callbackError);
      return;
    }
    await this.bootstrap();
  }

  // ---------- Login gate ----------
  bindGate() {
    $('gate-redirect').value = spotify.redirectUri;
    $('gate-client-id').value = state.settings.clientId;
    $('gate-client-id').placeholder = `Empty = shared (${DEFAULT_CLIENT_ID.slice(0, 6)}…)`;
    $('gate-signin').addEventListener('click', () => {
      state.settings.clientId = $('gate-client-id').value.trim();
      saveSettings();
      spotify.login();
    });
  }

  showGate(error = null) {
    $('login-gate').classList.remove('hidden');
    const el = $('gate-error');
    el.textContent = error || '';
    el.classList.toggle('hidden', !error);
  }

  hideGate() {
    $('login-gate').classList.add('hidden');
  }

  // ---------- Boot after sign-in ----------
  async bootstrap() {
    let user;
    try {
      user = await spotify.me();
    } catch (e) {
      let msg = `${e.message} (HTTP ${e.status || '?'})`;
      if (e.status === 403)
        msg += ' - Spotify blocked this app for your account. The shared Client ID only works for allowlisted accounts: create your own app (steps below), paste its Client ID and sign in again.';
      spotify.logout();
      this.showGate(msg);
      return;
    }
    state.auth.status = 'connected';
    state.auth.user = user;
    this.hideGate();
    this.updateAccountUi();

    try {
      state.library.playlists = await spotify.myPlaylists();
    } catch (e) {
      toast(`Could not load your playlists: ${e.message}`, 'error', 9000);
    }
    this.renderSidebar();
    views.render(state.currentPage);

    spotify.initWebPlayer();
    if (!this.booted) {
      audio.start();
      this.booted = true;
    }
    this.updateMeta();
    this.updateProgress();
    if (user.product !== 'premium')
      toast('Your account is not Spotify Premium: browsing works, but in-browser playback needs Premium.', 'error', 10000);
  }

  updateAccountUi() {
    const u = state.auth.user;
    const img = document.querySelector('#topbar-avatar img');
    if (img) img.src = u?.avatarUrl || pickImage([]);
    if (u) $('topbar-avatar').title = `${u.displayName} (${u.product})`;
  }

  // ---------- Sidebar ----------
  async ensureLibrary(kind) {
    const loaders = {
      albums: () => spotify.savedAlbums(),
      artists: () => spotify.followedArtists(),
      shows: () => spotify.savedShows(),
    };
    if (state.library[kind]?.length || !loaders[kind]) return;
    try {
      state.library[kind] = await loaders[kind]();
    } catch (e) {
      console.warn(`library ${kind}`, e);
    }
  }

  async renderSidebar() {
    const el = $('sidebar-playlists');
    if (!el) return;
    const f = state.ui.activeFilter;
    const kinds = f === 'all' ? ['albums', 'artists', 'shows'] : f === 'playlists' ? [] : [f === 'podcasts' ? 'shows' : f];
    await Promise.all(kinds.map((k) => this.ensureLibrary(k)));
    if (f !== state.ui.activeFilter) return;

    const items = [];
    if (f === 'all' || f === 'playlists')
      items.push({ nav: 'liked:', name: 'Liked Songs', sub: 'Playlist', img: null, liked: true });
    if (f === 'all' || f === 'playlists')
      for (const p of state.library.playlists)
        items.push({ nav: `playlist:${p.id}`, name: p.name, sub: `Playlist • ${p.owner?.display_name || ''}`, img: pickImage(p.images, 64) });
    if (f === 'all' || f === 'albums')
      for (const a of state.library.albums)
        items.push({ nav: `album:${a.id}`, name: a.name, sub: `Album • ${a.artists?.[0]?.name || ''}`, img: pickImage(a.images, 64) });
    if (f === 'all' || f === 'artists')
      for (const a of state.library.artists)
        items.push({ nav: `artist:${a.id}`, name: a.name, sub: 'Artist', img: pickImage(a.images, 64), round: true });
    if (f === 'all' || f === 'podcasts')
      for (const s of state.library.shows)
        items.push({ nav: `show:${s.id}`, name: s.name, sub: `Podcast • ${s.publisher}`, img: pickImage(s.images, 64) });

    el.innerHTML = items
      .map(
        (i) => `<div class="sidebar-item playlist-item" data-nav="${esc(i.nav)}">
          ${i.liked ? '<div class="sidebar-item-thumb liked-mini">♥</div>' : `<img src="${esc(i.img)}" class="sidebar-item-thumb ${i.round ? 'round' : ''}" loading="lazy" alt="" />`}
          <div class="sidebar-item-info"><span class="sidebar-item-name">${esc(i.name)}</span><span class="sidebar-item-sub">${esc(i.sub)}</span></div></div>`
      )
      .join('');
    this.markActiveNav(state.currentPage);
  }

  markActiveNav(page) {
    document.querySelectorAll('.sidebar-item').forEach((i) => i.classList.remove('active'));
    const key = page.id ? `${page.type}:${page.id}` : `${page.type}:`;
    document.querySelectorAll('#sidebar [data-nav]').forEach((el) => el.classList.toggle('active', el.dataset.nav === key));
    if (page.type === 'home') $('nav-home')?.classList.add('active');
    if (page.type === 'search') $('nav-search')?.classList.add('active');
  }

  bindSidebar() {
    $('nav-home').addEventListener('click', () => navigateTo('home'));
    $('nav-search').addEventListener('click', () => {
      $('topbar-search-input').focus();
      navigateTo('search');
    });
    $('nav-liked').addEventListener('click', () => navigateTo('liked'));
    $('sidebar').addEventListener('click', (e) => {
      const nav = e.target.closest('.playlist-item[data-nav]');
      if (nav) {
        const raw = nav.dataset.nav;
        const i = raw.indexOf(':');
        navigateTo(raw.slice(0, i), raw.slice(i + 1) || null);
      }
    });
    document.querySelectorAll('.filter-chip').forEach((chip) =>
      chip.addEventListener('click', () => {
        document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.ui.activeFilter = chip.dataset.filter;
        this.renderSidebar();
      })
    );
  }

  // ---------- Topbar ----------
  bindTopbar() {
    $('topbar-btn-back').addEventListener('click', navigateBack);
    $('topbar-btn-forward').addEventListener('click', navigateForward);

    $('topbar-search-input').addEventListener('input', (e) => {
      state.ui.searchQuery = e.target.value;
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        if (state.currentPage.type === 'search') views.render(state.currentPage);
        else navigateTo('search');
      }, 350);
    });

    $('topbar-btn-verci')?.addEventListener('click', () => verci.toggle());
    $('topbar-btn-milkdrop').addEventListener('click', () => milkdrop.toggle());
    $('topbar-btn-settings').addEventListener('click', () => navigateTo('settings'));
    $('topbar-avatar').addEventListener('click', () => navigateTo('settings'));

    $('topbar-device-badge').addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDevices();
    });
    document.addEventListener('click', () => $('devices-popover')?.classList.add('hidden'));
    $('devices-popover').addEventListener('click', (e) => e.stopPropagation());
  }

  toggleDevices() {
    const pop = $('devices-popover');
    if (!pop.classList.contains('hidden')) return pop.classList.add('hidden');
    pop.classList.remove('hidden');
    pop.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    views.loadDevices(pop);
  }

  // ---------- Player bar ----------
  bindPlayerBar() {
    $('player-btn-play').addEventListener('click', () => audio.toggle());
    $('player-btn-prev').addEventListener('click', () => audio.previous());
    $('player-btn-next').addEventListener('click', () => audio.next());
    $('player-btn-shuffle').addEventListener('click', () => audio.toggleShuffle());
    $('player-btn-repeat').addEventListener('click', () => audio.cycleRepeat());
    $('player-btn-like').addEventListener('click', () => audio.toggleLike());

    const scrub = $('player-scrubber');
    scrub.addEventListener('input', () => {
      this.dragging = true;
      const ms = (parseFloat(scrub.value) / 100) * (state.playback.durationMs || 0);
      $('player-time-current').textContent = formatDuration(ms);
      scrub.style.setProperty('--seek-before-width', `${scrub.value}%`);
    });
    scrub.addEventListener('change', () => {
      audio.seek((parseFloat(scrub.value) / 100) * (state.playback.durationMs || 0));
      this.dragging = false;
    });

    $('player-vol-slider').addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      audio.setVolume(val);
      e.target.style.setProperty('--vol-percent', `${val * 100}%`);
    });
    $('player-btn-vol').addEventListener('click', () => audio.setMuted(!state.playback.isMuted));

    $('player-btn-lyrics').addEventListener('click', () => (state.currentPage.type === 'lyrics' ? navigateBack() : navigateTo('lyrics')));
    $('player-btn-queue').addEventListener('click', () => (state.currentPage.type === 'queue' ? navigateBack() : navigateTo('queue')));
    $('player-btn-verci')?.addEventListener('click', () => verci.toggle());
    $('player-btn-visualizer').addEventListener('click', () => milkdrop.toggle());

    $('player-track-name').addEventListener('click', () => {
      const id = state.playback.currentTrack?.album?.id;
      if (id) navigateTo('album', id);
    });
    $('player-track-artist').addEventListener('click', () => {
      const id = state.playback.currentTrack?.artists?.[0]?.id;
      if (id) navigateTo('artist', id);
    });

    $('playerbar-vis-canvas').addEventListener('click', () => {
      const modes = ['spectrum', 'waveform', 'off'];
      state.settings.playerBarVis = modes[(modes.indexOf(state.settings.playerBarVis) + 1) % modes.length];
      saveSettings();
    });

    $('milkdrop-btn-preset').addEventListener('click', () => milkdrop.nextPreset());
    $('milkdrop-btn-close').addEventListener('click', () => milkdrop.close());
  }

  updateMeta() {
    const p = state.playback;
    const t = p.currentTrack;
    $('player-track-name').textContent = t ? t.name : 'Nothing playing';
    $('player-track-artist').textContent = t ? t.artists.map((a) => a.name).join(', ') : '';
    $('player-cover-img').src = t ? pickImage(t.album?.images, 128) : pickImage([]);
    $('player-time-total').textContent = formatDuration(p.durationMs);
    document.title = t && p.isPlaying ? `${t.name} • ${t.artists[0]?.name || ''} — Spotifast` : 'Spotifast — Spotify, native and fast';

    $('player-btn-play').innerHTML = p.isPlaying
      ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
      : '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    $('player-btn-shuffle').classList.toggle('active', p.shuffle);
    $('player-btn-repeat').classList.toggle('active', p.repeat !== 'off');
    $('player-btn-repeat').title = `Repeat: ${p.repeat}`;
    const liked = !!(t && state.liked.get(t.uri));
    $('player-btn-like').classList.toggle('liked', liked);

    const dev = $('topbar-device-name');
    if (dev) dev.textContent = p.activeDeviceId && p.activeDeviceId === p.deviceId ? 'Spotifast Web' : p.activeDeviceId ? 'Other device' : 'Select device';
  }

  updateProgress() {
    if (this.dragging) return;
    const { positionMs, durationMs } = state.playback;
    $('player-time-current').textContent = formatDuration(positionMs);
    $('player-time-total').textContent = formatDuration(durationMs);
    const pct = durationMs ? Math.min(100, (positionMs / durationMs) * 100) : 0;
    const scrub = $('player-scrubber');
    scrub.value = pct;
    scrub.style.setProperty('--seek-before-width', `${pct}%`);
  }

  // ---------- Events ----------
  bindEvents() {
    events.on('navigation:changed', (page) => {
      views.render(page);
      this.markActiveNav(page);
    });
    events.on('playback:state', () => {
      this.updateMeta();
      this.updateProgress();
    });
    events.on('playback:track', () => {
      this.updateMeta();
      this.updateProgress();
    });
    events.on('playback:progress', () => this.updateProgress());
    events.on('playback:volume', ({ volume, isMuted }) => {
      const v = isMuted ? 0 : volume;
      $('player-vol-slider').value = v;
      $('player-vol-slider').style.setProperty('--vol-percent', `${v * 100}%`);
    });
    events.on('verci:style', (s) => verci.applyStyle(s));
    events.on('verci:palette', (p) => verci.applyPalette(p));
    events.on('auth:changed', () => {
      if (state.auth.status === 'disconnected') {
        audio.stop();
        this.booted = false;
        spotify.player?.disconnect();
        spotify.player = null;
        document.getElementById('spotify-player-sdk')?.remove();
        this.showGate(null);
      }
    });
    events.on('toast', ({ message, kind, ms }) => this.toast(message, kind, ms));

    events.on('playback:prev', () => audio.previous());
    events.on('playback:next', () => audio.next());
    events.on('playback:play', () => audio.resume());
    events.on('playback:pause', () => audio.pause());
    events.on('playback:stop', async () => {
      await audio.pause();
      audio.seek(0);
    });
  }

  toast(message, kind = 'info', ms = 5000) {
    const box = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    el.addEventListener('click', () => el.remove());
    box.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  // ---------- Keyboard ----------
  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        if (e.key === 'Escape') document.activeElement.blur();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;

      if (state.ui.milkdropOpen && e.code === 'Space') {
        e.preventDefault();
        milkdrop.nextPreset();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        audio.toggle();
      } else if (mod && e.key === 'ArrowRight') {
        e.preventDefault();
        audio.next();
      } else if (mod && e.key === 'ArrowLeft') {
        e.preventDefault();
        audio.previous();
      } else if (mod && e.key === 'ArrowUp') {
        e.preventDefault();
        audio.setVolume(state.playback.volume + 0.05);
      } else if (mod && e.key === 'ArrowDown') {
        e.preventDefault();
        audio.setVolume(state.playback.volume - 0.05);
      } else if (mod && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        verci.toggle();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        $('topbar-search-input').focus();
      } else if (!mod && e.key === '/') {
        e.preventDefault();
        $('topbar-search-input').focus();
      } else if (!mod && e.key.toLowerCase() === 'v') {
        milkdrop.toggle();
      } else if (!mod && e.key.toLowerCase() === 'l') {
        state.currentPage.type === 'lyrics' ? navigateBack() : navigateTo('lyrics');
      } else if (!mod && e.key.toLowerCase() === 'f') {
        if (state.ui.verciOpen) {
          verci.toggleLockscreen();
        }
      } else if (!mod && e.key.toLowerCase() === 'q') {
        state.currentPage.type === 'queue' ? navigateBack() : navigateTo('queue');
      } else if (e.key === 'Escape') {
        if (state.ui.milkdropOpen) milkdrop.close();
        else if (verci.isLockscreen) verci.toggleLockscreen(false);
        else if (state.ui.verciOpen) verci.close();
      }
    });
  }
}

const app = new App();
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => app.init());
} else {
  app.init();
}
export default app;
