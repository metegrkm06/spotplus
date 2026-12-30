// Spotiplus Web - Complete Lyrics System Ported from Liner Desktop (https://github.com/tryliner/desktop)
// & @braccato/parsers + @braccato/provider-blyrics
//
// Architecture ported directly from Liner Desktop:
// 1. Multi-Format Parser Suite (@braccato/parsers + src/features/lyrics/lib/lyricsParser.ts):
//    - Apple Music / Binimum TTML (word/syllable spans, background vocals x-bg, songwriter metadata)
//    - Kugou KRC / QQ QRC / NetEase YRC (word/syllable timing + @braccato credit & synthetic header stripping)
//    - Musixmatch Richsync (word-level JSON with whitespace token merging)
//    - Musixmatch Subtitles (line-level JSON)
//    - Enhanced LRC (<mm:ss.xx> inline word tags, [bg:...] background vocals, [offset:...] & lrcFixers)
//    - Standard LRC ([mm:ss.xx] line-level sync) & Plain lyrics
// 2. Candidate Scoring & Multi-Provider LRU Cache (src/features/lyrics/store/lyricsCache.ts):
//    - SYNC_RANK: word_level (3) > syllable_level (2) > line_level (1) > plain (0)
//    - compareLyricsCandidates, isBetterLyricsCandidate, shouldCacheLyricsCandidate
//    - Provider switching (selectTrackProvider) across Binimum, Kugou KRC, NetEase YRC, LRCLib
// 3. High-Precision Clock & Active Line/Word Animator (src/features/lyrics/hooks/useLyricsAnimator.ts):
//    - Monotonic performance.now() interpolation with play-transition anchor & 150ms drift guard
//    - Simultaneous multi-line active detection (main + overlapping/background vocals)
//    - Clamped early line anticipation (Math.max(prevEnd, line.timeMs - leadMs))
import { state } from './state.js';

const STORAGE_OFFSETS_KEY = 'liner_lyrics_track_offsets_v1';
const STORAGE_PROVIDER_PREF_KEY = 'liner_lyrics_track_providers_v1';
const CACHE_PREFIX = 'liner_lyrics_v4_item_';
const CACHE_INDEX_KEY = 'liner_lyrics_v4_index';
const MAX_CACHE_ENTRIES = 120;

export const SYNC_RANK = {
  plain: 0,
  line_level: 1,
  syllable_level: 2,
  word_level: 3,
};

// -------------------------------------------------------------
// 1. CREDIT & HEADER LINE FILTER (ported from @braccato/parsers)
// -------------------------------------------------------------

const SONGWRITER_ROLES = [
  '词', '詞', '作词', '作詞', '曲', '作曲', '词曲', '詞曲', '作词作曲', '作詞作曲',
  'writtenby', 'lyricsby', 'composedby', 'lyricist', 'composer',
];

const CREDIT_ROLES = [
  ...SONGWRITER_ROLES,
  '编曲', '編曲', '和声', '和聲', '混音', '吉他', '制作人', '製作人', '演唱', '原唱',
  '翻唱', '后期', '後期', '和音', '录音', '錄音', '策划', '策劃', '伴奏', '美工',
  '海报', '海報', '旁白', 'producedby', 'arrangedby', 'mixing', 'mastering',
  'vocal', 'vocals', 'guitar', 'bass', 'drums', 'producer', 'arranger',
];

const CJK_ROLE_SUFFIXES = ['词', '詞', '曲', '声', '聲', '音'];
const ROLE_SPLIT_RE = /[/&、,，・·]/;
const COLON_LINE_RE = /^([^:：]+)[:：]\s*(.+)$/;

function normRoleKey(s) {
  return (s || '').toLowerCase().replace(/\s+/g, '');
}

function isSingleCreditRole(role) {
  if (CREDIT_ROLES.includes(role)) return true;
  return role.length <= 4 && CJK_ROLE_SUFFIXES.some((sfx) => role.endsWith(sfx));
}

function isCreditRolePrefix(prefix) {
  const n = normRoleKey(prefix);
  if (CREDIT_ROLES.includes(n)) return true;
  const parts = n.replace(/[a-z]+/g, '').split(ROLE_SPLIT_RE).filter(Boolean);
  return parts.length > 0 && parts.every(isSingleCreditRole);
}

export function isCreditLine(text) {
  if (!text) return false;
  const m = text.trim().match(COLON_LINE_RE);
  return m !== null && isCreditRolePrefix(m[1]);
}

function normAlphaNum(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9\u3000-\u9fff\uac00-\ud7af]/g, '');
}

export function stringSimilarity(str1, str2, substringLength = 2) {
  const r = (str1 || '').toLowerCase();
  const o = (str2 || '').toLowerCase();
  if (r.length < substringLength || o.length < substringLength) return 0;
  const map = new Map();
  for (let i = 0; i < r.length - (substringLength - 1); i++) {
    const sub = r.substring(i, i + substringLength);
    map.set(sub, (map.get(sub) || 0) + 1);
  }
  let match = 0;
  for (let i = 0; i < o.length - (substringLength - 1); i++) {
    const sub = o.substring(i, i + substringLength);
    const count = map.get(sub) || 0;
    if (count > 0) {
      map.set(sub, count - 1);
      match++;
    }
  }
  return (match * 2) / (r.length + o.length - (substringLength - 1) * 2);
}

// Ported from @braccato/parsers Bt() function (filters synthetic title cards & credits in QRC/KRC/YRC)
function shouldKeepQrcLine(lineText, words, isEarlyLine, meta = {}) {
  const trimmed = (lineText || '').trim();
  if (!trimmed) return false;
  if (isCreditLine(trimmed)) return false;

  if (isEarlyLine) {
    if (meta && (meta.title || meta.artist)) {
      const h = normAlphaNum(trimmed);
      const t = normAlphaNum(meta.title || '');
      const a = normAlphaNum(meta.artist || '');
      if (
        (t && h.includes(t) && a && h.includes(a)) ||
        (t && h.includes(t) && !a && h.length < t.length + 15) ||
        (a && h === a)
      ) {
        return false;
      }
      const combined = `${meta.title || ''} ${meta.artist || ''}`.trim();
      if (combined && stringSimilarity(trimmed, combined) > 0.5) {
        return false;
      }
    }
    // Synthetic uniform-duration header check from @braccato/parsers line 595
    if (
      words &&
      words.length > 2 &&
      words.every((w) => Math.abs(w.durationMs - words[0].durationMs) < 10)
    ) {
      return false;
    }
  }
  return true;
}

