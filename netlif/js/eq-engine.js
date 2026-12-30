// SpotiPlus Web - Ten-band Winamp-style Equalizer & Preset Engine
// Ported from the original desktop EQ engine (26 premade presets, overlapping-band solver & biquad curve)

export const EQ_BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
export const EQ_RANGE_DB = 12.0;
export const WINAMP_PRESET_COUNT = 18;
const FLAT_EPS = 0.05;
const SOLVED_LIMIT = 36.0;

export const EQ_PRESETS = [
  { name: 'Flat', bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Classical', bandsDb: [0, 0, 0, 0, 0, 0, -7.2, -7.2, -7.2, -9.6] },
  { name: 'Club', bandsDb: [0, 0, 8.0, 5.6, 5.6, 5.6, 3.2, 0, 0, 0] },
  { name: 'Dance', bandsDb: [9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0] },
  { name: 'Full Bass', bandsDb: [-8.0, 9.6, 9.6, 5.6, 1.6, -4.0, -8.0, -10.4, -11.2, -11.2] },
  { name: 'Full Bass & Treble', bandsDb: [7.2, 5.6, 0, -7.2, -4.8, 1.6, 8.0, 11.2, 12.0, 12.0] },
  { name: 'Full Treble', bandsDb: [-9.6, -9.6, -9.6, -4.0, 2.4, 11.2, 12.0, 12.0, 12.0, 12.0] },
  { name: 'Laptop Speakers / Headphones', bandsDb: [4.8, 11.2, 5.6, -3.2, -2.4, 1.6, 4.8, 9.6, 12.0, 12.0] },
  { name: 'Large Hall', bandsDb: [10.4, 10.4, 5.6, 5.6, 0, -4.8, -4.8, -4.8, 0, 0] },
  { name: 'Live', bandsDb: [-4.8, 0, 4.0, 5.6, 5.6, 5.6, 4.0, 2.4, 2.4, 2.4] },
  { name: 'Party', bandsDb: [7.2, 7.2, 0, 0, 0, 0, 0, 0, 7.2, 7.2] },
  { name: 'Pop', bandsDb: [-1.6, 4.8, 7.2, 8.0, 5.6, 0, -2.4, -2.4, -1.6, -1.6] },
  { name: 'Reggae', bandsDb: [0, 0, 0, -5.6, 0, 6.4, 6.4, 0, 0, 0] },
  { name: 'Rock', bandsDb: [8.0, 4.8, -5.6, -8.0, -3.2, 4.0, 8.8, 11.2, 11.2, 11.2] },
  { name: 'Ska', bandsDb: [-2.4, -4.8, -4.0, 0, 4.0, 5.6, 8.8, 9.6, 11.2, 9.6] },
  { name: 'Soft', bandsDb: [4.8, 1.6, 0, -2.4, 0, 4.0, 8.0, 9.6, 11.2, 12.0] },
  { name: 'Soft Rock', bandsDb: [4.0, 4.0, 2.4, 0, -4.0, -5.6, -3.2, 0, 2.4, 8.8] },
  { name: 'Techno', bandsDb: [8.0, 5.6, 0, -5.6, -4.8, 0, 8.0, 9.6, 9.6, 8.8] },
  // Extra scenario presets
  { name: 'Bass Booster', bandsDb: [8.8, 7.2, 5.6, 3.2, 0.8, 0, 0, 0, 0, 0] },
  { name: 'Bass Reducer', bandsDb: [-8.8, -7.2, -5.6, -3.2, -0.8, 0, 0, 0, 0, 0] },
  { name: 'Treble Booster', bandsDb: [0, 0, 0, 0, 0, 0.8, 3.2, 5.6, 7.2, 8.8] },
  { name: 'Vocal Booster', bandsDb: [-2.4, -4.8, -4.8, 1.6, 5.6, 5.6, 4.0, 1.6, 0, -2.4] },
  { name: 'Small Speakers', bandsDb: [-8.0, -6.4, -4.0, -1.6, 1.6, 3.2, 4.8, 5.6, 5.6, 5.6] },
  { name: 'Spoken Word', bandsDb: [-3.2, -0.8, 0, 0.8, 4.0, 5.6, 4.8, 2.4, 0.8, 0] },
  { name: 'Loudness', bandsDb: [9.6, 6.4, 0, 0, -2.4, 0, -1.6, 0, 8.0, 1.6] },
  { name: 'Night Listening', bandsDb: [-4.8, -3.2, -1.6, 0.8, 2.4, 3.2, 2.4, 0.8, -1.6, -3.2] },
];

export function formatHz(hz) {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

export function clampEqBands(bands) {
  const out = new Array(10).fill(0);
  for (let i = 0; i < 10; i++) {
    const v = Number(bands?.[i] ?? 0);
    out[i] = Math.max(-EQ_RANGE_DB, Math.min(EQ_RANGE_DB, Number.isFinite(v) ? v : 0));
  }
  return out;
}

export function bandsMatch(a, b, eps = 0.05) {
  if (!a || !b || a.length !== 10 || b.length !== 10) return false;
  for (let i = 0; i < 10; i++) {
    if (Math.abs((a[i] || 0) - (b[i] || 0)) > eps) return false;
  }
  return true;
}

class Biquad {
  constructor(hz, width, gainDb, sampleRate = 44100) {
    this.sampleRate = sampleRate;
    const a = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * hz) / sampleRate;
    const sin = Math.sin(w0);
    const cos = Math.cos(w0);
    const alpha = sin * Math.sinh((Math.LN2 / 2) * width * (w0 / sin));
    const a0 = 1 + alpha / a;
    this.b0 = (1 + alpha * a) / a0;
    this.b1 = (-2 * cos) / a0;
    this.b2 = (1 - alpha * a) / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha / a) / a0;
  }

  gainDbAt(hz) {
    const w = (2 * Math.PI * hz) / this.sampleRate;
    const sin1 = Math.sin(w);
    const cos1 = Math.cos(w);
    const sin2 = Math.sin(2 * w);
    const cos2 = Math.cos(2 * w);
    const numRe = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const numIm = this.b1 * sin1 + this.b2 * sin2;
    const denRe = 1 + this.a1 * cos1 + this.a2 * cos2;
    const denIm = this.a1 * sin1 + this.a2 * sin2;
    const num = numRe * numRe + numIm * numIm;
    const den = denRe * denRe + denIm * denIm;
    if (den <= 0 || num <= 0) return 0;
    return 10 * Math.log10(num / den);
  }
}

