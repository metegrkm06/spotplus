// SpotiPlus Web - Sleep Timer (auto-pause after 5/10/15/30/45/60 min or end of track)
import { state, events, toast } from './state.js';
import { audio } from './audio-engine.js';

class SleepTimer {
  constructor() {
    this.mode = 'off'; // 'off' | 'end' | number (minutes)
    this.endTime = 0;
    this.interval = null;
    this.trackUnsub = null;
  }

  setMinutes(minutes) {
    this.cancel(true);
    if (!minutes || minutes <= 0) {
      this._emit();
      return;
    }
    this.mode = minutes;
    this.endTime = Date.now() + minutes * 60 * 1000;
    this.interval = setInterval(() => this._tick(), 1000);
    toast(`Sleep timer set for ${minutes} min`, 'info', 2500);
    this._emit();
  }

  setEndOfTrack() {
    this.cancel(true);
    this.mode = 'end';
    this.endTime = 0;
    const startUri = state.playback.currentTrack?.uri || null;
    this.trackUnsub = events.on('playback:track', (track) => {
      if (this.mode !== 'end') return;
      if (track?.uri && track.uri !== startUri) {
        this._trigger('Sleep timer: end of track reached');
      }
    });
    toast('Sleep timer set for end of song', 'info', 2500);
    this._emit();
  }

  cancel(silent = false) {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.trackUnsub) {
      this.trackUnsub();
      this.trackUnsub = null;
    }
    const wasActive = this.mode !== 'off';
    this.mode = 'off';
    this.endTime = 0;
    if (!silent && wasActive) {
      toast('Sleep timer turned off', 'info', 2000);
    }
    if (!silent) this._emit();
  }

  _tick() {
    if (typeof this.mode !== 'number') return;
    if (Date.now() >= this.endTime) {
      this._trigger('Sleep timer finished — playback paused');
    } else {
      this._emit();
    }
  }

  _trigger(msg) {
    this.cancel(true);
    audio.pause();
    toast(msg, 'info', 4000);
    this._emit();
  }

  getRemainingMs() {
    if (typeof this.mode !== 'number') return 0;
    return Math.max(0, this.endTime - Date.now());
  }

  getLabel() {
    if (this.mode === 'off') return 'Off';
    if (this.mode === 'end') return 'End of song';
    const ms = this.getRemainingMs();
    const totalSec = Math.ceil(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  _emit() {
    events.emit('sleep:changed', {
      mode: this.mode,
      remainingMs: this.getRemainingMs(),
      label: this.getLabel(),
    });
  }
}

export const sleepTimer = new SleepTimer();
