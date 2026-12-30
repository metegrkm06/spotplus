// Spotiplus Web - Playback controller
// Real playback through the Spotify Web Playback SDK (this browser appears as the
// "Spotiplus Web" Spotify Connect device) and the Web API player endpoints, so it
// can also control playback on your phone, speakers or desktop apps.

import { state, events, toast } from './state.js';
import { spotify, uriId } from './spotify-api.js';
import { buildEqCurve } from './eq-engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REPEAT = ['off', 'context', 'track'];

export function normalizeTrack(t) {
  if (!t) return null;
  const album = t.album || t.show || {};
  return {
    id: t.id || uriId(t.uri),
    uri: t.uri,
    name: t.name,
    type: t.type || 'track',
    duration_ms: t.duration_ms,
    explicit: !!t.explicit,
    artists: (t.artists || (t.show ? [{ name: t.show.name, uri: t.show.uri }] : [])).map((a) => ({
      id: a.id || uriId(a.uri),
      name: a.name,
      uri: a.uri,
    })),
    album: {
      id: album.id || uriId(album.uri),
      name: album.name,
      uri: album.uri,
      images: album.images || [],
    },
  };
}

class PlaybackController {
  constructor() {
    this.anchorPos = 0;
    this.anchorTs = performance.now();
    this.tickTimer = null;
    this.pollTimer = null;
    this.volTimer = null;
    this.lastTrackUri = null;
    this.preMuteVolume = 0.8;
    this.seeding = false;
  }

  start() {
    events.on('player:state', (s) => this._fromSdk(s));
    events.on('player:ready', async (deviceId) => {
      // Make this browser an addressable device without interrupting anything.
      try {
        const devices = await spotify.devices();
        if (!devices.some((d) => d.is_active)) await spotify.transfer(deviceId, false);
      } catch {
        /* user can pick a device manually */
      }
      this.poll();
    });
    events.on('player:error', ({ kind, message }) => {
      const hint = kind === 'account' ? ' (Spotify Premium is required for in-browser playback)' : '';
      toast(`Player ${kind} error: ${message}${hint}`, 'error', 9000);
    });

    this._initMediaSession();
    this.tickTimer = setInterval(() => this._tick(), 250);
    this.pollTimer = setInterval(() => this.poll(), 5000);
    this.poll();
  }