function bandWidths() {
  const octaves = EQ_BANDS.map((hz) => Math.log2(hz));
  return EQ_BANDS.map((_, i) => {
    const below = i > 0 ? octaves[i - 1] : octaves[i] - 3;
    const above = i + 1 < octaves.length ? octaves[i + 1] : octaves[i] + 1;
    return (octaves[i] - below) / 2 + (above - octaves[i]) / 2;
  });
}

function solveMatrix(matrix, rhs) {
  const n = 10;
  const m = matrix.map((row) => [...row]);
  const r = [...rhs];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    [m[col], m[pivot]] = [m[pivot], m[col]];
    [r[col], r[pivot]] = [r[pivot], r[col]];
    const lead = m[col][col];
    if (Math.abs(lead) < 1e-12) continue;
    for (let row = col + 1; row < n; row++) {
      const factor = m[row][col] / lead;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) m[row][k] -= factor * m[col][k];
      r[row] -= factor * r[col];
    }
  }
  const sol = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = r[row];
    for (let k = row + 1; k < n; k++) sum -= m[row][k] * sol[k];
    const lead = m[row][row];
    sol[row] = Math.abs(lead) < 1e-12 ? 0 : sum / lead;
  }
  return sol;
}

export function buildEqCurve(bandsDb, preampDb = 0, sampleRate = 44100) {
  const widths = bandWidths();
  const target = clampEqBands(bandsDb);
  let filters = [];

  if (!target.every((g) => Math.abs(g) <= FLAT_EPS)) {
    const unit = Array.from({ length: 10 }, () => new Array(10).fill(0));
    for (let j = 0; j < 10; j++) {
      const f = new Biquad(EQ_BANDS[j], widths[j], 1.0, sampleRate);
      for (let i = 0; i < 10; i++) {
        unit[i][j] = f.gainDbAt(EQ_BANDS[i]);
      }
    }
    let gains = [...target];
    for (let iter = 0; iter < 6; iter++) {
      filters = gains
        .map((g, i) => (Math.abs(g) > FLAT_EPS ? new Biquad(EQ_BANDS[i], widths[i], g, sampleRate) : null))
        .filter(Boolean);
      const residual = EQ_BANDS.map((hz, i) => {
        const played = filters.reduce((sum, f) => sum + f.gainDbAt(hz), 0);
        return played - target[i];
      });
      if (residual.every((res) => Math.abs(res) < 0.01)) break;
      const correction = solveMatrix(unit, residual);
      gains = gains.map((g, i) => Math.max(-SOLVED_LIMIT, Math.min(SOLVED_LIMIT, g - correction[i])));
    }
    filters = gains
      .map((g, i) => (Math.abs(g) > FLAT_EPS ? new Biquad(EQ_BANDS[i], widths[i], g, sampleRate) : null))
      .filter(Boolean);
  }

  return {
    preampDb: Math.max(-EQ_RANGE_DB, Math.min(EQ_RANGE_DB, Number(preampDb) || 0)),
    filters,
    dbAt(hz) {
      let db = this.preampDb;
      for (const f of this.filters) db += f.gainDbAt(hz);
      return db;
    },
  };
}

