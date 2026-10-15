// Spotifast Web - Audio Engine & Web Audio DSP
// Implements 10-band Graphic Equalizer, AnalyserNode, AudioContext & Synth Fallback

import { state, events } from './state.js';

export const EQ_FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];

export class AudioEngine {
  constructor() {
    this.audioElement = new Audio();
    this.audioElement.crossOrigin = 'anonymous';
    this.audioElement.preload = 'auto';

    this.ctx = null;
    this.sourceNode = null;
    this.preampGain = null;
    this.eqFilters = [];
    this.analyser = null;
    this.masterGain = null;

    this.isSynthPlaying = false;
    this.synthInterval = null;
    this.synthNodes = [];

    this._setupAudioElementListeners();
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      // Create AnalyserNode (matching Spotifast FFT_SAMPLES = 512)
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.75;

      // Preamp gain (-12dB to +12dB)
      this.preampGain = this.ctx.createGain();
      this.preampGain.gain.value = 1.0;

      // Master gain
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = state.playback.isMuted ? 0 : state.playback.volume;

      // 10-band Equalizer filters (peaking)
      this.eqFilters = EQ_FREQUENCIES.map((freq) => {
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.4;
        filter.gain.value = 0;
        return filter;
      });

      // Connect HTML5 Audio element through Web Audio graph
      try {
        this.sourceNode = this.ctx.createMediaElementSource(this.audioElement);
        // source -> preamp -> eq0 -> eq1 -> ... -> eq9 -> analyser -> masterGain -> destination
        let lastNode = this.sourceNode;
        lastNode.connect(this.preampGain);
        lastNode = this.preampGain;

        for (const filter of this.eqFilters) {
          lastNode.connect(filter);
          lastNode = filter;
        }

        lastNode.connect(this.analyser);
        this.analyser.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
      } catch (e) {
        console.warn('Could not hook media element to Web Audio (cross-origin or already hooked):', e);
      }

      this.applySavedEqualizer();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  _setupAudioElementListeners() {
    this.audioElement.addEventListener('timeupdate', () => {
      if (!this.isSynthPlaying) {
        state.playback.positionMs = Math.floor(this.audioElement.currentTime * 1000);
        events.emit('playback:progress', {
          positionMs: state.playback.positionMs,
          durationMs: state.playback.durationMs
        });
      }
    });

    this.audioElement.addEventListener('durationchange', () => {
      if (!this.isSynthPlaying && this.audioElement.duration && !isNaN(this.audioElement.duration)) {
        state.playback.durationMs = Math.floor(this.audioElement.duration * 1000);
        events.emit('playback:progress', {
          positionMs: state.playback.positionMs,
          durationMs: state.playback.durationMs
        });
      }
    });

    this.audioElement.addEventListener('ended', () => {
      events.emit('playback:ended');
    });

    this.audioElement.addEventListener('error', (err) => {
      console.warn('Audio element error, falling back to synth engine:', err);
      if (state.playback.isPlaying) {
        this.playSynthesizer();
      }
    });
  }

  applySavedEqualizer() {
    if (!this.ctx) return;
    const { eqEnabled, eqPreamp, eqBands } = state.settings;

    // Preamp dB to linear gain
    const preampVal = eqEnabled ? Math.pow(10, eqPreamp / 20) : 1.0;
    this.preampGain.gain.setValueAtTime(preampVal, this.ctx.currentTime);

    // Filter bands
    this.eqFilters.forEach((filter, i) => {
      const gain = eqEnabled && eqBands[i] !== undefined ? eqBands[i] : 0;
      filter.gain.setValueAtTime(gain, this.ctx.currentTime);
    });
  }

  setBandGain(bandIndex, gainDb) {
    this._ensureContext();
    if (this.eqFilters[bandIndex]) {
      this.eqFilters[bandIndex].gain.setTargetAtTime(gainDb, this.ctx.currentTime, 0.05);
      state.settings.eqBands[bandIndex] = gainDb;
    }
  }

  setPreamp(gainDb) {
    this._ensureContext();
    if (this.preampGain) {
      const linear = Math.pow(10, gainDb / 20);
      this.preampGain.gain.setTargetAtTime(linear, this.ctx.currentTime, 0.05);
      state.settings.eqPreamp = gainDb;
    }
  }

  setEqualizerEnabled(enabled) {
    this._ensureContext();
    state.settings.eqEnabled = enabled;
    this.applySavedEqualizer();
  }

  setVolume(volume) {
    state.playback.volume = volume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        state.playback.isMuted ? 0 : volume,
        this.ctx.currentTime,
        0.05
      );
    }
    this.audioElement.volume = state.playback.isMuted ? 0 : volume;
    events.emit('playback:volume', { volume, isMuted: state.playback.isMuted });
  }

  setMuted(isMuted) {
    state.playback.isMuted = isMuted;
    this.setVolume(state.playback.volume);
  }

  async playTrack(track, offsetMs = 0) {
    this._ensureContext();
    state.playback.currentTrack = track;
    state.playback.durationMs = track.duration_ms || 180000;
    state.playback.positionMs = offsetMs;
    state.playback.isPlaying = true;

    this.stopSynth();

    const previewUrl = track.preview_url;
    if (previewUrl) {
      try {
        this.audioElement.src = previewUrl;
        this.audioElement.currentTime = offsetMs / 1000;
        await this.audioElement.play();
        events.emit('playback:state', { isPlaying: true, track });
        return;
      } catch (e) {
        console.warn('Playback of preview failed, switching to synthesizer:', e);
      }
    }

    // If no preview URL or playback failed, run dynamic procedural synth
    this.playSynthesizer();
    events.emit('playback:state', { isPlaying: true, track });
  }

  pause() {
    state.playback.isPlaying = false;
    this.audioElement.pause();
    this.stopSynth();
    events.emit('playback:state', { isPlaying: false, track: state.playback.currentTrack });
  }

  resume() {
    this._ensureContext();
    state.playback.isPlaying = true;
    if (this.audioElement.src && !this.isSynthPlaying) {
      this.audioElement.play().catch(() => this.playSynthesizer());
    } else {
      this.playSynthesizer();
    }
    events.emit('playback:state', { isPlaying: true, track: state.playback.currentTrack });
  }

  seek(positionMs) {
    state.playback.positionMs = positionMs;
    if (this.audioElement.src && !this.isSynthPlaying) {
      this.audioElement.currentTime = positionMs / 1000;
    }
    events.emit('playback:progress', {
      positionMs: state.playback.positionMs,
      durationMs: state.playback.durationMs
    });
  }

  // Generative Synth to ensure visualizers and audio work even without MP3s
  playSynthesizer() {
    this._ensureContext();
    this.isSynthPlaying = true;

    const chords = [
      [130.81, 164.81, 196.00, 246.94], // Cmaj7
      [110.00, 130.81, 164.81, 196.00], // Am7
      [87.31, 110.00, 130.81, 174.61],  // Fmaj7
      [98.00, 123.47, 146.83, 196.00],  // G7
    ];
    let step = 0;

    const playChordStep = () => {
      if (!this.isSynthPlaying || !this.ctx) return;

      const chord = chords[Math.floor(step / 4) % chords.length];
      const root = chord[0] * 0.5; // Deep sub bass

      // Bass note
      this._triggerSynthVoice(root, 0.45, 0.7, 'triangle');

      // Arpeggiated melody note
      const melNote = chord[step % chord.length] * (step % 2 === 0 ? 1 : 2);
      this._triggerSynthVoice(melNote, 0.2, 0.35, 'sawtooth');

      // Soft noise / shaker for highs
      this._triggerNoiseVoice(0.08, 0.05);

      step++;
      state.playback.positionMs += 500;
      if (state.playback.positionMs >= state.playback.durationMs) {
        state.playback.positionMs = 0;
        events.emit('playback:ended');
      } else {
        events.emit('playback:progress', {
          positionMs: state.playback.positionMs,
          durationMs: state.playback.durationMs
        });
      }
    };

    playChordStep();
    this.synthInterval = setInterval(playChordStep, 500);
  }

  _triggerSynthVoice(freq, gainVal, dur, type = 'sine') {
    if (!this.ctx || !this.preampGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);

    gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);

    osc.connect(gain);
    gain.connect(this.preampGain);

    osc.start();
    osc.stop(this.ctx.currentTime + dur);
  }

  _triggerNoiseVoice(gainVal, dur) {
    if (!this.ctx || !this.preampGain) return;
    const bufferSize = this.ctx.sampleRate * dur;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6000;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.preampGain);

    noise.start();
  }

  stopSynth() {
    this.isSynthPlaying = false;
    if (this.synthInterval) {
      clearInterval(this.synthInterval);
      this.synthInterval = null;
    }
  }

  getFrequencyData() {
    if (!this.analyser) {
      return new Uint8Array(256);
    }
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    return data;
  }

  getTimeDomainData() {
    if (!this.analyser) {
      const arr = new Uint8Array(256);
      arr.fill(128);
      return arr;
    }
    const data = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(data);
    return data;
  }
}

export const audio = new AudioEngine();
