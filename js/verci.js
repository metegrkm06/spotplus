// Spotifast Web - Verci Word-by-Word Lyrics Feature
// Inspired by https://www.verci.xyz/
// Features: Word-by-word synchronized lighting, 4 display styles (Ship, Fisheye, Visual, Fisheye Visual),
// album palette auto-sync, draggable floating window, and immersive lock-screen standby mode.

import { state, events, saveSettings, toast } from './state.js';
import { audio } from './audio-engine.js';
import { fetchLyrics, esc, pickImage, formatDuration } from './views.js';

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
  fall: '🍂', falling: '🪂', jump: '🦘', bird: '🐦', cat: '🐱', dog: '🐶', wolf: '🐺'
};

const VERCI_PALETTES = {
  verci: {
    name: 'Lyrics++ Signature',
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
};

export class VerciLyricsPlayer {
  constructor() {
    this.container = null;
    this.lyricsData = null;
    this.processedLines = [];
    this.currentTrackUri = null;
    this.activeLineIdx = -1;
    this.activeWordIdx = -1;
    this.style = state.settings.verciStyle || 'fisheye-v2'; // 'fisheye-v2' | 'visual' | 'ship' | 'fisheye' | 'fisheye-visual'
    this.paletteMode = state.settings.verciPalette || 'auto'; // 'auto' | 'verci' | 'cyan' | 'amber' | 'violet'
    this.extractedPalette = null;
    this.isLockscreen = false;
    this.isMinimized = false;
    this.clockTimer = null;
    this.isDragging = false;
    this.dragOffset = { x: 0, y: 0 };
  }

  attach(container) {
    this.container = container;
    this._renderStructure();
    this._bindControls();
    this._setupDrag();
    this._restorePosition();
    this.applyStyle(this.style);
    this.applyPalette(this.paletteMode);

    events.on('playback:track', () => this.handleTrackChange());
    events.on('playback:progress', ({ positionMs }) => this.updateProgress(positionMs));
    events.on('playback:state', () => this.updatePlayState());
  }

  open() {
    if (!this.container) return;
    this.container.classList.remove('hidden');
    state.ui.verciOpen = true;
    state.ui.miniPlayerOpen = true;
    this.handleTrackChange();
    this.updateProgress(state.playback.positionMs);
    events.emit('verci:opened');
  }

  close() {
    if (!this.container) return;
    if (this.isLockscreen) {
      this.toggleLockscreen(false);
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
    this.isMinimized = !this.isMinimized;
    this.container.classList.toggle('verci-minimized', this.isMinimized);
    const btn = this.container.querySelector('#verci-btn-minimize');
    if (btn) btn.title = this.isMinimized ? 'Expand window' : 'Minimize';
  }

  toggleLockscreen(force = null) {
    this.isLockscreen = force !== null ? force : !this.isLockscreen;
    this.container.classList.toggle('verci-lockscreen', this.isLockscreen);
    const btn = this.container.querySelector('#verci-btn-lockscreen');
    if (btn) btn.title = this.isLockscreen ? 'Exit lock screen (Esc)' : 'Lock screen mode';

    if (this.isLockscreen) {
      this._startLockClock();
      this.container.focus();
    } else {
      this._stopLockClock();
    }
    // Re-center active lyric line
    this._scrollActiveLineIntoView('auto');
  }

  applyStyle(style) {
    this.style = style;
    state.settings.verciStyle = style;
    saveSettings();

    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.className = `verci-lyrics-stack style-${style}`;
    }

    const select = this.container?.querySelector('#verci-style-select');
    if (select) select.value = style;

    // Refresh rendered word elements if needed
    this._scrollActiveLineIntoView('auto');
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
        }
      }
    } catch (e) {
      console.warn('Verci palette extraction failed:', e);
    }
  }

  async handleTrackChange() {
    const track = state.playback.currentTrack;
    if (!track || track.type !== 'track') {
      this.currentTrackUri = null;
      this.lyricsData = null;
      this.processedLines = [];
      this._renderEmpty('Play a track to see word-by-word lyrics.');
      this._updateHeaderTrack(null);
      return;
    }

    if (this.currentTrackUri === track.uri) return;
    this.currentTrackUri = track.uri;
    this.activeLineIdx = -1;
    this.activeWordIdx = -1;

    this._updateHeaderTrack(track);
    this.extractAlbumPalette(track);

    this._renderLoading();

    try {
      const lyr = await fetchLyrics(track);
      if (this.currentTrackUri !== track.uri) return; // stale response

      if (!lyr || !lyr.lines?.length) {
        this.lyricsData = null;
        this.processedLines = [];
        this._renderEmpty('No synced lyrics found on lrclib.net for this track.');
        return;
      }

      this.lyricsData = lyr;
      this.processedLines = this._processWordTimings(lyr, track.duration_ms || state.playback.durationMs);
      this._renderLyrics();
      this.updateProgress(state.playback.positionMs);
    } catch (e) {
      console.error('Verci lyric fetch error:', e);
      this._renderEmpty('Could not load lyrics. Please try again.');
    }
  }

  _processWordTimings(lyricData, totalDurationMs) {
    const lines = lyricData.lines;
    const processed = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const nextLine = lines[i + 1];
      const startTime = line.time;
      let rawGap = nextLine ? (nextLine.time - startTime) : 4000;
      if (rawGap <= 0) rawGap = 3500;

      const rawWords = line.text.trim().split(/\s+/).filter(Boolean);
      if (!rawWords.length) {
        processed.push({
          index: i,
          time: startTime,
          endTime: startTime + rawGap,
          text: '',
          words: [],
        });
        continue;
      }

      // Natural singing tempo: ~260ms - 340ms per word.
      // Capping singing duration avoids words dragging across long instrumental gaps.
      const wordCount = rawWords.length;
      const naturalDuration = Math.max(700, wordCount * 280 + 350);
      const activeDuration = Math.min(rawGap, naturalDuration);
      const singingEndTime = startTime + activeDuration;

      const totalWeight = rawWords.reduce((acc, w) => acc + Math.max(2, w.length), 0);
      let currentWordStart = startTime;
      const words = rawWords.map((word, wIdx) => {
        const weight = Math.max(2, word.length);
        const wordDur = Math.round(activeDuration * (weight / totalWeight));
        const wStart = currentWordStart;
        const wEnd = wIdx === wordCount - 1 ? singingEndTime : wStart + wordDur;
        currentWordStart = wEnd;

        const cleanKey = word.toLowerCase().replace(/[^a-z0-9]/g, '');
        const icon = VERCI_ICONS[cleanKey] || null;

        return {
          word,
          startTime: wStart,
          endTime: wEnd,
          icon,
        };
      });

      processed.push({
        index: i,
        time: startTime,
        endTime: startTime + rawGap,
        singingEndTime,
        text: line.text,
        words,
      });
    }

    return processed;
  }

  updateProgress(positionMs) {
    if (!this.processedLines.length || !this.lyricsData?.synced) return;

    // Vocal lead offset: browser Web Playback SDK has buffer latency (~250-300ms).
    // Adding 280ms lead offset ensures lyric highlights directly on vocal articulation.
    const VOCAL_LEAD_MS = 280;
    const syncTime = positionMs + VOCAL_LEAD_MS;

    // 1. Find active line
    let activeLineIdx = -1;
    for (let i = 0; i < this.processedLines.length; i++) {
      if (syncTime >= this.processedLines[i].time) {
        activeLineIdx = i;
      } else {
        break;
      }
    }

    const lineChanged = activeLineIdx !== this.activeLineIdx;
    this.activeLineIdx = activeLineIdx;

    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!stack) return;

    const lineEls = stack.querySelectorAll('.verci-line');

    if (lineChanged) {
      lineEls.forEach((el, idx) => {
        el.classList.toggle('active', idx === activeLineIdx);
        el.classList.toggle('past', idx < activeLineIdx);
        el.classList.toggle('future', idx > activeLineIdx);

        // Fisheye depth classes
        const dist = Math.abs(idx - activeLineIdx);
        el.classList.toggle('near-active', dist === 1);
        el.classList.toggle('far-active', dist > 1);
      });

      this._scrollActiveLineIntoView('smooth');
    }

    // 2. Find and update word-by-word lighting within active line
    if (activeLineIdx >= 0 && activeLineIdx < this.processedLines.length) {
      const activeLineData = this.processedLines[activeLineIdx];
      const activeLineEl = lineEls[activeLineIdx];
      if (!activeLineEl) return;

      const wordEls = activeLineEl.querySelectorAll('.verci-word');
      activeLineData.words.forEach((w, wIdx) => {
        const wordEl = wordEls[wIdx];
        if (!wordEl) return;

        const isPast = syncTime >= w.endTime;
        const isCurrent = syncTime >= w.startTime && syncTime < w.endTime;

        wordEl.classList.toggle('lit', isPast || isCurrent);
        wordEl.classList.toggle('current', isCurrent);

        if (isCurrent) {
          const wordProgress = Math.min(1, Math.max(0, (syncTime - w.startTime) / Math.max(1, w.endTime - w.startTime)));
          wordEl.style.setProperty('--word-progress', `${Math.round(wordProgress * 100)}%`);
        }
      });
    }

    // Update lockscreen scrubber if open
    const lockScrub = this.container?.querySelector('#verci-lock-scrubber');
    const lockCur = this.container?.querySelector('#verci-lock-time-cur');
    if (lockScrub && lockCur && state.playback.durationMs) {
      const pct = (positionMs / state.playback.durationMs) * 100;
      lockScrub.value = pct;
      lockScrub.style.setProperty('--lock-seek-percent', `${pct}%`);
      lockCur.textContent = formatDuration(positionMs);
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
    if (this.activeLineIdx < 0) return;
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (!stack) return;
    const activeEl = stack.querySelector(`.verci-line[data-line-idx="${this.activeLineIdx}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ behavior, block: 'center' });
    }
  }

  _updateHeaderTrack(track) {
    const titleEl = this.container?.querySelector('#verci-track-name');
    const artistEl = this.container?.querySelector('#verci-track-artist');
    const coverEl = this.container?.querySelector('#verci-track-cover');

    // Also update lock screen track header
    const lockTitle = this.container?.querySelector('#verci-lock-track-title');
    const lockArtist = this.container?.querySelector('#verci-lock-track-artist');
    const lockCover = this.container?.querySelector('#verci-lock-track-cover');
    const lockTotal = this.container?.querySelector('#verci-lock-time-total');

    if (track) {
      const artUrl = pickImage(track.album?.images, 128);
      const artistStr = track.artists?.map((a) => a.name).join(', ') || '';
      if (titleEl) titleEl.textContent = track.name;
      if (artistEl) artistStr && (artistEl.textContent = artistStr);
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

      <!-- Lock Screen Standby Mode Top HUD -->
      <div class="verci-lockscreen-hud">
        <div class="verci-lock-status">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
          <span>Lyrics++ Lock Screen</span>
        </div>
        <div class="verci-lock-clock" id="verci-lock-clock">00:00</div>
        <div class="verci-lock-date" id="verci-lock-date">Today</div>
      </div>

      <!-- Window Titlebar / Navigation Handle -->
      <div class="verci-titlebar" id="verci-titlebar">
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

        <!-- Controls: Style Switcher & Palette Switcher -->
        <div class="verci-header-controls">
          <select id="verci-style-select" class="verci-select" title="Display Style">
            <option value="fisheye-v2">Fisheye V2 (Photo 2)</option>
            <option value="visual">Visual (SF/Emoji)</option>
            <option value="ship">Ship (3D Stack)</option>
            <option value="fisheye">Fisheye (Lens)</option>
            <option value="fisheye-visual">Fisheye Visual</option>
          </select>

          <select id="verci-palette-select" class="verci-select" title="Color Palette">
            <option value="auto">Auto Sync (Album)</option>
            <option value="verci">Lyrics++ Pink</option>
            <option value="cyan">Neon Cyan</option>
            <option value="amber">Sunset Amber</option>
            <option value="violet">Cyber Violet</option>
          </select>

          <!-- Window Action Buttons -->
          <button class="verci-tool-btn" id="verci-btn-lockscreen" title="Lock screen mode">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path></svg>
          </button>
          <button class="verci-tool-btn" id="verci-btn-minimize" title="Minimize">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          </button>
          <button class="verci-tool-btn verci-btn-close" id="verci-btn-close" title="Close (Ctrl+M)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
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
          <button class="verci-btn-exit-lock" id="verci-btn-exit-lock">Exit lock screen</button>
        </div>
      </div>
    `;
  }

  _bindControls() {
    const $ = (id) => this.container.querySelector(`#${id}`);

    $('verci-style-select')?.addEventListener('change', (e) => this.applyStyle(e.target.value));
    $('verci-palette-select')?.addEventListener('change', (e) => this.applyPalette(e.target.value));
    $('verci-btn-lockscreen')?.addEventListener('click', () => this.toggleLockscreen());
    $('verci-btn-minimize')?.addEventListener('click', () => this.toggleMinimize());
    $('verci-btn-close')?.addEventListener('click', () => this.close());
    $('verci-btn-exit-lock')?.addEventListener('click', () => this.toggleLockscreen(false));

    // Lock screen media controls
    $('verci-lock-btn-play')?.addEventListener('click', () => audio.toggle());
    $('verci-lock-btn-prev')?.addEventListener('click', () => audio.previous());
    $('verci-lock-btn-next')?.addEventListener('click', () => audio.next());

    const scrub = $('verci-lock-scrubber');
    if (scrub) {
      scrub.addEventListener('change', () => {
        const ms = (parseFloat(scrub.value) / 100) * (state.playback.durationMs || 0);
        audio.seek(ms);
      });
    }

    // Viewport click-to-seek
    const viewport = $('verci-viewport');
    viewport?.addEventListener('click', (e) => {
      const lineEl = e.target.closest('.verci-line');
      if (lineEl && lineEl.dataset.time) {
        audio.seek(+lineEl.dataset.time);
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

    const html = this.processedLines
      .map((line, lIdx) => {
        if (!line.words.length) {
          return `<div class="verci-line empty" data-line-idx="${lIdx}" data-time="${line.time}">&nbsp;</div>`;
        }

        const wordsHtml = line.words
          .map((w, wIdx) => {
            const iconHtml = w.icon ? `<span class="verci-icon">${w.icon}</span>` : '';
            return `<span class="verci-word" data-w-idx="${wIdx}" data-start="${w.startTime}" data-end="${w.endTime}">${esc(w.word)}${iconHtml}</span>`;
          })
          .join(' ');

        return `<div class="verci-line" data-line-idx="${lIdx}" data-time="${line.time}">${wordsHtml}</div>`;
      })
      .join('');

    stack.innerHTML = html;
  }

  _renderLoading() {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.innerHTML = `
        <div class="verci-loading-wrap">
          <div class="verci-spinner"></div>
          <span class="verci-loading-text">Fetching synchronized lyrics...</span>
        </div>`;
    }
  }

  _renderEmpty(msg) {
    const stack = this.container?.querySelector('#verci-lyrics-stack');
    if (stack) {
      stack.innerHTML = `<div class="verci-empty-message">${esc(msg)}</div>`;
    }
  }

  _setupDrag() {
    const titlebar = this.container?.querySelector('#verci-titlebar');
    if (!titlebar) return;

    titlebar.addEventListener('mousedown', (e) => {
      if (e.target.closest('.verci-header-controls') || this.isLockscreen) return;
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
      localStorage.setItem('spotifast_verci_pos', JSON.stringify(pos));
    } catch {
      /* ignore */
    }
  }

  _restorePosition() {
    try {
      const saved = localStorage.getItem('spotifast_verci_pos');
      if (saved) {
        const { left, top } = JSON.parse(saved);
        if (left && top) {
          this.container.style.left = left;
          this.container.style.top = top;
          this.container.style.right = 'auto';
          this.container.style.bottom = 'auto';
        }
      }
    } catch {
      /* ignore */
    }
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

// Extract dominant vibrant color from album cover canvas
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

          // Prefer saturated vivid color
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