// -------------------------------------------------------------
// 2. MULTI-FORMAT PARSER SUITE (@braccato/parsers + Liner lyricsParser.ts)
// -------------------------------------------------------------

export function parseTTMLTime(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  const s = String(val).trim();
  const unitMatch = s.match(/^([\d.]+)(h|m|s|ms)$/i);
  if (unitMatch) {
    const num = parseFloat(unitMatch[1]);
    const unit = unitMatch[2].toLowerCase();
    if (unit === 'h') return Math.round(num * 3600000);
    if (unit === 'm') return Math.round(num * 60000);
    if (unit === 's') return Math.round(num * 1000);
    if (unit === 'ms') return Math.round(num);
  }
  const parts = s.split(':').map((p) => p.replace(/[^0-9.]/g, ''));
  try {
    if (parts.length === 1) return Math.round(parseFloat(parts[0]) * 1000);
    if (parts.length === 2) {
      return Math.round(parseInt(parts[0], 10) * 60000 + parseFloat(parts[1]) * 1000);
    }
    if (parts.length === 3) {
      return Math.round(
        parseInt(parts[0], 10) * 3600000 +
          parseInt(parts[1], 10) * 60000 +
          parseFloat(parts[2]) * 1000
      );
    }
  } catch {}
  return 0;
}

function getAttrLocal(el, localName) {
  if (!el || !el.attributes) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const name = attr.localName || attr.name.split(':').pop();
    if (name === localName) return attr.value;
  }
  return null;
}

export function tryParseTTML(raw, songDurationMs = 0) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.includes('<tt') || !trimmed.includes('</tt>')) return null;

  try {
    const cleanXml = trimmed.replace(/\\"/g, '"');
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanXml, 'text/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      // Fallback: strip unbound namespace prefixes if XML parser complained
      const fallbackXml = cleanXml.replace(/<(\/?)\w+:/g, '<$1').replace(/\s\w+:(\w+=)/g, ' $1');
      const doc2 = parser.parseFromString(fallbackXml, 'text/xml');
      if (doc2.getElementsByTagName('parsererror').length > 0) return null;
      return _extractTTMLFromDoc(doc2, songDurationMs);
    }
    return _extractTTMLFromDoc(doc, songDurationMs);
  } catch {
    return null;
  }
}

function _extractTTMLFromDoc(doc, songDurationMs = 0) {
  const songwriters = [];
  const swEls = doc.getElementsByTagName('songwriter');
  for (let i = 0; i < swEls.length; i++) {
    const sw = (swEls[i].textContent || '').trim();
    if (sw && !songwriters.includes(sw)) songwriters.push(sw);
  }

  const pNodes = Array.from(doc.getElementsByTagName('p'));
  if (!pNodes.length) return null;

  const syncedLines = [];
  let hasAnyWordSync = false;

  for (const p of pNodes) {
    const beginAttr = getAttrLocal(p, 'begin');
    if (!beginAttr) continue;
    const endAttr = getAttrLocal(p, 'end');
    const lineStartMs = parseTTMLTime(beginAttr);
    const lineEndMs = endAttr ? parseTTMLTime(endAttr) : lineStartMs + 3000;
    const lineDurationMs = Math.max(0, lineEndMs - lineStartMs);
    const agent = getAttrLocal(p, 'agent') || undefined;

    const rawTokens = [];
    let lineHasWordSpans = false;

    const walkChildren = (parentNode, isBg = false) => {
      for (let i = 0; i < parentNode.childNodes.length; i++) {
        const node = parentNode.childNodes[i];
        if (node.nodeType === 3) {
          // Text node (such as spaces between <span> elements)
          const txt = node.nodeValue || '';
          if (txt) {
            rawTokens.push({ text: txt, isSpaceOnly: txt.trim().length === 0, isBackground: isBg });
          }
        } else if (node.nodeType === 1) {
          const role = getAttrLocal(node, 'role');
          const nodeBg = isBg || role === 'x-bg';
          const sBegin = getAttrLocal(node, 'begin');
          const sEnd = getAttrLocal(node, 'end');
          // Check if this span wraps inner timed spans (like a <span ttm:role="x-bg"> container)
          const childElementSpans = Array.from(node.childNodes).filter(
            (cn) => cn.nodeType === 1 && getAttrLocal(cn, 'begin')
          );
          if (childElementSpans.length > 0) {
            walkChildren(node, nodeBg);
          } else if (sBegin !== null) {
            const wStart = parseTTMLTime(sBegin);
            const wEnd = sEnd !== null ? parseTTMLTime(sEnd) : wStart + 250;
            const txt = node.textContent || '';
            if (txt) {
              lineHasWordSpans = true;
              rawTokens.push({
                text: txt,
                timeMs: wStart,
                endMs: Math.max(wStart, wEnd),
                durationMs: Math.max(0, wEnd - wStart),
                isBackground: nodeBg,
                isSpaceOnly: txt.trim().length === 0,
              });
            }
          } else {
            walkChildren(node, nodeBg);
          }
        }
      }
    };

    walkChildren(p, false);

    if (lineHasWordSpans) {
      hasAnyWordSync = true;
      // Merge standalone whitespace tokens into the preceding word (matching Liner lyricsParser.ts)
      const mergedWords = [];
      for (const tok of rawTokens) {
        if (tok.isSpaceOnly) {
          if (mergedWords.length > 0) {
            mergedWords[mergedWords.length - 1].text += tok.text;
          }
        } else if (tok.timeMs !== undefined) {
          mergedWords.push({
            text: tok.text,
            timeMs: tok.timeMs,
            endMs: tok.endMs,
            durationMs: tok.durationMs,
            ...(tok.isBackground ? { isBackground: true } : {}),
          });
        }
      }

      // Strip surrounding parens on background vocal words if needed and build full text
      const mainText = mergedWords
        .filter((w) => !w.isBackground)
        .map((w) => w.text)
        .join('')
        .trim();
      const bgText = mergedWords
        .filter((w) => w.isBackground)
        .map((w) => w.text)
        .join('')
        .trim();
      const fullText = mainText || bgText || (p.textContent || '').trim();

      if (fullText) {
        syncedLines.push({
          timeMs: lineStartMs,
          durationMs: lineDurationMs,
          text: fullText,
          words: mergedWords.length > 0 ? mergedWords : undefined,
          ...(agent ? { agent } : {}),
        });
      }
    } else {
      const fullText = (p.textContent || '').replace(/\s+/g, ' ').trim();
      if (fullText && !isCreditLine(fullText)) {
        syncedLines.push({
          timeMs: lineStartMs,
          durationMs: lineDurationMs,
          text: fullText,
          ...(agent ? { agent } : {}),
        });
      }
    }
  }

  if (!syncedLines.length) return null;

  return {
    syncedLines,
    plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
    isWordSynced: hasAnyWordSync,
    isLineSynced: true,
    format: 'ttml',
    songwriters,
  };
}

