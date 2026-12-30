// Spotiplus Web - Lyrics++ (Ported from Liner Desktop + Verci Visual Styles)
// Features:
// - Real multi-provider word/syllable sync (Binimum Apple Music TTML, Kugou KRC, NetEase YRC, LRCLib)
// - Liner Provider Island switcher (cycle between providers & see sync level badge)
// - 8 display styles (Fisheye V2, Apple Glow, Kinetic Bounce, Neon Capsule, Hologram 3D, Spotlight Stage, Brat, Visual)
// - Album palette auto-sync, draggable floating window, and Full Screen Lock Screen mode.

import { state, events, saveSettings, toast } from './state.js';
import { audio } from './audio-engine.js';
import { esc, pickImage, formatDuration } from './views.js';
import {
  linerClock,
  fetchLinerLyrics,
  selectTrackProvider,
  applyLyricsOffset,
  calcWordProgress,
  computeActiveLineIndices,
  getTrackOffset,
  saveTrackOffset,
} from './lyrics-engine.js';

// Curated dictionary of lyric words mapped to icons / emojis (SF Symbols / Emojis)
export const VERCI_ICONS = {
  love: '❤️', lover: '💖', heart: '💓', hearts: '💕', crush: '💘', kiss: '💋', kisses: '💋',
  fire: '🔥', burn: '🔥', burning: '🔥', flames: '🔥', flame: '🔥',
  light: '💡', dark: '🌑', darkness: '🌑', night: '🌙', midnight: '🌌',
  sun: '☀️', sunshine: '☀️', star: '⭐', stars: '✨', shine: '✨', shining: '✨', glowing: '💫', sky: '☁️',
  rain: '🌧️', raining: '🌧️', storm: '⛈️', thunder: '⚡', lightning: '⚡', wind: '💨',
  snow: '❄️', cold: '🥶', ice: '🧊', freeze: '🧊',
  eyes: '👀', eye: '👁️', tears: '💧', cry: '😢', crying: '😭', smile: '😊', smiling: '😄', laugh: '😆',
  dream: '💭', dreams: '✨', sleep: '😴', wake: '⏰', awake: '⏰', alive: '🌱', die: '🥀', dead: '💀', death: '⚰️',
  music: '🎵', song: '🎶', dance: '💃', dancing: '🕺', sing: '🎤', singing: '🎤', singer: '🎤', radio: '📻', beat: '🥁', guitar: '🎸', piano: '🎹',
  car: '🚗', drive: '🏎️', driving: '🚗', road: '🛣️', street: '🛣️', highway: '🛣️', run: '🏃', running: '🏃‍♂️', walk: '🚶', fly: '🕊️', flying: '✈️',
  money: '💸', cash: '💵', dollar: '💲', dollars: '💵', rich: '🤑', gold: '🪙', golden: '✨', diamond: '💎', diamonds: '💎',
  king: '👑', queen: '👑', crown: '👑', champion: '🏆', winner: '🥇', win: '🏆', game: '🎮', play: '▶️',
  world: '🌍', earth: '🌎', space: '🪐', home: '🏠', house: '🏡', room: '🚪', door: '🚪', bed: '🛏️', city: '🏙️', town: '🏘️',
  baby: '👶', girl: '👧', boy: '👦', friend: '🤝', friends: '👥', party: '🎉', drink: '🍸', wine: '🍷', beer: '🍺',
  phone: '📱', call: '📞', text: '💬', ring: '💍', letter: '✉️', message: '📨',
  time: '⏳', clock: '⏰', forever: '♾️', stop: '🛑', wait: '⏳', waiting: '⏳', goodbye: '👋', hello: '🙋',
  mind: '🧠', brain: '🧠', soul: '🕊️', ghost: '👻', angel: '😇', devil: '😈', magic: '🪄', ocean: '🌊', sea: '🌊', water: '💧', river: '🌊',
  flower: '🌸', flowers: '💐', rose: '🌹', peace: '✌️', truth: '🗝️', lie: '🤥', lies: '🤥', secret: '🤫',
  fall: '🍂', falling: '🪂', jump: '🦘', bird: '🐦', cat: '🐱', dog: '🐶', wolf: '🐺',
};

const VERCI_PALETTES = {
  verci: {
    name: 'Lyrics++ Signature Pink',
    highlight: '#fb6e90',
    glow: 'rgba(251, 110, 144, 0.55)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(251, 110, 144, 0.22) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  cyan: {
    name: 'Electric Cyan',
    highlight: '#38ef7d',
    glow: 'rgba(56, 239, 125, 0.5)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(56, 239, 125, 0.2) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  amber: {
    name: 'Sunset Amber',
    highlight: '#ffaa40',
    glow: 'rgba(255, 170, 64, 0.52)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(255, 170, 64, 0.2) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  violet: {
    name: 'Cyber Violet',
    highlight: '#c084fc',
    glow: 'rgba(192, 132, 252, 0.55)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(192, 132, 252, 0.22) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  monochrome: {
    name: 'Monochrome (Black & White)',
    highlight: '#ffffff',
    glow: 'rgba(255, 255, 255, 0.65)',
    dim: 'rgba(255, 255, 255, 0.35)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(255, 255, 255, 0.12) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  emerald: {
    name: 'Emerald Mint',
    highlight: '#10b981',
    glow: 'rgba(16, 185, 129, 0.55)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(16, 185, 129, 0.2) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  ruby: {
    name: 'Crimson Ruby',
    highlight: '#f43f5e',
    glow: 'rgba(244, 63, 94, 0.55)',
    dim: 'rgba(255, 255, 255, 0.32)',
    aura: 'radial-gradient(circle at 50% 20%, rgba(244, 63, 94, 0.22) 0%, rgba(10, 10, 14, 0) 70%)',
  },
  oled: {
    name: 'OLED Pure Minimal',
    highlight: '#ffffff',
    glow: 'transparent',
    dim: 'rgba(255, 255, 255, 0.25)',
    aura: 'none',
  },
};

function formatSyncLevelBadge(syncLevel) {
  if (syncLevel === 'syllable_level') return 'Syllable';
  if (syncLevel === 'word_level') return 'Word';
  if (syncLevel === 'line_level') return 'Line';
  return 'Plain';
}

export class VerciLyricsPlayer {
  constructor() {
    this.container = null;
    this.lyricsData = null;
    this.baseLines = [];
    this.processedLines = [];
    this.currentTrackUri = null;
    this.offsetMs = 0;
    this.activeLineIdx = -1;
    this.activeIndicesKey = '';
    this.style = state.settings.verciStyle || 'fisheye-v2';
    this.paletteMode = state.settings.verciPalette || 'auto';
    this.bgMode = state.settings.verciBg || 'default';
    this.extractedPalette = null;
    this.isLockscreen = false;
    this.isMinimized = false;
    this.isZenMode = false;
    this.customizerOpen = false;
    this.clockTimer = null;
    this.clockUnsub = null;
    this.isDragging = false;
    this.dragOffset = { x: 0, y: 0 };
    this.pipActive = false;
    this.pipWindow = null;
    this.pipCanvas = null;
    this.pipVideo = null;
    this.pipUseVideo = false;
    this.pipLastRenderKey = '';
  }

  attach(container) {
    this.container = container;
    this._renderStructure();
    this._bindControls();
    this._setupDrag();
    this._restorePosition();
    this.applyStyle(this.style);
    this.applyPalette(this.paletteMode);
    this.applyBg(this.bgMode);
    this._syncSettings();

    events.on('playback:track', () => {
      this.handleTrackChange();
      this._updateAlbumBackdrop();
    });
    events.on('playback:progress', ({ positionMs, durationMs }) => {
      linerClock.updatePlaybackState({
        isPlaying: state.playback.isPlaying,
        positionMs,
        durationMs: durationMs || state.playback.durationMs,
      });
    });
    events.on('playback:state', (pb) => {
      this.updatePlayState();
      linerClock.updatePlaybackState({
        isPlaying: pb?.isPlaying ?? state.playback.isPlaying,
        positionMs: pb?.positionMs ?? state.playback.positionMs,
        durationMs: pb?.durationMs ?? state.playback.durationMs,
      });
    });

    events.on('verci:bg', (b) => this.applyBg(b));
    events.on('settings:changed', () => this._syncSettings());

    this.clockUnsub = linerClock.subscribe((estimatedMs, isPlaying) => {
      if (!state.ui.verciOpen && !this.pipActive) return;
      this.onClockTick(estimatedMs, isPlaying);
    });
  }

  _ensureContainer() {
    if (!this.container) {
      const el = document.getElementById('verci-container');
      if (el) this.attach(el);
    }
    return Boolean(this.container);
  }

  open() {
    if (!this._ensureContainer()) return;
    this.container.classList.remove('hidden');
    this.container.scrollTop = 0;
    state.ui.verciOpen = true;
    state.ui.miniPlayerOpen = true;
    this._syncSettings();
    this._updateAlbumBackdrop();
    this.handleTrackChange();
    this.updateProgress(state.playback.positionMs);
    events.emit('verci:opened');
  }

  close() {
    if (!this._ensureContainer()) return;
    if (this.pipActive) {
      this.closePip();
    }
    if (this.customizerOpen) {
      this.toggleCustomizer(false);
    }
    if (this.isLockscreen) {
      this.toggleLockscreen(false);
    }
    if (this.isZenMode) {
      this.toggleZenMode(false);
    }
    if (this.isMinimized) {
      this.isMinimized = false;
      this.container.classList.remove('verci-minimized');
      this._updateMinimizeButton();
    }
    this.container.classList.add('hidden');
    state.ui.verciOpen = false;
    state.ui.miniPlayerOpen = false;
    events.emit('verci:closed');
  }

