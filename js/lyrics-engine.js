// Spotifast Web - Lyrics System ported from Liner Desktop (https://github.com/tryliner/desktop)
// Ports:
// 1. Universal format parser (Musixmatch Richsync, MXM Subtitles, Enhanced LRC, Standard LRC, Plain)
// 2. Syllable Grouping Algorithm (WORD_LEVEL_LYRICS_REFERENCE.md)
// 3. High-Precision Clock Anchoring & RAF Animator Engine (hooks/useLyricsAnimator.ts)
// 4. Per-track Persistent Offset System & Math Clamping (engine/lyricsParser.ts & store/lyricsStore.ts)
// 5. Dual-level LRU Cache (store/lyricsCache.ts)

const STORAGE_OFFSETS_KEY = 'liner_lyrics_track_offsets_v1';
const CACHE_PREFIX = 'liner_lyrics_cache_';
const CACHE_INDEX_KEY = 'liner_lyrics_cache_index';
const MAX_CACHE_ENTRIES = 50;

// -------------------------------------------------------------
// 1. PARSER ENGINE (ported from tryliner/desktop engine/lyricsParser.ts)
// -------------------------------------------------------------

export function tryParseRichsync(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[')) return null;

  try {
    const lines = JSON.parse(trimmed);
    if (!Array.isArray(lines) || lines.length === 0 || typeof lines[0]?.ts !== 'number') {
      return null;
    }

    const syncedLines = lines.map((line) => {
      const startMs = Math.round(line.ts * 1000);
      const endMs = Math.round(line.te * 1000);
      const durationMs = Math.max(0, endMs - startMs);
      const wordsArray = Array.isArray(line.l) ? line.l : [];

      // Musixmatch richsync emits spaces as standalone tokens { c: " ", o: ... }.
      // Merge whitespace tokens into preceding word so words carry their natural trailing space.
      const mergedWords = [];
      for (const w of wordsArray) {
        if (!w || typeof w.c !== 'string') continue;
        if (w.c.trim().length === 0) {
          if (mergedWords.length > 0) {
            mergedWords[mergedWords.length - 1] = {
              ...mergedWords[mergedWords.length - 1],
              c: mergedWords[mergedWords.length - 1].c + w.c,
            };
          }
        } else {
          mergedWords.push(w);
        }
      }

      const text = mergedWords.map((w) => w.c).join('');

      const words = mergedWords.map((w, i, arr) => {
        const rawOffsetMs = Math.round((w.o ?? 0) * 1000);
        // Liner handles both relative and absolute offsets without time doubling
        const wordStart = rawOffsetMs >= startMs ? rawOffsetMs : startMs + rawOffsetMs;
        const nextRaw = arr[i + 1]?.o;
        const nextWordStart =
          nextRaw !== undefined
            ? (Math.round((nextRaw ?? 0) * 1000) >= startMs
                ? Math.round((nextRaw ?? 0) * 1000)
                : startMs + Math.round((nextRaw ?? 0) * 1000))
            : endMs;

        return {
          text: w.c,
          timeMs: wordStart,
          endMs: Math.max(wordStart, nextWordStart),
          durationMs: Math.max(0, nextWordStart - wordStart),
        };
      });

      return {
        timeMs: startMs,
        durationMs,
        text,
        words: words.length > 0 ? words : undefined,
      };
    });

    return {
      syncedLines,
      plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
      isWordSynced: true,
      isLineSynced: true,
      format: 'richsync',
    };
  } catch {
    return null;
  }
}

export function tryParseMxmSubtitles(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[')) return null;

  try {
    const lines = JSON.parse(trimmed);
    if (!Array.isArray(lines) || lines.length === 0 || typeof lines[0]?.time?.total !== 'number') {
      return null;
    }

    const syncedLines = lines
      .map((line) => {
        const text = typeof line.text === 'string' ? line.text.trim() : '';
        if (!text) return null;
        const startMs = Math.round(Number(line.time?.total ?? 0) * 1000);
        return {
          timeMs: startMs,
          durationMs: 0,
          text,
        };
      })
      .filter(Boolean);

    return {
      syncedLines,
      plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
      isWordSynced: false,
      isLineSynced: true,
      format: 'mxm_subtitles',
    };
  } catch {
    return null;
  }
}

export function tryParseEnhancedLrc(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  // Enhanced LRC contains inline word timestamps like <00:12.34> or <12:34>
  if (!trimmed.includes('<') || !trimmed.includes('>')) return null;

  const rawLines = trimmed.split('\n');
  const syncedLines = [];
  let foundWordSync = false;

  for (const line of rawLines) {
    const lineMatch = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (!lineMatch) continue;

    const lineStartMs = Math.round((parseInt(lineMatch[1], 10) * 60 + parseFloat(lineMatch[2])) * 1000);
    const content = lineMatch[3] || '';

    // Check for inline syllables / words: <mm:ss.xx> word
    const tagRegex = /<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g;
    const words = [];
    let match;

    while ((match = tagRegex.exec(content)) !== null) {
      const wTimeMs = Math.round((parseInt(match[1], 10) * 60 + parseFloat(match[2])) * 1000);
      const text = match[3];
      words.push({
        text,
        timeMs: wTimeMs,
        endMs: wTimeMs, // will adjust below
      });
    }

    if (words.length > 0) {
      foundWordSync = true;
      for (let w = 0; w < words.length; w++) {
        const nextTime = words[w + 1]?.timeMs;
        if (nextTime !== undefined) {
          words[w].endMs = nextTime;
        } else {
          words[w].endMs = words[w].timeMs + 800;
        }
      }
      const fullText = words.map((w) => w.text).join('').trim();
      syncedLines.push({
        timeMs: lineStartMs,
        text: fullText,
        words,
      });
    } else {
      // Fallback standard LRC line
      syncedLines.push({
        timeMs: lineStartMs,
        text: content.trim(),
      });
    }
  }

  if (!foundWordSync || syncedLines.length === 0) return null;

  return {
    syncedLines,
    plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
    isWordSynced: true,
    isLineSynced: true,
    format: 'enhanced_lrc',
  };
}

export function parseStandardLrc(raw, songDurationMs = 0) {
  if (!raw || typeof raw !== 'string') return null;
  const rawLines = raw.trim().split('\n');
  const parsedLines = [];

  for (const rawLine of rawLines) {
    const m = rawLine.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/);
    if (m) {
      const timeMs = Math.round((parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000);
      parsedLines.push({
        timeMs,
        text: m[3] || '',
      });
    }
  }

  if (!parsedLines.length) return null;

  // Syllable / word distribution based on Liner natural vocal cadencing
  const syncedLines = parsedLines.map((line, idx) => {
    const nextLine = parsedLines[idx + 1];
    const startTime = line.timeMs;
    let rawGap = nextLine ? nextLine.timeMs - startTime : 3500;
    if (rawGap <= 0) rawGap = 3000;

    const rawWords = line.text.trim().split(/\s+/).filter(Boolean);
    if (!rawWords.length) {
      return {
        timeMs: startTime,
        durationMs: rawGap,
        text: line.text,
        words: [],
      };
    }

    // Liner natural cadence: words average ~260-320ms; avoid dragging over long guitar/drum gaps
    const wordCount = rawWords.length;
    const naturalSingingDuration = Math.max(600, wordCount * 280 + 300);
    const activeDuration = Math.min(rawGap, naturalSingingDuration);
    const singingEndTime = startTime + activeDuration;

    const totalWeight = rawWords.reduce((acc, w) => acc + Math.max(2, w.length), 0);
    let curTime = startTime;

    const words = rawWords.map((word, wIdx) => {
      const weight = Math.max(2, word.length);
      const wordDur = Math.round(activeDuration * (weight / totalWeight));
      const wStart = curTime;
      const wEnd = wIdx === wordCount - 1 ? singingEndTime : wStart + wordDur;
      curTime = wEnd;

      return {
        text: word + (wIdx < wordCount - 1 ? ' ' : ''),
        timeMs: wStart,
        endMs: wEnd,
        durationMs: Math.max(0, wEnd - wStart),
      };
    });

    return {
      timeMs: startTime,
      durationMs: rawGap,
      text: line.text,
      words,
    };
  });

  return {
    syncedLines,
    plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
    isWordSynced: true,
    isLineSynced: true,
    format: 'lrc',
  };
}

export function parseRawLyrics(raw, formatHint, songDurationMs = 0) {
  if (!raw || !raw.trim()) {
    return { syncedLines: [], plainLyrics: null, isWordSynced: false, isLineSynced: false };
  }

  const trimmed = raw.trim();

  // Try in priority order matching Liner
  const richsync = tryParseRichsync(trimmed);
  if (richsync) return richsync;

  const enhancedLrc = tryParseEnhancedLrc(trimmed);
  if (enhancedLrc) return enhancedLrc;

  const mxm = tryParseMxmSubtitles(trimmed);
  if (mxm) return mxm;

  const lrc = parseStandardLrc(trimmed, songDurationMs);
  if (lrc) return lrc;

  // Plain lyrics fallback
  return {
    syncedLines: [],
    plainLyrics: trimmed,
    isWordSynced: false,
    isLineSynced: false,
    format: 'plain',
  };
}

// -------------------------------------------------------------
// 2. SYLLABLE GROUPING ALGORITHM (from Liner WORD_LEVEL_LYRICS_REFERENCE.md)
// -------------------------------------------------------------

export function groupSyllablesIntoWords(rawWords, lineText = '') {
  if (!rawWords || rawWords.length === 0) return [];
  const words = [];
  let currentGroup = [];
  let charCursor = 0;

  for (let i = 0; i < rawWords.length; i++) {
    const w = rawWords[i];
    if (!w || !w.text) continue;

    const trimmed = w.text.trim();
    if (trimmed.length === 0) {
      if (currentGroup.length > 0) {
        words.push({ syllables: currentGroup });
        currentGroup = [];
      }
      continue;
    }

    const foundIdx = lineText ? lineText.indexOf(trimmed, charCursor) : -1;
    let isContinuation = false;

    if (currentGroup.length > 0) {
      const prevSyllable = currentGroup[currentGroup.length - 1];
      const prevEndsSpace = /\s$/.test(prevSyllable.text);
      const currStartsSpace = /^\s/.test(w.text);

      if (foundIdx >= 0) {
        const textBetween = lineText.slice(charCursor, foundIdx);
        const hasSpaceBetween = /\s/.test(textBetween);
        if (!hasSpaceBetween && !prevEndsSpace && !currStartsSpace) {
          isContinuation = true;
        }
      } else if (!prevEndsSpace && !currStartsSpace) {
        isContinuation = true;
      }
    }

    if (foundIdx >= 0) {
      charCursor = foundIdx + trimmed.length;
    }

    if (isContinuation) {
      currentGroup.push({
        text: trimmed,
        timeMs: w.timeMs,
        endMs: w.endMs,
        globalIndex: i,
      });
    } else {
      if (currentGroup.length > 0) {
        words.push({ syllables: currentGroup });
      }
      currentGroup = [
        {
          text: trimmed,
          timeMs: w.timeMs,
          endMs: w.endMs,
          globalIndex: i,
        },
      ];
    }
  }

  if (currentGroup.length > 0) {
    words.push({ syllables: currentGroup });
  }

  return words;
}

// -------------------------------------------------------------
// 3. OFFSET ENGINE (ported from tryliner/desktop engine/lyricsParser.ts & lyricsOffset.test.ts)
// -------------------------------------------------------------

export function applyLyricsOffset(parsed, offsetMs = 0) {
  if (!parsed || !offsetMs) return parsed;

  const syncedLines = (parsed.syncedLines || []).map((line) => {
    const timeMs = Math.max(0, line.timeMs + offsetMs);
    const words = line.words?.map((word) => ({
      ...word,
      timeMs: Math.max(0, word.timeMs + offsetMs),
      endMs: Math.max(0, word.endMs + offsetMs),
    }));

    return {
      ...line,
      timeMs,
      ...(words ? { words } : {}),
    };
  });

  return {
    ...parsed,
    syncedLines,
  };
}

let memoryOffsets = {};

export function loadSavedTrackOffsets() {
  try {
    const raw = localStorage.getItem(STORAGE_OFFSETS_KEY);
    if (raw) {
      memoryOffsets = { ...memoryOffsets, ...JSON.parse(raw) };
    }
  } catch {}
  return memoryOffsets;
}

export function saveTrackOffset(trackKey, offsetMs) {
  if (!trackKey) return;
  loadSavedTrackOffsets();
  if (offsetMs === 0) {
    delete memoryOffsets[trackKey];
  } else {
    memoryOffsets[trackKey] = offsetMs;
  }
  try {
    localStorage.setItem(STORAGE_OFFSETS_KEY, JSON.stringify(memoryOffsets));
  } catch {}
}

export function getTrackOffset(trackKey) {
  if (!trackKey) return 0;
  loadSavedTrackOffsets();
  return memoryOffsets[trackKey] || 0;
}

// -------------------------------------------------------------
// 4. WORD PROGRESS CALCULATION (from Liner hooks/useLyricsAnimator.ts & lyricsAnimator.test.ts)
// -------------------------------------------------------------

export function calcWordProgress(estimated, word) {
  if (!word) return 0;
  if (word.endMs <= word.timeMs) {
    return estimated >= word.timeMs ? 100 : 0;
  }
  if (estimated >= word.endMs) {
    return 100;
  }
  if (estimated >= word.timeMs) {
    const pct = ((estimated - word.timeMs) / (word.endMs - word.timeMs)) * 100;
    return Math.max(0, Math.min(100, isNaN(pct) ? 0 : pct));
  }
  return 0;
}

// -------------------------------------------------------------
// 5. HIGH-PRECISION CLOCK & ANIMATOR (ported from Liner hooks/useLyricsAnimator.ts)
// -------------------------------------------------------------

export class LinerLyricsClock {
  constructor() {
    this.anchorPos = 0;
    this.anchorTime = performance.now();
    this.isPlaying = false;
    this.durationMs = 0;
    this.rafId = null;
    this.subscribers = new Set();
  }

  updatePlaybackState({ isPlaying, positionMs, durationMs }) {
    const prevPlaying = this.isPlaying;
    this.isPlaying = Boolean(isPlaying);
    if (durationMs !== undefined) this.durationMs = durationMs;

    const now = performance.now();

    // Liner clock rule: reset anchor when isPlaying transitions to true so clock begins at exact moment
    if (!prevPlaying && this.isPlaying) {
      this.anchorPos = positionMs;
      this.anchorTime = now;
    } else if (!this.isPlaying) {
      this.anchorPos = positionMs;
      this.anchorTime = now;
    } else {
      // Drift protection: re-anchor only if drift exceeds 150ms
      const currentExtrapolated = this.anchorPos + (now - this.anchorTime);
      if (Math.abs(currentExtrapolated - positionMs) > 150) {
        this.anchorPos = positionMs;
        this.anchorTime = now;
      }
    }
  }

  seek(positionMs) {
    this.anchorPos = positionMs;
    this.anchorTime = performance.now();
  }

  getEstimatedTime() {
    if (!this.isPlaying) return this.anchorPos;
    const now = performance.now();
    const elapsed = now - this.anchorTime;
    return Math.min(this.durationMs || Infinity, Math.max(0, this.anchorPos + elapsed));
  }

  start() {
    if (this.rafId) return;

    const tick = () => {
      const estimated = this.getEstimatedTime();
      for (const cb of this.subscribers) {
        try {
          cb(estimated, this.isPlaying);
        } catch (e) {
          console.error('LinerLyricsClock tick error:', e);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  subscribe(cb) {
    this.subscribers.add(cb);
    if (this.subscribers.size === 1) {
      this.start();
    }
    return () => {
      this.subscribers.delete(cb);
      if (this.subscribers.size === 0) {
        this.stop();
      }
    };
  }
}

export const linerClock = new LinerLyricsClock();

// -------------------------------------------------------------
// 6. DUAL-LEVEL LRU CACHE & FETCHER (ported from Liner store/lyricsCache.ts)
// -------------------------------------------------------------

class LinerLyricsCache {
  constructor() {
    this.mem = new Map();
  }

  get(key) {
    if (this.mem.has(key)) return this.mem.get(key);
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (raw) {
        const item = JSON.parse(raw);
        this.mem.set(key, item);
        return item;
      }
    } catch {}
    return null;
  }

  set(key, data) {
    this.mem.set(key, data);
    try {
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(data));
      this._touch(key);
    } catch {
      this._evict(15);
      try {
        localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(data));
      } catch {}
    }
  }

  _getIndex() {
    try {
      const raw = localStorage.getItem(CACHE_INDEX_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  _touch(key) {
    let index = this._getIndex().filter((k) => k !== key);
    index.push(key);
    if (index.length > MAX_CACHE_ENTRIES) {
      const toRemove = index.splice(0, index.length - MAX_CACHE_ENTRIES);
      for (const oldKey of toRemove) {
        this.mem.delete(oldKey);
        try {
          localStorage.removeItem(CACHE_PREFIX + oldKey);
        } catch {}
      }
    }
    try {
      localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(index));
    } catch {}
  }

  _evict(count) {
    const index = this._getIndex();
    const toRemove = index.splice(0, count);
    for (const oldKey of toRemove) {
      this.mem.delete(oldKey);
      try {
        localStorage.removeItem(CACHE_PREFIX + oldKey);
      } catch {}
    }
    try {
      localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(index));
    } catch {}
  }
}

export const lyricsCache = new LinerLyricsCache();

export async function fetchLinerLyrics(track) {
  if (!track || !track.name) return null;
  const cacheKey = track.uri || `${track.name}::${track.artists?.[0]?.name || ''}`;
  const cached = lyricsCache.get(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    track_name: track.name,
    artist_name: track.artists?.[0]?.name || '',
    album_name: track.album?.name || '',
    duration: Math.round((track.duration_ms || 0) / 1000),
  });

  let rawContent = null;
  let rawFormat = null;

  try {
    const res = await fetch(`https://lrclib.net/api/get?${params}`);
    if (res.ok) {
      const d = await res.json();
      if (d.syncedLyrics) {
        rawContent = d.syncedLyrics;
        rawFormat = 'lrc';
      } else if (d.plainLyrics) {
        rawContent = d.plainLyrics;
        rawFormat = 'plain';
      }
    }
  } catch (err) {
    console.warn('LRCLIB fetch failed:', err);
  }

  if (!rawContent) return null;

  const parsed = parseRawLyrics(rawContent, rawFormat, track.duration_ms || 0);
  const result = {
    ...parsed,
    raw: rawContent,
    rawFormat,
    synced: parsed.isLineSynced,
    lines: parsed.syncedLines.map((l) => ({
      time: l.timeMs,
      text: l.text,
      words: l.words,
    })),
  };

  lyricsCache.set(cacheKey, result);
  return result;
}