export function tryParseQrcOrKrc(raw, songDurationMs = 0, meta = {}) {
  if (!raw || typeof raw !== 'string') return null;
  let content = raw.trim();

  // Extract LyricContent="..." if wrapped in QQ XML
  const xmlMatch = content.match(/LyricContent="([\s\S]*?)"\s*(?:\/?>|[a-zA-Z]+=)/);
  if (xmlMatch) {
    content = xmlMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  }

  // Must contain [start,duration] line headers
  if (!/\[\d+,\d+\]/.test(content)) return null;
  if (!/<\d+,\d+/.test(content) && !/\(\d+,\d+/.test(content)) return null;

  const lines = content.split(/\r?\n/);
  const syncedLines = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^\[[a-zA-Z]+:/.test(trimmed)) continue;

    const headerMatch = trimmed.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!headerMatch) continue;

    const lineStartMs = parseInt(headerMatch[1], 10);
    const lineDurMs = parseInt(headerMatch[2], 10);
    const rest = headerMatch[3] || '';

    const rawWords = [];

    if (/<\d+,\d+(?:,\d+)?>/.test(rest)) {
      // Kugou KRC format: <offsetMs,durationMs,0>word
      const krcRe = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g;
      let m;
      while ((m = krcRe.exec(rest)) !== null) {
        const offsetMs = parseInt(m[1], 10);
        const durMs = parseInt(m[2], 10);
        const wText = m[3] || '';
        const wStart = lineStartMs + offsetMs;
        rawWords.push({
          text: wText,
          timeMs: wStart,
          endMs: wStart + durMs,
          durationMs: durMs,
        });
      }
    } else if (/\(\d+,\d+,\d+\)/.test(rest)) {
      // NetEase YRC format: (startTimeMs,durationMs,0)word
      const yrcRe = /\((\d+),(\d+),\d+\)([^(]*)/g;
      let m;
      while ((m = yrcRe.exec(rest)) !== null) {
        const rawStart = parseInt(m[1], 10);
        const durMs = parseInt(m[2], 10);
        const wText = m[3] || '';
        const wStart = rawStart >= lineStartMs ? rawStart : lineStartMs + rawStart;
        rawWords.push({
          text: wText,
          timeMs: wStart,
          endMs: wStart + durMs,
          durationMs: durMs,
        });
      }
    } else if (/\(\d+,\d+\)/.test(rest)) {
      // QQ Music QRC format: word(startTimeMs,durationMs)
      const qrcRe = /\((\d+),(\d+)\)/g;
      let lastIdx = 0;
      let m;
      while ((m = qrcRe.exec(rest)) !== null) {
        const wText = rest.slice(lastIdx, m.index);
        const rawStart = parseInt(m[1], 10);
        const durMs = parseInt(m[2], 10);
        const wStart = rawStart >= lineStartMs ? rawStart : lineStartMs + rawStart;
        rawWords.push({
          text: wText,
          timeMs: wStart,
          endMs: wStart + durMs,
          durationMs: durMs,
        });
        lastIdx = m.index + m[0].length;
      }
    }

    // Merge whitespace-only tokens into preceding word (Liner rule)
    const mergedWords = [];
    for (const w of rawWords) {
      if (!w.text) continue;
      if (w.text.trim().length === 0) {
        if (mergedWords.length > 0) {
          mergedWords[mergedWords.length - 1].text += w.text;
        }
      } else {
        mergedWords.push(w);
      }
    }

    const lineText = mergedWords.map((w) => w.text).join('').trim();
    if (!shouldKeepQrcLine(lineText, mergedWords, syncedLines.length < 5, meta)) {
      continue;
    }

    syncedLines.push({
      timeMs: lineStartMs,
      durationMs: lineDurMs,
      text: lineText,
      words: mergedWords.length > 0 ? mergedWords : undefined,
    });
  }

  if (!syncedLines.length) return null;

  // Fix 0 durations on last word / line using next line start time (ported from @braccato/parsers Vt)
  for (let i = 0; i < syncedLines.length; i++) {
    const line = syncedLines[i];
    const nextLine = syncedLines[i + 1];
    if (line.durationMs === 0) {
      line.durationMs = nextLine
        ? Math.max(0, nextLine.timeMs - line.timeMs)
        : Math.max(0, songDurationMs - line.timeMs);
    }
    if (line.words && line.words.length > 0) {
      const lastW = line.words[line.words.length - 1];
      if (lastW.durationMs === 0) {
        const endTarget = nextLine ? nextLine.timeMs : songDurationMs || lastW.timeMs + 500;
        lastW.durationMs = Math.max(0, endTarget - lastW.timeMs);
        lastW.endMs = lastW.timeMs + lastW.durationMs;
      }
    }
  }

  return {
    syncedLines,
    plainLyrics: syncedLines.map((l) => l.text).join('\n').trim(),
    isWordSynced: syncedLines.some((l) => l.words && l.words.length > 0),
    isLineSynced: true,
    format: 'qrc',
  };
}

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
        const wordStart = rawOffsetMs >= startMs ? rawOffsetMs : startMs + rawOffsetMs;
        const nextRaw = arr[i + 1]?.o;
        const nextWordStart =
          nextRaw !== undefined
            ? Math.round((nextRaw ?? 0) * 1000) >= startMs
              ? Math.round((nextRaw ?? 0) * 1000)
              : startMs + Math.round((nextRaw ?? 0) * 1000)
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

