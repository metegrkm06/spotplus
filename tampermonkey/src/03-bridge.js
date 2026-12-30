// ============================================================================
// SpotiPlus Web - Lyrics++ Spotify Web Player Bridge
// Drives the Lyrics++ engine purely from the open.spotify.com DOM, MediaSession
// and (when reachable) the page's HTMLMediaElement. No Spotify API / OAuth and
// no access to DRM audio is required.
// ============================================================================

const SPOTIFY_SELECTORS = {
  nowPlaying: [
    '[data-testid="now-playing-widget-v2"]',
    '[data-testid="now-playing-widget"]',
    '[data-testid="now-playing-bar"]',
    'footer[data-testid="now-playing-bar"]',
    'footer[class*="now-playing"]',
    '.Root__now-playing-bar',
  ],
  title: ['[data-testid="context-item-info-title"]', 'a[data-testid="context-item-link"]'],
  artist: ['[data-testid="context-item-info-artist"]'],
  subtitles: ['[data-testid="context-item-info-subtitles"]'],
  trackLink: ['a[data-testid="context-item-link"]', 'a[href*="/track/"]', 'a[href*="/episode/"]'],
  coverSlot: [
    '[data-testid="cover-art-image"]',
    '[data-testid="coverart-image"]',
    '[data-testid="coverSlot"] img',
    '[data-testid="cover-art"]',
    '[data-testid="cover-art-container"]',
  ],
  playPause: [
    '[data-testid="control-button-playpause"]',
    '[data-testid="control-button-pause"]',
    '[data-testid="control-button-play"]',
    'button[aria-label="Play"]',
    'button[aria-label="Pause"]',
    'button[aria-label="Play/Pause"]',
  ],
  next: [
    '[data-testid="control-button-skip-forward"]',
    'button[aria-label="Next"]',
    'button[aria-label="Skip to next"]',
    'button[aria-label="Skip to next track"]',
  ],
  prev: [
    '[data-testid="control-button-skip-back"]',
    'button[aria-label="Previous"]',
    'button[aria-label="Previous track"]',
    'button[aria-label="Skip to previous"]',
  ],
  seekSlider: [
    '[data-testid="progress-bar"] input[type="range"]',
    '[data-testid="playback-progressbar"] input[type="range"]',
    '.playback-bar input[type="range"]',
    'input[aria-label="Change progress"]',
    '#progress-bar input',
  ],
  progressBar: [
    '[data-testid="progress-bar"]',
    '[data-testid="playback-progressbar"]',
    'div[role="progressbar"]',
    '.playback-bar',
  ],
  currentTime: [
    '[data-testid="playback-position"]',
    'span[data-testid="playback-position"]',
    '.playback-bar__progress-time:first-child',
  ],
  totalDuration: [
    '[data-testid="playback-duration"]',
    'span[data-testid="playback-duration"]',
    '.playback-bar__progress-time:last-child',
  ],
};

const SPUS_POLL_MS = 250;
const SPUS_HIDDEN_POLL_MS = 1000;
const SPUS_TICK_COMP_MS = 125;
const SPUS_EMPTY_TRACK_GRACE_MS = 700;

const SPUS_PAUSE_WORDS = [
  'pause',
  'duraklat',
  'pausa',
  'pausar',
  'pausieren',
  'pauzeren',
  'pauze',
  'wstrzymaj',
  'пауза',
  '暂停',
  '暫停',
  '一時停止',
  '일시정지',
  'pauza',
];
const SPUS_PLAY_WORDS = [
  'play',
  'oynat',
  'reproducir',
  'reproduzir',
  'lecture',
  'abspielen',
  'riproduci',
  'afspelen',
  'воспроизв',
  '再生',
  '播放',
  '재생',
  'odtwórz',
];

const bridge = {
  started: false,
  timer: null,
  quickTimers: new Set(),
  activeMedia: null,
  hintedMedia: null,
  lastPlaying: null,
  lastEmittedPlaying: null,
  durationMs: 0,
  trackKey: '',
  pendingKey: '',
  pendingSince: 0,
  pendingDom: null,
  emptySince: 0,
  trackCommittedAt: -1e9,
  lastRawPos: null,
  lastRawChangeAt: 0,
  lastRawPrecision: '',
  coarseStepMs: 1000,
  seekHoldUntil: 0,
  seekTargetMs: 0,
  trackCoverUrl: '',
  installWin: null,
  visHandler: null,
};

function qs(selectors, root = document) {
  for (const sel of selectors) {
    try {
      const el = root.querySelector(sel);
      if (el) return el;
    } catch {}
  }
  return null;
}