  toggle() {
    if (state.ui.verciOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  toggleMinimize() {
    if (!this._ensureContainer()) return;
    if (this.isLockscreen) {
      this.toggleLockscreen(false);
      this.isMinimized = true;
      this.container.classList.add('verci-minimized');
      this._updateMinimizeButton();
      this._scrollActiveLineIntoView('auto');
      return;
    }
    this.isMinimized = !this.isMinimized;
    this.container.classList.toggle('verci-minimized', this.isMinimized);
    this._updateMinimizeButton();
    this._scrollActiveLineIntoView('auto');
  }

  _updateMinimizeButton() {
    const btn = this.container?.querySelector('#verci-btn-minimize');
    if (!btn) return;
    if (this.isMinimized) {
      btn.title = 'Expand window';
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="4" width="16" height="16" rx="2"></rect></svg>`;
    } else {
      btn.title = 'Minimize';
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;
    }
  }

  toggleLockscreen(force = null) {
    if (!this._ensureContainer()) return;
    this.isLockscreen = force !== null ? force : !this.isLockscreen;
    if (this.isLockscreen && this.isMinimized) {
      this.isMinimized = false;
      this.container.classList.remove('verci-minimized');
      this._updateMinimizeButton();
    }
    if (this.customizerOpen) {
      this.toggleCustomizer(false);
    }
    this.container.classList.toggle('verci-lockscreen', this.isLockscreen);
    const btn = this.container.querySelector('#verci-btn-lockscreen');
    if (btn) btn.title = this.isLockscreen ? 'Exit full screen (Esc / F)' : 'Full screen mode (F)';

    // Always reset container scroll position to prevent titlebar displacement
    this.container.scrollTop = 0;

    if (this.isLockscreen) {
      this._syncSettings();
      this._startLockClock();
      this.container.focus();
    } else {
      this._stopLockClock();
      if (this.isZenMode) {
        this.toggleZenMode(false);
      }
    }
    this._scrollActiveLineIntoView('auto');
  }

  toggleZenMode(force = null) {
    if (!this._ensureContainer()) return;
    this.isZenMode = force !== null ? force : !this.isZenMode;
    this.container.classList.toggle('verci-zen-mode', this.isZenMode);

    const zenBtns = this.container.querySelectorAll('.verci-btn-zen-toggle');
    zenBtns.forEach((b) => {
      b.classList.toggle('active', this.isZenMode);
      b.title = this.isZenMode ? 'Show UI (H)' : 'Hide all UI / Pure Lyrics (H)';
    });

    const unhideBtn = this.container.querySelector('#verci-btn-zen-unhide');
    if (unhideBtn) {
      unhideBtn.classList.toggle('hidden', !this.isZenMode);
    }
  }

  toggleCustomizer(force = null) {
    if (!this._ensureContainer()) return;
    this.customizerOpen = force !== null ? force : !this.customizerOpen;
    const pop = this.container.querySelector('#verci-customizer-popover');
    const btn = this.container.querySelector('#verci-btn-customizer');
    if (pop) {
      pop.classList.toggle('hidden', !this.customizerOpen);
    }
    if (btn) {
      btn.classList.toggle('active', this.customizerOpen);
    }
    if (this.customizerOpen) {
      this._syncSettings();
    }
  }

  resetCustomizer() {
    state.settings.verciFontSize = 100;
    state.settings.verciBlurAmount = 28;
    state.settings.verciShowEmojis = true;
    state.settings.showLockscreenClock = true;
    state.settings.verciShowTrackBanner = true;
    state.settings.verciShowProviderIsland = true;
    state.settings.verciShowOffset = true;
    state.settings.verciShowPipButton = true;
    state.settings.verciBratBg = '#ffffff';
    state.settings.verciBratText = '#000000';
    saveSettings();
    this._syncSettings();
    this._scrollActiveLineIntoView('auto');
    toast('Lyrics++ settings reset to default', 'info', 1800);
  }

  applyBg(mode) {
    this.bgMode = mode;
    state.settings.verciBg = mode;
    saveSettings();

    if (this.container) {
      this.container.classList.remove('verci-bg-default', 'verci-bg-album', 'verci-bg-black');
      this.container.classList.add(`verci-bg-${mode}`);
    }

    const select = this.container?.querySelector('#verci-bg-select');
    if (select) select.value = mode;

    this._updateAlbumBackdrop();
    if (this.pipActive) this._syncPipStyles();
  }

  _updateAlbumBackdrop() {
    const backdrop = this.container?.querySelector('#verci-backdrop-album');
    if (!backdrop) return;
    const track = state.playback.currentTrack;
    if (track && track.album?.images?.length) {
      const img = pickImage(track.album.images, 640) || pickImage(track.album.images, 300);
      backdrop.style.backgroundImage = `url("${img}")`;
    } else {
      backdrop.style.backgroundImage = 'none';
    }
  }

  _syncSettings() {
    if (!this.container) return;
    const s = state.settings;

    // Font size scale
    const fontSize = s.verciFontSize ?? 100;
    this.container.style.setProperty('--verci-font-scale', `${fontSize / 100}`);

    // Blur amount
    const blurPx = s.verciBlurAmount ?? 28;
    this.container.style.setProperty('--verci-blur', `${blurPx}px`);

    // Toggles
    const showClock = s.showLockscreenClock !== false;
    this.container.classList.toggle('hide-clock', !showClock);

    const showEmojis = s.verciShowEmojis !== false;
    this.container.classList.toggle('hide-emojis', !showEmojis);

    const showBanner = s.verciShowTrackBanner !== false;
    this.container.classList.toggle('hide-banner', !showBanner);

    const showIsland = s.verciShowProviderIsland !== false;
    this.container.classList.toggle('hide-island', !showIsland);

    const showOffset = s.verciShowOffset !== false;
    this.container.classList.toggle('hide-offset', !showOffset);

    const showPip = s.verciShowPipButton !== false;
    this.container.classList.toggle('hide-pip-btn', !showPip);

    // Sync input values in customizer popover if rendered
    const fontSlider = this.container.querySelector('#verci-slider-font-size');
    const fontVal = this.container.querySelector('#verci-val-font-size');
    if (fontSlider) fontSlider.value = fontSize;
    if (fontVal) fontVal.textContent = `${fontSize}%`;

    const blurSlider = this.container.querySelector('#verci-slider-blur');
    const blurVal = this.container.querySelector('#verci-val-blur');
    if (blurSlider) blurSlider.value = blurPx;
    if (blurVal) blurVal.textContent = `${blurPx}px`;

    const toggleEmojis = this.container.querySelector('#verci-toggle-emojis');
    if (toggleEmojis) toggleEmojis.checked = showEmojis;

    const toggleClock = this.container.querySelector('#verci-toggle-clock');
    if (toggleClock) toggleClock.checked = showClock;

    const toggleBanner = this.container.querySelector('#verci-toggle-banner');
    if (toggleBanner) toggleBanner.checked = showBanner;

    const toggleIsland = this.container.querySelector('#verci-toggle-island');
    if (toggleIsland) toggleIsland.checked = showIsland;

    const toggleOffset = this.container.querySelector('#verci-toggle-offset');
    if (toggleOffset) toggleOffset.checked = showOffset;

    const togglePip = this.container.querySelector('#verci-toggle-pip');
    if (togglePip) togglePip.checked = showPip;

    this._syncBratTheme();
  }

  _isLightHex(hex) {
    if (!hex || typeof hex !== 'string') return true;
    const clean = hex.replace('#', '');
    if (clean.length !== 6 && clean.length !== 3) return true;
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const r = parseInt(full.slice(0, 2), 16) / 255;
    const g = parseInt(full.slice(2, 4), 16) / 255;
    const b = parseInt(full.slice(4, 6), 16) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum > 0.45;
  }

  _syncBratTheme() {
    if (!this.container) return;
    const bg = state.settings.verciBratBg || '#ffffff';
    const text = state.settings.verciBratText || '#000000';
    const isBrat = this.style === 'brat';

    this.container.style.setProperty('--verci-brat-bg', bg);
    this.container.style.setProperty('--verci-brat-text', text);
    this.container.classList.toggle('verci-style-brat', isBrat);
    this.container.classList.toggle('verci-brat-light-bg', isBrat && this._isLightHex(bg));

    const bgInput = this.container.querySelector('#verci-brat-bg-color');
    const textInput = this.container.querySelector('#verci-brat-text-color');
    if (bgInput) bgInput.value = bg;
    if (textInput) textInput.value = text;
    if (this.pipActive) this._syncPipStyles();
  }

  applyStyle(style) {
    const LEGACY_STYLE_MAP = {
      ship: 'apple-glow',
      fisheye: 'kinetic-bounce',
      'fisheye-visual': 'neon-capsule',
    };
    const resolved = LEGACY_STYLE_MAP[style] || style || 'fisheye-v2';
    this.style = resolved;
    state.settings.verciStyle = resolved;
    saveSettings();

    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.className = `verci-lyrics-stack style-${resolved}`;
    }

    const select = this.container?.querySelector('#verci-style-select');
    if (select) select.value = resolved;

    this._syncBratTheme();
    this._scrollActiveLineIntoView('auto');
    if (this.pipActive) this._syncPipContent(true);
  }

  async applyPalette(mode) {
    this.paletteMode = mode;
    state.settings.verciPalette = mode;
    saveSettings();

    const select = this.container?.querySelector('#verci-palette-select');
    if (select) select.value = mode;

    let palette = VERCI_PALETTES[mode];
    if (mode === 'auto') {
      if (this.extractedPalette) {
        palette = this.extractedPalette;
      } else {
        palette = VERCI_PALETTES.verci;
        if (state.playback.currentTrack) {
          this.extractAlbumPalette(state.playback.currentTrack);
        }
      }
    }

    if (palette && this.container) {
      this.container.style.setProperty('--verci-highlight', palette.highlight);
      this.container.style.setProperty('--verci-glow', palette.glow);
      this.container.style.setProperty('--verci-dim', palette.dim || 'rgba(255, 255, 255, 0.32)');
      this.container.style.setProperty('--verci-aura', palette.aura);
      if (this.pipActive) this._syncPipStyles();
    }
  }

  async extractAlbumPalette(track) {
    const imgUrl = pickImage(track.album?.images, 128);
    if (!imgUrl || imgUrl.startsWith('data:image/svg')) return;

    try {
      const palette = await extractColorsFromImage(imgUrl);
      if (palette) {
        this.extractedPalette = palette;
        if (this.paletteMode === 'auto' && this.container) {
          this.container.style.setProperty('--verci-highlight', palette.highlight);
          this.container.style.setProperty('--verci-glow', palette.glow);
          this.container.style.setProperty('--verci-aura', palette.aura);
          if (this.pipActive) this._syncPipStyles();
        }
      }
    } catch (e) {
      console.warn('Verci palette extraction failed:', e);
    }
  }

  _formatOffsetBadge(ms) {
    if (ms === 0) return '0.0s';
    const sign = ms > 0 ? '+' : '';
    const abs = Math.abs(ms);
    if (abs % 100 === 0) {
      return `${sign}${(ms / 1000).toFixed(1)}s`;
    }
    return `${sign}${(ms / 1000).toFixed(2)}s`;
  }

  _updateOffsetBadge() {
    const badge = this.container?.querySelector('#verci-offset-val');
    if (badge) badge.textContent = this._formatOffsetBadge(this.offsetMs);
  }

  _updateProviderIsland() {
    const lyr = this.lyricsData;
    const islands = this.container?.querySelectorAll('.verci-provider-island');
    if (!islands?.length) return;

    if (!lyr || !lyr.provider) {
      islands.forEach((isl) => isl.classList.add('hidden'));
      return;
    }

    islands.forEach((isl) => isl.classList.remove('hidden'));
    const providers = lyr.availableProviders || [];
    const curIdx = Math.max(
      0,
      providers.findIndex((p) => p.provider.toLowerCase() === lyr.provider.toLowerCase())
    );
    const hasMultiple = providers.length > 1;
    const syncLevel = lyr.syncLevel || 'line_level';
    const syncLabel = formatSyncLevelBadge(syncLevel);

    islands.forEach((island) => {
      const nameEl = island.querySelector('.verci-prov-name');
      const syncEl = island.querySelector('.verci-prov-sync-badge');
      const countEl = island.querySelector('.verci-prov-count');
      const dotEl = island.querySelector('.verci-prov-dot');
      const prevBtn = island.querySelector('.verci-prov-nav[data-dir="-1"]');
      const nextBtn = island.querySelector('.verci-prov-nav[data-dir="1"]');
      const menuEl = island.querySelector('.verci-prov-dropdown');

      if (nameEl) nameEl.textContent = lyr.provider;
      if (syncEl) {
        syncEl.textContent = `${syncLabel} Sync`;
        syncEl.className = `verci-prov-sync-badge sync-${syncLevel}`;
      }
      if (dotEl) {
        dotEl.className = `verci-prov-dot dot-${syncLevel}`;
      }
      if (countEl) {
        countEl.textContent = hasMultiple ? `${curIdx + 1}/${providers.length}` : '';
        countEl.style.display = hasMultiple ? 'inline' : 'none';
      }
      if (prevBtn) {
        prevBtn.style.display = hasMultiple ? 'inline-flex' : 'none';
        prevBtn.disabled = !hasMultiple;
      }
      if (nextBtn) {
        nextBtn.style.display = hasMultiple ? 'inline-flex' : 'none';
        nextBtn.disabled = !hasMultiple;
      }
      if (menuEl) {
        menuEl.innerHTML = providers
          .map((p, idx) => {
            const isAct = p.provider.toLowerCase() === lyr.provider.toLowerCase();
            const badge = formatSyncLevelBadge(p.syncLevel || 'line_level');
            return `
              <button type="button" class="verci-prov-menu-item ${isAct ? 'active' : ''}" data-prov="${esc(p.provider)}">
                <span class="verci-prov-dot dot-${p.syncLevel || 'line_level'}"></span>
                <span class="verci-prov-menu-name">${esc(p.provider)}</span>
                <span class="verci-prov-sync-badge sync-${p.syncLevel || 'line_level'}">${badge}</span>
                <span class="verci-prov-menu-idx">${isAct ? '✓' : idx + 1}</span>
              </button>
            `;
          })
          .join('');
        menuEl.querySelectorAll('.verci-prov-menu-item').forEach((itemBtn) => {
          itemBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const targetProv = itemBtn.dataset.prov;
            menuEl.classList.add('hidden');
            this.selectProviderByName(targetProv);
          });
        });
      }
    });
  }

  selectProviderByName(targetProv) {
    const track = state.playback.currentTrack;
    if (!track || !targetProv) return;
    const updated = selectTrackProvider(track, targetProv);
    if (updated) {
      this._applyLoadedLyrics(updated);
      toast(`Lyrics source: ${updated.provider} (${formatSyncLevelBadge(updated.syncLevel)} Sync)`, 'info', 2200);
      events.emit('lyrics:provider-changed', updated);
    }
  }

  cycleProvider(dir = 1) {
    const track = state.playback.currentTrack;
    const providers = this.lyricsData?.availableProviders || [];
    if (!track || providers.length <= 1) return;

    const curIdx = Math.max(
      0,
      providers.findIndex((p) => p.provider.toLowerCase() === (this.lyricsData?.provider || '').toLowerCase())
    );
    const nextIdx = (curIdx + dir + providers.length) % providers.length;
    this.selectProviderByName(providers[nextIdx].provider);
  }

  setOffset(offsetMs) {
    this.offsetMs = offsetMs;
    if (this.currentTrackUri) {
      saveTrackOffset(this.currentTrackUri, this.offsetMs);
    }
    this._updateOffsetBadge();
    this._applyCurrentOffset();
    this._renderLyrics();
    this.activeLineIdx = -2;
    this.activeIndicesKey = '';
    this.onClockTick(linerClock.getEstimatedTime(), state.playback.isPlaying);
  }

  adjustOffset(deltaMs) {
    this.setOffset(this.offsetMs + deltaMs);
  }

  _applyCurrentOffset() {
    if (!this.baseLines?.length) {
      this.processedLines = [];
      return;
    }
    const withOffset = applyLyricsOffset({ syncedLines: this.baseLines }, this.offsetMs);
    this.processedLines = withOffset.syncedLines || [];
  }

  _applyLoadedLyrics(lyr) {
    this.lyricsData = lyr;
    this.activeLineIdx = -2;
    this.activeIndicesKey = '';
    this._updateProviderIsland();

    if (!lyr.syncedLines?.length && lyr.plainLyrics) {
      this.baseLines = [];
      this.processedLines = [];
      this._renderPlainLyrics(lyr.plainLyrics);
      return;
    }

    this.baseLines = lyr.syncedLines || [];
    this._applyCurrentOffset();
    this._renderLyrics();
    try {
      this.onClockTick(linerClock.getEstimatedTime(), state.playback.isPlaying);
    } catch (err) {
      console.error('Lyrics++ clock tick error:', err);
    }
  }

  async handleTrackChange() {
    const track = state.playback.currentTrack;
    if (!track || track.type !== 'track') {
      this.currentTrackUri = null;
      this.lyricsData = null;
      this.baseLines = [];
      this.processedLines = [];
      this.offsetMs = 0;
      this._updateOffsetBadge();
      this._updateProviderIsland();
      this._renderEmpty('Play a track to see word-by-word lyrics.');
      this._updateHeaderTrack(null);
      return;
    }

    if (this.currentTrackUri === track.uri && this.lyricsData) return;
    this.currentTrackUri = track.uri;
    this.activeLineIdx = -2;
    this.activeIndicesKey = '';

    this.offsetMs = getTrackOffset(track.uri);
    this._updateOffsetBadge();

    this._updateHeaderTrack(track);
    this.extractAlbumPalette(track);
    this._renderLoading();

    let lyr;
    try {
      lyr = await fetchLinerLyrics(track);
    } catch (e) {
      console.error('Lyrics++ fetch error:', e);
      this._renderEmpty('Could not load lyrics. Please try again.');
      return;
    }
    if (this.currentTrackUri !== track.uri) return;

    if (!lyr || (!lyr.syncedLines?.length && !lyr.plainLyrics)) {
      this.lyricsData = null;
      this.baseLines = [];
      this.processedLines = [];
      this._updateProviderIsland();
      this._renderEmpty('No lyrics found for this track.');
      return;
    }

    this._applyLoadedLyrics(lyr);
  }

  _renderPlainLyrics(plainText) {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!stack) return;
    if (plainText === '[INSTRUMENTAL]') {
      stack.innerHTML = `<div class="verci-line active"><span class="verci-word lit current">••• Instrumental •••</span></div>`;
      if (this.pipActive) this._syncPipContent(true);
      return;
    }
    const lines = plainText.split('\n');
    stack.innerHTML = lines.map((l) => `<div class="verci-line plain">${esc(l) || '&nbsp;'}</div>`).join('');
    this.activeLineIdx = -1;
    if (this.pipActive) this._syncPipContent(true);
  }

  updateProgress(positionMs) {
    linerClock.updatePlaybackState({
      isPlaying: state.playback.isPlaying,
      positionMs,
      durationMs: state.playback.durationMs,
    });
    this.onClockTick(linerClock.getEstimatedTime(), state.playback.isPlaying);
  }

  onClockTick(estimatedMs, isPlaying) {
    if (!this.processedLines.length || !this.lyricsData?.synced) return;

    // 1. Compute active line(s) using Liner's clamped anticipation & overlapping vocal support
    const activeIndices = computeActiveLineIndices(this.processedLines, estimatedMs, 180);
    const primaryIdx = activeIndices.length > 0 ? activeIndices[activeIndices.length - 1] : -1;
    const indicesKey = activeIndices.join(',');

    const lineChanged = primaryIdx !== this.activeLineIdx || indicesKey !== this.activeIndicesKey;
    this.activeLineIdx = primaryIdx;
    this.activeIndicesKey = indicesKey;

    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!stack) return;

    const introIndicator = stack.querySelector('#verci-intro-indicator');
    if (introIndicator) {
      const firstLineTime = this.processedLines[0]?.timeMs ?? 0;
      const shouldShowIntro = primaryIdx === -1 && estimatedMs < Math.max(0, firstLineTime - 350);
      introIndicator.style.display = shouldShowIntro ? 'flex' : 'none';
    }

    const lineEls = stack.querySelectorAll('.verci-line[data-line-idx]');

    if (lineChanged) {
      lineEls.forEach((el, idx) => {
        const isLineActive = activeIndices.includes(idx);
        const isPast = primaryIdx >= 0 && idx < activeIndices[0];
        const isFuture = !isLineActive && !isPast;

        el.classList.toggle('active', isLineActive);
        el.classList.toggle('past', isPast);
        el.classList.toggle('future', isFuture);

        const dist = primaryIdx >= 0 ? Math.abs(idx - primaryIdx) : idx + 1;
        el.classList.toggle('near-active', !isLineActive && dist === 1);
        el.classList.toggle('mid-active', !isLineActive && dist === 2);
        el.classList.toggle('far-active', !isLineActive && dist > 1);
        el.classList.toggle('very-far-active', !isLineActive && dist > 2);
        el.style.setProperty('--line-dist', `${dist}`);

        // Reset word states on non-active lines so past/future lines never hold stale partial fills
        if (!isLineActive) {
          const wEls = el.querySelectorAll('.verci-word');
          wEls.forEach((wEl) => {
            wEl.classList.toggle('lit', isPast);
            wEl.classList.remove('current');
            wEl.style.setProperty('--word-progress', isPast ? '100%' : '0%');
          });
        }
      });

      this._scrollActiveLineIntoView('smooth');
    }

    // 2. Word-by-word / syllable-by-syllable animation inside active line(s)
    for (const actIdx of activeIndices) {
      const activeLineData = this.processedLines[actIdx];
      const activeLineEl = lineEls[actIdx];
      if (!activeLineEl || !activeLineData) continue;

      const wordEls = activeLineEl.querySelectorAll('.verci-word');
      if (activeLineData.words && activeLineData.words.length > 0) {
        activeLineData.words.forEach((w, wIdx) => {
          const wordEl = wordEls[wIdx];
          if (!wordEl) return;

          const isPast = estimatedMs >= w.endMs;
          const isCurrent = estimatedMs >= w.timeMs && estimatedMs < w.endMs;
          const pct = calcWordProgress(estimatedMs, w);

          wordEl.classList.toggle('lit', isPast || isCurrent);
          wordEl.classList.toggle('current', isCurrent);
          wordEl.style.setProperty('--word-progress', `${pct.toFixed(1)}%`);
        });
      } else {
        // Line-level sync fallback: light up all words of the active line cleanly on time
        wordEls.forEach((wordEl) => {
          wordEl.classList.add('lit', 'current');
          wordEl.style.setProperty('--word-progress', '100%');
        });
      }
    }

    // Update lockscreen scrubber if open
    const lockScrub = this.container?.querySelector('#verci-lock-scrubber');
    const lockCur = this.container?.querySelector('#verci-lock-time-cur');
    if (lockScrub && lockCur && state.playback.durationMs) {
      const pct = (estimatedMs / state.playback.durationMs) * 100;
      lockScrub.value = pct;
      lockScrub.style.setProperty('--lock-seek-percent', `${pct}%`);
      lockCur.textContent = formatDuration(estimatedMs);
    }

    if (this.pipActive) {
      this._syncPipContent(lineChanged);
    }
  }

  updatePlayState() {
    const isPlaying = state.playback.isPlaying;
    const lockPlayBtn = this.container?.querySelector('#verci-lock-btn-play');
    if (lockPlayBtn) {
      lockPlayBtn.innerHTML = isPlaying
        ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
        : '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    }
  }

  _scrollActiveLineIntoView(behavior = 'smooth') {
    const viewport = this.container?.querySelector('#verci-viewport');
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!viewport || !stack) return;

    let targetEl = null;
    if (this.activeLineIdx === -1) {
      const introEl = stack.querySelector('#verci-intro-indicator');
      if (introEl && introEl.style.display !== 'none') {
        targetEl = introEl;
      }
    } else if (this.activeLineIdx >= 0) {
      targetEl = stack.querySelector(`.verci-line[data-line-idx="${this.activeLineIdx}"]`);
    }

    if (targetEl) {
      // Calculate target offset relative to viewport without triggering ancestor scroll
      const targetOffsetTop = targetEl.offsetTop;
      const targetHeight = targetEl.clientHeight;
      const viewportHeight = viewport.clientHeight;
      const targetScroll = Math.max(0, targetOffsetTop - (viewportHeight / 2) + (targetHeight / 2));
      viewport.scrollTo({ top: targetScroll, behavior });
    }

    // Enforce container scrollTop is always 0 (protects titlebar from getting pushed off-screen)
    if (this.container.scrollTop !== 0) {
      this.container.scrollTop = 0;
    }
  }

  _updateHeaderTrack(track) {
    const titleEl = this.container?.querySelector('#verci-track-name');
    const artistEl = this.container?.querySelector('#verci-track-artist');
    const coverEl = this.container?.querySelector('#verci-track-cover');

    const lockTitle = this.container?.querySelector('#verci-lock-track-title');
    const lockArtist = this.container?.querySelector('#verci-lock-track-artist');
    const lockCover = this.container?.querySelector('#verci-lock-track-cover');
    const lockTotal = this.container?.querySelector('#verci-lock-time-total');

    if (track) {
      const artUrl = pickImage(track.album?.images, 128);
      const artistStr = track.artists?.map((a) => a.name).join(', ') || '';
      if (titleEl) titleEl.textContent = track.name;
      if (artistEl) artistEl.textContent = artistStr;
      if (coverEl) coverEl.src = artUrl;

      if (lockTitle) lockTitle.textContent = track.name;
      if (lockArtist) lockArtist.textContent = artistStr;
      if (lockCover) lockCover.src = artUrl;
      if (lockTotal) lockTotal.textContent = formatDuration(track.duration_ms || state.playback.durationMs);
    } else {
      if (titleEl) titleEl.textContent = 'Nothing playing';
      if (artistEl) artistEl.textContent = '';
      if (coverEl) coverEl.src = pickImage([]);
      if (lockTitle) lockTitle.textContent = 'Nothing playing';
      if (lockArtist) lockArtist.textContent = '';
    }
  }

  _renderStructure() {
    this.container.innerHTML = `
      <!-- Ambient Visualizer / Palette Aura Glow -->
      <div class="verci-ambient-aura"></div>

      <!-- Dynamic Blurred Album Backdrop for Album BG mode -->
      <div class="verci-backdrop-album" id="verci-backdrop-album"></div>

      <!-- Floating Unhide Button for Zen Mode -->
      <button class="verci-zen-unhide-btn hidden" id="verci-btn-zen-unhide" title="Show UI (H / Click)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        <span>Show UI</span>
      </button>

      <!-- Lock Screen Standby Mode Top HUD (Clean without 'Lyrics++ Lock Screen' label) -->
      <div class="verci-lockscreen-hud" id="verci-lockscreen-hud">
        <div class="verci-lock-clock" id="verci-lock-clock">00:00</div>
        <div class="verci-lock-date" id="verci-lock-date">Today</div>
      </div>

      <!-- Window Titlebar / Navigation Handle -->
      <div class="verci-titlebar" id="verci-titlebar">
        <div class="verci-titlebar-left">
          <div class="verci-brand">
            <svg viewBox="0 0 100 100" class="verci-mark-svg" aria-hidden="true">
              <defs>
                <linearGradient id="verci-mark-grad" x1="10" y1="10" x2="70" y2="90" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stop-color="#fb6e90"></stop>
                  <stop offset="0.55" stop-color="#dc4a74"></stop>
                  <stop offset="1" stop-color="#b33e60"></stop>
                </linearGradient>
              </defs>
              <rect x="11" y="16" width="68" height="12" rx="6" fill="url(#verci-mark-grad)"></rect>
              <rect x="11" y="36" width="52" height="12" rx="6" fill="url(#verci-mark-grad)"></rect>
              <rect x="11" y="56" width="78" height="12" rx="6" fill="url(#verci-mark-grad)"></rect>
              <rect x="11" y="76" width="34" height="12" rx="6" fill="url(#verci-mark-grad)"></rect>
            </svg>
            <span class="verci-brand-text">Lyrics++</span>
          </div>

          <div class="verci-header-controls">
            <!-- Liner Multi-Provider Island Switcher (Compact pill that expands smoothly on hover + dropdown menu) -->
            <div class="verci-provider-island hidden" id="verci-provider-island" title="Click to choose from all word-sync & syllable-sync lyrics providers">
              <button type="button" class="verci-prov-nav" data-dir="-1" title="Previous provider">‹</button>
              <button type="button" class="verci-prov-pill" title="Click to open lyrics provider list">
                <span class="verci-prov-dot"></span>
                <span class="verci-prov-name">Provider</span>
                <span class="verci-prov-sync-badge">Sync</span>
                <span class="verci-prov-count">1/1</span>
              </button>
              <button type="button" class="verci-prov-nav" data-dir="1" title="Next provider">›</button>
              <div class="verci-prov-dropdown hidden" id="verci-prov-dropdown"></div>
            </div>

            <select id="verci-style-select" class="verci-select" title="Display Style">
              <option value="fisheye-v2">Fisheye V2</option>
              <option value="apple-glow">Apple Glow</option>
              <option value="kinetic-bounce">Kinetic Bounce</option>
              <option value="neon-capsule">Neon Capsule</option>
              <option value="hologram-3d">Hologram 3D</option>
              <option value="spotlight-stage">Spotlight Stage</option>
              <option value="brat">Brat</option>
              <option value="vinyl-spin">Vinyl Spin</option>
              <option value="typewriter">Typewriter</option>
              <option value="karaoke-bar">Karaoke Bar</option>
              <option value="aurora-wave">Aurora Wave</option>
              <option value="editorial">Editorial</option>
              <option value="pulse-prism">Pulse Prism ★</option>
              <option value="visual">Visual</option>
            </select>

            <select id="verci-palette-select" class="verci-select" title="Color Palette">
              <option value="auto">Auto Sync</option>
              <option value="verci">Pink</option>
              <option value="cyan">Cyan</option>
              <option value="amber">Amber</option>
              <option value="violet">Violet</option>
              <option value="monochrome">Monochrome</option>
              <option value="emerald">Emerald</option>
              <option value="ruby">Ruby</option>
              <option value="oled">OLED Black</option>
            </select>

            <select id="verci-bg-select" class="verci-select" title="Background Style">
              <option value="default">Aura BG</option>
              <option value="album">Album Cover BG</option>
              <option value="black">Plain Black BG</option>
            </select>

            <!-- Liner Timing Offset Control -->
            <div class="verci-offset-wrap" title="Liner timing offset (Click badge to reset)">
              <button class="verci-offset-btn" id="verci-offset-minus" title="Earlier (-0.1s)">−</button>
              <span class="verci-offset-badge" id="verci-offset-val">${this._formatOffsetBadge(this.offsetMs)}</span>
              <button class="verci-offset-btn" id="verci-offset-plus" title="Later (+0.1s)">+</button>
            </div>
          </div>
        </div>

        <!-- Window Action Buttons (Always visible, never clipped) -->
        <div class="verci-actions-group">
          <button class="verci-tool-btn" id="verci-btn-pip" title="Picture-in-Picture (390×390)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="11" width="9" height="7" rx="1" fill="currentColor" stroke="none"/></svg>
          </button>
          <button class="verci-tool-btn" id="verci-btn-customizer" title="Customize Lyrics++ (Lyrics size, blur, emojis, widgets)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>
          </button>
          <button class="verci-tool-btn verci-btn-zen-toggle" id="verci-btn-zen" title="Hide all UI / Pure Lyrics (H)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          </button>
          <button class="verci-tool-btn" id="verci-btn-lockscreen" title="Full Screen Mode (F)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path></svg>
          </button>
          <button class="verci-tool-btn" id="verci-btn-minimize" title="Minimize">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          </button>
          <button class="verci-tool-btn verci-btn-close" id="verci-btn-close" title="Close (Ctrl+M)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>

      <!-- Lyrics++ Customizer Popover Menu -->
      <div class="verci-customizer-popover hidden" id="verci-customizer-popover">
        <div class="verci-customizer-header">
          <div class="verci-customizer-title-wrap">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="7" r="3"/><circle cx="18" cy="17" r="3"/><line x1="6" y1="10" x2="6" y2="21"/><line x1="6" y1="3" x2="6" y2="4"/><line x1="18" y1="3" x2="18" y2="14"/><line x1="18" y1="20" x2="18" y2="21"/><line x1="9" y1="7" x2="21" y2="7"/><line x1="3" y1="17" x2="15" y2="17"/></svg>
            <span class="verci-customizer-title">Lyrics++ Customizer</span>
          </div>
          <button class="verci-customizer-close" id="verci-customizer-close" title="Close menu">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>

        <div class="verci-customizer-body">
          <!-- Lyrics Font Size Slider -->
          <div class="verci-custom-group">
            <div class="verci-custom-label-row">
              <span>Lyrics Font Size</span>
              <span class="verci-custom-val" id="verci-val-font-size">${state.settings.verciFontSize ?? 100}%</span>
            </div>
            <input type="range" class="verci-custom-slider" id="verci-slider-font-size" min="70" max="180" step="5" value="${state.settings.verciFontSize ?? 100}" />
          </div>

          <!-- Glass Blur Slider -->
          <div class="verci-custom-group">
            <div class="verci-custom-label-row">
              <span>Background Blur</span>
              <span class="verci-custom-val" id="verci-val-blur">${state.settings.verciBlurAmount ?? 28}px</span>
            </div>
            <input type="range" class="verci-custom-slider" id="verci-slider-blur" min="0" max="60" step="2" value="${state.settings.verciBlurAmount ?? 28}" />
          </div>

          <div class="verci-custom-divider"></div>

          <!-- Toggles -->
          <div class="verci-custom-toggles">
            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Show Lyric Emojis</span>
                <span class="verci-toggle-desc">Word-matched animated mood icons</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-emojis" ${state.settings.verciShowEmojis !== false ? 'checked' : ''} />
            </label>

            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Full Screen Clock</span>
                <span class="verci-toggle-desc">Lockscreen time & date HUD</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-clock" ${state.settings.showLockscreenClock !== false ? 'checked' : ''} />
            </label>

            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Track Header Banner</span>
                <span class="verci-toggle-desc">Song cover art and artist banner</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-banner" ${state.settings.verciShowTrackBanner !== false ? 'checked' : ''} />
            </label>

            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Provider Switcher</span>
                <span class="verci-toggle-desc">Multi-provider badge pill in header</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-island" ${state.settings.verciShowProviderIsland !== false ? 'checked' : ''} />
            </label>

            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Timing Offset Buttons</span>
                <span class="verci-toggle-desc">Quick +/- 0.1s sync control</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-offset" ${state.settings.verciShowOffset !== false ? 'checked' : ''} />
            </label>

            <label class="verci-toggle-row">
              <div class="verci-toggle-info">
                <span class="verci-toggle-title">Picture-in-Picture Button</span>
                <span class="verci-toggle-desc">Show 390×390 PiP toggle in header</span>
              </div>
              <input type="checkbox" class="verci-switch" id="verci-toggle-pip" ${state.settings.verciShowPipButton !== false ? 'checked' : ''} />
            </label>
          </div>

          <div class="verci-custom-divider"></div>

          <!-- Brat Mode Custom Colors -->
          <div class="verci-custom-group verci-brat-colors-group">
            <div class="verci-custom-label-row">
              <span>Brat Style Colors</span>
              <span class="verci-custom-val">Custom</span>
            </div>
            <div class="verci-brat-color-pickers">
              <label class="verci-color-chip-label">
                <span>Background</span>
                <input type="color" id="verci-brat-bg-color" value="${state.settings.verciBratBg || '#ffffff'}" />
              </label>
              <label class="verci-color-chip-label">
                <span>Text</span>
                <input type="color" id="verci-brat-text-color" value="${state.settings.verciBratText || '#000000'}" />
              </label>
            </div>
            <div class="verci-brat-presets">
              <button type="button" class="verci-brat-preset-btn" data-bg="#ffffff" data-text="#000000" style="background:#ffffff;color:#000000;" title="White (Brat Deluxe)">white</button>
              <button type="button" class="verci-brat-preset-btn" data-bg="#8ace00" data-text="#000000" style="background:#8ace00;color:#000000;" title="Classic Brat Green">brat</button>
              <button type="button" class="verci-brat-preset-btn" data-bg="#000000" data-text="#ffffff" style="background:#000000;color:#ffffff;" title="Inverted Black">black</button>
              <button type="button" class="verci-brat-preset-btn" data-bg="#0a0a0c" data-text="#8ace00" style="background:#0a0a0c;color:#8ace00;" title="Club Neon">club</button>
              <button type="button" class="verci-brat-preset-btn" data-bg="#f43f5e" data-text="#000000" style="background:#f43f5e;color:#000000;" title="Crimson">red</button>
            </div>
          </div>

          <div class="verci-custom-divider"></div>

          <div class="verci-customizer-footer">
            <button type="button" class="verci-btn-reset-custom" id="verci-btn-reset-custom">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
              Reset to Default
            </button>
          </div>
        </div>
      </div>

      <!-- Compact Active Track Banner -->
      <div class="verci-track-banner">
        <img id="verci-track-cover" class="verci-track-cover" src="" alt="" />
        <div class="verci-track-meta">
          <div id="verci-track-name" class="verci-track-name">Nothing playing</div>
          <div id="verci-track-artist" class="verci-track-artist"></div>
        </div>
      </div>

      <!-- Lyrics Canvas Viewport -->
      <div class="verci-viewport" id="verci-viewport">
        <div class="verci-lyrics-stack style-${this.style}" id="verci-lyrics-stack">
          <div class="verci-empty-message">Play a song to see word-by-word lyrics.</div>
        </div>
      </div>

      <!-- Lock Screen Bottom Media Bar -->
      <div class="verci-lockscreen-media">
        <div class="verci-lock-media-inner">
          <img id="verci-lock-track-cover" class="verci-lock-cover" src="" alt="" />
          <div class="verci-lock-info">
            <div id="verci-lock-track-title" class="verci-lock-title">Nothing playing</div>
            <div id="verci-lock-track-artist" class="verci-lock-artist"></div>
          </div>
          <div class="verci-lock-controls">
            <button class="verci-media-btn" id="verci-lock-btn-prev" title="Previous">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="19 20 9 12 19 4 19 20"></polygon><line x1="5" y1="19" x2="5" y2="5" stroke="currentColor" stroke-width="2"></line></svg>
            </button>
            <button class="verci-media-btn verci-media-play" id="verci-lock-btn-play" title="Play / Pause">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            </button>
            <button class="verci-media-btn" id="verci-lock-btn-next" title="Next">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2"></line></svg>
            </button>
          </div>
          <div class="verci-lock-progress-wrap">
            <span class="verci-lock-time" id="verci-lock-time-cur">0:00</span>
            <input type="range" class="verci-lock-scrubber" id="verci-lock-scrubber" min="0" max="100" value="0" step="0.1" />
            <span class="verci-lock-time" id="verci-lock-time-total">0:00</span>
          </div>
          <div class="verci-lock-actions">
            <button class="verci-media-btn verci-btn-zen-toggle" id="verci-lock-btn-zen" title="Hide all UI / Pure Lyrics (H)">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>
            <button class="verci-btn-exit-lock" id="verci-btn-exit-lock" title="Exit full screen (Esc)">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  _bindControls() {
    const $ = (id) => this.container.querySelector(`#${id}`);

    $('verci-style-select')?.addEventListener('change', (e) => this.applyStyle(e.target.value));
    $('verci-palette-select')?.addEventListener('change', (e) => this.applyPalette(e.target.value));
    $('verci-bg-select')?.addEventListener('change', (e) => this.applyBg(e.target.value));
    $('verci-offset-minus')?.addEventListener('click', () => this.adjustOffset(-100));
    $('verci-offset-plus')?.addEventListener('click', () => this.adjustOffset(100));
    $('verci-offset-val')?.addEventListener('click', () => this.setOffset(0));

    this.container.querySelectorAll('.verci-prov-nav[data-dir="-1"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cycleProvider(-1);
      });
    });
    this.container.querySelectorAll('.verci-prov-nav[data-dir="1"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cycleProvider(1);
      });
    });
    this.container.querySelectorAll('.verci-prov-pill').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dropdown = btn.closest('.verci-provider-island')?.querySelector('.verci-prov-dropdown');
        if (dropdown && (this.lyricsData?.availableProviders?.length || 0) > 1) {
          dropdown.classList.toggle('hidden');
        } else {
          this.cycleProvider(1);
        }
      });
    });

    document.addEventListener('click', (e) => {
      this.container?.querySelectorAll('.verci-prov-dropdown').forEach((dd) => {
        if (!dd.closest('.verci-provider-island')?.contains(e.target)) {
          dd.classList.add('hidden');
        }
      });
    });

    $('verci-btn-customizer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleCustomizer();
    });
    $('verci-customizer-close')?.addEventListener('click', () => this.toggleCustomizer(false));

    const fontSlider = $('verci-slider-font-size');
    if (fontSlider) {
      fontSlider.addEventListener('input', (e) => {
        const val = parseInt(e.target.value, 10) || 100;
        state.settings.verciFontSize = val;
        const fontVal = $('verci-val-font-size');
        if (fontVal) fontVal.textContent = `${val}%`;
        this.container.style.setProperty('--verci-font-scale', `${val / 100}`);
        saveSettings();
        if (this.pipActive) this._syncPipStyles();
      });
    }

    const blurSlider = $('verci-slider-blur');
    if (blurSlider) {
      blurSlider.addEventListener('input', (e) => {
        const val = parseInt(e.target.value, 10);
        state.settings.verciBlurAmount = val;
        const blurVal = $('verci-val-blur');
        if (blurVal) blurVal.textContent = `${val}px`;
        this.container.style.setProperty('--verci-blur', `${val}px`);
        saveSettings();
      });
    }

    $('verci-toggle-emojis')?.addEventListener('change', (e) => {
      state.settings.verciShowEmojis = e.target.checked;
      this.container.classList.toggle('hide-emojis', !e.target.checked);
      saveSettings();
      if (this.pipActive) this._syncPipStyles();
    });

    $('verci-toggle-clock')?.addEventListener('change', (e) => {
      state.settings.showLockscreenClock = e.target.checked;
      this.container.classList.toggle('hide-clock', !e.target.checked);
      saveSettings();
    });

    $('verci-toggle-banner')?.addEventListener('change', (e) => {
      state.settings.verciShowTrackBanner = e.target.checked;
      this.container.classList.toggle('hide-banner', !e.target.checked);
      saveSettings();
    });

    $('verci-toggle-island')?.addEventListener('change', (e) => {
      state.settings.verciShowProviderIsland = e.target.checked;
      this.container.classList.toggle('hide-island', !e.target.checked);
      saveSettings();
    });

    $('verci-toggle-offset')?.addEventListener('change', (e) => {
      state.settings.verciShowOffset = e.target.checked;
      this.container.classList.toggle('hide-offset', !e.target.checked);
      saveSettings();
    });

    $('verci-toggle-pip')?.addEventListener('change', (e) => {
      state.settings.verciShowPipButton = e.target.checked;
      this.container.classList.toggle('hide-pip-btn', !e.target.checked);
      saveSettings();
    });

    $('verci-btn-pip')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePip();
    });

    $('verci-brat-bg-color')?.addEventListener('input', (e) => {
      state.settings.verciBratBg = e.target.value;
      saveSettings();
      this._syncBratTheme();
    });

    $('verci-brat-text-color')?.addEventListener('input', (e) => {
      state.settings.verciBratText = e.target.value;
      saveSettings();
      this._syncBratTheme();
    });

    this.container.querySelectorAll('.verci-brat-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.verciBratBg = btn.dataset.bg;
        state.settings.verciBratText = btn.dataset.text;
        saveSettings();
        this._syncBratTheme();
      });
    });

    $('verci-btn-reset-custom')?.addEventListener('click', () => this.resetCustomizer());

    // Close customizer when clicking outside
    document.addEventListener('click', (e) => {
      if (!this.customizerOpen) return;
      if (e.target.closest('#verci-customizer-popover') || e.target.closest('#verci-btn-customizer')) return;
      this.toggleCustomizer(false);
    });

    $('verci-btn-zen')?.addEventListener('click', () => this.toggleZenMode());
    $('verci-lock-btn-zen')?.addEventListener('click', () => this.toggleZenMode());
    $('verci-btn-zen-unhide')?.addEventListener('click', () => this.toggleZenMode(false));

    $('verci-btn-lockscreen')?.addEventListener('click', () => this.toggleLockscreen());
    $('verci-btn-minimize')?.addEventListener('click', () => this.toggleMinimize());
    $('verci-btn-close')?.addEventListener('click', () => this.close());
    $('verci-btn-exit-lock')?.addEventListener('click', () => this.toggleLockscreen(false));

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.customizerOpen) {
        e.preventDefault();
        this.toggleCustomizer(false);
        return;
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (!state.ui.verciOpen) return;
      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        this.toggleZenMode();
      }
    });

    $('verci-lock-btn-play')?.addEventListener('click', () => audio.toggle());
    $('verci-lock-btn-prev')?.addEventListener('click', () => audio.previous());
    $('verci-lock-btn-next')?.addEventListener('click', () => audio.next());

    const scrub = $('verci-lock-scrubber');
    if (scrub) {
      scrub.addEventListener('input', (e) => {
        if (!state.playback.durationMs) return;
        const pct = parseFloat(e.target.value);
        scrub.style.setProperty('--lock-seek-percent', `${pct}%`);
        const targetMs = (pct / 100) * state.playback.durationMs;
        linerClock.seek(targetMs);
        const lockCur = this.container?.querySelector('#verci-lock-time-cur');
        if (lockCur) lockCur.textContent = formatDuration(targetMs);
      });
      scrub.addEventListener('change', () => {
        if (!state.playback.durationMs) return;
        const ms = (parseFloat(scrub.value) / 100) * state.playback.durationMs;
        linerClock.seek(ms);
        audio.seek(ms);
      });
    }

    // Viewport click-to-seek (word-level click seeks to exact word.timeMs, line click seeks to line.timeMs)
    const viewport = $('verci-viewport');
    viewport?.addEventListener('click', (e) => {
      const wordEl = e.target.closest('.verci-word[data-start]');
      if (wordEl && wordEl.dataset.start !== undefined && wordEl.dataset.start !== '') {
        const wt = +wordEl.dataset.start;
        if (!Number.isNaN(wt)) {
          linerClock.seek(wt);
          audio.seek(wt);
          return;
        }
      }
      const lineEl = e.target.closest('.verci-line');
      if (lineEl && lineEl.dataset.time !== undefined) {
        const t = +lineEl.dataset.time;
        if (!Number.isNaN(t)) {
          linerClock.seek(t);
          audio.seek(t);
        }
      }
    });
  }

  _renderLyrics() {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!stack) return;

    if (!this.processedLines.length) {
      stack.innerHTML = '<div class="verci-empty-message">No lyrics available.</div>';
      return;
    }

    // Liner intro indicator when first lyric starts after a musical intro
    let introHtml = '';
    if (this.processedLines[0].timeMs > 4000 && this.processedLines[0].text) {
      introHtml = `
        <div class="verci-intro-indicator" id="verci-intro-indicator" title="Intro...">
          <span class="verci-intro-dot"></span>
          <span class="verci-intro-dot"></span>
          <span class="verci-intro-dot"></span>
        </div>`;
    }

    const html = this.processedLines
      .map((line, lIdx) => {
        const lineTime = line.timeMs ?? line.time ?? 0;

        if (line.words && line.words.length > 0) {
          const mainWords = line.words.filter((w) => !w.isBackground);
          const bgWords = line.words.filter((w) => w.isBackground);
          const wordCount = (line.text || '').trim().split(/\s+/).filter(Boolean).length || mainWords.length;
          const singleCls = wordCount <= 1 ? ' single-word' : '';

          const renderWordSpan = (w, i, arr) => {
            const wIdx = line.words.indexOf(w);
            const rawText = w.text ?? w.word ?? '';
            const hasTrailingSpace = /\s+$/.test(rawText);
            const wordText = rawText.replace(/\s+$/, '');
            const nextRaw = arr[i + 1] ? (arr[i + 1].text ?? arr[i + 1].word ?? '').trim() : '';
            const nextIsPunct = /^[.,!?;:'")\]…]+$/.test(nextRaw);
            const cleanKey = wordText.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
            const icon = w.icon || VERCI_ICONS[cleanKey] || null;
            const iconHtml = icon ? `<span class="verci-icon">${icon}</span>` : '';
            const wStart = w.timeMs ?? w.startTime ?? lineTime;
            const wEnd = w.endMs ?? w.endTime ?? wStart + 300;
            const bgClass = w.isBackground ? ' verci-word-bg' : '';
            return `<span class="verci-word${bgClass}" data-w-idx="${wIdx}" data-start="${wStart}" data-end="${wEnd}">${esc(wordText)}${iconHtml}</span>${hasTrailingSpace && !nextIsPunct ? ' ' : ''}`;
          };

          const mainHtml = mainWords.map(renderWordSpan).join('');
          const bgHtml = bgWords.length
            ? `<div class="verci-bg-vocal-line">${bgWords.map(renderWordSpan).join('')}</div>`
            : '';

          return `<div class="verci-line${singleCls}" data-line-idx="${lIdx}" data-time="${lineTime}">${mainHtml}${bgHtml}</div>`;
        }

        // Line-level sync fallback (no fake delayed word timing — renders words for visual styling)
        const rawTokens = (line.text || '').trim().split(/\s+/).filter(Boolean);
        if (!rawTokens.length) {
          return `<div class="verci-line empty single-word" data-line-idx="${lIdx}" data-time="${lineTime}">• • •</div>`;
        }
        const singleCls = rawTokens.length <= 1 ? ' single-word' : '';
        const wordsHtml = rawTokens
          .map((token, wIdx) => {
            const cleanKey = token.toLowerCase().replace(/[^a-z0-9]/g, '');
            const icon = VERCI_ICONS[cleanKey] || null;
            const iconHtml = icon ? `<span class="verci-icon">${icon}</span>` : '';
            const trailing = wIdx < rawTokens.length - 1 ? ' ' : '';
            return `<span class="verci-word" data-w-idx="${wIdx}">${esc(token)}${iconHtml}</span>${trailing}`;
          })
          .join('');

        return `<div class="verci-line${singleCls}" data-line-idx="${lIdx}" data-time="${lineTime}">${wordsHtml}</div>`;
      })
      .join('');

    stack.innerHTML = introHtml + html;
    if (this.pipActive) this._syncPipContent(true);
  }

  _renderLoading() {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.innerHTML = `
        <div class="verci-loading-wrap">
          <div class="verci-spinner"></div>
          <span class="verci-loading-text">Fetching word-synced lyrics...</span>
        </div>`;
    }
  }

  _renderEmpty(msg) {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.innerHTML = `<div class="verci-empty-message">${esc(msg)}</div>`;
    }
    if (this.pipActive) this._syncPipContent(true);
  }

  // ---------- Picture-in-Picture (390x390 Square Card) ----------
  togglePip(force = null) {
    const want = force !== null ? force : !this.pipActive;
    if (want) return this.openPip();
    return this.closePip();
  }

  _updatePipButton() {
    const btn = this.container?.querySelector('#verci-btn-pip');
    if (!btn) return;
    btn.classList.toggle('active', this.pipActive);
    btn.title = this.pipActive ? 'Close Picture-in-Picture (390×390)' : 'Picture-in-Picture (390×390)';
  }

  async openPip() {
    if (this.pipActive) return;

    if ('documentPictureInPicture' in window) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 390,
          height: 390,
        });
        this.pipWindow = pipWin;
        this.pipUseVideo = false;
        this.pipActive = true;
        this.pipLastRenderKey = '';

        const verciCssUrl = new URL('css/verci.css', window.location.href).href;
        pipWin.document.head.innerHTML = `
          <meta charset="UTF-8" />
          <title>Lyrics++ PiP</title>
          <link rel="stylesheet" href="${verciCssUrl}" />
          <style>
            html, body {
              margin: 0;
              padding: 0;
              width: 100%;
              height: 100%;
              overflow: hidden;
              background: #0c0c10;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              user-select: none;
            }
            #verci-pip-card {
              width: 100vw;
              height: 100vh;
              box-sizing: border-box;
              display: flex;
              flex-direction: column;
              position: relative;
              overflow: hidden;
              background: rgba(14, 14, 18, 0.98);
            }
            #verci-pip-card.verci-style-brat {
              background: var(--verci-brat-bg, #ffffff) !important;
            }
            #verci-pip-card.verci-bg-black:not(.verci-style-brat) {
              background: #000000 !important;
            }
            #verci-pip-card .verci-backdrop-album {
              position: absolute;
              inset: -20px;
              background-size: cover;
              background-position: center;
              filter: blur(42px) brightness(0.32) saturate(1.4);
              opacity: 0;
              z-index: 0;
            }
            #verci-pip-card.verci-bg-album:not(.verci-style-brat) .verci-backdrop-album {
              opacity: 1;
            }
            #verci-pip-card .verci-ambient-aura {
              position: absolute;
              inset: 0;
              background: var(--verci-aura);
              z-index: 0;
              pointer-events: none;
            }
            #verci-pip-card.verci-style-brat .verci-ambient-aura,
            #verci-pip-card.verci-style-brat .verci-backdrop-album {
              display: none !important;
            }
            .pip-header {
              position: relative;
              z-index: 2;
              display: flex;
              align-items: center;
              gap: 10px;
              padding: 10px 14px;
              border-bottom: 1px solid rgba(255, 255, 255, 0.08);
              flex-shrink: 0;
            }
            #verci-pip-card.verci-brat-light-bg .pip-header {
              border-bottom-color: rgba(0, 0, 0, 0.08);
            }
            .pip-cover {
              width: 28px;
              height: 28px;
              border-radius: 6px;
              object-fit: cover;
              flex-shrink: 0;
            }
            .pip-meta {
              flex: 1;
              min-width: 0;
            }
            .pip-title {
              font-size: 12px;
              font-weight: 700;
              color: #ffffff;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            .pip-artist {
              font-size: 10.5px;
              color: rgba(255, 255, 255, 0.58);
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            #verci-pip-card.verci-brat-light-bg .pip-title {
              color: #111111;
            }
            #verci-pip-card.verci-brat-light-bg .pip-artist {
              color: rgba(0, 0, 0, 0.58);
            }
            .pip-viewport {
              position: relative;
              z-index: 2;
              flex: 1;
              overflow-y: auto;
              overflow-x: hidden;
              padding: 16px 14px;
              display: flex;
              flex-direction: column;
              scrollbar-width: none;
            }
            .pip-viewport::-webkit-scrollbar {
              display: none;
            }
            .pip-viewport .verci-lyrics-stack {
              padding-bottom: 24px;
              gap: 14px;
            }
            .pip-viewport .verci-lyrics-stack.style-brat {
              width: 310px;
              max-width: 92%;
              padding: 12px 4px;
              margin: 0 auto;
            }
            .pip-viewport .style-brat .verci-line {
              font-size: calc(30px * var(--verci-font-scale, 1));
            }
            .pip-viewport .style-fisheye-v2 .verci-line.active {
              font-size: clamp(22px, 6.2vw, 30px) !important;
            }
            .pip-viewport .style-fisheye-v2 .verci-line.past.near-active,
            .pip-viewport .style-fisheye-v2 .verci-line.future.near-active {
              font-size: clamp(14px, 4.2vw, 19px) !important;
            }
          </style>
        `;

        pipWin.document.body.innerHTML = `
          <div id="verci-pip-card">
            <div class="verci-ambient-aura"></div>
            <div class="verci-backdrop-album" id="pip-backdrop-album"></div>
            <div class="pip-header">
              <img class="pip-cover" id="pip-cover" src="" alt="" />
              <div class="pip-meta">
                <div class="pip-title" id="pip-title">Nothing playing</div>
                <div class="pip-artist" id="pip-artist"></div>
              </div>
            </div>
            <div class="pip-viewport" id="pip-viewport">
              <div class="verci-lyrics-stack style-${this.style}" id="pip-lyrics-stack"></div>
            </div>
          </div>
        `;

        pipWin.addEventListener('pagehide', () => this._onPipClosed());
        this._updatePipButton();
        this._syncPipStyles();
        this._syncPipContent(true);
        return;
      } catch (err) {
        console.warn('Document PiP unavailable, falling back to Video Canvas PiP:', err);
      }
    }

    // Fallback: 390x390 (780x780 HiDPI) Canvas -> <video>.requestPictureInPicture()
    try {
      if (!document.pictureInPictureEnabled) {
        toast('Picture-in-Picture is not supported in this browser.', 'error');
        return;
      }
      if (!this.pipCanvas) {
        this.pipCanvas = document.createElement('canvas');
        this.pipCanvas.width = 780;
        this.pipCanvas.height = 780;
      }
      if (!this.pipVideo) {
        this.pipVideo = document.createElement('video');
        this.pipVideo.muted = true;
        this.pipVideo.playsInline = true;
        this.pipVideo.autoplay = true;
        this.pipVideo.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;right:0;';
        document.body.appendChild(this.pipVideo);
        this.pipVideo.addEventListener('leavepictureinpicture', () => this._onPipClosed());
      }
      this.pipActive = true;
      this.pipUseVideo = true;
      this._renderPipCanvas();
      if (!this.pipVideo.srcObject) {
        this.pipVideo.srcObject = this.pipCanvas.captureStream(30);
      }
      await this.pipVideo.play();
      await this.pipVideo.requestPictureInPicture();
      this._updatePipButton();
    } catch (e) {
      this._onPipClosed();
      toast(`Could not open PiP: ${e.message}`, 'error');
    }
  }

  closePip() {
    if (this.pipWindow && !this.pipWindow.closed) {
      try {
        this.pipWindow.close();
      } catch {}
    }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    }
    this._onPipClosed();
  }

  _onPipClosed() {
    this.pipActive = false;
    this.pipWindow = null;
    this.pipUseVideo = false;
    this.pipLastRenderKey = '';
    this._updatePipButton();
  }

  _syncPipStyles() {
    if (!this.pipWindow || this.pipWindow.closed) return;
    const card = this.pipWindow.document.getElementById('verci-pip-card');
    if (!card || !this.container) return;

    const cs = getComputedStyle(this.container);
    for (const v of ['--verci-highlight', '--verci-glow', '--verci-dim', '--verci-aura', '--verci-font-scale', '--verci-brat-bg', '--verci-brat-text']) {
      card.style.setProperty(v, cs.getPropertyValue(v));
    }

    const bg = state.settings.verciBratBg || '#ffffff';
    const isBrat = this.style === 'brat';
    card.className = `verci-bg-${this.bgMode}${isBrat ? ' verci-style-brat' : ''}${isBrat && this._isLightHex(bg) ? ' verci-brat-light-bg' : ''}`;
    card.classList.toggle('hide-emojis', state.settings.verciShowEmojis === false);

    const pipStack = this.pipWindow.document.getElementById('pip-lyrics-stack');
    if (pipStack) pipStack.className = `verci-lyrics-stack style-${this.style}`;

    const track = state.playback.currentTrack;
    const titleEl = this.pipWindow.document.getElementById('pip-title');
    const artistEl = this.pipWindow.document.getElementById('pip-artist');
    const coverEl = this.pipWindow.document.getElementById('pip-cover');
    const backdropEl = this.pipWindow.document.getElementById('pip-backdrop-album');
    if (track) {
      const art = pickImage(track.album?.images, 128);
      if (titleEl) titleEl.textContent = track.name || 'Playing';
      if (artistEl) artistEl.textContent = track.artists?.map((a) => a.name).join(', ') || '';
      if (coverEl) coverEl.src = art;
      if (backdropEl) backdropEl.style.backgroundImage = `url("${art}")`;
    } else {
      if (titleEl) titleEl.textContent = 'Nothing playing';
      if (artistEl) artistEl.textContent = '';
      if (coverEl) coverEl.src = pickImage([]);
      if (backdropEl) backdropEl.style.backgroundImage = 'none';
    }
  }

  _syncPipContent(forceRebuild = false) {
    if (!this.pipActive) return;
    if (this.pipUseVideo) {
      this._renderPipCanvas();
      return;
    }
    if (!this.pipWindow || this.pipWindow.closed) {
      this._onPipClosed();
      return;
    }

    const srcStack = this.container?.querySelector('#verci-lyrics-stack');
    const pipStack = this.pipWindow.document.getElementById('pip-lyrics-stack');
    const pipVp = this.pipWindow.document.getElementById('pip-viewport');
    if (!srcStack || !pipStack) return;

    const renderKey = `${this.currentTrackUri}:${this.activeIndicesKey}:${srcStack.childElementCount}`;
    if (forceRebuild || this.pipLastRenderKey !== renderKey) {
      this.pipLastRenderKey = renderKey;
      this._syncPipStyles();
      pipStack.innerHTML = srcStack.innerHTML;
      const act = pipStack.querySelector(`.verci-line[data-line-idx="${this.activeLineIdx}"]`) || pipStack.querySelector('.verci-line.active');
      if (act && pipVp) {
        const targetScroll = Math.max(0, act.offsetTop - pipVp.clientHeight / 2 + act.clientHeight / 2);
        pipVp.scrollTo({ top: targetScroll, behavior: forceRebuild ? 'auto' : 'smooth' });
      }
      return;
    }

    // Lightweight word-sync state mirror inside active lines
    const srcActives = srcStack.querySelectorAll('.verci-line.active');
    const pipActives = pipStack.querySelectorAll('.verci-line.active');
    srcActives.forEach((srcLine, i) => {
      const pipLine = pipActives[i];
      if (!pipLine) return;
      const srcWords = srcLine.querySelectorAll('.verci-word');
      const pipWords = pipLine.querySelectorAll('.verci-word');
      srcWords.forEach((sw, wi) => {
        const pw = pipWords[wi];
        if (!pw) return;
        const isLit = sw.classList.contains('lit');
        const isCur = sw.classList.contains('current');
        if (pw.classList.contains('lit') !== isLit) pw.classList.toggle('lit', isLit);
        if (pw.classList.contains('current') !== isCur) pw.classList.toggle('current', isCur);
        pw.style.setProperty('--word-progress', sw.style.getPropertyValue('--word-progress') || '0%');
      });
    });
  }

  _renderPipCanvas() {
    const canvas = this.pipCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const isBrat = this.style === 'brat';
    const bgCol = isBrat ? (state.settings.verciBratBg || '#ffffff') : '#101016';
    const textCol = isBrat ? (state.settings.verciBratText || '#000000') : '#ffffff';

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, W, H);

    const track = state.playback.currentTrack;
    ctx.fillStyle = isBrat ? (this._isLightHex(bgCol) ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.65)') : 'rgba(255,255,255,0.65)';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    const header = track ? `${track.name} — ${track.artists?.map((a) => a.name).join(', ') || ''}` : 'Lyrics++';
    ctx.fillText(header.slice(0, 46), W / 2, 56);

    const activeLine = this.activeLineIdx >= 0 ? this.processedLines[this.activeLineIdx] : null;
    const text = activeLine?.text || (this.processedLines.length ? '• • •' : 'No synced lyrics');
    ctx.fillStyle = textCol;
    ctx.font = isBrat ? '500 54px "Arial Narrow", Arial, sans-serif' : '800 48px -apple-system, BlinkMacSystemFont, sans-serif';

    const words = (isBrat ? text.toLowerCase() : text).split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > W - 110 && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);

    const lineH = 68;
    const startY = H / 2 - ((lines.length - 1) * lineH) / 2;
    lines.forEach((l, idx) => {
      ctx.fillText(l, W / 2, startY + idx * lineH);
    });
  }

  _setupDrag() {
    const titlebar = this.container?.querySelector('#verci-titlebar');
    if (!titlebar) return;

    titlebar.addEventListener('mousedown', (e) => {
      if (e.target.closest('.verci-header-controls') || e.target.closest('.verci-actions-group') || this.isLockscreen) return;
      this.isDragging = true;
      const rect = this.container.getBoundingClientRect();
      this.dragOffset.x = e.clientX - rect.left;
      this.dragOffset.y = e.clientY - rect.top;
      this.container.classList.add('verci-dragging');
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging || this.isLockscreen) return;
      const x = Math.max(10, Math.min(window.innerWidth - 320, e.clientX - this.dragOffset.x));
      const y = Math.max(10, Math.min(window.innerHeight - 100, e.clientY - this.dragOffset.y));

      this.container.style.left = `${x}px`;
      this.container.style.top = `${y}px`;
      this.container.style.right = 'auto';
      this.container.style.bottom = 'auto';
    });

    window.addEventListener('mouseup', () => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.container.classList.remove('verci-dragging');
      this._savePosition();
    });
  }

  _savePosition() {
    if (this.isLockscreen) return;
    try {
      const pos = {
        left: this.container.style.left,
        top: this.container.style.top,
      };
      localStorage.setItem('spotiplus_verci_pos', JSON.stringify(pos));
    } catch {}
  }

  _restorePosition() {
    try {
      const saved = localStorage.getItem('spotiplus_verci_pos');
      if (saved) {
        const { left, top } = JSON.parse(saved);
        if (left && top) {
          this.container.style.left = left;
          this.container.style.top = top;
          this.container.style.right = 'auto';
          this.container.style.bottom = 'auto';
        }
      }
    } catch {}
  }

  _startLockClock() {
    this._updateLockClock();
    this.clockTimer = setInterval(() => this._updateLockClock(), 1000);
  }

  _stopLockClock() {
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  _updateLockClock() {
    const clockEl = this.container?.querySelector('#verci-lock-clock');
    const dateEl = this.container?.querySelector('#verci-lock-date');
    if (!clockEl || !dateEl) return;

    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    clockEl.textContent = `${hours}:${minutes}`;

    const options = { weekday: 'long', month: 'long', day: 'numeric' };
    dateEl.textContent = now.toLocaleDateString(undefined, options);
  }
}

