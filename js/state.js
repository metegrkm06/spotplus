// Spotiplus Web - State Management & Event Bus

export class EventBus {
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
        console.error(`Error in listener for ${event}:`, e);
      }
    }
  }
}

export const events = new EventBus();

const DEFAULT_SETTINGS = {
  theme: 'dark', // 'dark' | 'light'
  accentColor: '#1ed760',
  playerBarVis: 'spectrum', // 'spectrum' | 'waveform' | 'off'
  verciStyle: 'fisheye-v2', // 'fisheye-v2' | 'apple-glow' | 'kinetic-bounce' | 'neon-capsule' | 'hologram-3d' | 'spotlight-stage' | 'brat' | 'vinyl-spin' | 'typewriter' | 'karaoke-bar' | 'aurora-wave' | 'editorial' | 'pulse-prism' | 'visual'
  verciPalette: 'auto', // 'auto' | 'verci' | 'cyan' | 'amber' | 'violet' | 'monochrome' | 'emerald' | 'ruby' | 'oled'
  verciBg: 'default', // 'default' | 'album' | 'black'
  verciBratBg: '#ffffff', // Brat mode background color (default white)
  verciBratText: '#000000', // Brat mode text color (default black)
  verciLineSpacing: 100, // line spacing multiplier % (70 to 160%)
  verciWordGlow: true, // glow effect on active words
  verciCompactMobile: true, // compact single-row controls on mobile
  verciReducedMotion: false, // reduce heavy animations for battery/accessibility
  defaultLyricsOffsetMs: 0, // global liner timing offset in ms
  lowRamMode: false, // optimize performance and use less RAM
  showLockscreenClock: true, // display clock widget in lockscreen
  verciFontSize: 100, // percentage (70 to 180%)
  verciBlurAmount: 28, // blur in px (0 to 60px)
  verciShowEmojis: true, // show emoji mood icons on words
  verciShowTrackBanner: true, // show track header banner
  verciShowProviderIsland: true, // show provider selector pill
  verciShowOffset: true, // show timing offset controls
  verciShowPipButton: true, // show Picture-in-Picture button in Lyrics++ header
  preferredLyricsProvider: 'auto', // 'auto' | 'Apple Music TTML' | 'Binimum' | 'Kugou KRC' | 'NetEase YRC' | 'NetEase Karaoke' | 'LRCLib Word' | 'Portato QQ' | 'Legato Kugou' | 'Unison' | 'Cadence Word' | 'Polaris Syllable' | 'QQ Music' | 'LRCLib'
  eqOn: false,
  eqPreampDb: 0,
  eqBandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  eqBalance: 0,
  eqMono: false,
  eqUserPresets: [], // [{ name, preampDb, bandsDb }]
  volume: 0.8,
  clientId: '', // empty = SpotiPlus's shared Client ID
  deviceName: 'SpotiPlus Web', // custom playback device name
};

function loadSettings() {
  try {
    const saved = localStorage.getItem('spotiplus_settings');
    if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
  } catch (e) {
    console.warn('Failed to load settings', e);
  }
  return { ...DEFAULT_SETTINGS };
}

const initialSettings = loadSettings();

export const state = {
  currentPage: { type: 'home', id: null },
  history: [{ type: 'home', id: null }],
  historyIndex: 0,

  auth: {
    status: 'disconnected', // 'disconnected' | 'connected'
    user: null, // { id, displayName, product, country, avatarUrl }
  },

  playback: {
    isPlaying: false,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    volume: typeof initialSettings.volume === 'number' ? initialSettings.volume : 0.8,
    isMuted: false,
    shuffle: false,
    repeat: 'off', // 'off' | 'context' | 'track'
    deviceId: null, // this browser's Spotify Connect device
    activeDeviceId: null, // whichever device currently plays
    contextUri: null,
    tint: '#1ed760',
  },

  queue: {
    current: null,
    next: [],
  },

  // uri -> boolean (saved in "Liked Songs")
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

export function saveSettings() {
  try {
    if (typeof state.playback?.volume === 'number') {
      state.settings.volume = state.playback.volume;
    }
    localStorage.setItem('spotiplus_settings', JSON.stringify(state.settings));
    events.emit('settings:changed', state.settings);
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

export function navigateTo(type, id = null) {
  const next = { type, id };
  if (state.currentPage.type === type && state.currentPage.id === id && type !== 'search') return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(next);
  state.historyIndex = state.history.length - 1;
  state.currentPage = next;
  events.emit('navigation:changed', next);
}

export function navigateBack() {
  if (state.historyIndex > 0) {
    state.historyIndex--;
    state.currentPage = state.history[state.historyIndex];
    events.emit('navigation:changed', state.currentPage);
  }
}

export function navigateForward() {
  if (state.historyIndex < state.history.length - 1) {
    state.historyIndex++;
    state.currentPage = state.history[state.historyIndex];
    events.emit('navigation:changed', state.currentPage);
  }
}

export function toast(message, kind = 'info', ms = 5000) {
  events.emit('toast', { message, kind, ms });
}
