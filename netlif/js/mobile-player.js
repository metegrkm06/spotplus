// SpotiPlus Web - Mobile Mini Media Controller & Fullscreen Player Sheet
import { state, events } from './state.js';
import { audio } from './audio-engine.js';
import { verci } from './verci.js';
import { pickImage, formatDuration } from './views.js';
import { linerClock, computeActiveLineIndices } from './lyrics-engine.js';
import { sleepTimer } from './sleep-timer.js';

const OPTS_KEY = 'spotiplus_mob_player_opts';
const PLAY_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const PAUSE_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';

function loadOpts() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTS_KEY) || '{}');
    return {
      showLyric: saved.showLyric !== false,
      showVolume: saved.showVolume !== false,
      showExtra: saved.showExtra !== false,
    };
  } catch {
    return { showLyric: true, showVolume: true, showExtra: true };
  }
}

export function initMobilePlayer() {
  const $ = (id) => document.getElementById(id);
  const miniBar = $('mobile-mini-player');
  const sheet = $('mobile-player-sheet');
  if (!miniBar || !sheet) return;

  const opts = loadOpts();
  let isSeeking = false;

  const saveOpts = () => {
    try {
      localStorage.setItem(OPTS_KEY, JSON.stringify(opts));
    } catch {}
  };

  const applyOpts = () => {
    const lyricBtn = $('mob-sheet-lyric-btn');
    const volWrap = $('mob-sheet-vol-wrap');
    if (lyricBtn) lyricBtn.classList.toggle('hidden', !opts.showLyric);
    if (volWrap) volWrap.classList.toggle('hidden', !opts.showVolume);
    sheet.querySelectorAll('.mob-ctrl-extra').forEach((el) => {
      el.classList.toggle('hidden', !opts.showExtra);
    });
    const optLyric = $('mob-opt-lyric');
    const optVol = $('mob-opt-volume');
    const optExtra = $('mob-opt-extra');
    if (optLyric) optLyric.checked = opts.showLyric;
    if (optVol) optVol.checked = opts.showVolume;
    if (optExtra) optExtra.checked = opts.showExtra;
  };

  const updateMeta = () => {
    const track = state.playback.currentTrack;
    const isPlaying = !!state.playback.isPlaying;
    const art = track ? pickImage(track.album?.images, 300) : pickImage([]);
    const title = track?.name || 'Nothing playing';
    const artist = track?.artists?.map((a) => a.name).join(', ') || '';
    const isLiked = !!(track && state.liked.get(track.uri));

    if ($('mob-mini-cover')) $('mob-mini-cover').src = art;
    if ($('mob-mini-title')) $('mob-mini-title').textContent = title;
    if ($('mob-mini-artist')) $('mob-mini-artist').textContent = artist || 'Tap to open player';
    if ($('mob-mini-play')) $('mob-mini-play').innerHTML = isPlaying ? PAUSE_SVG : PLAY_SVG;
    $('mob-mini-like')?.classList.toggle('liked', isLiked);

    if ($('mob-sheet-cover')) $('mob-sheet-cover').src = art;
    if ($('mob-sheet-bg')) $('mob-sheet-bg').style.backgroundImage = track ? `url("${art}")` : 'none';
    if ($('mob-sheet-title')) $('mob-sheet-title').textContent = title;
    if ($('mob-sheet-artist')) $('mob-sheet-artist').textContent = artist;
    if ($('mob-sheet-play')) $('mob-sheet-play').innerHTML = (isPlaying ? PAUSE_SVG : PLAY_SVG).replace(/22/g, '30');
    $('mob-sheet-like')?.classList.toggle('liked', isLiked);
    $('mob-sheet-shuffle')?.classList.toggle('active', !!state.playback.shuffle);
    $('mob-sheet-repeat')?.classList.toggle('active', state.playback.repeat !== 'off');
  };

  const updateProgress = () => {
    const pos = state.playback.positionMs || 0;
    const dur = state.playback.durationMs || 0;
    const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;

    const miniFill = $('mob-mini-progress-fill');
    if (miniFill) miniFill.style.width = `${pct}%`;

    if (!isSeeking) {
      const seek = $('mob-sheet-seek');
      if (seek) seek.value = pct;
      if ($('mob-sheet-time-cur')) $('mob-sheet-time-cur').textContent = formatDuration(pos);
    }
    if ($('mob-sheet-time-total')) $('mob-sheet-time-total').textContent = formatDuration(dur);

    const lyricEl = $('mob-sheet-lyric');
    if (lyricEl && opts.showLyric) {
      const lines = verci.processedLines || [];
      if (lines.length) {
        const ms = linerClock.getEstimatedTime() || pos;
        const active = computeActiveLineIndices(lines, ms, 180);
        const idx = active.length ? active[active.length - 1] : verci.activeLineIdx;
        lyricEl.textContent = idx >= 0 ? (lines[idx]?.text || '') : '';
      } else {
        lyricEl.textContent = '';
      }
    }
  };

  const updateVolume = () => {
    const v = state.playback.isMuted ? 0 : state.playback.volume;
    const volSlider = $('mob-sheet-vol-slider');
    if (volSlider) volSlider.value = v;
  };

  // Open / close fullscreen sheet
  miniBar.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    sheet.classList.remove('hidden');
    if (opts.showLyric) verci.handleTrackChange();
    updateMeta();
    updateProgress();
    updateVolume();
  });
  $('mob-sheet-close')?.addEventListener('click', () => {
    sheet.classList.add('hidden');
    $('mob-sheet-opts')?.classList.add('hidden');
  });

  // Display options popover
  $('mob-sheet-opts-btn')?.addEventListener('click', () => {
    $('mob-sheet-opts')?.classList.toggle('hidden');
  });
  $('mob-opt-lyric')?.addEventListener('change', (e) => {
    opts.showLyric = e.target.checked;
    saveOpts();
    applyOpts();
    updateProgress();
  });
  $('mob-opt-volume')?.addEventListener('change', (e) => {
    opts.showVolume = e.target.checked;
    saveOpts();
    applyOpts();
  });
  $('mob-opt-extra')?.addEventListener('change', (e) => {
    opts.showExtra = e.target.checked;
    saveOpts();
    applyOpts();
  });

  // Controls
  $('mob-mini-play')?.addEventListener('click', (e) => { e.stopPropagation(); audio.toggle(); });
  $('mob-mini-next')?.addEventListener('click', (e) => { e.stopPropagation(); audio.next(); });
  $('mob-mini-like')?.addEventListener('click', (e) => { e.stopPropagation(); audio.toggleLike(); });

  $('mob-sheet-play')?.addEventListener('click', () => audio.toggle());
  $('mob-sheet-prev')?.addEventListener('click', () => audio.previous());
  $('mob-sheet-next')?.addEventListener('click', () => audio.next());
  $('mob-sheet-like')?.addEventListener('click', () => audio.toggleLike());
  $('mob-sheet-shuffle')?.addEventListener('click', () => audio.toggleShuffle());
  $('mob-sheet-repeat')?.addEventListener('click', () => audio.cycleRepeat());

  $('mob-sheet-lyric-btn')?.addEventListener('click', () => {
    sheet.classList.add('hidden');
    verci.open();
  });

  const seekEl = $('mob-sheet-seek');
  seekEl?.addEventListener('input', () => {
    isSeeking = true;
    const dur = state.playback.durationMs || 0;
    if ($('mob-sheet-time-cur')) {
      $('mob-sheet-time-cur').textContent = formatDuration((parseFloat(seekEl.value) / 100) * dur);
    }
  });
  seekEl?.addEventListener('change', () => {
    const dur = state.playback.durationMs || 0;
    audio.seek((parseFloat(seekEl.value) / 100) * dur);
    isSeeking = false;
  });

  $('mob-sheet-vol-btn')?.addEventListener('click', () => {
    audio.setMuted(!state.playback.isMuted);
  });
  $('mob-sheet-vol-slider')?.addEventListener('input', (e) => {
    audio.setVolume(parseFloat(e.target.value));
  });

  // Sleep timer quick picker inside mobile player options
  const sleepSelect = $('mob-opt-sleep');
  sleepSelect?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'off') sleepTimer.cancel();
    else if (val === 'end') sleepTimer.setEndOfTrack();
    else sleepTimer.setMinutes(parseInt(val, 10));
  });
  events.on('sleep:changed', ({ mode, label }) => {
    const badge = $('mob-sleep-badge');
    if (badge) {
      badge.textContent = mode === 'off' ? '' : `⏱ ${label}`;
    }
    if (sleepSelect && mode === 'off') sleepSelect.value = 'off';
  });

  events.on('playback:track', updateMeta);
  events.on('playback:state', updateMeta);
  events.on('liked:changed', updateMeta);
  events.on('playback:progress', updateProgress);
  events.on('playback:volume', updateVolume);

  applyOpts();
  updateMeta();
  updateProgress();
  updateVolume();
}