export function extractColorsFromImage(imgUrl) {
  return new Promise((resolve) => {
    if (!imgUrl) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 32, 32);
        const data = ctx.getImageData(0, 0, 32, 32).data;
        let bestR = 251, bestG = 110, bestB = 144;
        let maxSaturation = -1;

        for (let i = 0; i < data.length; i += 16) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b) / 255;
          const min = Math.min(r, g, b) / 255;
          const delta = max - min;
          const lightness = (max + min) / 2;
          const saturation = max === 0 ? 0 : delta / max;

          if (saturation > 0.35 && lightness > 0.25 && lightness < 0.85) {
            const score = saturation * 1.5 + (0.5 - Math.abs(lightness - 0.55));
            if (score > maxSaturation) {
              maxSaturation = score;
              bestR = r; bestG = g; bestB = b;
            }
          }
        }
        resolve({
          name: 'Album Art Vibrant',
          highlight: `rgb(${bestR}, ${bestG}, ${bestB})`,
          glow: `rgba(${bestR}, ${bestG}, ${bestB}, 0.55)`,
          dim: 'rgba(255, 255, 255, 0.32)',
          aura: `radial-gradient(circle at 50% 20%, rgba(${bestR}, ${bestG}, ${bestB}, 0.25) 0%, rgba(10, 10, 14, 0) 70%)`,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imgUrl;
  });
}

export const verci = new VerciLyricsPlayer();
