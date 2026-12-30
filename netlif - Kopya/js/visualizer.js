// Spotiplus Web - Visualizer Engine
// High-fidelity spectrum and oscilloscope visualizer engine

import { audio } from './audio-engine.js';
import { state, events } from './state.js';

// Visualizer constants
const BARS = 19;
const ROWS = 16;
const WINAMP_WIDTH = 75;
const WINAMP_HEIGHT = 16;

// Color palette for classic Winamp visualizer
const WINAMP_COLORS = {
  bg: 'rgb(15, 17, 20)',
  grid: 'rgb(42, 48, 56)',
  band: [
    'rgb(30, 215, 96)',  // Row 0 (top/hottest)
    'rgb(29, 206, 92)',
    'rgb(29, 196, 89)',
    'rgb(28, 187, 85)',
    'rgb(27, 177, 82)',
    'rgb(27, 168, 78)',
    'rgb(26, 159, 74)',
    'rgb(25, 149, 71)',
    'rgb(25, 140, 67)',
    'rgb(24, 130, 64)',
    'rgb(23, 121, 60)',
    'rgb(23, 112, 56)',
    'rgb(22, 102, 53)',
    'rgb(21, 93, 49)',
    'rgb(21, 83, 46)',
    'rgb(20, 74, 42)',   // Row 15 (bottom)
  ],
  oscilloscope: 'rgb(242, 244, 246)',
  peak: 'rgb(242, 244, 246)',
};

export class Visualizer {
  constructor() {
    this.winampCanvas = null;
    this.winampCtx = null;
    this.playerBarCanvas = null;
    this.playerBarCtx = null;

    this.winampMode = 'spectrum'; // 'spectrum' | 'oscilloscope' | 'off'
    this.peaks = new Float32Array(BARS);
    this.peakHold = new Uint8Array(BARS);
    this.barValues = new Float32Array(BARS);

    this.running = false;
    this.animId = null;

    this._animate = this._animate.bind(this);
  }

  attachWinampCanvas(canvas) {
    this.winampCanvas = canvas;
    if (canvas) {
      canvas.width = WINAMP_WIDTH;
      canvas.height = WINAMP_HEIGHT;
      this.winampCtx = canvas.getContext('2d');
    }
  }

  attachPlayerBarCanvas(canvas) {
    this.playerBarCanvas = canvas;
    if (canvas) {
      this.playerBarCtx = canvas.getContext('2d');
      this.resizePlayerBar();
    }
  }

  resizePlayerBar() {
    if (!this.playerBarCanvas) return;
    const rect = this.playerBarCanvas.getBoundingClientRect();
    this.playerBarCanvas.width = rect.width;
    this.playerBarCanvas.height = rect.height;
  }

  start() {
    if (!this.running) {
      this.running = true;
      this.animId = requestAnimationFrame(this._animate);
    }
  }

