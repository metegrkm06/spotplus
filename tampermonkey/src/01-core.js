// ============================================================================
// SpotiPlus Web - Lyrics++ Userscript Core
// GM-backed localStorage shim, event bus, app state, settings & UI helpers
// ============================================================================

const __spPageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;

// --- GM-backed localStorage shim --------------------------------------------
// The engines below use synchronous localStorage for settings, per-track
// offsets, provider preferences and the LRU lyrics cache. Tampermonkey's
// GM_getValue / GM_setValue are synchronous, so we shadow localStorage with a
// compatible facade that persists under the "spus_" prefix.
const __spRealStorage = (() => {
  try {
    const s = window.localStorage;
    const probe = '__spus_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
})();

const __spGmGet = typeof GM_getValue === 'function' ? GM_getValue : null;
const __spGmSet = typeof GM_setValue === 'function' ? GM_setValue : null;
const __spGmDel = typeof GM_deleteValue === 'function' ? GM_deleteValue : null;
const __spGmPrefix = 'spus_';
const __spMemStore = new Map();

function __spStoreGet(key) {
  if (__spGmGet) {
    try {
      const v = __spGmGet(__spGmPrefix + key, null);
      return v === null || v === undefined ? null : String(v);
    } catch {
      return null;
    }
  }
  if (__spRealStorage) {
    try {
      const v = __spRealStorage.getItem(__spGmPrefix + key);
      if (v !== null) return v;
    } catch {}
  }
  return __spMemStore.has(key) ? __spMemStore.get(key) : null;
}

function __spStoreSet(key, value) {
  const str = String(value);
  if (__spGmSet) {
    try {
      __spGmSet(__spGmPrefix + key, str);
      return;
    } catch {}
  }
  if (__spRealStorage) {
    try {
      __spRealStorage.setItem(__spGmPrefix + key, str);
      return;
    } catch {}
  }
  __spMemStore.set(key, str);
}

function __spStoreDel(key) {
  if (__spGmDel) {
    try {
      __spGmDel(__spGmPrefix + key);
      return;
    } catch {}
  }
  if (__spRealStorage) {
    try {
      __spRealStorage.removeItem(__spGmPrefix + key);
      return;
    } catch {}
  }
  __spMemStore.delete(key);
}

const localStorage = {
  getItem(key) {
    return __spStoreGet(String(key));
  },
  setItem(key, value) {
    __spStoreSet(String(key), value);
  },
  removeItem(key) {
    __spStoreDel(String(key));
  },
  clear() {
    for (const k of [...__spMemStore.keys()]) __spStoreDel(k);
  },
  key(i) {
    return [...__spMemStore.keys()][i] ?? null;
  },
  get length() {
    return __spMemStore.size;
  },
};

// --- Event bus ---------------------------------------------------------------
class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(callback);
    return () => this.off(event, callback);
  }

  off(event, callback) {
    this.listeners.get(event)?.delete(callback);
  }

  emit(event, data) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) {
      try {
        cb(data);
      } catch (e) {
        console.error(`[Lyrics++] Error in listener for ${event}:`, e);
      }
    }
  }
}

const events = new EventBus();

// --- Settings & app state ----------------------------------------------------
const DEFAULT_SETTINGS = {
  theme: 'dark',
  accentColor: '#1ed760',
  playerBarVis: 'spectrum',
  verciStyle: 'fisheye-v2',
  verciPalette: 'auto',
  verciBg: 'default',
  verciBratBg: '#ffffff',
  verciBratText: '#000000',
  verciLineSpacing: 100,
  verciWordGlow: true,
  verciCompactMobile: true,
  verciReducedMotion: false,
  defaultLyricsOffsetMs: 0,
  lowRamMode: false,
  showLockscreenClock: true,
  verciFontSize: 100,
  verciBlurAmount: 28,
  verciShowEmojis: true,
  verciShowTrackBanner: true,
  verciShowProviderIsland: true,
  verciShowOffset: true,
  verciShowPipButton: true,
  preferredLyricsProvider: 'auto',
  eqOn: false,
  eqPreampDb: 0,
  eqBandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  eqBalance: 0,
  eqMono: false,
  eqUserPresets: [],
  volume: 0.8,
  clientId: '',
  deviceName: 'SpotiPlus Web',
};

function loadSettings() {
  try {
    const saved = localStorage.getItem('spotiplus_settings');
    if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
  } catch (e) {
    console.warn('[Lyrics++] Failed to load settings', e);
  }
  return { ...DEFAULT_SETTINGS };
}