function spusCleanText(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function spusParseTimeText(txt) {
  const s = spusCleanText(txt);
  if (!s) return null;
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p.replace(',', '.')));
  if (nums.some((n) => !isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return (nums[0] * 60 + nums[1]) * 1000;
  return (nums[0] * 3600 + nums[1] * 60 + nums[2]) * 1000;
}

// ---------------------------------------------------------------------------
// DOM scraping
// ---------------------------------------------------------------------------

function spusGetMediaSessionMeta() {
  try {
    return navigator.mediaSession?.metadata || null;
  } catch {
    return null;
  }
}

function spusGetMediaSessionPlaybackState() {
  try {
    const st = navigator.mediaSession?.playbackState;
    if (st === 'playing') return true;
    if (st === 'paused') return false;
  } catch {}
  return null;
}

function spusGetMediaSessionArtwork() {
  try {
    const md = navigator.mediaSession?.metadata;
    const art = md?.artwork || [];
    let best = '';
    let bestSize = -1;
    for (const a of art) {
      const src = a?.src;
      if (!src) continue;
      const m = String(a.sizes || '').match(/(\d+)x(\d+)/);
      const size = m ? Number(m[1]) * Number(m[2]) : 0;
      if (size >= bestSize) {
        bestSize = size;
        best = src;
      }
    }
    return best;
  } catch {
    return '';
  }
}

// Upgrade Spotify CDN 64px / 300px album art identifiers to the 640px variant
// and expose a full size ladder for pickImage().
function spusBuildAlbumImages(coverUrl) {
  const raw = String(coverUrl || '').trim();
  if (!raw) return [];
  const clean = raw.split('#')[0];
  const m = clean.match(/^(https?:\/\/i\.scdn\.co\/image\/)([0-9a-f]{8})([0-9a-f]{8})([0-9a-f]+)(?:\?.*)?$/i);
  if (m && m[2].toLowerCase() === 'ab67616d' && m[4].length >= 8) {
    const hash = m[4];
    return [
      { url: `https://i.scdn.co/image/ab67616d0000b273${hash}`, width: 640, height: 640 },
      { url: `https://i.scdn.co/image/ab67616d00001e02${hash}`, width: 300, height: 300 },
      { url: `https://i.scdn.co/image/ab67616d00004851${hash}`, width: 64, height: 64 },
    ];
  }
  return [{ url: raw, width: 640, height: 640 }];
}

function spusReadPlayButtonState() {
  const btn = qs(SPOTIFY_SELECTORS.playPause);
  if (!btn) return null;
  const tid = btn.getAttribute('data-testid') || '';
  if (tid === 'control-button-pause') return true;
  if (tid === 'control-button-play') return false;
  const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.toLowerCase();
  if (!label.trim()) return null;
  if (SPUS_PAUSE_WORDS.some((w) => label.includes(w))) return true;
  if (SPUS_PLAY_WORDS.some((w) => label.includes(w))) return false;
  return null;
}

function spusScrapeCover(root) {
  let cover = '';
  let bestScore = -1;
  const imgs = root.querySelectorAll('img');
  for (const img of imgs) {
    const src = img.currentSrc || img.src || img.getAttribute('src') || '';
    if (!src || src.startsWith('data:image/svg')) continue;
    const cls = typeof img.className === 'string' ? img.className : '';
    if (/avatar|profile|icon|logo|badge/i.test(`${cls} ${img.alt || ''}`)) continue;
    let score = 0;
    if (/i\.scdn\.co\/image|spotifycdn\.com\/image/i.test(src)) score += 50;
    score += (img.naturalWidth || 0) / 50 + (img.naturalHeight || 0) / 50;
    if (img.closest('[data-testid="coverSlot"], [data-testid="cover-art"], [data-testid="cover-art-container"], [data-testid="coverart-image"], [data-testid="cover-art-image"]')) {
      score += 30;
    }
    if (score > bestScore) {
      bestScore = score;
      cover = src;
    }
  }
  if (!cover) {
    const slot = qs(SPOTIFY_SELECTORS.coverSlot, root);
    if (slot) {
      const bg = getComputedStyle(slot).backgroundImage || '';
      const m = bg.match(/url\(["']?(.*?)["']?\)/);
      if (m && m[1] && !m[1].startsWith('data:image/svg')) cover = m[1];
    }
  }
  return cover;
}

function spusScrapeNowPlayingDom() {
  const root = qs(SPOTIFY_SELECTORS.nowPlaying);
  if (!root) return null;

  const titleEl = qs(SPOTIFY_SELECTORS.title, root);
  let name = spusCleanText(titleEl?.textContent);
  if (!name) {
    const link = qs(SPOTIFY_SELECTORS.trackLink, root);
    name = spusCleanText(link?.textContent);
  }
  if (!name) {
    return {
      name: '',
      type: 'track',
      id: '',
      href: '',
      artists: [],
      artistText: '',
      cover: '',
      textPositionMs: null,
      textDurationMs: null,
    };
  }

  // Track / episode link + id
  let href = '';
  const titleLink = titleEl?.closest?.('a') || titleEl?.querySelector?.('a');
  if (titleLink) href = titleLink.getAttribute('href') || '';
  if (!/\/(track|episode)\/[A-Za-z0-9]+/.test(href)) {
    const cand = qs(SPOTIFY_SELECTORS.trackLink, root);
    if (cand) href = cand.getAttribute('href') || href;
  }
  const m = href.match(/\/(track|episode)\/([A-Za-z0-9]+)/);
  const type = m && m[1] === 'episode' ? 'episode' : 'track';
  const id = m ? m[2] : '';

  // Artists
  let artists = [];
  const artistNodes = [...root.querySelectorAll('[data-testid="context-item-info-artist"]')];
  for (const node of artistNodes) {
    const links = node.matches('a') ? [node] : [...node.querySelectorAll('a')];
    if (links.length > 1) {
      artists.push(...links.map((a) => spusCleanText(a.textContent)));
    } else {
      artists.push(spusCleanText(node.textContent));
    }
  }
  if (!artists.filter(Boolean).length) {
    const sub = qs(SPOTIFY_SELECTORS.subtitles, root);
    if (sub) {
      const links = [...sub.querySelectorAll('a')].map((a) => spusCleanText(a.textContent)).filter(Boolean);
      if (links.length) artists = links;
      else artists = spusCleanText(sub.textContent).split(/\s*[•·]\s*/).filter(Boolean);
    }
  }
  artists = [...new Set(artists.map((a) => spusCleanText(a)).filter(Boolean))];
  const artistText = artists.join(', ');

  // Cover art
  const cover = spusScrapeCover(root);

  // Times shown under the progress bar
  const curText = spusCleanText(qs(SPOTIFY_SELECTORS.currentTime)?.textContent);
  const durText = spusCleanText(qs(SPOTIFY_SELECTORS.totalDuration)?.textContent);
  const textPositionMs = spusParseTimeText(curText);
  const textDurationMs = spusParseTimeText(durText);

  return { name, type, id, href, artists, artistText, cover, textPositionMs, textDurationMs };
}

// ---------------------------------------------------------------------------
// Progress bar / slider readers
// ---------------------------------------------------------------------------

function spusReadSliderRaw() {
  const input = qs(SPOTIFY_SELECTORS.seekSlider);
  if (input) {
    const val = parseFloat(input.value);
    let max = parseFloat(input.max);
    if (!isFinite(max) || max <= 0) {
      max = parseFloat(input.getAttribute('aria-valuemax')) || 100;
    }
    if (isFinite(val) && isFinite(max) && max > 0) {
      return { val, max, input, el: null };
    }
  }
  const bar = qs(SPOTIFY_SELECTORS.progressBar);
  if (!bar) return null;
  const inn =
    bar.matches('[role="slider"], [role="progressbar"]') ? bar : bar.querySelector('[role="slider"], [role="progressbar"]');
  const target = inn || bar;
  const rawVal = target.getAttribute('aria-valuenow');
  const rawMax = target.getAttribute('aria-valuemax');
  if (rawVal === null) return null;
  const val = parseFloat(rawVal);
  let max = parseFloat(rawMax);
  if (!isFinite(max) || max <= 0) max = 100;
  if (!isFinite(val)) return null;
  return { val, max, input: null, el: target };
}

// Spotify has shipped several progress-slider scales over time: 0..1, 0..100
// percent, seconds and milliseconds. Infer how many milliseconds one slider
// unit represents from the slider max and (when known) the track duration.
function spusComputeSliderUnitMs(max, durationMs) {
  if (!(max > 0) || !isFinite(max)) return 0;
  const knownDurMs = durationMs > 0 ? durationMs : 0;
  const knownDurSec = knownDurMs / 1000;

  if (max <= 1.5) return knownDurMs ? knownDurMs / max : 0;
  if (max <= 100.5) {
    // A very short track whose slider max equals its duration in seconds.
    if (knownDurSec && knownDurMs && Math.abs(max - knownDurSec) <= 1.5) return 1000;
    return knownDurMs ? knownDurMs / max : 0;
  }
  if (knownDurMs) {
    if (Math.abs(max - knownDurSec) <= Math.max(3, knownDurSec * 0.06)) return 1000; // seconds
    if (Math.abs(max - knownDurMs) <= Math.max(3000, knownDurMs * 0.06)) return 1; // milliseconds
    if (max > knownDurSec * 4) return knownDurMs / max; // arbitrary 0..N scale
    if (max >= knownDurSec) return 1000;
    return knownDurMs / max;
  }
  if (max > 10000) return 1; // milliseconds
  if (max > 150) return 1000; // seconds
  return 0;
}

function spusInterpretSlider(raw, durationMs) {
  if (!raw) return null;
  const { val, max } = raw;
  if (!(max > 0) || !isFinite(val)) return null;
  const unitMs = spusComputeSliderUnitMs(max, durationMs);
  if (!(unitMs > 0)) return null;
  const clamped = Math.max(0, Math.min(max, val));
  let positionMs = clamped * unitMs;
  if (durationMs > 0) positionMs = Math.min(positionMs, durationMs);
  const isFractional = Math.abs(val - Math.round(val)) > 1e-6;
  const precision = (isFractional ? unitMs * 0.1 : unitMs) <= 250 ? 'fine' : 'coarse';
  return { positionMs, precision, unitMs, source: 'slider' };
}

// ---------------------------------------------------------------------------
// HTMLMediaElement tracking
// ---------------------------------------------------------------------------

function spusIsValidMedia(el) {
  try {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag !== 'AUDIO' && tag !== 'VIDEO') return false;
    if (el.closest && el.closest('#verci-container')) return false;
    // Spotify Canvas / visualizer loops are muted, short, looping videos
    if (tag === 'VIDEO' && el.loop && el.muted) return false;
    if (!isFinite(el.duration) || el.duration <= 1.5) return false;
    return true;
  } catch {
    return false;
  }
}

function spusPickActiveMedia(now) {
  let list = [];
  try {
    list = [...document.querySelectorAll('audio, video')].filter(spusIsValidMedia);
  } catch {
    list = [];
  }
  let el = list.find((m) => !m.paused && !m.ended && !m.muted && m.readyState >= 2);
  if (!el) el = list.find((m) => !m.paused && !m.ended && m.tagName === 'AUDIO');
  if (!el) el = list.find((m) => !m.paused && !m.ended && !m.muted);
  if (!el && bridge.hintedMedia && list.includes(bridge.hintedMedia)) el = bridge.hintedMedia;
  if (!el && bridge.activeMedia && list.includes(bridge.activeMedia)) el = bridge.activeMedia;
  if (!el && list.length === 1) el = list[0];
  if (!el) el = list.find((m) => m.tagName === 'AUDIO') || null;

  if (el !== bridge.activeMedia) {
    bridge.activeMedia = el;
    if (el) spusScheduleQuickPoll(0);
  }
  return bridge.activeMedia;
}

function spusOnMediaActivity(el, forceHint) {
  if (!el || (el.tagName !== 'AUDIO' && el.tagName !== 'VIDEO')) return;
  if (el.closest && el.closest('#verci-container')) return;
  if (forceHint) bridge.hintedMedia = el;
  if (!bridge.activeMedia || el !== bridge.activeMedia) bridge.activeMedia = el;
  spusScheduleQuickPoll(0);
}

function spusInstallMediaHooks() {
  const win = __spPageWin || window;
  if (bridge.installWin === win) return;
  bridge.installWin = win;
  try {
    const proto = win.HTMLMediaElement?.prototype;
    if (proto && !proto.__spusLyricsPlusHooked) {
      const origPlay = proto.play;
      proto.play = function (...args) {
        try {
          spusOnMediaActivity(this, true);
        } catch {}
        return origPlay.apply(this, args);
      };
      proto.__spusLyricsPlusHooked = true;
    }
  } catch (e) {
    console.warn('[Lyrics++] Could not hook HTMLMediaElement.play:', e);
  }

  const onMediaEvent = (e) => {
    const t = e.target;
    if (!t || (t.tagName !== 'AUDIO' && t.tagName !== 'VIDEO')) return;
    if (e.type === 'pause') {
      if (t === bridge.activeMedia) spusScheduleQuickPoll(40);
      return;
    }
    spusOnMediaActivity(t, e.type === 'play' || e.type === 'playing');
  };
  for (const ev of ['play', 'playing', 'loadedmetadata', 'seeked', 'ratechange', 'durationchange']) {
    document.addEventListener(ev, onMediaEvent, true);
  }
  document.addEventListener('pause', onMediaEvent, true);

  bridge.visHandler = () => spusScheduleQuickPoll(0);
  document.addEventListener('visibilitychange', bridge.visHandler);
  window.addEventListener('focus', bridge.visHandler);
}

// ---------------------------------------------------------------------------
// Track lifecycle
// ---------------------------------------------------------------------------

function spusClearTrack(now) {
  const had = Boolean(state.playback.currentTrack) || Boolean(bridge.trackKey) || Boolean(bridge.pendingKey);
  bridge.trackKey = '';
  bridge.pendingKey = '';
  bridge.pendingDom = null;
  bridge.pendingSince = 0;
  bridge.emptySince = now;
  bridge.durationMs = 0;
  bridge.lastRawPos = null;
  bridge.lastRawChangeAt = 0;
  bridge.lastRawPrecision = '';
  bridge.seekHoldUntil = 0;
  bridge.lastPlaying = false;
  bridge.trackCoverUrl = '';
  state.playback.currentTrack = null;
  state.playback.positionMs = 0;
  state.playback.durationMs = 0;
  state.playback.isPlaying = false;
  try {
    linerClock.durationMs = 0;
    linerClock.updatePlaybackState({ isPlaying: false, positionMs: 0, durationMs: 0 });
  } catch {}
  if (had) events.emit('playback:track', null);
  if (bridge.lastEmittedPlaying !== false) {
    bridge.lastEmittedPlaying = false;
    events.emit('playback:state', { isPlaying: false, positionMs: 0, durationMs: 0 });
  }
  events.emit('playback:progress', { positionMs: 0, durationMs: 0 });
}

function spusPickAlbumName(domInfo, prevTrack) {
  const msMeta = spusGetMediaSessionMeta();
  if (msMeta && msMeta.album) {
    const mt = spusCleanText(msMeta.title).toLowerCase();
    const dn = domInfo.name.toLowerCase();
    if (!mt || mt === dn || mt.startsWith(dn) || dn.startsWith(mt)) {
      const album = spusCleanText(msMeta.album);
      if (album) return album;
    }
  }
  return prevTrack?.album?.name || '';
}

function spusSetCurrentTrack(key, domInfo, candDurMs, now) {
  const prev = state.playback.currentTrack;
  const sameAsPrev =
    prev && prev.name === domInfo.name && (prev.artists?.[0]?.name || '') === (domInfo.artists?.[0] || domInfo.artistText || '');
  const albumName = spusPickAlbumName(domInfo, sameAsPrev ? prev : null);
  const cover = domInfo.cover || spusGetMediaSessionArtwork();
  const images = spusBuildAlbumImages(cover);
  const type = domInfo.type || 'track';
  const uri = domInfo.id ? `spotify:${type}:${domInfo.id}` : `dom:${type}:${domInfo.name}::${domInfo.artistText}`;
  const artists = domInfo.artists?.length ? domInfo.artists : domInfo.artistText ? [domInfo.artistText] : [];
  const track = {
    id: domInfo.id || '',
    uri,
    name: domInfo.name,
    type,
    duration_ms: Math.round(candDurMs || 0),
    artists: artists.map((name) => ({ name })),
    album: { name: albumName, images },
  };

  bridge.trackKey = key;
  bridge.pendingKey = '';
  bridge.pendingDom = null;
  bridge.pendingSince = 0;
  bridge.trackCommittedAt = now;
  bridge.durationMs = track.duration_ms > 0 ? track.duration_ms : 0;
  bridge.lastRawPos = null;
  bridge.lastRawChangeAt = 0;
  bridge.lastRawPrecision = '';
  bridge.coarseStepMs = 1000;
  bridge.seekHoldUntil = 0;
  bridge.lastPlaying = null;
  bridge.trackCoverUrl = images[0]?.url || '';

  state.playback.currentTrack = track;
  state.playback.positionMs = 0;
  if (track.duration_ms > 0) state.playback.durationMs = track.duration_ms;
  state.playback.isPlaying = false;
  try {
    linerClock.durationMs = bridge.durationMs || 0;
    linerClock.seek(0);
  } catch {}
  events.emit('playback:track', track);
}

function spusRefreshCurrentTrack(domInfo, textDurMs, mediaDurMs, media, now) {
  const track = state.playback.currentTrack;
  if (!track) return;
  let changed = false;

  // Late duration availability
  const dur = textDurMs || (!media || !media.paused ? mediaDurMs : 0) || 0;
  if (dur > 0 && Math.abs((track.duration_ms || 0) - dur) > 1000) {
    track.duration_ms = Math.round(dur);
    changed = true;
  }

  // Late album name
  if (!track.album.name) {
    const albumName = spusPickAlbumName(domInfo, null);
    if (albumName) {
      track.album.name = albumName;
      changed = true;
    }
  }

  // Late / upgraded cover art
  const cover = domInfo.cover || spusGetMediaSessionArtwork();
  if (cover) {
    const images = spusBuildAlbumImages(cover);
    const nextUrl = images[0]?.url || '';
    if (nextUrl && nextUrl !== bridge.trackCoverUrl) {
      const prevUrl = track.album.images?.[0]?.url || '';
      // Don't downgrade a known 640px URL to a 64px variant
      const prevHash = (prevUrl.match(/ab67616d[0-9a-f]{8}([0-9a-f]+)/i) || [])[1] || '';
      const nextHash = (nextUrl.match(/ab67616d[0-9a-f]{8}([0-9a-f]+)/i) || [])[1] || '';
      const sameArt = prevHash && nextHash && prevHash === nextHash;
      if (!sameArt) {
        track.album.images = images;
        bridge.trackCoverUrl = nextUrl;
        changed = true;
      }
    }
  }

  if (changed) events.emit('playback:track', track);
}

// ---------------------------------------------------------------------------
// Clock synchronisation
// ---------------------------------------------------------------------------

function spusReadRawPosition(media, domInfo, durationMs, isPlayingNow, now) {
  const trackAge = now - bridge.trackCommittedAt;
  let raw = null;

  if (media && isFinite(media.currentTime) && isFinite(media.duration) && media.duration > 1) {
    const mediaDur = media.duration * 1000;
    const freshOk =
      trackAge > 280 ||
      (mediaDur > 0 && domInfo?.textDurationMs && Math.abs(mediaDur - domInfo.textDurationMs) < 4000);
    const pausedOk = !media.paused || trackAge > 1100;
    if (freshOk && pausedOk) {
      raw = { positionMs: Math.max(0, media.currentTime * 1000), precision: 'fine', source: 'media' };
    }
  }

  if (!raw) {
    const sliderRaw = spusReadSliderRaw();
    if (sliderRaw) raw = spusInterpretSlider(sliderRaw, durationMs);
  }

  if (!raw && domInfo && domInfo.textPositionMs !== null && domInfo.textPositionMs !== undefined) {
    raw = { positionMs: domInfo.textPositionMs, precision: 'coarse', source: 'text' };
  }

  if (raw && durationMs > 0) raw.positionMs = Math.min(raw.positionMs, durationMs);
  return raw;
}

function spusSyncClock(rawInput, isPlaying, durationMs, now) {
  let raw = rawInput;
  const prevPlaying = bridge.lastPlaying;
  const playingChanged = prevPlaying === null || prevPlaying !== isPlaying;

  if (playingChanged) {
    const holdRaw =
      bridge.seekHoldUntil && now < bridge.seekHoldUntil
        ? Boolean(raw && Math.abs(raw.positionMs - bridge.seekTargetMs) < 2500)
        : false;
    let startPos;
    if (raw && (holdRaw || !bridge.seekHoldUntil || now >= bridge.seekHoldUntil)) {
      const cur = linerClock.getEstimatedTime();
      if (raw.precision === 'fine') {
        startPos = raw.positionMs;
      } else {
        // Coarse source: keep the sub-second estimate when it is consistent with the displayed second
        if (Math.abs(cur - raw.positionMs) <= 1400) startPos = cur;
        else startPos = raw.positionMs + (isPlaying ? SPUS_TICK_COMP_MS : 0);
      }
    } else {
      startPos = Math.max(0, linerClock.getEstimatedTime());
    }
    if (durationMs > 0) startPos = Math.min(startPos, durationMs);
    startPos = Math.max(0, startPos);

    linerClock.updatePlaybackState({ isPlaying, positionMs: startPos, durationMs: durationMs || 0 });
    linerClock.seek(startPos);
    bridge.lastPlaying = isPlaying;
    if (raw && holdRaw) {
      bridge.lastRawPos = raw.positionMs;
      bridge.lastRawChangeAt = now;
      bridge.lastRawPrecision = raw.precision;
    } else {
      bridge.lastRawPos = null;
      bridge.lastRawChangeAt = 0;
      bridge.lastRawPrecision = '';
    }
    bridge.coarseStepMs = 1000;
    if (holdRaw) bridge.seekHoldUntil = 0;
    return;
  }

  // Optimistic seek hold: ignore stale raw readings until they reflect the target
  if (bridge.seekHoldUntil) {
    if (now < bridge.seekHoldUntil) {
      const agrees = raw && Math.abs(raw.positionMs - bridge.seekTargetMs) < 2500;
      if (!agrees) return;
      bridge.seekHoldUntil = 0;
      bridge.lastRawPos = null;
      bridge.lastRawChangeAt = 0;
    } else {
      bridge.seekHoldUntil = 0;
    }
  }

  if (!isPlaying) {
    // Paused: keep the last estimated position (sub-second accurate), snap on seeks
    if (raw) {
      const cur = linerClock.getEstimatedTime();
      const diff = raw.positionMs - cur;
      const tol = raw.precision === 'fine' ? 60 : 900;
      if (Math.abs(diff) > tol) {
        const target = durationMs > 0 ? Math.min(raw.positionMs, durationMs) : raw.positionMs;
        linerClock.seek(Math.max(0, target));
      }
      bridge.lastRawPos = raw.positionMs;
      bridge.lastRawChangeAt = now;
      bridge.lastRawPrecision = raw.precision;
    }
    return;
  }

  if (!raw) return;

  const est = linerClock.getEstimatedTime();
  const clampPos = (p) => Math.max(0, durationMs > 0 ? Math.min(p, durationMs) : p);

  if (raw.precision === 'fine') {
    const drift = raw.positionMs - est;
    if (Math.abs(drift) > 140) {
      linerClock.seek(clampPos(raw.positionMs));
    }
    bridge.lastRawPos = raw.positionMs;
    bridge.lastRawChangeAt = now;
    bridge.lastRawPrecision = 'fine';
    return;
  }

  // Coarse source (1s progress text / integer slider): tick-synced anchoring
  const pos = raw.positionMs;
  const comp = clampExtra(pos, SPUS_TICK_COMP_MS, durationMs);
  const firstCoarse = bridge.lastRawPos === null || bridge.lastRawPrecision !== 'coarse';

  if (firstCoarse) {
    bridge.lastRawPos = pos;
    bridge.lastRawChangeAt = now;
    bridge.lastRawPrecision = 'coarse';
    if (Math.abs(pos - est) > 500) {
      linerClock.seek(clampPos(pos + comp));
    }
    return;
  }

  const lastPos = bridge.lastRawPos;
  const lastAt = bridge.lastRawChangeAt;

  if (pos !== lastPos) {
    const delta = pos - lastPos;
    const elapsed = now - lastAt;
    const step = bridge.coarseStepMs || 1000;
    const looksNormalTick =
      delta > 0 && delta <= Math.max(step * 1.9, 1100) && Math.abs(elapsed - delta) <= Math.max(700, step * 0.75);
    bridge.lastRawPos = pos;
    bridge.lastRawChangeAt = now;
    bridge.lastRawPrecision = 'coarse';

    if (looksNormalTick) {
      bridge.coarseStepMs = delta >= 500 ? delta : step;
      linerClock.seek(clampPos(pos + comp));
    } else if (delta < 0 || Math.abs(pos - est) > 500) {
      // Backward/forward seek or irregular jump
      linerClock.seek(clampPos(pos + comp));
    }
    return;
  }

  // Unchanged reading: only correct if our extrapolation drifted far from the displayed second
  const step = bridge.coarseStepMs || 1000;
  if (est < pos - 350 || est > pos + step + 700) {
    linerClock.seek(clampPos(pos + comp));
  }
}

function clampExtra(pos, extra, durationMs) {
  if (!(durationMs > 0)) return extra;
  return Math.max(0, Math.min(extra, Math.max(0, durationMs - pos)));
}

// ---------------------------------------------------------------------------
// Main poll loop
// ---------------------------------------------------------------------------

function spusPoll() {
  if (!bridge.started) return;
  const now = performance.now();
  const media = spusPickActiveMedia(now);
  const domInfo = spusScrapeNowPlayingDom();

  // --- No track in the now-playing widget ---
  if (!domInfo || !domInfo.name) {
    if (bridge.emptySince === 0) bridge.emptySince = now;
    if (
      now - bridge.emptySince >= SPUS_EMPTY_TRACK_GRACE_MS &&
      (state.playback.currentTrack || bridge.trackKey || bridge.pendingKey)
    ) {
      spusClearTrack(now);
    }
    return;
  }
  bridge.emptySince = 0;

  const key = `${domInfo.type || 'track'}:${domInfo.id || `${domInfo.name}|${domInfo.artistText}`}`;
  const textDurMs = domInfo.textDurationMs || 0;
  const mediaDurMs = media && isFinite(media.duration) && media.duration > 1 ? media.duration * 1000 : 0;

  let candDurMs = textDurMs;
  if (!candDurMs && mediaDurMs && media && !media.paused) candDurMs = mediaDurMs;
  if (!candDurMs && bridge.trackKey === key) candDurMs = state.playback.currentTrack?.duration_ms || bridge.durationMs || 0;

  // --- Track switching (wait briefly for duration text to settle) ---
  if (bridge.trackKey !== key) {
    if (bridge.pendingKey !== key) {
      bridge.pendingKey = key;
      bridge.pendingSince = now;
    }
    bridge.pendingDom = domInfo;
    const ready = candDurMs > 0 || now - bridge.pendingSince >= 600;
    if (!ready) return;
    spusSetCurrentTrack(key, domInfo, candDurMs, now);
    // fallthrough: same poll handles duration, play state and progress below
  } else {
    bridge.pendingKey = '';
    bridge.pendingDom = null;
    spusRefreshCurrentTrack(domInfo, textDurMs, mediaDurMs, media, now);
  }

  const track = state.playback.currentTrack;
  if (!track) return;

  // --- Duration ---
  const trackAge = now - bridge.trackCommittedAt;
  let effectiveDuration = mediaDurMs || textDurMs || 0;
  if (trackAge < 1200 && media && media.paused && textDurMs && mediaDurMs && Math.abs(mediaDurMs - textDurMs) > 3000) {
    effectiveDuration = textDurMs;
  }
  if (!effectiveDuration) effectiveDuration = track.duration_ms || bridge.durationMs || 0;
  if (effectiveDuration > 0 && (bridge.durationMs === 0 || Math.abs(effectiveDuration - bridge.durationMs) > 250)) {
    bridge.durationMs = effectiveDuration;
  }
  if (bridge.durationMs > 0) {
    state.playback.durationMs = bridge.durationMs;
    const durTrack = Math.round(bridge.durationMs);
    if (!track.duration_ms || Math.abs(track.duration_ms - durTrack) > 1200) track.duration_ms = durTrack;
    if (linerClock.durationMs !== bridge.durationMs) linerClock.durationMs = bridge.durationMs;
  }
  const durationMs = bridge.durationMs || 0;

  // --- Play / pause detection (media -> MediaSession -> button -> last known) ---
  let isPlaying = null;
  if (media && !media.paused && !media.ended) isPlaying = true;
  if (isPlaying === null) isPlaying = spusGetMediaSessionPlaybackState();
  if (isPlaying === null) isPlaying = spusReadPlayButtonState();
  if (isPlaying === null) {
    isPlaying = media
      ? !media.paused && !media.ended
      : (bridge.lastPlaying ?? state.playback.isPlaying ?? false);
  }
  isPlaying = Boolean(isPlaying);

  // --- Raw position (media -> slider -> text) ---
  const raw = spusReadRawPosition(media, domInfo, durationMs, isPlaying, now);

  // --- Clock sync ---
  spusSyncClock(raw, isPlaying, durationMs, now);

  // --- Publish to state / Lyrics++ ---
  let est = linerClock.getEstimatedTime();
  if (durationMs > 0) est = Math.min(est, durationMs);
  est = Math.max(0, est);
  state.playback.positionMs = est;
  state.playback.isPlaying = isPlaying;
  if (durationMs > 0) state.playback.durationMs = durationMs;

  if (bridge.lastEmittedPlaying !== isPlaying) {
    bridge.lastEmittedPlaying = isPlaying;
    events.emit('playback:state', { isPlaying, positionMs: est, durationMs: state.playback.durationMs });
  }
  events.emit('playback:progress', { positionMs: est, durationMs: state.playback.durationMs });
}

function spusScheduleQuickPoll(delay) {
  if (!bridge.started && bridge.timer === null && delay !== 0) return;
  const ms = Math.max(0, Number(delay) || 0);
  const id = setTimeout(() => {
    bridge.quickTimers.delete(id);
    try {
      spusPoll();
    } catch (e) {
      console.warn('[Lyrics++] poll error:', e);
    }
  }, ms);
  bridge.quickTimers.add(id);
}

function spusScheduleBurst() {
  // Poll quickly after a control interaction; the first poll also runs right away
  spusScheduleQuickPoll(0);
  for (const d of [90, 220, 450, 800]) spusScheduleQuickPoll(d);
}

function spusLoop() {
  bridge.timer = null;
  if (!bridge.started) return;
  try {
    spusPoll();
  } catch (e) {
    console.warn('[Lyrics++] poll error:', e);
  }
  if (!bridge.started) return;
  const delay = typeof document !== 'undefined' && document.hidden ? SPUS_HIDDEN_POLL_MS : SPUS_POLL_MS;
  bridge.timer = setTimeout(spusLoop, delay);
}

// ---------------------------------------------------------------------------
// Playback controls
// ---------------------------------------------------------------------------

function spusClickControl(selectors) {
  const el = qs(selectors);
  if (!el) return false;
  try {
    if (!el.disabled) el.click();
    else return false;
  } catch {
    try {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    } catch {}
  }
  spusScheduleBurst();
  return true;
}

function spusTogglePlayback() {
  const btn = qs(SPOTIFY_SELECTORS.playPause);
  if (btn && !btn.disabled) {
    try {
      btn.click();
      spusScheduleBurst();
      return true;
    } catch {}
  }
  const media = bridge.activeMedia || spusPickActiveMedia(performance.now());
  if (media) {
    try {
      if (media.paused) {
        const p = media.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else {
        media.pause();
      }
      spusScheduleBurst();
      return true;
    } catch {}
  }
  return false;
}

function spusSetPlay(want) {
  const currently = state.playback.isPlaying;
  if (Boolean(currently) === Boolean(want)) {
    spusScheduleQuickPoll(0);
    return true;
  }
  return spusTogglePlayback();
}

function spusSeekViaSlider(targetMs, durationMs) {
  const input = qs(SPOTIFY_SELECTORS.seekSlider);
  if (!input) return false;
  let max = parseFloat(input.max);
  if (!isFinite(max) || max <= 0) max = parseFloat(input.getAttribute('aria-valuemax')) || 100;
  const unitMs = spusComputeSliderUnitMs(max, durationMs);
  if (!(unitMs > 0) || !(durationMs > 0)) return false;
  let newVal = Math.max(0, Math.min(max, targetMs / unitMs));
  // Keep the slider's natural precision (avoid 200.00000000000003 style values).
  newVal = Math.round(newVal * 1000) / 1000;
  try {
    const proto = (__spPageWin?.HTMLInputElement || HTMLInputElement).prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(input, String(newVal));
    else input.value = String(newVal);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch {
    return false;
  }
}

function spusSeekViaProgressBar(targetMs, durationMs) {
  if (!(durationMs > 0)) return false;
  const bar = qs(SPOTIFY_SELECTORS.progressBar);
  if (!bar) return false;
  const inner =
    (bar.matches('input[type="range"], [role="slider"], [role="progressbar"]')
      ? bar
      : bar.querySelector('input[type="range"], [role="slider"], [role="progressbar"]')) || bar;
  const rect = inner.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  const frac = Math.max(0, Math.min(1, targetMs / durationMs));
  const clientX = rect.left + rect.width * frac;
  const clientY = rect.top + rect.height / 2;
  const win = __spPageWin || window;
  const mouseBase = { bubbles: true, cancelable: true, view: win, clientX, clientY, button: 0 };
  const pointerBase = {
    bubbles: true,
    cancelable: true,
    view: win,
    clientX,
    clientY,
    button: 0,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  };
  const firePointer = (type, extra = {}) => {
    try {
      const Ctor = win.PointerEvent || PointerEvent;
      if (Ctor) inner.dispatchEvent(new Ctor(type, { ...pointerBase, ...extra }));
    } catch {}
  };
  try {
    firePointer('pointerdown', { buttons: 1 });
    inner.dispatchEvent(new MouseEvent('mousedown', { ...mouseBase, buttons: 1 }));
    firePointer('pointermove', { buttons: 1 });
    inner.dispatchEvent(new MouseEvent('mousemove', { ...mouseBase, buttons: 1 }));
    firePointer('pointerup', { buttons: 0 });
    inner.dispatchEvent(new MouseEvent('mouseup', { ...mouseBase, buttons: 0 }));
    inner.dispatchEvent(new MouseEvent('click', { ...mouseBase, buttons: 0 }));
    return true;
  } catch {
    return false;
  }
}

function spusSeek(targetMs) {
  const duration = bridge.durationMs || state.playback.durationMs || 0;
  let target = Math.max(0, Number(targetMs) || 0);
  if (duration > 0) target = Math.min(target, duration);
  const now = performance.now();

  bridge.seekTargetMs = target;
  bridge.seekHoldUntil = now + 1000;
  bridge.lastRawPos = null;
  bridge.lastRawChangeAt = 0;
  bridge.lastRawPrecision = '';

  // Optimistically move the clock so lyrics respond immediately
  try {
    linerClock.updatePlaybackState({
      isPlaying: Boolean(state.playback.isPlaying),
      positionMs: target,
      durationMs: duration || linerClock.durationMs || 0,
    });
    linerClock.seek(target);
  } catch {}
  state.playback.positionMs = target;
  events.emit('playback:progress', { positionMs: target, durationMs: duration || state.playback.durationMs || 0 });

  let done = false;

  // 1. The page's own range input behind the progress bar (lets Spotify's
  //    player handle the seek, including buffering it itself).
  done = spusSeekViaSlider(target, duration);

  // 2. Pointer / mouse events on the progress bar at the target fraction
  if (!done) done = spusSeekViaProgressBar(target, duration);

  // 3. Last resort: the page's active media element (works for plain streams,
  //    but MSE/EME streams may not refill data if seeked directly).
  if (!done) {
    const media = bridge.activeMedia;
    if (media && isFinite(media.duration) && media.duration > 1 && media.readyState >= 1) {
      try {
        media.currentTime = target / 1000;
        done = true;
      } catch {}
    }
  }

  spusScheduleBurst();
  spusScheduleQuickPoll(1050);
  spusScheduleQuickPoll(1300);
  return target;
}

// ---------------------------------------------------------------------------
// Public bridge + audio facade (used by verci.js)
// ---------------------------------------------------------------------------

const spotifyBridge = {
  start() {
    if (bridge.started) return;
    bridge.started = true;
    spusInstallMediaHooks();
    spusScheduleQuickPoll(0);
    if (bridge.timer === null) bridge.timer = setTimeout(spusLoop, SPUS_POLL_MS);
  },
  stop() {
    bridge.started = false;
    if (bridge.timer !== null) {
      clearTimeout(bridge.timer);
      bridge.timer = null;
    }
    for (const id of bridge.quickTimers) clearTimeout(id);
    bridge.quickTimers.clear();
  },
  pollNow() {
    try {
      spusPoll();
    } catch (e) {
      console.warn('[Lyrics++] poll error:', e);
    }
  },
  toggle() {
    return spusTogglePlayback();
  },
  play() {
    return spusSetPlay(true);
  },
  pause() {
    return spusSetPlay(false);
  },
  next() {
    return spusClickControl(SPOTIFY_SELECTORS.next);
  },
  previous() {
    return spusClickControl(SPOTIFY_SELECTORS.prev);
  },
  seek(ms) {
    return spusSeek(ms);
  },
  getState() {
    return {
      isPlaying: state.playback.isPlaying,
      positionMs: state.playback.positionMs,
      durationMs: state.playback.durationMs,
      track: state.playback.currentTrack,
      activeMedia: bridge.activeMedia,
    };
  },
};

const audio = {
  toggle: () => spotifyBridge.toggle(),
  play: () => spotifyBridge.play(),
  pause: () => spotifyBridge.pause(),
  next: () => spotifyBridge.next(),
  previous: () => spotifyBridge.previous(),
  seek: (ms) => spotifyBridge.seek(ms),
  setVolume: () => {},
};