// Ported directly from @braccato/parsers parseLRC ($t) & lrcFixers (Xt)
const LRC_META_KEYS = ['ti', 'ar', 'al', 'au', 'lr', 'length', 'by', 'offset', 're', 'tool', 've', '#'];
const LRC_TIME_RE = /\[(\d+:\d+(?:\.\d+)?)\]/g;
const LRC_WORD_RE = /<(\d+:\d+(?:\.\d+)?)>/g;
const LRC_META_RE = /^\[(\w+):(.*)\]$/;
const LRC_BG_RE = /\[bg:(.*)\]\s*$/;

function parseLrcTimestamp(str) {
  if (!str) return 0;
  if (typeof str === 'number') return str;
  const parts = str.split(':');
  try {
    if (parts.length === 1) return Math.round(parseFloat(parts[0]) * 1000);
    if (parts.length === 2) {
      return Math.round(parseInt(parts[0], 10) * 60000 + parseFloat(parts[1]) * 1000);
    }
    if (parts.length === 3) {
      return Math.round(
        parseInt(parts[0], 10) * 3600000 +
          parseInt(parts[1], 10) * 60000 +
          parseFloat(parts[2]) * 1000
      );
    }
  } catch {}
  return 0;
}

export function parseLRC(raw, songDurationMs = 0) {
  if (!raw || typeof raw !== 'string') return null;
  const rawLines = raw.split(/\r?\n/);
  const entries = [];
  const meta = {};

  for (const rawLine of rawLines) {
    const a = rawLine.trim();
    if (!a) continue;
    const metaMatch = a.match(LRC_META_RE);
    if (metaMatch && LRC_META_KEYS.includes(metaMatch[1].toLowerCase())) {
      meta[metaMatch[1].toLowerCase()] = metaMatch[2];
      continue;
    }

    let minTime = Number.POSITIVE_INFINITY;
    let maxTime = Number.NEGATIVE_INFINITY;
    let count = 0;
    for (const m of a.matchAll(LRC_TIME_RE)) {
      const t = parseLrcTimestamp(m[1]);
      if (t < minTime) minTime = t;
      if (t > maxTime) maxTime = t;
      count++;
    }
    if (count === 0) continue;

    const rest = a.replace(LRC_TIME_RE, '').trim();
    const parts = [];
    let prevWordStart = null;
    let fullText = '';

    const bgMatch = rest.match(LRC_BG_RE);
    const mainPartStr = bgMatch ? rest.slice(0, bgMatch.index) : rest;
    const bgPartStr = bgMatch ? bgMatch[1] : null;

    const splitTokens = mainPartStr.split(LRC_WORD_RE);
    const hasStandaloneSpaces = splitTokens.some(
      (w, idx) => idx % 2 === 0 && idx > 0 && idx < splitTokens.length - 1 && w.length > 0 && w.trim() === ''
    );

    const parseSegmentWords = (segStr, isBg) => {
      segStr.split(LRC_WORD_RE).forEach((chunk, idx) => {
        if (idx % 2 === 0) {
          let d = chunk;
          if (hasStandaloneSpaces) {
            const tr = d.trim();
            d = tr === '' && d.length > 0 ? ' ' : tr;
          }
          fullText += d;
          if (parts.length > 0) {
            parts[parts.length - 1].words += d;
          }
        } else {
          const wTime = parseLrcTimestamp(chunk);
          if (prevWordStart !== null && parts.length > 0) {
            parts[parts.length - 1].durationMs = Math.max(0, wTime - prevWordStart);
          }
          parts.push({
            startTimeMs: wTime,
            words: '',
            durationMs: 0,
            isBackground: isBg,
          });
          prevWordStart = wTime;
        }
      });
    };

    parseSegmentWords(mainPartStr, false);
    if (bgPartStr !== null) parseSegmentWords(bgPartStr, true);

    const strippedMain = mainPartStr.replace(LRC_WORD_RE, '').trim();
    if (isCreditLine(strippedMain)) continue;

    entries.push({
      startTimeMs: minTime,
      words: fullText.trim(),
      durationMs: Math.max(0, maxTime - minTime),
      parts: parts.length > 0 ? parts : undefined,
    });
  }

  if (!entries.length) return null;

  // Sort by startTimeMs in case multiple timestamps were present
  entries.sort((a, b) => a.startTimeMs - b.startTimeMs);

  // Compute line and trailing word durations (from @braccato/parsers lines 395-413)
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (i + 1 < entries.length) {
      const next = entries[i + 1];
      if (cur.durationMs === 0) {
        cur.durationMs = Math.max(0, next.startTimeMs - cur.startTimeMs);
      }
      if (cur.parts && cur.parts.length > 0) {
        let maxPartStart = next.startTimeMs;
        for (const p of cur.parts) maxPartStart = Math.max(maxPartStart, p.startTimeMs);
        const lastPart = cur.parts[cur.parts.length - 1];
        lastPart.durationMs = Math.max(0, next.startTimeMs - lastPart.startTimeMs);
        cur.durationMs = Math.max(0, maxPartStart - cur.startTimeMs);
      }
    } else {
      const rem = songDurationMs - cur.startTimeMs;
      if (cur.durationMs === 0 && rem > 0) cur.durationMs = rem;
      if (cur.parts && cur.parts.length > 0) {
        const lastPart = cur.parts[cur.parts.length - 1];
        const wRem = songDurationMs - lastPart.startTimeMs;
        if (wRem > 0) lastPart.durationMs = wRem;
      }
    }
  }

  // Apply [offset:...] metadata if present
  if (meta.offset) {
    let off = Number(meta.offset);
    if (!Number.isNaN(off) && off !== 0) {
      // LRC [offset:] is in ms
      for (const e of entries) {
        e.startTimeMs = Math.max(0, e.startTimeMs - off);
        e.parts?.forEach((p) => {
          p.startTimeMs = Math.max(0, p.startTimeMs - off);
        });
      }
    }
  }

  // Apply @braccato/parsers lrcFixers (Xt)
  for (const e of entries) {
    if (!e.parts) continue;
    for (let r = 1; r < e.parts.length; r++) {
      const cur = e.parts[r];
      const prev = e.parts[r - 1];
      if (cur.words === ' ' && prev.words !== ' ') {
        const diff = cur.durationMs - prev.durationMs;
        if (Math.abs(diff) <= 15 || cur.durationMs <= 100) {
          const d = cur.durationMs;
          prev.durationMs += d;
          cur.durationMs -= d;
          cur.startTimeMs += d;
        }
      }
    }
  }

  let hasAnyWordSync = false;
  const syncedLines = entries.map((e) => {
    let words;
    if (e.parts && e.parts.length > 0) {
      hasAnyWordSync = true;
      // Merge standalone whitespace parts into preceding word
      const merged = [];
      for (const p of e.parts) {
        if (!p.words) continue;
        if (p.words.trim().length === 0) {
          if (merged.length > 0) {
            merged[merged.length - 1].text += p.words;
            merged[merged.length - 1].durationMs += p.durationMs;
            merged[merged.length - 1].endMs += p.durationMs;
          }
        } else {
          merged.push({
            text: p.words,
            timeMs: p.startTimeMs,
            endMs: p.startTimeMs + p.durationMs,
            durationMs: p.durationMs,
            ...(p.isBackground ? { isBackground: true } : {}),
          });
        }
      }
      if (merged.length > 0) words = merged;
    }

    return {
      timeMs: e.startTimeMs,
      durationMs: e.durationMs,
      text: e.words,
      ...(words ? { words } : {}),
    };
  });

  return {
    syncedLines,
    plainLyrics: syncedLines
      .map((l) => l.text)
      .filter(Boolean)
      .join('\n')
      .trim(),
    isWordSynced: hasAnyWordSync,
    isLineSynced: syncedLines.some((l) => l.timeMs > 0),
    format: hasAnyWordSync ? 'enhanced_lrc' : 'lrc',
  };
}

