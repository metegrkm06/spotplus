// Spotifast Web - State Management & Event Bus
// Faithful to Spotifast's Rust architecture (src/model.rs, src/settings.rs, src/app.rs)

export class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
    return () => this.off(event, callback);
  }

  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(callback);
    }
  }

  emit(event, data) {
    if (this.listeners.has(event)) {
      for (const cb of this.listeners.get(event)) {
        try {
          cb(data);
        } catch (e) {
          console.error(`Error in event listener for ${event}:`, e);
        }
      }
    }
  }
}

export const events = new EventBus();

// Settings defaults based on Spotifast src/settings.rs
const DEFAULT_SETTINGS = {
  theme: 'dark', // 'dark' | 'light' | 'custom'
  accentColor: '#1ed760',
  playerBarVis: 'spectrum', // 'spectrum' | 'waveform' | 'glow' | 'off'
  playerBarVisClick: true,
  audioQuality: 'very_high', // 'normal' | 'high' | 'very_high'
  volumeNormalization: true,
  winampScale: 2, // 1 | 2 | 3
  winampShaded: false,
  eqOpen: true,
  eqShaded: false,
  eqEnabled: true,
  playlistOpen: true,
  playlistShaded: false,
  playlistHeight: 116,
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // dB (-12 to +12)
  eqPreamp: 0,
  clientId: 'd420a117a32841c2b3474932e49fb54b', // Default Web Client ID
  demoMode: true, // Default to true so app works immediately out of the box
};

function loadSettings() {
  try {
    const saved = localStorage.getItem('spotifast_settings');
    if (saved) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
    }
  } catch (e) {
    console.warn('Failed to load settings from localStorage', e);
  }
  return { ...DEFAULT_SETTINGS };
}

export const state = {
  // Navigation & Page Stack
  currentPage: { type: 'home', id: null },
  history: [{ type: 'home', id: null }],
  historyIndex: 0,

  // User & Authentication
  auth: {
    status: 'demo', // 'disconnected' | 'connecting' | 'connected' | 'demo'
    user: {
      id: 'demo',
      displayName: 'Carmine',
      product: 'premium',
      country: 'DE',
      avatarUrl: 'https://picsum.photos/seed/spotifast1/300/300'
    },
    accessToken: null,
    tokenExpiresAt: 0,
    refreshToken: null
  },

  // Playback State
  playback: {
    isPlaying: false,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    volume: 0.8,
    isMuted: false,
    shuffle: false,
    repeat: 'off', // 'off' | 'context' | 'track'
    activeDeviceId: 'web-local',
    devices: [
      { id: 'web-local', name: 'Spotifast Web (This Browser)', type: 'Computer', is_active: true }
    ],
    tint: '#1ed760', // Soft accent extracted from album art
  },

  // Queue & Context
  queue: {
    current: null,
    next: [],
    history: [],
    contextUri: null,
  },

  // Liked Tracks Map: uri -> boolean
  liked: new Map(),

  // UI Modes
  ui: {
    miniPlayerOpen: false, // Winamp mode
    milkdropOpen: false,   // Fullscreen visualizer
    sidebarCollapsed: false,
    queueDrawerOpen: false,
    lyricsDrawerOpen: false,
    devicesModalOpen: false,
    activeFilter: 'all',   // 'all' | 'playlists' | 'artists' | 'albums'
    searchQuery: '',
    searchFilter: 'all',
  },

  // Persisted Settings
  settings: loadSettings(),

  // Library Cache
  library: {
    playlists: [],
    albums: [],
    artists: [],
    podcasts: [],
  }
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
  const newPage = { type, id };
  if (
    state.currentPage.type === newPage.type &&
    state.currentPage.id === newPage.id
  ) {
    return;
  }

  // Truncate forward history if navigating from middle
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(newPage);
  state.historyIndex = state.history.length - 1;
  state.currentPage = newPage;

  events.emit('navigation:changed', state.currentPage);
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
