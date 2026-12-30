// Spotiplus Web - MilkDrop Visualizer
// High-performance procedural music-reactive visualizer engine

import { audio } from './audio-engine.js';
import { state, events } from './state.js';

export class MilkdropEngine {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.container = null;
    this.running = false;
    this.animId = null;

    this.presets = [
      { name: 'Neon Warp Tunnel', render: this._renderTunnel.bind(this) },
      { name: 'Cosmic Bloom Mandala', render: this._renderMandala.bind(this) },
      { name: 'Audio Nebula Vortex', render: this._renderNebula.bind(this) },
      { name: 'Liquid Ribbon Wave', render: this._renderRibbon.bind(this) },
      { name: 'Synthwave Sunset Grid', render: this._renderGrid.bind(this) }
    ];
    this.currentPresetIndex = 0;
    this.time = 0;
    this.fps = 60;
    this.lastFrameTime = performance.now();

    // Particles for Nebula
    this.particles = [];
    this._initParticles();

    this._animate = this._animate.bind(this);
  }

  _initParticles() {
    const count = 300;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: (Math.random() - 0.5) * 800,
        y: (Math.random() - 0.5) * 800,
        z: Math.random() * 800 + 10,
        origZ: Math.random() * 800 + 10,
        colorHue: Math.random() * 360
      });
    }
  }

  attach(container, canvas) {
    this.container = container;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    if (!this.canvas) return;
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  open() {
    if (!this.container) return;
    this.container.classList.remove('hidden');
    state.ui.milkdropOpen = true;
    this.running = true;
    this.resize();
    this.lastFrameTime = performance.now();
    this.animId = requestAnimationFrame(this._animate);
    events.emit('milkdrop:opened');
  }

  close() {
    if (!this.container) return;
    this.container.classList.add('hidden');
    state.ui.milkdropOpen = false;
    this.running = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    events.emit('milkdrop:closed');
  }

  toggle() {
    if (state.ui.milkdropOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  nextPreset() {
    this.currentPresetIndex = (this.currentPresetIndex + 1) % this.presets.length;
    events.emit('milkdrop:preset', this.presets[this.currentPresetIndex].name);
    return this.presets[this.currentPresetIndex].name;
  }

  prevPreset() {
    this.currentPresetIndex = (this.currentPresetIndex - 1 + this.presets.length) % this.presets.length;
    events.emit('milkdrop:preset', this.presets[this.currentPresetIndex].name);
    return this.presets[this.currentPresetIndex].name;
  }

  _animate(now) {
    if (!this.running) return;

    // Calculate FPS
    const delta = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    if (delta > 0) {
      this.fps = Math.round(0.9 * this.fps + 0.1 * (1 / delta));
    }

    const freqData = audio.getFrequencyData();
    const timeData = audio.getTimeDomainData();

    // Bass energy calculation (first 8 bins)
    let bass = 0;
    for (let i = 0; i < 8; i++) bass += freqData[i];
    bass = (bass / (8 * 255));

    // Mid & High energy
    let mids = 0;
    for (let i = 8; i < 64; i++) mids += freqData[i];
    mids = (mids / (56 * 255));

    let highs = 0;
    for (let i = 64; i < 180; i++) highs += freqData[i];
    highs = (highs / (116 * 255));

    this.time += 0.02 + bass * 0.03;

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // Soft decay motion blur
    ctx.fillStyle = 'rgba(10, 12, 16, 0.22)';
    ctx.fillRect(0, 0, w, h);

    // Render current active preset
    const preset = this.presets[this.currentPresetIndex];
    preset.render(ctx, w, h, freqData, timeData, bass, mids, highs);

    // Overlay Now Playing Track & Preset Name
    this._renderOverlay(ctx, w, h);

    this.animId = requestAnimationFrame(this._animate);
  }

  _renderTunnel(ctx, w, h, freqData, timeData, bass, mids, highs) {
    const cx = w / 2;
    const cy = h / 2;
    const rings = 22;

    ctx.save();
    ctx.translate(cx, cy);

    for (let r = 1; r <= rings; r++) {
      const radius = (r / rings) * (Math.max(w, h) * 0.7) * (1 + bass * 0.15);
      const angleOffset = this.time * (r % 2 === 0 ? 1 : -1) * 0.4;
      const hue = (this.time * 20 + r * 15 + bass * 40) % 360;

      ctx.strokeStyle = `hsla(${hue}, 85%, 60%, ${0.3 + (r / rings) * 0.6})`;
      ctx.lineWidth = 1.5 + bass * 3;
      ctx.beginPath();

      const points = 8;
      for (let p = 0; p <= points; p++) {
        const theta = (p / points) * Math.PI * 2 + angleOffset;
        const deform = (freqData[(r * 5 + p * 3) % freqData.length] / 255) * 40 * bass;
        const rad = radius + deform;
        const x = Math.cos(theta) * rad;
        const y = Math.sin(theta) * rad;
        if (p === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  _renderMandala(ctx, w, h, freqData, timeData, bass, mids, highs) {
    const cx = w / 2;
    const cy = h / 2;
    const petals = 12;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.time * 0.3);

    for (let p = 0; p < petals; p++) {
      ctx.save();
      ctx.rotate((p / petals) * Math.PI * 2);

      const hue = (this.time * 30 + p * (360 / petals)) % 360;
      ctx.strokeStyle = `hsl(${hue}, 90%, 65%)`;
      ctx.fillStyle = `hsla(${hue}, 80%, 45%, 0.15)`;
      ctx.lineWidth = 2 + bass * 2;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      const reach = (h * 0.35) * (1 + bass * 0.4);
      const spread = (w * 0.12) * (1 + mids * 0.5);

      ctx.bezierCurveTo(spread, reach * 0.4, spread * 1.5, reach * 0.8, 0, reach);
      ctx.bezierCurveTo(-spread * 1.5, reach * 0.8, -spread, reach * 0.4, 0, 0);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();
  }

  _renderNebula(ctx, w, h, freqData, timeData, bass, mids, highs) {
    const cx = w / 2;
    const cy = h / 2;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.z -= 4 + bass * 12;
      if (p.z <= 0) {
        p.z = 800;
        p.x = (Math.random() - 0.5) * w;
        p.y = (Math.random() - 0.5) * h;
      }

      const k = 400 / p.z;
      const px = p.x * k + cx;
      const py = p.y * k + cy;

      if (px >= 0 && px < w && py >= 0 && py < h) {
        const size = Math.max(1, (1 - p.z / 800) * (4 + bass * 6));
        const alpha = Math.min(1, (1 - p.z / 800) * (0.6 + highs * 0.4));
        const hue = (p.colorHue + this.time * 25) % 360;

        ctx.fillStyle = `hsla(${hue}, 90%, 65%, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  _renderRibbon(ctx, w, h, freqData, timeData, bass, mids, highs) {
    const cy = h / 2;
    const layers = 5;

    for (let l = 0; l < layers; l++) {
      const hue = (this.time * 20 + l * 40) % 360;
      ctx.strokeStyle = `hsl(${hue}, 85%, ${55 + l * 8}%)`;
      ctx.lineWidth = 3;
      ctx.beginPath();

      const step = timeData.length / w;
      for (let x = 0; x < w; x += 3) {
        const idx = Math.floor(x * step);
        const wave = ((timeData[idx] - 128) / 128) * (h * 0.28) * (1 + bass * 0.5);
        const y = cy + wave + Math.sin(x * 0.008 + this.time + l) * (30 * (1 + mids));
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  _renderGrid(ctx, w, h, freqData, timeData, bass, mids, highs) {
    const horizon = h * 0.6;
    const cx = w / 2;

    // Glowing Neon Sun
    const sunR = Math.min(w, h) * 0.18;
    const sunGrad = ctx.createRadialGradient(cx, horizon - 20, 0, cx, horizon - 20, sunR);
    sunGrad.addColorStop(0, '#fff45c');
    sunGrad.addColorStop(0.5, '#ff2a85');
    sunGrad.addColorStop(1, 'rgba(255, 42, 133, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(cx, horizon - 20, sunR, 0, Math.PI * 2);
    ctx.fill();

    // Perspective wireframe floor
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.6)';
    ctx.lineWidth = 1.5;

    // Vertical perspective lines
    const rays = 18;
    for (let i = 0; i <= rays; i++) {
      const xBottom = (i / rays) * w * 1.6 - (w * 0.3);
      ctx.beginPath();
      ctx.moveTo(cx, horizon);
      ctx.lineTo(xBottom, h);
      ctx.stroke();
    }

    // Horizontal grid lines rushing forward
    const gridRows = 14;
    const offset = (this.time * 4) % 1;
    for (let r = 0; r < gridRows; r++) {
      const p = Math.pow((r + offset) / gridRows, 2.5);
      const y = horizon + p * (h - horizon);
      ctx.strokeStyle = `rgba(255, 0, 128, ${0.15 + p * 0.75})`;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _renderOverlay(ctx, w, h) {
    const currentTrack = state.playback.currentTrack;
    ctx.save();
    ctx.font = '14px Inter, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';

    // Preset & FPS in top left
    const presetName = this.presets[this.currentPresetIndex].name;
    ctx.fillText(`Preset: ${presetName} (Space to cycle) | ${this.fps} FPS`, 24, 32);

    // Track Title in bottom left
    if (currentTrack) {
      ctx.font = 'bold 18px Inter, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(currentTrack.name, 24, h - 50);

      ctx.font = '14px Inter, sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      const artist = currentTrack.artists?.map(a => a.name).join(', ') || '';
      ctx.fillText(artist, 24, h - 28);
    }
    ctx.restore();
  }
}

export const milkdrop = new MilkdropEngine();