const initialSettings = loadSettings();

const state = {
  currentPage: { type: 'home', id: null },
  history: [{ type: 'home', id: null }],
  historyIndex: 0,

  auth: {
    status: 'disconnected',
    user: null,
  },

  playback: {
    isPlaying: false,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    volume: typeof initialSettings.volume === 'number' ? initialSettings.volume : 0.8,
    isMuted: false,
    shuffle: false,
    repeat: 'off',
    deviceId: null,
    activeDeviceId: null,
    contextUri: null,
    tint: '#1ed760',
  },

  queue: {
    current: null,
    next: [],
  },

  liked: new Map(),

  ui: {
    verciOpen: false,
    miniPlayerOpen: false,
    milkdropOpen: false,
    activeFilter: 'all',
    searchQuery: '',
  },

  settings: initialSettings,

  library: {
    playlists: [],
    albums: [],
    artists: [],
    shows: [],
  },
};

function saveSettings() {
  try {
    if (typeof state.playback?.volume === 'number') {
      state.settings.volume = state.playback.volume;
    }
    localStorage.setItem('spotiplus_settings', JSON.stringify(state.settings));
    events.emit('settings:changed', state.settings);
  } catch (e) {
    console.error('[Lyrics++] Failed to save settings:', e);
  }
}

function toast(message, kind = 'info', ms = 5000) {
  events.emit('toast', { message, kind, ms });
}

// --- Formatting & image helpers (from views.js) ------------------------------
const PLACEHOLDER =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><rect width='300' height='300' fill='%231d2127'/><text x='150' y='168' font-size='90' text-anchor='middle' fill='%236e7784'>\u266a</text></svg>";

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function getPlaylistCustomCover(playlistId) {
  if (!playlistId) return null;
  try {
    return localStorage.getItem(`spotiplus_playlist_cover_${playlistId}`) || null;
  } catch {
    return null;
  }
}

function pickImage(images, min = 300, playlistId = null) {
  if (playlistId) {
    const custom = getPlaylistCustomCover(playlistId);
    if (custom) return custom;
  }
  if (!images?.length) return PLACEHOLDER;
  const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sorted.find((i) => (i.width || 0) >= min) || sorted[sorted.length - 1]).url;
}

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// Robust album-art color extractor: tries CORS-enabled <img> first (Spotify's
// image CDN allows it) and falls back to a GM_xmlhttpRequest blob fetch if the
// canvas would be tainted or the CDN blocks anonymous requests.
function extractColorsFromImage(imgUrl) {
  return new Promise((resolve) => {
    if (!imgUrl) return resolve(null);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const analyze = (img) => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 32, 32);
        const data = ctx.getImageData(0, 0, 32, 32).data;
        let bestR = 251,
          bestG = 110,
          bestB = 144;
        let maxSaturation = -1;

        for (let i = 0; i < data.length; i += 16) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          const max = Math.max(r, g, b) / 255;
          const min = Math.min(r, g, b) / 255;
          const delta = max - min;
          const lightness = (max + min) / 2;
          const saturation = max === 0 ? 0 : delta / max;

          if (saturation > 0.35 && lightness > 0.25 && lightness < 0.85) {
            const score = saturation * 1.5 + (0.5 - Math.abs(lightness - 0.55));
            if (score > maxSaturation) {
              maxSaturation = score;
              bestR = r;
              bestG = g;
              bestB = b;
            }
          }
        }
        finish({
          name: 'Album Art Vibrant',
          highlight: `rgb(${bestR}, ${bestG}, ${bestB})`,
          glow: `rgba(${bestR}, ${bestG}, ${bestB}, 0.55)`,
          dim: 'rgba(255, 255, 255, 0.32)',
          aura: `radial-gradient(circle at 50% 20%, rgba(${bestR}, ${bestG}, ${bestB}, 0.25) 0%, rgba(10, 10, 14, 0) 70%)`,
        });
      } catch {
        finish(null);
      }
    };

    const load = (src, cors, onFail) => {
      const img = new Image();
      if (cors) img.crossOrigin = 'anonymous';
      img.onload = () => analyze(img);
      img.onerror = () => onFail();
      img.src = src;
    };

    load(imgUrl, true, async () => {
      try {
        const blob = await gmFetchBlob(imgUrl, { timeout: 6000 });
        const objUrl = URL.createObjectURL(blob);
        setTimeout(() => URL.revokeObjectURL(objUrl), 15000);
        load(objUrl, false, () => finish(null));
      } catch {
        finish(null);
      }
    });
  });
}