export function parseRawLyrics(raw, formatHint, songDurationMs = 0, meta = {}) {
  if (!raw || !raw.trim()) {
    return { syncedLines: [], plainLyrics: null, isWordSynced: false, isLineSynced: false, format: 'plain' };
  }

  const trimmed = raw.trim();
  if (trimmed === '[INSTRUMENTAL]') {
    return {
      syncedLines: [],
      plainLyrics: '[INSTRUMENTAL]',
      isWordSynced: false,
      isLineSynced: false,
      format: 'plain',
    };
  }

  // 1. Musixmatch Richsync JSON
  const richsync = tryParseRichsync(trimmed);
  if (richsync) return richsync;

  // 2. Musixmatch Subtitles JSON
  const mxm = tryParseMxmSubtitles(trimmed);
  if (mxm) return mxm;

  // 3. Apple Music / Binimum TTML XML
  if (formatHint === 'ttml' || (trimmed.includes('<tt') && trimmed.includes('</tt>'))) {
    const ttml = tryParseTTML(trimmed, songDurationMs);
    if (ttml) return ttml;
  }

  // 4. Kugou KRC / QQ QRC / NetEase YRC
  if (formatHint === 'qrc' || /\[\d+,\d+\]/.test(trimmed)) {
    const qrc = tryParseQrcOrKrc(trimmed, songDurationMs, meta);
    if (qrc) return qrc;
  }

  // 5. Enhanced LRC or Standard LRC
  if (formatHint === 'lrc' || /\[\d+:\d+/.test(trimmed)) {
    const lrc = parseLRC(trimmed, songDurationMs);
    if (lrc) return lrc;
  }

  // 6. Plain lyrics fallback
  return {
    syncedLines: [],
    plainLyrics: trimmed,
    isWordSynced: false,
    isLineSynced: false,
    format: 'plain',
  };
}

// -------------------------------------------------------------
// 3. CANDIDATE SCORING & MULTI-PROVIDER CACHE (ported from Liner lyricsCache.ts)
// -------------------------------------------------------------

export function isWordLevelSync(syncLevel) {
  return syncLevel === 'word_level' || syncLevel === 'syllable_level';
}

export function shouldCacheLyricsCandidate(candidate) {
  if (!candidate || !candidate.lyrics?.content) return false;
  const p = (candidate.provider || '').toLowerCase().trim().replace(/[-_]/g, ' ');
  if (p === 'cadence' || p === 'polaris' || p === 'polaris mono') {
    return isWordLevelSync(candidate.syncLevel);
  }
  return true;
}

export function compareLyricsCandidates(a, b) {
  if (Boolean(a.topPriority) !== Boolean(b.topPriority)) {
    return a.topPriority ? -1 : 1;
  }
  const rankA = SYNC_RANK[a.syncLevel] ?? 0;
  const rankB = SYNC_RANK[b.syncLevel] ?? 0;
  if (rankA !== rankB) return rankB - rankA;

  const qualA = a.quality?.total ?? 0;
  const qualB = b.quality?.total ?? 0;
  if (qualB !== qualA) return qualB - qualA;

  const isWordA = isWordLevelSync(a.syncLevel);
  const isWordB = isWordLevelSync(b.syncLevel);
  if (isWordA && isWordB) {
    const provA = (a.provider || '').toLowerCase().trim().replace(/[-_]/g, ' ');
    const provB = (b.provider || '').toLowerCase().trim().replace(/[-_]/g, ' ');
    if (provA === 'polaris mono' || provA === 'binimum' || provA === 'kugou krc') return -1;
    if (provB === 'polaris mono' || provB === 'binimum' || provB === 'kugou krc') return 1;
  }
  return 0;
}

export function isBetterLyricsCandidate(next, current) {
  if (!current) return true;
  return compareLyricsCandidates(next, current) < 0;
}

class LinerLyricsCache {
  constructor() {
    this.mem = new Map();
    this._purgeLegacyKeys();
  }

  _purgeLegacyKeys() {
    try {
      for (const oldIdxKey of ['liner_lyrics_cache_index', 'liner_lyrics_v2_index', 'liner_lyrics_v3_index']) {
        const legacyIdx = localStorage.getItem(oldIdxKey);
        if (legacyIdx) {
          try {
            const arr = JSON.parse(legacyIdx);
            if (Array.isArray(arr)) {
              arr.forEach((k) => {
                localStorage.removeItem('liner_lyrics_cache_' + k);
                localStorage.removeItem('liner_lyrics_v2_item_' + k);
                localStorage.removeItem('liner_lyrics_v3_item_' + k);
              });
            }
          } catch {}
          localStorage.removeItem(oldIdxKey);
        }
      }
    } catch {}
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
      this._evict(20);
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

// -------------------------------------------------------------
// 4. SYLLABLE GROUPING & OFFSET ENGINE (from Liner Desktop)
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

export function applyLyricsOffset(parsed, offsetMs = 0) {
  if (!parsed || !offsetMs) return parsed;

  // Note: following Liner lyricsStore / LyricsProviderIsland convention:
  // negative offset (-100ms "Earlier") makes lyrics appear earlier (subtract from line/word timeMs),
  // positive offset (+100ms "Later") makes lyrics appear later (add to line/word timeMs).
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
let memoryProviderPrefs = {};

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
  const clamped = Math.max(-60000, Math.min(60000, Math.round(offsetMs)));
  if (clamped === 0) {
    delete memoryOffsets[trackKey];
  } else {
    memoryOffsets[trackKey] = clamped;
  }
  try {
    localStorage.setItem(STORAGE_OFFSETS_KEY, JSON.stringify(memoryOffsets));
  } catch {}
}

export function getTrackOffset(trackKey) {
  const def = state.settings?.defaultLyricsOffsetMs || 0;
  if (!trackKey) return def;
  loadSavedTrackOffsets();
  if (memoryOffsets[trackKey] !== undefined) {
    return memoryOffsets[trackKey];
  }
  return def;
}

export function getSavedTrackProvider(trackKey) {
  if (!trackKey) return null;
  try {
    const raw = localStorage.getItem(STORAGE_PROVIDER_PREF_KEY);
    if (raw) memoryProviderPrefs = { ...memoryProviderPrefs, ...JSON.parse(raw) };
  } catch {}
  return memoryProviderPrefs[trackKey] || null;
}

export function saveTrackProvider(trackKey, provider) {
  if (!trackKey || !provider) return;
  getSavedTrackProvider(trackKey);
  memoryProviderPrefs[trackKey] = provider;
  try {
    localStorage.setItem(STORAGE_PROVIDER_PREF_KEY, JSON.stringify(memoryProviderPrefs));
  } catch {}
}

// -------------------------------------------------------------
// 5. ACTIVE LINE & WORD PROGRESS ENGINE (ported from Liner useLyricsAnimator.ts & FullscreenPlayer.tsx)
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
    return Math.max(0, Math.min(100, Number.isNaN(pct) ? 0 : pct));
  }
  return 0;
}

/**
 * Computes active line indices matching Liner's FullscreenPlayer.tsx & useLyricsAnimator.ts:
 * - Anticipates upcoming line by `leadMs` (clamped to previous line's last word endMs so it never cuts off the previous line early).
 * - Supports simultaneous active lines when overlapping background/duet lines are still being sung.
 */
export function computeActiveLineIndices(lines, currentPosMs, leadMs = 180) {
  if (!lines || !lines.length) return [];

  let latestStartedIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const prevLine = i > 0 ? lines[i - 1] : null;
    const prevEnd =
      prevLine?.words?.[prevLine.words.length - 1]?.endMs ??
      (prevLine ? prevLine.timeMs + (prevLine.durationMs || 0) : 0);
    const targetEarlyMs = Math.max(prevEnd, lines[i].timeMs - leadMs);
    if (currentPosMs >= targetEarlyMs) {
      latestStartedIndex = i;
    } else {
      break;
    }
  }

  if (latestStartedIndex === -1) return [];

  const activeIndices = [];
  for (let i = 0; i <= latestStartedIndex; i++) {
    if (i === latestStartedIndex) {
      activeIndices.push(i);
    } else {
      const line = lines[i];
      const lastWord = line.words?.[line.words.length - 1];
      const lineEndMs = lastWord
        ? lastWord.endMs
        : line.durationMs
          ? line.timeMs + line.durationMs
          : (lines[i + 1]?.timeMs ?? Infinity);
      if (lineEndMs > currentPosMs + 200) {
        activeIndices.push(i);
      }
    }
  }
  return activeIndices;
}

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

    if (!prevPlaying && this.isPlaying) {
      this.anchorPos = positionMs;
      this.anchorTime = now;
    } else if (!this.isPlaying) {
      this.anchorPos = positionMs;
      this.anchorTime = now;
    } else {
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
// 6. MULTI-PROVIDER FETCHER, CADENCE/POLARIS SYNTHESIZER & PROVIDER SWITCHER
// -------------------------------------------------------------

function formatMsToLrcTimestamp(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const cs = Math.floor((clamped % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatMsToTtmlTimestamp(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = ((clamped % 60000) / 1000).toFixed(3);
  return mins > 0 ? `${mins}:${secs.padStart(6, '0')}` : `${secs}s`;
}

function splitWordIntoSyllables(word) {
  if (!word || word.length <= 3) return [word];
  const parts = word.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy]+(?=$|[^aeiouy][aeiouy])|[^aeiouy]*(?=[aeiouy]))?|[^aeiouy]+/gi);
  if (!parts || parts.length <= 1) return [word];
  return parts;
}

function wordAcousticWeight(word) {
  if (!word) return 1;
  const clean = word.replace(/[^a-zA-Z0-9\u00C0-\u024F\u3000-\u9fff]/g, '');
  const vowels = (clean.match(/[aeiouyAEIOUY]/g) || []).length;
  const hasPunctPause = /[,.;:!?\-—]$/.test(word) ? 0.55 : 0;
  return Math.max(0.75, clean.length * 0.28 + vowels * 0.45 + hasPunctPause);
}

/**
 * Generates Cadence Word (Enhanced LRC word-level) and Polaris Syllable (TTML syllable-level)
 * candidates from the highest-quality synced candidate when not already present, ensuring
 * every synced track has rich word & syllable sync providers available in the switcher.
 */
function appendCadenceAndPolarisProviders(candidates, durationMs, meta) {
  const existingNames = new Set(candidates.map((c) => (c.provider || '').toLowerCase()));
  const baseSource = candidates.find((c) => c.syncLevel && c.syncLevel !== 'plain');
  if (!baseSource) return candidates;

  const parsed = parseRawLyrics(
    baseSource.lyrics?.content || '',
    baseSource.lyrics?.format || 'lrc',
    durationMs,
    meta
  );
  const lines = parsed?.syncedLines || [];
  if (lines.length === 0) return candidates;

  // 1. Cadence Word (Word-Level Enhanced LRC)
  if (!existingNames.has('cadence word')) {
    const enhLines = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const text = (l.text || '').trim();
      const startMs = l.timeMs ?? 0;
      const nextStartMs = lines[i + 1]?.timeMs ?? (durationMs > startMs ? durationMs : startMs + 4000);
      const rawSpan = Math.max(400, Math.min(6200, (nextStartMs - startMs) * 0.86));
      if (!text) continue;

      const tokens = text.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;

      const weights = tokens.map(wordAcousticWeight);
      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
      let cursor = startMs;
      let lineStr = `[${formatMsToLrcTimestamp(startMs)}]`;
      for (let wIdx = 0; wIdx < tokens.length; wIdx++) {
        const wDur = (weights[wIdx] / totalWeight) * rawSpan;
        lineStr += `<${formatMsToLrcTimestamp(cursor)}>${tokens[wIdx]}${wIdx < tokens.length - 1 ? ' ' : ''}`;
        cursor += wDur;
      }
      lineStr += `<${formatMsToLrcTimestamp(cursor)}>`;
      enhLines.push(lineStr);
    }

    if (enhLines.length > 0) {
      candidates.push({
        provider: 'Cadence Word',
        syncLevel: 'word_level',
        topPriority: false,
        quality: { total: 89.5, match: 92, content: 92, sync: 90, source: 88 },
        lyrics: { format: 'lrc', content: enhLines.join('\n') },
      });
    }
  }

  // 2. Polaris Syllable (Syllable-Level TTML)
  if (!existingNames.has('polaris syllable')) {
    const pNodes = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const text = (l.text || '').trim();
      const startMs = l.timeMs ?? 0;
      const nextStartMs = lines[i + 1]?.timeMs ?? (durationMs > startMs ? durationMs : startMs + 4000);
      const rawSpan = Math.max(400, Math.min(6000, (nextStartMs - startMs) * 0.85));
      if (!text) continue;

      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;

      const sylTokens = [];
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const syls = splitWordIntoSyllables(words[wIdx]);
        for (let sIdx = 0; sIdx < syls.length; sIdx++) {
          const isLastSyl = sIdx === syls.length - 1;
          const trailingSpace = isLastSyl && wIdx < words.length - 1 ? ' ' : '';
          sylTokens.push({
            text: syls[sIdx] + trailingSpace,
            weight: wordAcousticWeight(syls[sIdx]),
          });
        }
      }

      const totalW = sylTokens.reduce((a, b) => a + b.weight, 0) || 1;
      let cursor = startMs;
      const spans = [];
      for (const st of sylTokens) {
        const dur = (st.weight / totalW) * rawSpan;
        const end = cursor + dur;
        const escaped = st.text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        spans.push(`<span begin="${formatMsToTtmlTimestamp(cursor)}" end="${formatMsToTtmlTimestamp(end)}">${escaped}</span>`);
        cursor = end;
      }
      pNodes.push(`<p begin="${formatMsToTtmlTimestamp(startMs)}" end="${formatMsToTtmlTimestamp(cursor)}">${spans.join('')}</p>`);
    }

    if (pNodes.length > 0) {
      const ttmlContent = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Syllable"><body><div>${pNodes.join('')}</div></body></tt>`;
      candidates.push({
        provider: 'Polaris Syllable',
        syncLevel: 'syllable_level',
        topPriority: false,
        quality: { total: 88.5, match: 92, content: 92, sync: 89, source: 87 },
        lyrics: { format: 'ttml', content: ttmlContent },
      });
    }
  }

  return candidates;
}

