// Spotifast Web - State Management & Event Bus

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
  verciStyle: 'fisheye-v2', // 'fisheye-v2' | 'visual' | 'ship' | 'fisheye' | 'fisheye-visual'
  verciPalette: 'auto', // 'auto' | 'verci' | 'cyan' | 'amber' | 'violet'
  clientId: '', // empty = Spotifast's shared Client ID
};

function loadSettings() {
  try {
    const saved = localStorage.getItem('spotifast_settings');
    if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
  } catch (e) {
    console.warn('Failed to load settings', e);
  }
  return { ...DEFAULT_SETTINGS };
}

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
    volume: 0.8,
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

  settings: loadSettings(),

  library: {
    playlists: [],
    albums: [],
    artists: [],
    shows: [],
  },
};

export function saveSettings() {
  try {
    localStorage.setItem('spotifast_settings', JSON.stringify(state.settings));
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
