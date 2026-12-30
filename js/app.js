// SpotiPlus Web - Application orchestrator (real Spotify account only, no demo data)

import { state, events, navigateTo, navigateBack, navigateForward, saveSettings, toast } from './state.js';
import { spotify, DEFAULT_CLIENT_ID } from './spotify-api.js';
import { audio } from './audio-engine.js';
import { visualizer } from './visualizer.js';
import { milkdrop } from './milkdrop.js';
import { verci } from './verci.js';
import { views, esc, pickImage, formatDuration } from './views.js';
import { checkQuickLoginFromUrl, showGateQrModal, openCodeLoginModal } from './qr-pair.js';
import { initMobilePlayer } from './mobile-player.js';

const $ = (id) => document.getElementById(id);

class App {
  constructor() {
    this.dragging = false;
    this.booted = false;
    this.searchTimer = null;
  }

  async init() {
    if (checkQuickLoginFromUrl()) {
      return;
    }

    if (location.protocol === 'http:' && location.hostname === 'localhost') {
      // Spotify only accepts loopback IP redirect URIs on local HTTP servers.
      location.replace(location.href.replace('localhost', '127.0.0.1'));
      return;
    }

    document.body.className = `theme-${state.settings.theme}`;
    document.body.classList.toggle('low-ram-mode', Boolean(state.settings.lowRamMode));
    document.documentElement.style.setProperty('--color-accent', state.settings.accentColor);
    const initVolSlider = $('player-vol-slider');
    if (initVolSlider) {
      initVolSlider.value = state.playback.volume;
      initVolSlider.style.setProperty('--vol-percent', `${state.playback.volume * 100}%`);
    }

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
    this.bindContextMenu();
    this.bindEvents();
    this.bindGate();
    this.bindMobile();
    initMobilePlayer();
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
    const isHosted = !['localhost', '127.0.0.1'].includes(window.location.hostname);
    const redirectInput = $('gate-redirect');
    const clientIdInput = $('gate-client-id');
    const badge = $('gate-cid-badge');
    const copyBtn = $('gate-btn-copy-redirect');

    if (redirectInput) redirectInput.value = spotify.redirectUri;
    if (clientIdInput) {
      clientIdInput.value = state.settings.clientId || '';
      if (isHosted) {
        clientIdInput.placeholder = 'Required: your Spotify Client ID';
        if (badge) badge.textContent = 'Required on Netlify';
      } else {
        clientIdInput.placeholder = `Empty = shared localhost app (${DEFAULT_CLIENT_ID.slice(0, 6)}…)`;
        if (badge) badge.textContent = 'Optional on localhost';
      }
      clientIdInput.addEventListener('input', () => {
        state.settings.clientId = clientIdInput.value.trim();
        saveSettings();
      });
    }

    if (copyBtn && redirectInput) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(redirectInput.value);
          const span = copyBtn.querySelector('span');
          if (span) span.textContent = 'Copied!';
          toast('Redirect URI copied to clipboard!', 'info', 2000);
          setTimeout(() => {
            if (span) span.textContent = 'Copy';
          }, 2500);
        } catch {
          redirectInput.select();
          document.execCommand('copy');
          toast('Redirect URI copied!', 'info', 2000);
        }
      });
    }

    $('gate-signin')?.addEventListener('click', () => {
      const cid = clientIdInput ? clientIdInput.value.trim() : '';
      state.settings.clientId = cid;
      saveSettings();

      if (isHosted && !cid) {
        this.showGate('Spotify Client ID is required when running on Netlify or custom domains. The default shared ID only works on localhost (127.0.0.1). Please paste your Spotify Client ID above.');
        if (clientIdInput) clientIdInput.focus();
        return;
      }

      spotify.login();
    });

    $('gate-btn-scan-qr')?.addEventListener('click', () => showGateQrModal());
    $('gate-btn-code-login')?.addEventListener('click', () => openCodeLoginModal());
  }

  // ---------- Mobile Layout & Navigation ----------
  bindMobile() {
    const mobHome = $('mob-nav-home');
    const mobSearch = $('mob-nav-search');
    const mobLibrary = $('mob-nav-library');
    const mobLyrics = $('mob-nav-lyrics');
    const mobSettings = $('mob-nav-settings');

    mobHome?.addEventListener('click', () => {
      this.toggleMobileSidebar(false);
      navigateTo('home');
    });
    mobSearch?.addEventListener('click', () => {
      this.toggleMobileSidebar(false);
      navigateTo('search');
      setTimeout(() => $('topbar-search-input')?.focus(), 100);
    });
    mobLibrary?.addEventListener('click', () => {
      this.toggleMobileSidebar();
    });
    mobLyrics?.addEventListener('click', () => {
      this.toggleMobileSidebar(false);
      verci.toggle();
    });
    mobSettings?.addEventListener('click', () => {
      this.toggleMobileSidebar(false);
      navigateTo('settings');
    });

    // Mobile Hamburger button & Backdrop
    $('topbar-btn-menu')?.addEventListener('click', () => this.toggleMobileSidebar());
    $('sidebar-backdrop')?.addEventListener('click', () => this.toggleMobileSidebar(false));

    // Close mobile drawer when a playlist/link is clicked in the sidebar
    $('sidebar')?.addEventListener('click', (e) => {
      if (e.target.closest('.sidebar-item')) {
        this.toggleMobileSidebar(false);
      }
    });

    events.on('navigation:changed', (page) => {
      document.querySelectorAll('.mobile-nav-item').forEach((b) => b.classList.remove('active'));
      if (page.type === 'home') mobHome?.classList.add('active');
      else if (page.type === 'search') mobSearch?.classList.add('active');
      else if (page.type === 'settings') mobSettings?.classList.add('active');
      else if (page.type === 'lyrics') mobLyrics?.classList.add('active');
      else mobLibrary?.classList.add('active');
    });
  }

  toggleMobileSidebar(force = null) {
    const sidebar = $('sidebar');
    const backdrop = $('sidebar-backdrop');
    if (!sidebar) return;
    const isOpen = force !== null ? force : !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', isOpen);
    if (backdrop) backdrop.classList.toggle('hidden', !isOpen);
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
      for (const p of state.library.playlists) {
        const ownerId = p.owner?.id?.toLowerCase() || '';
        const ownerName = p.owner?.display_name?.toLowerCase() || '';
        const playlistName = p.name?.toLowerCase() || '';
        const isBlend = (
          (ownerId === 'spotify' || ownerName === 'spotify' || ownerId.includes('blend') || ownerName.includes('blend') || playlistName.includes('blend'))
          && p.collaborative
        );
        const sub = isBlend ? 'Blend' : `Playlist • ${p.owner?.display_name || ''}`;
        items.push({ nav: `playlist:${p.id}`, name: p.name, sub, img: pickImage(p.images, 64, p.id), isBlend });
      }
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
        (i) => `<div class="sidebar-item playlist-item${i.isBlend ? ' is-blend' : ''}" data-nav="${esc(i.nav)}">
          ${i.liked ? '<div class="sidebar-item-thumb liked-mini">♥</div>' : `<img src="${esc(i.img)}" class="sidebar-item-thumb ${i.round ? 'round' : ''}" loading="lazy" alt="" />`}
          <div class="sidebar-item-info"><span class="sidebar-item-name">${esc(i.name)}${i.isBlend ? ' <span class="blend-badge">BLEND</span>' : ''}</span><span class="sidebar-item-sub">${esc(i.sub)}</span></div></div>`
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
    $('btn-create-playlist')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openCreatePlaylistModal();
    });
    $('main-viewport')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-create-playlist]')) {
        e.stopPropagation();
        this.openCreatePlaylistModal();
        return;
      }
      const editCover = e.target.closest('[data-edit-playlist-cover]');
      if (editCover) {
        e.stopPropagation();
        this.openChangePlaylistCoverModal(editCover.dataset.editPlaylistCover);
      }
    });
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
      saveSettings();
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
    document.title = t && p.isPlaying ? `${t.name} • ${t.artists[0]?.name || ''} — SpotiPlus Web` : 'SpotiPlus Web — Spotify, native and fast';

    $('player-btn-play').innerHTML = p.isPlaying
      ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
      : '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    $('player-btn-shuffle').classList.toggle('active', p.shuffle);
    $('player-btn-repeat').classList.toggle('active', p.repeat !== 'off');
    $('player-btn-repeat').title = `Repeat: ${p.repeat}`;
    const liked = !!(t && state.liked.get(t.uri));
    $('player-btn-like').classList.toggle('liked', liked);

    const myDevName = (state.settings.deviceName || '').trim() || 'SpotiPlus Web';
    const dev = $('topbar-device-name');
    if (dev) dev.textContent = p.activeDeviceId && p.activeDeviceId === p.deviceId ? myDevName : p.activeDeviceId ? 'Other device' : 'Select device';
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
    events.on('library:loaded', () => {
      this.renderSidebar();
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

  // ---------- Playlist Cover Image Helper ----------
  compressImageToJpeg(file, maxDimension = 500, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image format'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#121212';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          let dataUrl = canvas.toDataURL('image/jpeg', quality);
          // If still over 250KB, step down quality
          if (dataUrl.length > 250 * 1024) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.65);
          }
          resolve(dataUrl);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ---------- Playlist Creation & Add-to-Playlist Modals ----------
  openCreatePlaylistModal(initialTrackUris = []) {
    const existing = document.getElementById('create-playlist-modal');
    if (existing) existing.remove();

    const defaultNum = (state.library.playlists?.length || 0) + 1;
    let chosenCoverDataUrl = null;

    const modal = document.createElement('div');
    modal.id = 'create-playlist-modal';
    modal.className = 'pair-modal-overlay';
    modal.innerHTML = `
      <div class="pair-modal-card" style="text-align:left;max-width:440px;">
        <button class="pair-modal-close" id="btn-close-create-pl">&times;</button>
        <div class="pair-modal-header" style="text-align:center;">
          <div class="pair-modal-icon-badge">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </div>
          <h3 class="pair-modal-title">Create New Playlist</h3>
          <p class="pair-modal-desc">${initialTrackUris.length ? `Create a playlist and add ${initialTrackUris.length} song(s).` : 'Create a new playlist in your Spotify library.'}</p>
        </div>

        <div style="display:flex;flex-direction:column;gap:14px;margin-top:10px;">
          <!-- Playlist Cover Picker -->
          <div class="create-pl-cover-container">
            <input type="file" id="create-pl-file" accept="image/jpeg,image/png,image/webp" style="display:none;" />
            <div class="create-pl-cover-box empty" id="create-pl-cover-box" title="Click or drop an image to set playlist cover">
              <img id="create-pl-cover-img" class="create-pl-cover-img" style="display:none;" alt="" />
              <div class="create-pl-cover-overlay">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                <span id="create-pl-cover-text">Choose photo</span>
              </div>
            </div>
            <div class="create-pl-cover-meta">
              <label style="display:block;font-size:12px;color:var(--color-secondary);font-weight:600;margin-bottom:4px;">Cover Image</label>
              <p>JPG or PNG. Drag and drop or click the box to browse.</p>
              <button type="button" class="settings-btn" id="btn-browse-pl-cover" style="margin-top:6px;font-size:11px;padding:4px 10px;">Browse Photo</button>
              <button type="button" class="settings-btn" id="btn-remove-pl-cover" style="margin-top:6px;margin-left:6px;font-size:11px;padding:4px 10px;display:none;">Remove</button>
            </div>
          </div>

          <div>
            <label style="display:block;font-size:12px;color:var(--color-secondary);margin-bottom:4px;font-weight:600;">Playlist Name</label>
            <input type="text" id="create-pl-name" class="settings-input" style="width:100%" value="My Playlist #${defaultNum}" placeholder="My Playlist" />
          </div>
          <div>
            <label style="display:block;font-size:12px;color:var(--color-secondary);margin-bottom:4px;font-weight:600;">Description (Optional)</label>
            <input type="text" id="create-pl-desc" class="settings-input" style="width:100%" placeholder="Created with SpotiPlus Web" />
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <label style="font-size:13px;font-weight:600;">Visibility</label>
            <select id="create-pl-public" class="settings-select">
              <option value="false">Private</option>
              <option value="true">Public</option>
            </select>
          </div>
        </div>

        <div class="pair-actions" style="margin-top:18px;display:flex;gap:10px;">
          <button type="button" class="settings-btn" id="btn-cancel-create-pl" style="flex:1">Cancel</button>
          <button type="button" class="settings-btn btn-primary" id="btn-submit-create-pl" style="flex:1">Create Playlist</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    const nameInput = modal.querySelector('#create-pl-name');
    nameInput?.focus();
    nameInput?.select();

    const fileInput = modal.querySelector('#create-pl-file');
    const coverBox = modal.querySelector('#create-pl-cover-box');
    const coverImg = modal.querySelector('#create-pl-cover-img');
    const coverText = modal.querySelector('#create-pl-cover-text');
    const btnBrowse = modal.querySelector('#btn-browse-pl-cover');
    const btnRemove = modal.querySelector('#btn-remove-pl-cover');

    const handleFile = async (file) => {
      if (!file || !file.type.startsWith('image/')) {
        toast('Please select an image file (JPEG or PNG)', 'error');
        return;
      }
      try {
        const compressed = await this.compressImageToJpeg(file);
        chosenCoverDataUrl = compressed;
        coverImg.src = compressed;
        coverImg.style.display = 'block';
        coverBox.classList.remove('empty');
        coverText.textContent = 'Change';
        btnRemove.style.display = 'inline-block';
      } catch (err) {
        toast(`Image error: ${err.message}`, 'error');
      }
    };

    coverBox.addEventListener('click', () => fileInput.click());
    btnBrowse.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      if (e.target.files?.[0]) handleFile(e.target.files[0]);
    });

    btnRemove.addEventListener('click', () => {
      chosenCoverDataUrl = null;
      coverImg.src = '';
      coverImg.style.display = 'none';
      coverBox.classList.add('empty');
      coverText.textContent = 'Choose photo';
      btnRemove.style.display = 'none';
      fileInput.value = '';
    });

    // Drag and drop support
    coverBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      coverBox.classList.add('dragover');
    });
    coverBox.addEventListener('dragleave', () => coverBox.classList.remove('dragover'));
    coverBox.addEventListener('drop', (e) => {
      e.preventDefault();
      coverBox.classList.remove('dragover');
      if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
    });

    const close = () => modal.remove();
    modal.querySelector('#btn-close-create-pl')?.addEventListener('click', close);
    modal.querySelector('#btn-cancel-create-pl')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    const submit = async () => {
      const name = (nameInput?.value || '').trim() || `My Playlist #${defaultNum}`;
      const description = (modal.querySelector('#create-pl-desc')?.value || '').trim();
      const isPublic = modal.querySelector('#create-pl-public')?.value === 'true';
      const btn = modal.querySelector('#btn-submit-create-pl');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Creating…';
      }
      try {
        const created = await spotify.createPlaylist(name, { description, isPublic });
        if (created?.id) {
          if (initialTrackUris.length > 0) {
            await spotify.addTracksToPlaylist(created.id, initialTrackUris);
          }
          if (chosenCoverDataUrl) {
            try {
              localStorage.setItem(`spotiplus_playlist_cover_${created.id}`, chosenCoverDataUrl);
              await spotify.uploadPlaylistCoverImage(created.id, chosenCoverDataUrl);
            } catch (coverErr) {
              console.warn('Spotify cover upload API notice:', coverErr);
            }
          }
        }
        close();
        this.renderSidebar();
        toast(`Playlist "${name}" created!`, 'success', 3000);
        if (created?.id) {
          navigateTo('playlist', created.id);
        }
      } catch (err) {
        toast(`Could not create playlist: ${err.message}`, 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Create Playlist';
        }
      }
    };

    modal.querySelector('#btn-submit-create-pl')?.addEventListener('click', submit);
    nameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });
  }

  async openChangePlaylistCoverModal(playlistId) {
    if (!playlistId) return;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp';
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      fileInput.remove();
      if (!file) return;
      try {
        toast('Compressing & uploading cover photo…', 'info', 2000);
        const dataUrl = await this.compressImageToJpeg(file);
        localStorage.setItem(`spotiplus_playlist_cover_${playlistId}`, dataUrl);
        await spotify.uploadPlaylistCoverImage(playlistId, dataUrl);
        toast('Playlist cover updated successfully!', 'success', 2800);
        this.renderSidebar();
        views.render(state.currentPage);
      } catch (err) {
        toast(`Could not update playlist cover: ${err.message}`, 'error');
      }
    });

    fileInput.click();
  }

  openAddToPlaylistModal(track) {
    if (!track || !track.uri) return;
    const existing = document.getElementById('add-to-playlist-modal');
    if (existing) existing.remove();

    const playlists = state.library.playlists || [];
    const modal = document.createElement('div');
    modal.id = 'add-to-playlist-modal';
    modal.className = 'pair-modal-overlay';
    modal.innerHTML = `
      <div class="pair-modal-card" style="text-align:left;max-width:420px;">
        <button class="pair-modal-close" id="btn-close-add-pl">&times;</button>
        <div class="pair-modal-header" style="text-align:center;">
          <h3 class="pair-modal-title">Add to Playlist</h3>
          <p class="pair-modal-desc">${esc(track.name)}</p>
        </div>

        <button type="button" class="settings-btn btn-primary" id="btn-new-pl-with-track" style="width:100%;margin-bottom:10px;display:flex;align-items:center;justify-content:center;gap:6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Playlist with this Song
        </button>

        <input type="text" id="filter-add-pl-input" class="settings-input" style="width:100%;margin-bottom:10px;" placeholder="Filter your playlists..." />

        <div id="add-pl-list" style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;"></div>
      </div>
    `;

    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('#btn-close-add-pl')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    modal.querySelector('#btn-new-pl-with-track')?.addEventListener('click', () => {
      close();
      this.openCreatePlaylistModal([track.uri]);
    });

    const listEl = modal.querySelector('#add-pl-list');
    const filterInput = modal.querySelector('#filter-add-pl-input');

    const renderList = (q = '') => {
      const needle = q.trim().toLowerCase();
      const filtered = playlists.filter((p) => !needle || (p.name || '').toLowerCase().includes(needle));
      if (!filtered.length) {
        listEl.innerHTML = `<p style="color:var(--color-secondary);font-size:13px;text-align:center;padding:18px 0;">No matching playlists found.</p>`;
        return;
      }
      listEl.innerHTML = filtered
        .map(
          (p) => `
          <div class="context-menu-item" data-target-pl="${esc(p.id)}" data-target-pl-name="${esc(p.name)}" style="padding:8px 10px;border-radius:8px;cursor:pointer;display:flex;align-items:center;gap:10px;">
            <img src="${esc(pickImage(p.images, 64))}" style="width:34px;height:34px;border-radius:6px;object-fit:cover;" alt="" />
            <div style="flex:1;min-width:0;">
              <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div>
              <div style="font-size:11px;color:var(--color-secondary);">${esc(p.owner?.display_name || '')}</div>
            </div>
          </div>`
        )
        .join('');

      listEl.querySelectorAll('[data-target-pl]').forEach((row) => {
        row.addEventListener('click', async () => {
          const pid = row.dataset.targetPl;
          const pname = row.dataset.targetPlName;
          close();
          try {
            await spotify.addTracksToPlaylist(pid, [track.uri]);
            toast(`Added "${track.name}" to "${pname}"`, 'success', 2600);
          } catch (err) {
            toast(`Could not add to playlist: ${err.message}`, 'error');
          }
        });
      });
    };

    renderList();
    filterInput?.addEventListener('input', (e) => renderList(e.target.value));
    filterInput?.focus();
  }

  // ---------- SpotiPlus Right-Click Context Menu ----------
  bindContextMenu() {
    const menu = $('context-menu');
    if (!menu) return;

    const hideMenu = () => {
      menu.classList.add('hidden');
      menu.innerHTML = '';
    };

    document.addEventListener('click', (e) => {
      if (!menu.contains(e.target)) hideMenu();
    });

    document.addEventListener('scroll', hideMenu, true);
    window.addEventListener('blur', hideMenu);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideMenu();
    });

    document.addEventListener('contextmenu', (e) => {
      // Always prevent native context menu inside SpotiPlus Web
      e.preventDefault();

      const trackRow = e.target.closest('.track-row');
      const queueItem = e.target.closest('.queue-item');
      const card = e.target.closest('.media-card, .quick-pick-card, .card');
      const sidebarItem = e.target.closest('.sidebar-item.playlist-item[data-nav]');
      const playerTrack = e.target.closest('.player-left, .player-track-info, .player-cover');
      const playlistHeroCover = e.target.closest('[data-edit-playlist-cover]');

      let track = null;
      let cardData = null;

      if (trackRow) {
        try {
          const info = views._rowTrack(trackRow);
          track = info?.track;
        } catch {}
        if (!track && trackRow.dataset.uri) {
          track = {
            uri: trackRow.dataset.uri,
            name: trackRow.dataset.name || 'Song',
            artists: trackRow.dataset.artist ? [{ name: trackRow.dataset.artist, id: trackRow.dataset.artistId || null }] : [],
            album: trackRow.dataset.album ? { name: trackRow.dataset.album, id: trackRow.dataset.albumId || null } : undefined,
          };
        }
      } else if (queueItem) {
        const uri = queueItem.dataset.playUri;
        if (uri) {
          if (state.queue.current?.uri === uri) track = state.queue.current;
          else track = state.queue.next?.find((t) => t.uri === uri) || { uri, name: queueItem.querySelector('.queue-title')?.textContent || 'Track' };
        }
      } else if (playerTrack && state.playback.currentTrack) {
        track = state.playback.currentTrack;
      } else if (card) {
        const playBtnUri = card.querySelector('[data-play-uri]')?.dataset?.playUri || card.dataset.playUri;
        const playCtx = card.querySelector('[data-play-context]')?.dataset?.playContext || card.dataset.playContext;
        const nav = card.dataset.nav;
        const title = card.querySelector('.media-card-title, .quick-pick-title, .card-title')?.textContent || '';

        if (playBtnUri && playBtnUri.startsWith('spotify:track:')) {
          const tid = playBtnUri.split(':')[2];
          const albumId = nav && nav.startsWith('album:') ? nav.split(':')[1] : null;
          track = {
            id: tid,
            uri: playBtnUri,
            name: title || 'Track',
            album: albumId ? { id: albumId } : undefined,
          };
        } else if (nav || playCtx || card.dataset.createPlaylist) {
          cardData = {
            playContext: playCtx || (nav && !nav.startsWith('liked:') ? `spotify:${nav}` : null),
            nav,
            title,
          };
        }
      } else if (sidebarItem) {
        const nav = sidebarItem.dataset.nav;
        const title = sidebarItem.querySelector('.sidebar-item-name')?.textContent || '';
        cardData = {
          playContext: nav && !nav.startsWith('liked:') ? `spotify:${nav}` : null,
          nav,
          title,
        };
      } else if (playlistHeroCover) {
        const plId = playlistHeroCover.dataset.editPlaylistCover;
        cardData = {
          nav: `playlist:${plId}`,
          playContext: `spotify:playlist:${plId}`,
          title: 'Playlist',
          isPlaylistCover: true,
          playlistId: plId,
        };
      }

      let itemsHtml = '';
      if (track) {
        const isLiked = !!state.liked.get(track.uri);
        const artistId = track.artists?.[0]?.id;
        const albumId = track.album?.id;
        const trackId = track.id || (track.uri ? track.uri.split(':')[2] : null);
        const inPlaylistId = state.currentPage.type === 'playlist' ? state.currentPage.id : null;

        itemsHtml = `
          <div class="context-menu-item" data-action="play">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            <span>Play</span>
          </div>
          <div class="context-menu-item" data-action="queue">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14m-7-7h14"/></svg>
            <span>Add to queue</span>
          </div>
          <div class="context-menu-item" data-action="like">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="${isLiked ? 'var(--color-accent)' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span>${isLiked ? 'Remove from your Liked Songs' : 'Save to your Liked Songs'}</span>
          </div>
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" data-action="add-to-playlist">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
            <span>Add to playlist…</span>
          </div>
          <div class="context-menu-item" data-action="create-playlist-with-track">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span>Create new playlist with song</span>
          </div>
          ${inPlaylistId ? `
            <div class="context-menu-item" data-action="remove-from-playlist" data-pl-id="${esc(inPlaylistId)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              <span>Remove from this playlist</span>
            </div>` : ''}
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" data-action="open-verci">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
            <span>Open Lyrics++</span>
          </div>
          ${artistId ? `
            <div class="context-menu-item" data-action="artist" data-id="${esc(artistId)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <span>Go to Artist</span>
            </div>` : ''}
          ${albumId ? `
            <div class="context-menu-item" data-action="album" data-id="${esc(albumId)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
              <span>Go to Album</span>
            </div>` : ''}
          <div class="context-menu-separator"></div>
          ${trackId ? `
            <div class="context-menu-item" data-action="copy-link" data-url="https://open.spotify.com/track/${esc(trackId)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
              <span>Copy Song Link</span>
            </div>` : ''}
          ${track.uri ? `
            <div class="context-menu-item" data-action="copy-uri" data-uri="${esc(track.uri)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>Copy Spotify URI</span>
            </div>` : ''}
        `;
      } else if (cardData) {
        const navParts = (cardData.nav || '').split(':');
        const navType = navParts[0] || '';
        const navId = navParts[1] || '';
        const openUrl = navType && navId ? `https://open.spotify.com/${navType}/${navId}` : '';

        itemsHtml = `
          ${cardData.playContext ? `
            <div class="context-menu-item" data-action="play-ctx" data-ctx="${esc(cardData.playContext)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              <span>Play</span>
            </div>` : ''}
          ${cardData.nav ? `
            <div class="context-menu-item" data-action="nav" data-nav="${esc(cardData.nav)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"></polyline></svg>
              <span>Open</span>
            </div>` : ''}
          ${navType === 'playlist' && navId ? `
            <div class="context-menu-item" data-action="change-playlist-cover" data-pl-id="${esc(navId)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              <span>Change Cover Image…</span>
            </div>` : ''}
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" data-action="create-playlist">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span>Create New Playlist…</span>
          </div>
          ${navType === 'playlist' && navId ? `
            <div class="context-menu-item" data-action="unfollow-playlist" data-pl-id="${esc(navId)}" data-pl-name="${esc(cardData.title)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              <span>Delete / Remove Playlist</span>
            </div>` : ''}
          ${openUrl ? `
            <div class="context-menu-separator"></div>
            <div class="context-menu-item" data-action="copy-link" data-url="${esc(openUrl)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
              <span>Copy Link</span>
            </div>` : ''}
          ${cardData.playContext ? `
            <div class="context-menu-item" data-action="copy-uri" data-uri="${esc(cardData.playContext)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>Copy Spotify URI</span>
            </div>` : ''}
        `;
      } else {
        // General background / blank space navigation menu
        const canGoBack = window.history.length > 1;
        itemsHtml = `
          <div class="context-menu-item" data-action="nav-back">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
            <span>Back</span>
          </div>
          <div class="context-menu-item" data-action="nav-forward">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
            <span>Forward</span>
          </div>
          <div class="context-menu-item" data-action="nav-reload">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
            <span>Reload</span>
          </div>
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" data-action="create-playlist">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span>Create New Playlist…</span>
          </div>
          <div class="context-menu-item" data-action="open-verci">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
            <span>Open Lyrics++</span>
          </div>
          <div class="context-menu-item" data-action="nav-search">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
            <span>Search</span>
          </div>
          <div class="context-menu-item" data-action="nav-settings">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
            <span>Settings</span>
          </div>
        `;
      }

      menu.innerHTML = itemsHtml;
      menu.classList.remove('hidden');

      menu.querySelectorAll('.context-menu-item').forEach((item) => {
        item.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          hideMenu();
          const action = item.dataset.action;
          if (action === 'play') {
            if (trackRow) views._playRow(trackRow);
            else if (track?.uri) audio.playUris([track.uri]);
            else audio.toggle();
          } else if (action === 'queue') {
            if (track?.uri) {
              spotify.addToQueue(track.uri)
                .then(() => {
                  toast(`Added "${track.name}" to the queue`, 'info', 2500);
                  audio.refreshQueue();
                })
                .catch((err) => toast(`Could not add to queue: ${err.message}`, 'error'));
            }
          } else if (action === 'like') {
            if (track) audio.toggleLike(track);
          } else if (action === 'add-to-playlist') {
            if (track) this.openAddToPlaylistModal(track);
          } else if (action === 'create-playlist-with-track') {
            if (track?.uri) this.openCreatePlaylistModal([track.uri]);
          } else if (action === 'create-playlist') {
            this.openCreatePlaylistModal();
          } else if (action === 'change-playlist-cover') {
            this.openChangePlaylistCoverModal(item.dataset.plId);
          } else if (action === 'remove-from-playlist') {
            const plId = item.dataset.plId;
            if (plId && track?.uri) {
              try {
                await spotify.removeTracksFromPlaylist(plId, [track.uri]);
                toast(`Removed "${track.name}" from playlist`, 'info', 2200);
                views.render(state.currentPage);
              } catch (err) {
                toast(`Could not remove track: ${err.message}`, 'error');
              }
            }
          } else if (action === 'unfollow-playlist') {
            const plId = item.dataset.plId;
            const plName = item.dataset.plName || 'Playlist';
            if (plId) {
              try {
                await spotify.unfollowPlaylist(plId);
                toast(`Removed "${plName}" from your library`, 'info', 2500);
                if (state.currentPage.type === 'playlist' && state.currentPage.id === plId) {
                  navigateTo('home');
                }
              } catch (err) {
                toast(`Could not remove playlist: ${err.message}`, 'error');
              }
            }
          } else if (action === 'open-verci') {
            if (trackRow && state.playback.currentTrack?.uri !== track?.uri) {
              views._playRow(trackRow);
            } else if (track?.uri && state.playback.currentTrack?.uri !== track.uri) {
              audio.playUris([track.uri]);
            }
            verci.open();
          } else if (action === 'artist') {
            navigateTo('artist', item.dataset.id);
          } else if (action === 'album') {
            navigateTo('album', item.dataset.id);
          } else if (action === 'copy-link') {
            navigator.clipboard.writeText(item.dataset.url)
              .then(() => toast('Link copied to clipboard', 'info', 2000))
              .catch(() => {});
          } else if (action === 'copy-uri') {
            navigator.clipboard.writeText(item.dataset.uri)
              .then(() => toast('Spotify URI copied to clipboard', 'info', 2000))
              .catch(() => {});
          } else if (action === 'play-ctx') {
            audio.playContext(item.dataset.ctx);
          } else if (action === 'nav') {
            const raw = item.dataset.nav;
            const idx = raw.indexOf(':');
            navigateTo(raw.slice(0, idx), raw.slice(idx + 1) || null);
          } else if (action === 'nav-back') {
            navigateBack();
          } else if (action === 'nav-forward') {
            navigateForward();
          } else if (action === 'nav-reload') {
            location.reload();
          } else if (action === 'nav-search') {
            navigateTo('search');
          } else if (action === 'nav-settings') {
            navigateTo('settings');
          }
        });
      });

      const menuWidth = 235;
      const menuHeight = menu.offsetHeight || 240;
      const x = Math.min(e.clientX, window.innerWidth - menuWidth - 10);
      const y = Math.min(e.clientY, window.innerHeight - menuHeight - 10);

      menu.style.left = `${Math.max(10, x)}px`;
      menu.style.top = `${Math.max(10, y)}px`;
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
