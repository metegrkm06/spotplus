// Spotifast Web - Winamp 2 Mini Player Controller
// Faithfully matches Spotifast's upstream src/winamp.rs & src/ui/winamp/

import { state, events, saveSettings } from './state.js';
import { audio, EQ_FREQUENCIES } from './audio-engine.js';
import { visualizer } from './visualizer.js';

export const WINAMP_PRESETS = {
  'Flat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Rock': [4.5, 3.0, -1.5, -2.5, -0.5, 2.0, 4.0, 5.0, 5.0, 5.5],
  'Pop': [-1.5, 1.0, 3.5, 4.5, 3.0, -0.5, -1.5, -1.5, 1.0, 2.0],
  'Bass Boost': [7.0, 6.0, 5.0, 2.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0],
  'Club': [0.0, 0.0, 2.0, 3.5, 3.5, 3.5, 2.0, 0.0, 0.0, 0.0],
  'Techno': [4.5, 3.5, 0.0, -3.0, -2.5, 0.0, 4.5, 5.0, 4.5, 0.0],
  'Classical': [4.5, 3.5, 3.0, 2.5, -1.5, -1.5, 0.0, 2.5, 3.5, 3.5],
  'Vocal Boost': [-1.5, -3.0, -3.0, 1.5, 4.5, 4.5, 3.0, 1.5, 0.0, -1.5]
};

export class WinampPlayer {
  constructor() {
    this.container = null;
    this.mainWindow = null;
    this.eqWindow = null;
    this.playlistWindow = null;

    this.marqueeText = 'Spotifast - Spotify, native and fast';
    this.marqueeOffset = 0;
    this.marqueeInterval = null;

    this.timeMode = 'elapsed'; // 'elapsed' | 'remaining'
    this.isDraggingSeek = false;

    this.scale = state.settings.winampScale || 2;
  }

  attach(container) {
    this.container = container;
    this.mainWindow = container.querySelector('#winamp-main');
    this.eqWindow = container.querySelector('#winamp-eq');
    this.playlistWindow = container.querySelector('#winamp-playlist');

    this._setupMarquee();
    this._bindControls();
    this._setupDragAndSnap();
    this._setupVisualizerCanvas();
    this.applyScale(this.scale);

    events.on('playback:state', () => this.updateDisplay());
    events.on('playback:progress', () => this.updateProgress());
    events.on('playback:volume', () => this.updateVolume());
  }

  open() {
    if (!this.container) return;
    this.container.classList.remove('hidden');
    state.ui.miniPlayerOpen = true;
    this.updateDisplay();
    this.updateProgress();
    this.renderPlaylist();
    visualizer.start();
    events.emit('winamp:opened');
  }

  close() {
    if (!this.container) return;
    this.container.classList.add('hidden');
    state.ui.miniPlayerOpen = false;
    events.emit('winamp:closed');
  }