/** Draw the 20Hz - 20kHz solved Equalizer frequency response curve on a canvas */
export function drawEqCurve(canvas, { on = false, preampDb = 0, bandsDb = [] }, accentColor = '#1ed760') {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 560;
  const h = canvas.clientHeight || 110;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const padX = 12;
  const padY = 12;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const xOf = (hz) => padX + ((Math.log10(hz) - minLog) / (maxLog - minLog)) * plotW;
  const yOf = (db) => padY + ((EQ_RANGE_DB - Math.max(-EQ_RANGE_DB, Math.min(EQ_RANGE_DB, db))) / (2 * EQ_RANGE_DB)) * plotH;

  // Grid lines (-12, -6, 0, +6, +12 dB)
  ctx.lineWidth = 1;
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = Math.round(yOf(db)) + 0.5;
    ctx.strokeStyle = db === 0 ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.07)';
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(w - padX, y);
    ctx.stroke();
  }

  // Band vertical markers
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  for (const hz of EQ_BANDS) {
    const x = Math.round(xOf(hz)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, padY);
    ctx.lineTo(x, h - padY);
    ctx.stroke();
  }

  const curve = buildEqCurve(bandsDb, preampDb);
  const lineColor = on ? accentColor : 'rgba(255, 255, 255, 0.42)';

  // Filled area under curve relative to 0dB line
  const zeroY = yOf(0);
  ctx.beginPath();
  const steps = 140;
  for (let i = 0; i <= steps; i++) {
    const hz = Math.pow(10, minLog + (i / steps) * (maxLog - minLog));
    const x = xOf(hz);
    const y = yOf(curve.dbAt(hz));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Subtle fill
  ctx.lineTo(xOf(20000), zeroY);
  ctx.lineTo(xOf(20), zeroY);
  ctx.closePath();
  ctx.fillStyle = on ? `${accentColor}26` : 'rgba(255, 255, 255, 0.06)';
  ctx.fill();

  // Band control points
  for (let i = 0; i < EQ_BANDS.length; i++) {
    const x = xOf(EQ_BANDS[i]);
    const y = yOf((bandsDb[i] || 0) + preampDb);
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = lineColor;
    ctx.fill();
  }

  ctx.restore();
}