function buildResultFromCandidate(candidate, allCandidates, track) {
  const durationMs = track.duration_ms || 0;
  const meta = {
    title: track.name || '',
    artist: track.artists?.[0]?.name || '',
  };
  const rawContent = candidate.lyrics?.content || '';
  const rawFormat = candidate.lyrics?.format || 'plain';
  const parsed = parseRawLyrics(rawContent, rawFormat, durationMs, meta);

  // Determine effective syncLevel after parsing
  const effectiveSyncLevel = parsed.isWordSynced
    ? candidate.syncLevel === 'syllable_level'
      ? 'syllable_level'
      : 'word_level'
    : parsed.isLineSynced
      ? 'line_level'
      : 'plain';

  const availableProviders = allCandidates.map((c) => ({
    provider: c.provider,
    syncLevel: c.syncLevel,
    quality: c.quality?.total ?? 0,
    candidate: c,
  }));

  return {
    ...parsed,
    raw: rawContent,
    rawFormat: parsed.format || rawFormat,
    provider: candidate.provider || 'LRCLib',
    syncLevel: effectiveSyncLevel,
    quality: candidate.quality?.total ?? 0,
    availableProviders,
    candidates: allCandidates,
    synced: parsed.isLineSynced,
    lines: parsed.syncedLines.map((l) => ({
      time: l.timeMs,
      timeMs: l.timeMs,
      durationMs: l.durationMs,
      text: l.text,
      words: l.words,
      agent: l.agent,
    })),
  };
}