  _initMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const bind = (action, fn) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {}
    };
    bind('play', () => this.resume());
    bind('pause', () => this.pause());
    bind('previoustrack', () => this.previous());
    bind('nexttrack', () => this.next());
    bind('seekto', (details) => {
      if (typeof details?.seekTime === 'number') {
        this.seek(details.seekTime * 1000);
      }
    });
  }

  _updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.playbackState = state.playback.isPlaying ? 'playing' : 'paused';
      if (!track) return;
      const artwork = (track.album?.images || []).map((img) => ({
        src: img.url,
        sizes: img.width && img.height ? `${img.width}x${img.height}` : '300x300',
        type: 'image/jpeg',
      }));
      ms.metadata = new MediaMetadata({
        title: track.name || 'SpotiPlus Web',
        artist: track.artists?.map((a) => a.name).join(', ') || '',
        album: track.album?.name || '',
        artwork,
      });
    } catch {}
  }

  stop() {
    clearInterval(this.tickTimer);
    clearInterval(this.pollTimer);
  }

  // ---------- State sync ----------
  _setPosition(ms) {
    state.playback.positionMs = ms;
    this.anchorPos = ms;
    this.anchorTs = performance.now();
    events.emit('playback:progress', { positionMs: ms, durationMs: state.playback.durationMs });
  }

  _tick() {
    const p = state.playback;
    if (!p.isPlaying || !p.currentTrack) return;
    const pos = Math.min(p.durationMs || Infinity, this.anchorPos + (performance.now() - this.anchorTs));
    p.positionMs = pos;
    events.emit('playback:progress', { positionMs: pos, durationMs: p.durationMs });
  }

  _applyTrack(track) {
    state.playback.currentTrack = track;
    state.playback.durationMs = track?.duration_ms || 0;
    if (track && track.uri !== this.lastTrackUri) {
      this.lastTrackUri = track.uri;
      this._updateMediaSession(track);
      events.emit('playback:track', track);
      this.refreshQueue();
      if (track.type === 'track') {
        spotify.checkSaved([track.uri]).then((m) => {
          for (const [u, v] of Object.entries(m)) state.liked.set(u, v);
          events.emit('playback:state', { isPlaying: state.playback.isPlaying, track });
        });
      }
    }
  }

  _syncMediaSessionState() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state.playback.isPlaying ? 'playing' : 'paused';
    } catch {}
  }

  _fromSdk(s) {
    if (!s) return;
    const p = state.playback;
    const t = s.track_window?.current_track;
    p.isPlaying = !s.paused;
    p.shuffle = s.shuffle;
    p.repeat = REPEAT[s.repeat_mode] || 'off';
    p.contextUri = s.context?.uri || null;
    p.activeDeviceId = p.deviceId;
    this._setPosition(s.position);
    if (t) this._applyTrack(normalizeTrack(t));
    this._syncMediaSessionState();
    events.emit('playback:state', { isPlaying: p.isPlaying, track: p.currentTrack });
  }

  async poll() {
    try {
      const t0 = performance.now();
      const s = await spotify.playerState();
      const rtt = performance.now() - t0;
      if (!s) return;
      const p = state.playback;
      const wasPlaying = p.isPlaying;
      const prevTrackUri = p.currentTrack?.uri;
      p.isPlaying = !!s.is_playing;
      p.shuffle = !!s.shuffle_state;
      p.repeat = s.repeat_state || 'off';
      p.contextUri = s.context?.uri || null;
      if (s.device) {
        p.activeDeviceId = s.device.id;
        if (typeof s.device.volume_percent === 'number' && !this.volTimer) {
          p.volume = s.device.volume_percent / 100;
          events.emit('playback:volume', { volume: p.volume, isMuted: p.isMuted });
        }
      }
      if (s.item) this._applyTrack(normalizeTrack(s.item));
      this._syncMediaSessionState();

      // Prefer exact 0ms hardware clock from local Web Playback SDK when active
      let sdkPos = null;
      if (spotify.player && (!p.deviceId || p.activeDeviceId === p.deviceId)) {
        try {
          const localState = await spotify.player.getCurrentState();
          if (localState && localState.track_window?.current_track) {
            sdkPos = localState.position;
          }
        } catch {
          /* ignore */
        }
      }

      if (sdkPos !== null) {
        this._setPosition(sdkPos);
      } else {
        const rawProgress = s.progress_ms || 0;
        const compensated = p.isPlaying ? rawProgress + Math.round(rtt * 0.65) : rawProgress;
        const currentExtrapolated = p.isPlaying
          ? this.anchorPos + (performance.now() - this.anchorTs)
          : this.anchorPos;
        const trackChanged = p.currentTrack?.uri !== prevTrackUri;
        const playStateChanged = p.isPlaying !== wasPlaying;
        // Only snap clock on external Connect poll if drift > 650ms or state/track changed
        if (trackChanged || playStateChanged || !p.isPlaying || Math.abs(currentExtrapolated - compensated) > 650) {
          this._setPosition(compensated);
        }
      }

      events.emit('playback:state', { isPlaying: p.isPlaying, track: p.currentTrack });
    } catch (e) {
      if (e.status === 401 || e.status === 403) return; // surfaced elsewhere
      console.debug('poll failed', e);
    }
  }

  async refreshQueue(emitEvent = true) {
    try {
      const q = await spotify.queueInfo();
      state.queue.current = normalizeTrack(q.currently_playing);
      state.queue.next = (q.queue || []).map(normalizeTrack).filter(Boolean);
      if (emitEvent) events.emit('queue:changed');
    } catch {
      /* queue is optional */
    }
  }

  // ---------- Commands ----------
  async command(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e.status === 404 && state.playback.deviceId) {
        try {
          await spotify.transfer(state.playback.deviceId, false);
          state.playback.activeDeviceId = state.playback.deviceId;
          await sleep(700);
          return await fn();
        } catch (e2) {
          e = e2;
        }
      }
      if (e.status === 403) toast(`Spotify refused this action: ${e.message}`, 'error');
      else if (e.status === 404) {
        const myDev = (state.settings.deviceName || '').trim() || 'SpotiPlus Web';
        toast(`No active Spotify device. Open the device menu and pick "${myDev}".`, 'error');
      }
      else toast(`Playback error: ${e.message}`, 'error');
      throw e;
    }
  }

  async _afterCommand() {
    await sleep(400);
    await this.poll();
  }

  playContext(contextUri, offsetUri, totalTracks = 0) {
    spotify.activateElement();
    let offset = offsetUri;
    if (offset === undefined && state.playback.shuffle && totalTracks > 1) {
      offset = Math.floor(Math.random() * totalTracks);
    }
    return this.command(() => spotify.play({ contextUri, offset })).then(() => this._afterCommand());
  }

  shuffleArray(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  playUris(uris, index = 0, { respectShuffle = false } = {}) {
    spotify.activateElement();
    let list = uris;
    let startIdx = index;
    if (respectShuffle && state.playback.shuffle && list.length > 1) {
      list = this.shuffleArray(list);
      startIdx = 0;
    }
    const window_ = list.slice(startIdx, startIdx + 100);
    return this.command(() => spotify.play({ uris: window_ })).then(() => this._afterCommand());
  }

  async shufflePlayContext(contextUri, totalTracks = 0) {
    spotify.activateElement();
    state.playback.shuffle = true;
    events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    await this.command(() => spotify.setShuffle(true)).catch(() => {});
    const offset = totalTracks > 1 ? Math.floor(Math.random() * totalTracks) : undefined;
    return this.command(() => spotify.play({ contextUri, offset })).then(() => this._afterCommand());
  }

  async shufflePlayUris(uris) {
    if (!uris?.length) return;
    spotify.activateElement();
    state.playback.shuffle = true;
    events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    await this.command(() => spotify.setShuffle(true)).catch(() => {});
    const shuffled = this.shuffleArray(uris).slice(0, 100);
    return this.command(() => spotify.play({ uris: shuffled })).then(() => this._afterCommand());
  }

  playTrack(track) {
    return this.playUris([track.uri]);
  }

  pause() {
    state.playback.isPlaying = false;
    this._syncMediaSessionState();
    events.emit('playback:state', { isPlaying: false, track: state.playback.currentTrack });
    return this.command(() => spotify.pause()).then(() => this._afterCommand()).catch(() => {});
  }

  resume() {
    spotify.activateElement();
    state.playback.isPlaying = true;
    this._syncMediaSessionState();
    this._setPosition(state.playback.positionMs);
    events.emit('playback:state', { isPlaying: true, track: state.playback.currentTrack });
    return this.command(() => spotify.play()).then(() => this._afterCommand()).catch(() => {});
  }

  toggle() {
    return state.playback.isPlaying ? this.pause() : this.resume();
  }

  next() {
    return this.command(() => spotify.next()).then(() => this._afterCommand()).catch(() => {});
  }

  previous() {
    if (state.playback.positionMs > 3000) return this.seek(0);
    return this.command(() => spotify.previous()).then(() => this._afterCommand()).catch(() => {});
  }

  seek(ms) {
    this._setPosition(ms);
    events.emit('playback:progress', { positionMs: ms, durationMs: state.playback.durationMs });
    return this.command(() => spotify.seek(ms)).catch(() => {});
  }

  setVolume(volume) {
    volume = Math.max(0, Math.min(1, volume));
    state.playback.volume = volume;
    if (volume > 0) state.playback.isMuted = false;
    events.emit('playback:volume', { volume, isMuted: state.playback.isMuted });
    clearTimeout(this.volTimer);
    this.volTimer = setTimeout(() => {
      this.volTimer = null;
      spotify.setVolume(volume * 100).catch(() => {});
    }, 150);
  }

  setMuted(muted) {
    if (muted) {
      this.preMuteVolume = state.playback.volume || 0.8;
      state.playback.isMuted = true;
      state.playback.volume = 0;
      spotify.setVolume(0).catch(() => {});
    } else {
      state.playback.isMuted = false;
      this.setVolume(this.preMuteVolume);
    }
    events.emit('playback:volume', { volume: state.playback.volume, isMuted: muted });
  }

  toggleShuffle() {
    const on = !state.playback.shuffle;
    state.playback.shuffle = on;
    events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    return this.command(() => spotify.setShuffle(on)).catch(() => {});
  }

  cycleRepeat() {
    const order = ['off', 'context', 'track'];
    const nextMode = order[(order.indexOf(state.playback.repeat) + 1) % 3];
    state.playback.repeat = nextMode;
    events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    return this.command(() => spotify.setRepeat(nextMode)).catch(() => {});
  }

  async toggleLike(track = state.playback.currentTrack) {
    if (!track || track.type !== 'track') return;
    const now = !state.liked.get(track.uri);
    try {
      await spotify.setSaved(track.uri, now);
      toast(now ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'info', 2500);
    } catch (e) {
      toast(`Could not update Liked Songs: ${e.message}`, 'error');
    }
    events.emit('playback:state', { isPlaying: state.playback.isPlaying, track: state.playback.currentTrack });
    events.emit('liked:changed', { uri: track.uri, liked: state.liked.get(track.uri) });
  }

  // ---------- Visualizer feed ----------
  // Spotify streams are DRM protected, so browsers cannot read the real audio samples.
  // The visualizers are driven by a beat-synchronised animation while music plays,
  // shaped by the active Equalizer response curve when EQ is enabled.
  _getEqCurveMult(binIdx, totalBins) {
    if (!state.settings.eqOn) return 1;
    const key = `${state.settings.eqPreampDb}:${(state.settings.eqBandsDb || []).join(',')}`;
    if (this._eqCurveKey !== key) {
      this._eqCurveKey = key;
      this._eqCurve = buildEqCurve(state.settings.eqBandsDb || [], state.settings.eqPreampDb || 0);
      this._eqWeights = new Float32Array(totalBins);
      const minLog = Math.log10(20);
      const maxLog = Math.log10(20000);
      for (let i = 0; i < totalBins; i++) {
        const hz = Math.pow(10, minLog + (i / (totalBins - 1)) * (maxLog - minLog));
        const db = this._eqCurve.dbAt(hz);
        this._eqWeights[i] = Math.max(0.2, Math.min(2.4, Math.pow(10, db / 24)));
      }
    }
    return this._eqWeights?.[binIdx] ?? 1;
  }

  getFrequencyData() {
    const out = new Uint8Array(256);
    if (!state.playback.isPlaying) return out;
    const t = performance.now() / 1000;
    const beat = Math.pow(0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2.1), 3);
    for (let i = 0; i < out.length; i++) {
      const shape = Math.exp(-i / 70);
      const wob = 0.55 + 0.45 * Math.sin(t * (1.3 + (i % 7) * 0.37) + i * 0.9);
      const eqMult = this._getEqCurveMult(i, out.length);
      const v = (shape * (0.35 + 0.65 * beat * (i < 24 ? 1 : 0.6)) * wob + Math.random() * 0.06 * shape) * eqMult;
      out[i] = Math.max(0, Math.min(255, v * 255 * 1.15));
    }
    return out;
  }

  getTimeDomainData() {
    const out = new Uint8Array(512);
    out.fill(128);
    if (!state.playback.isPlaying) return out;
    const t = performance.now() / 1000;
    for (let i = 0; i < out.length; i++) {
      const x = i / out.length;
      const v =
        Math.sin(x * 18 + t * 6) * 0.45 +
        Math.sin(x * 47 - t * 9) * 0.25 +
        Math.sin(x * 5 + t * 2.2) * 0.2;
      out[i] = 128 + v * 80;
    }
    return out;
  }
}

export const audio = new PlaybackController();