  stop() {
    this.running = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  cycleWinampMode() {
    if (this.winampMode === 'spectrum') {
      this.winampMode = 'oscilloscope';
    } else if (this.winampMode === 'oscilloscope') {
      this.winampMode = 'off';
    } else {
      this.winampMode = 'spectrum';
    }
    events.emit('visualizer:mode', this.winampMode);
    return this.winampMode;
  }

  _animate() {
    if (!this.running) return;

    if (state.settings.lowRamMode) {
      if (this.winampCtx && this.winampCanvas) {
        this.winampCtx.clearRect(0, 0, this.winampCanvas.width, this.winampCanvas.height);
      }
      if (this.playerBarCtx && this.playerBarCanvas) {
        this.playerBarCtx.clearRect(0, 0, this.playerBarCanvas.width, this.playerBarCanvas.height);
      }
      setTimeout(() => {
        if (this.running) this.animId = requestAnimationFrame(this._animate);
      }, 500);
      return;
    }

    const freqData = audio.getFrequencyData();
    const timeData = audio.getTimeDomainData();
    const isPlaying = state.playback.isPlaying;

    this._updateBands(freqData, isPlaying);

    if (this.winampCtx && this.winampCanvas) {
      this._renderWinamp(timeData, isPlaying);
    }

    if (this.playerBarCtx && this.playerBarCanvas) {
      this._renderPlayerBar(timeData, isPlaying);
    }

    this.animId = requestAnimationFrame(this._animate);
  }

  _updateBands(freqData, isPlaying) {
    // Map 256 frequency bins into 19 non-linear bars (logarithmic scale)
    const binCount = freqData.length;
    for (let i = 0; i < BARS; i++) {
      let target = 0;
      if (isPlaying) {
        const startBin = Math.floor(Math.pow(i / BARS, 2.2) * (binCount * 0.7));
        const endBin = Math.max(startBin + 1, Math.floor(Math.pow((i + 1) / BARS, 2.2) * (binCount * 0.7)));
        let sum = 0;
        for (let b = startBin; b < endBin; b++) {
          sum += freqData[b];
        }
        const avg = sum / (endBin - startBin);
        target = (avg / 255) * (ROWS - 1);
      }

      // Smooth rise, falloff according to FALLOFF = 12/16
      if (target > this.barValues[i]) {
        this.barValues[i] = target;
      } else {
        this.barValues[i] = Math.max(0, this.barValues[i] - 0.75);
      }

      // Peak caps with gravity falloff
      if (this.barValues[i] >= this.peaks[i]) {
        this.peaks[i] = this.barValues[i];
        this.peakHold[i] = 4; // Hold peak for a few frames
      } else {
        if (this.peakHold[i] > 0) {
          this.peakHold[i]--;
        } else {
          this.peaks[i] = Math.max(0, this.peaks[i] - 0.4);
        }
      }
    }
  }

  _renderWinamp(timeData, isPlaying) {
    const ctx = this.winampCtx;
    ctx.fillStyle = WINAMP_COLORS.bg;
    ctx.fillRect(0, 0, WINAMP_WIDTH, WINAMP_HEIGHT);

    if (this.winampMode === 'off') {
      return;
    }

    if (this.winampMode === 'oscilloscope') {
      // Draw classic green/white oscilloscope line
      ctx.strokeStyle = WINAMP_COLORS.oscilloscope;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const step = timeData.length / WINAMP_WIDTH;
      for (let x = 0; x < WINAMP_WIDTH; x++) {
        const val = isPlaying ? timeData[Math.floor(x * step)] / 255 : 0.5;
        const y = Math.floor(val * WINAMP_HEIGHT);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      return;
    }

    // Draw 19 bars with 3px width and 1px gap (exact Winamp layout)
    for (let i = 0; i < BARS; i++) {
      const x = i * 4;
      const height = Math.round(this.barValues[i]);

      // Draw active segments from bottom up
      for (let r = 0; r < height && r < ROWS; r++) {
        const y = WINAMP_HEIGHT - 1 - r;
        ctx.fillStyle = WINAMP_COLORS.band[ROWS - 1 - r];
        ctx.fillRect(x, y, 3, 1);
      }

      // Draw peak cap
      const peakY = Math.min(ROWS - 1, Math.round(this.peaks[i]));
      if (peakY > 0) {
        const y = WINAMP_HEIGHT - 1 - peakY;
        ctx.fillStyle = WINAMP_COLORS.peak;
        ctx.fillRect(x, y, 3, 1);
      }
    }
  }

  _renderPlayerBar(timeData, isPlaying) {
    const ctx = this.playerBarCtx;
    const w = this.playerBarCanvas.width;
    const h = this.playerBarCanvas.height;

    ctx.clearRect(0, 0, w, h);

    const mode = state.settings.playerBarVis;
    if (mode === 'off' || !isPlaying) return;

    const accent = state.playback.tint || '#1ed760';

    if (mode === 'waveform') {
      // Soft waveform layer behind player bar
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.18;
      ctx.beginPath();
      const step = timeData.length / w;
      for (let x = 0; x < w; x += 2) {
        const val = (timeData[Math.floor(x * step)] - 128) / 128;
        const y = h * 0.5 + val * (h * 0.35);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    } else {
      // Spectrum bars with subtle gradient and glow across footer
      ctx.save();
      const barCount = 48;
      const barWidth = (w / barCount) - 3;
      for (let i = 0; i < barCount; i++) {
        const valIndex = Math.floor((i / barCount) * BARS);
        const norm = (this.barValues[valIndex] || 0) / ROWS;
        const barH = norm * (h * 0.7);
        const x = i * (barWidth + 3);
        const y = h - barH;

        const grad = ctx.createLinearGradient(0, y, 0, h);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, 'rgba(30, 215, 96, 0)');

        ctx.globalAlpha = 0.14 + (norm * 0.18);
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, barWidth, barH);

        // Peak top highlight
        if (norm > 0.05) {
          ctx.globalAlpha = 0.35;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x, y, barWidth, 1.5);
        }
      }
      ctx.restore();
    }
  }
}

export const visualizer = new Visualizer();