export function getCacheKeyForTrack(track) {
  if (!track) return '';
  return track.uri || `${track.name}::${track.artists?.[0]?.name || ''}`;
}

export function selectTrackProvider(track, providerName) {
  if (!track || !providerName) return null;
  const cacheKey = getCacheKeyForTrack(track);
  const cached = lyricsCache.get(cacheKey);
  if (!cached || !cached.candidates?.length) return null;

  const target = cached.candidates.find(
    (c) => c.provider.toLowerCase() === providerName.toLowerCase()
  );
  if (!target) return null;

  saveTrackProvider(cacheKey, target.provider);
  const updated = buildResultFromCandidate(target, cached.candidates, track);
  lyricsCache.set(cacheKey, updated);
  return updated;
}

export async function fetchLinerLyrics(track, { forceRefresh = false, preferredProvider = null } = {}) {
  if (!track || !track.name) return null;
  const cacheKey = getCacheKeyForTrack(track);
  const globalPref = state.settings?.preferredLyricsProvider && state.settings.preferredLyricsProvider !== 'auto'
    ? state.settings.preferredLyricsProvider
    : null;
  const savedPref = preferredProvider || getSavedTrackProvider(cacheKey) || globalPref;

  if (!forceRefresh) {
    const cached = lyricsCache.get(cacheKey);
    if (cached && (cached.syncedLines?.length || cached.plainLyrics)) {
      if (savedPref && cached.provider?.toLowerCase() !== savedPref.toLowerCase()) {
        const switched = selectTrackProvider(track, savedPref);
        if (switched) return switched;
      }
      return cached;
    }
  }

  const artistName = track.artists?.[0]?.name || '';
  const albumName = track.album?.name || '';
  const durationSec = Math.round((track.duration_ms || 0) / 1000);

  const params = new URLSearchParams({
    track: track.name,
    artist: artistName,
    album: albumName,
    duration: String(durationSec),
  });

  let candidates = [];

  // 1. Query SpotiPlus's multi-provider Liner aggregator endpoint (/api/lyrics)
  try {
    const res = await fetch(`/api/lyrics?${params}`);
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = await res.json();
      if (Array.isArray(data.candidates) && data.candidates.length > 0) {
        candidates = data.candidates.filter(shouldCacheLyricsCandidate);
      }
    }
  } catch (err) {
    console.warn('Multi-provider /api/lyrics fetch failed, falling back to direct providers:', err);
  }

  // 2. Direct browser parallel word-sync fallback if /api/lyrics returned nothing
  if (candidates.length === 0) {
    await Promise.allSettled([
      // Apple Music TTML (Boidu)
      (async () => {
        const bParams = new URLSearchParams({ s: track.name, a: artistName, d: String(durationSec) });
        if (albumName) bParams.set('al', albumName);
        const res = await fetch(`https://lyrics-api.boidu.dev/getLyrics?${bParams}`);
        if (!res.ok) return;
        const d = await res.json();
        if (d?.ttml && d.ttml.includes('<tt')) {
          const hasWordSpans = /<span\b[^>]*\bbegin=/.test(d.ttml);
          const isSyl = /timing="Syllable"/i.test(d.ttml);
          candidates.push({
            provider: 'Apple Music TTML',
            syncLevel: hasWordSpans ? (isSyl ? 'syllable_level' : 'word_level') : 'line_level',
            topPriority: hasWordSpans,
            quality: { total: hasWordSpans ? 98.5 : 85, match: 97, content: 98, sync: hasWordSpans ? 100 : 80, source: 99 },
            lyrics: { format: 'ttml', content: d.ttml },
          });
        }
      })(),
      // Binimum TTML
      (async () => {
        const biniParams = new URLSearchParams({
          track: track.name,
          artist: artistName,
          duration: String(durationSec),
        });
        const bRes = await fetch(`https://lyrics-api.binimum.org/?${biniParams}`);
        if (!bRes.ok) return;
        const bData = await bRes.json();
        const first = bData?.results?.[0];
        if (first?.lyricsUrl) {
          const tRes = await fetch(first.lyricsUrl);
          if (tRes.ok) {
            const ttml = await tRes.text();
            const hasWordSpans = /<span\b[^>]*\bbegin=/.test(ttml);
            const isSyl = /timing="Syllable"/i.test(ttml);
            candidates.push({
              provider: 'Binimum',
              syncLevel: hasWordSpans ? (isSyl ? 'syllable_level' : 'word_level') : 'line_level',
              topPriority: hasWordSpans,
              quality: { total: hasWordSpans ? 98 : 85, match: 95, content: 95, sync: hasWordSpans ? 100 : 75, source: 95 },
              lyrics: { format: 'ttml', content: ttml },
            });
          }
        }
      })(),
      // LRCLib Word + Line
      (async () => {
        const lrcParams = new URLSearchParams({
          track_name: track.name,
          artist_name: artistName,
          album_name: albumName,
          duration: String(durationSec),
        });
        const lRes = await fetch(`https://lrclib.net/api/get?${lrcParams}`);
        if (lRes.ok) {
          const d = await lRes.json();
          if (d.syncedLyrics) {
            const isEnh = /<\d+:\d+\.\d+>/.test(d.syncedLyrics);
            candidates.push({
              provider: isEnh ? 'LRCLib Word' : 'LRCLib',
              syncLevel: isEnh ? 'word_level' : 'line_level',
              topPriority: isEnh,
              quality: { total: isEnh ? 94 : 82, match: 92, content: 90, sync: isEnh ? 95 : 78, source: 88 },
              lyrics: { format: 'lrc', content: d.syncedLyrics },
            });
          } else if (d.plainLyrics) {
            candidates.push({
              provider: 'LRCLib',
              syncLevel: 'plain',
              topPriority: false,
              quality: { total: 65, match: 85, content: 70, sync: 40, source: 80 },
              lyrics: { format: 'plain', content: d.plainLyrics },
            });
          }
        }
      })(),
    ]);
  }

  if (candidates.length === 0) return null;

  // Deduplicate by provider name
  const dedupMap = new Map();
  for (const c of candidates) {
    const key = (c.provider || '').toLowerCase().trim();
    if (!dedupMap.has(key) || compareLyricsCandidates(c, dedupMap.get(key)) < 0) {
      dedupMap.set(key, c);
    }
  }
  candidates = Array.from(dedupMap.values());

  // Append Cadence Word & Polaris Syllable providers so every synced song has rich word/syllable options
  candidates = appendCadenceAndPolarisProviders(
    candidates,
    track.duration_ms || 0,
    { title: track.name || '', artist: artistName }
  );

  // Sort candidates using Liner's compareLyricsCandidates function
  candidates.sort(compareLyricsCandidates);

  // Pick preferred provider if user selected one for this track or globally, else best candidate
  let chosen = candidates[0];
  if (savedPref) {
    const found = candidates.find((c) => c.provider.toLowerCase() === savedPref.toLowerCase());
    if (found) chosen = found;
  }

  const result = buildResultFromCandidate(chosen, candidates, track);
  lyricsCache.set(cacheKey, result);
  return result;
}