  toggle() {
    if (state.ui.miniPlayerOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  applyScale(scale) {
    this.scale = scale;
    state.settings.winampScale = scale;
    saveSettings();
    if (this.container) {
      this.container.style.transform = `scale(${scale})`;
      this.container.style.transformOrigin = 'top left';
    }
  }

  _setupVisualizerCanvas() {
    const canvas = this.container.querySelector('#winamp-vis-canvas');
    if (canvas) {
      visualizer.attachWinampCanvas(canvas);
      canvas.addEventListener('click', () => {
        visualizer.cycleWinampMode();
      });
    }
  }

  _setupMarquee() {
    if (this.marqueeInterval) clearInterval(this.marqueeInterval);
    const marqueeEl = this.container.querySelector('#winamp-marquee');
    this.marqueeInterval = setInterval(() => {
      if (!marqueeEl) return;
      const track = state.playback.currentTrack;
      let text = 'Spotifast - Spotify, native and fast';
      if (track) {
        const artist = track.artists?.map(a => a.name).join(', ') || '';
        text = `${artist} - ${track.name} (${this._formatTime(state.playback.durationMs)}) *** `;
      }
      this.marqueeOffset = (this.marqueeOffset + 1) % text.length;
      marqueeEl.textContent = text.slice(this.marqueeOffset) + text.slice(0, this.marqueeOffset);
    }, 200);
  }

  _bindControls() {
    const c = this.container;

    // Transport buttons
    c.querySelector('#winamp-btn-prev')?.addEventListener('click', () => events.emit('playback:prev'));
    c.querySelector('#winamp-btn-play')?.addEventListener('click', () => events.emit('playback:play'));
    c.querySelector('#winamp-btn-pause')?.addEventListener('click', () => events.emit('playback:pause'));
    c.querySelector('#winamp-btn-stop')?.addEventListener('click', () => events.emit('playback:stop'));
    c.querySelector('#winamp-btn-next')?.addEventListener('click', () => events.emit('playback:next'));
    c.querySelector('#winamp-btn-eject')?.addEventListener('click', () => this.close());

    // Window controls
    c.querySelector('#winamp-main-close')?.addEventListener('click', () => this.close());
    c.querySelector('#winamp-main-shade')?.addEventListener('click', () => this.toggleMainShade());

    // Toggles
    const btnShuffle = c.querySelector('#winamp-btn-shuffle');
    btnShuffle?.addEventListener('click', () => {
      state.playback.shuffle = !state.playback.shuffle;
      btnShuffle.classList.toggle('active', state.playback.shuffle);
    });

    const btnRepeat = c.querySelector('#winamp-btn-repeat');
    btnRepeat?.addEventListener('click', () => {
      state.playback.repeat = state.playback.repeat === 'off' ? 'context' : 'off';
      btnRepeat.classList.toggle('active', state.playback.repeat !== 'off');
    });

    const btnEq = c.querySelector('#winamp-btn-eq');
    btnEq?.addEventListener('click', () => this.toggleEqualizer());

    const btnPl = c.querySelector('#winamp-btn-pl');
    btnPl?.addEventListener('click', () => this.togglePlaylist());

    // Time toggle
    c.querySelector('#winamp-time')?.addEventListener('click', () => {
      this.timeMode = this.timeMode === 'elapsed' ? 'remaining' : 'elapsed';
      this.updateProgress();
    });

    // Seeker track
    const seekTrack = c.querySelector('#winamp-seek-track');
    if (seekTrack) {
      seekTrack.addEventListener('click', (e) => {
        const rect = seekTrack.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const seekMs = percent * (state.playback.durationMs || 180000);
        audio.seek(seekMs);
      });
    }

    // Volume Slider
    const volSlider = c.querySelector('#winamp-vol-slider');
    if (volSlider) {
      volSlider.addEventListener('input', (e) => {
        audio.setVolume(parseFloat(e.target.value));
      });
    }

    // Equalizer Controls
    this._bindEqualizerControls();
  }

  _bindEqualizerControls() {
    const eq = this.eqWindow;
    if (!eq) return;

    eq.querySelector('#winamp-eq-close')?.addEventListener('click', () => this.toggleEqualizer(false));

    // EQ On / Off
    const btnOn = eq.querySelector('#winamp-eq-on');
    btnOn?.addEventListener('click', () => {
      const newState = !state.settings.eqEnabled;
      btnOn.classList.toggle('active', newState);
      audio.setEqualizerEnabled(newState);
      saveSettings();
    });

    // EQ Presets
    const presetsSelect = eq.querySelector('#winamp-eq-presets');
    if (presetsSelect) {
      presetsSelect.addEventListener('change', (e) => {
        const preset = WINAMP_PRESETS[e.target.value];
        if (preset) {
          preset.forEach((val, i) => {
            audio.setBandGain(i, val);
            const slider = eq.querySelector(`#winamp-eq-band-${i}`);
            if (slider) slider.value = val;
          });
          saveSettings();
        }
      });
    }

    // Preamp
    const preampSlider = eq.querySelector('#winamp-eq-preamp');
    preampSlider?.addEventListener('input', (e) => {
      audio.setPreamp(parseFloat(e.target.value));
      saveSettings();
    });

    // 10 EQ Bands
    for (let i = 0; i < 10; i++) {
      const slider = eq.querySelector(`#winamp-eq-band-${i}`);
      if (slider) {
        slider.value = state.settings.eqBands[i] || 0;
        slider.addEventListener('input', (e) => {
          audio.setBandGain(i, parseFloat(e.target.value));
          saveSettings();
        });
      }
    }
  }

  toggleMainShade() {
    const isShaded = this.mainWindow.classList.toggle('shaded');
    state.settings.winampShaded = isShaded;
    saveSettings();
  }

  toggleEqualizer(force = null) {
    const shouldOpen = force !== null ? force : !state.settings.eqOpen;
    state.settings.eqOpen = shouldOpen;
    this.eqWindow.classList.toggle('hidden', !shouldOpen);
    this.container.querySelector('#winamp-btn-eq')?.classList.toggle('active', shouldOpen);
    saveSettings();
  }

  togglePlaylist(force = null) {
    const shouldOpen = force !== null ? force : !state.settings.playlistOpen;
    state.settings.playlistOpen = shouldOpen;
    this.playlistWindow.classList.toggle('hidden', !shouldOpen);
    this.container.querySelector('#winamp-btn-pl')?.classList.toggle('active', shouldOpen);
    if (shouldOpen) this.renderPlaylist();
    saveSettings();
  }

  updateDisplay() {
    if (!this.container) return;
    const isPlaying = state.playback.isPlaying;
    const statusEl = this.container.querySelector('#winamp-play-status');
    if (statusEl) {
      statusEl.className = isPlaying ? 'status-playing' : 'status-paused';
    }
  }

  updateProgress() {
    if (!this.container) return;
    const { positionMs, durationMs } = state.playback;

    // Time digits
    let displayMs = positionMs;
    if (this.timeMode === 'remaining') {
      displayMs = Math.max(0, durationMs - positionMs);
    }

    const totalSec = Math.floor(displayMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;

    const minTens = Math.floor(mins / 10) % 10;
    const minOnes = mins % 10;
    const secTens = Math.floor(secs / 10);
    const secOnes = secs % 10;

    const minTensEl = this.container.querySelector('#winamp-digit-min-tens');
    const minOnesEl = this.container.querySelector('#winamp-digit-min-ones');
    const secTensEl = this.container.querySelector('#winamp-digit-sec-tens');
    const secOnesEl = this.container.querySelector('#winamp-digit-sec-ones');

    if (minTensEl) minTensEl.textContent = minTens;
    if (minOnesEl) minOnesEl.textContent = minOnes;
    if (secTensEl) secTensEl.textContent = secTens;
    if (secOnesEl) secOnesEl.textContent = secOnes;

    // Seeker thumb
    const seekThumb = this.container.querySelector('#winamp-seek-thumb');
    if (seekThumb && durationMs > 0 && !this.isDraggingSeek) {
      const pct = Math.min(100, Math.max(0, (positionMs / durationMs) * 100));
      seekThumb.style.left = `${(pct / 100) * 219}px`;
    }
  }

  updateVolume() {
    const volSlider = this.container.querySelector('#winamp-vol-slider');
    if (volSlider) {
      volSlider.value = state.playback.volume;
    }
  }

  renderPlaylist() {
    const listEl = this.container.querySelector('#winamp-playlist-items');
    if (!listEl) return;

    listEl.innerHTML = '';
    const tracks = state.queue.next.length > 0 ? state.queue.next : (state.library.playlists[0]?.tracks?.items || []);

    tracks.forEach((track, idx) => {
      const row = document.createElement('div');
      row.className = 'winamp-pl-row';
      if (state.playback.currentTrack?.id === track.id) {
        row.classList.add('current');
      }

      const durStr = this._formatTime(track.duration_ms || 180000);
      row.innerHTML = `
        <span class="pl-num">${idx + 1}.</span>
        <span class="pl-title">${track.artists[0]?.name || ''} - ${track.name}</span>
        <span class="pl-time">${durStr}</span>
      `;

      row.addEventListener('dblclick', () => {
        audio.playTrack(track);
      });

      listEl.appendChild(row);
    });
  }

  _formatTime(ms) {
    const totalSec = Math.floor(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  _setupDragAndSnap() {
    // Basic draggable window behavior
    const windows = [this.mainWindow, this.eqWindow, this.playlistWindow];
    windows.forEach(win => {
      if (!win) return;
      const titlebar = win.querySelector('.winamp-titlebar');
      if (!titlebar) return;

      let isDown = false;
      let startX, startY;
      let initLeft, initTop;

      titlebar.addEventListener('mousedown', (e) => {
        if (e.target.tagName === 'BUTTON') return;
        isDown = true;
        startX = e.clientX;
        startY = e.clientY;
        const rect = win.getBoundingClientRect();
        initLeft = rect.left;
        initTop = rect.top;
      });

      window.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        const dx = (e.clientX - startX) / this.scale;
        const dy = (e.clientY - startY) / this.scale;
        win.style.left = `${(initLeft / this.scale) + dx}px`;
        win.style.top = `${(initTop / this.scale) + dy}px`;
        win.style.position = 'absolute';
      });

      window.addEventListener('mouseup', () => {
        isDown = false;
      });
    });
  }
}

export const winamp = new WinampPlayer();
