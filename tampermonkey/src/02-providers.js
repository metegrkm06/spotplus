// ============================================================================
// SpotiPlus Web - Lyrics++ Userscript Network + Multi-Provider Aggregator
// Ported 1:1 from server.py (Apple Music TTML / Boidu, Binimum, Kugou KRC,
// NetEase YRC, QQ Music, LRCLib, Legato Kugou, Portato QQ, Unison) using
// GM_xmlhttpRequest so cross-origin requests bypass CORS from open.spotify.com.
// ============================================================================

const SPUS_UA = 'Mozilla/5.0';
const SPUS_UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

const spusGmXhr = (() => {
  try {
    if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
    if (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function') {
      return GM.xmlHttpRequest.bind(GM);
    }
  } catch {}
  return null;
})();

function spusHeaderValue(rawHeaders, name) {
  try {
    const re = new RegExp(`^${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(.*)$`, 'im');
    const m = String(rawHeaders || '').match(re);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function spusParseHeaders(rawHeaders) {
  const out = {};
  for (const line of String(rawHeaders || '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

// Low-level request returning { status, ok, headersRaw, responseText, response }
function gmRequest(url, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const timeout = typeof opts.timeout === 'number' ? opts.timeout : 8000;
  const headers = opts.headers || {};
  const responseType = opts.responseType || 'text';

  const viaFetch = () =>
    new Promise((resolve, reject) => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => {
        try {
          ctrl?.abort();
        } catch {}
      }, timeout);
      fetch(url, {
        method,
        headers,
        signal: ctrl?.signal,
        credentials: 'omit',
        cache: 'no-store',
      })
        .then(async (res) => {
          clearTimeout(timer);
          const text = await res.text();
          resolve({
            status: res.status,
            ok: res.ok,
            headersRaw: [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\r\n'),
            responseText: text,
            response: responseType === 'blob' ? new Blob([text]) : null,
            finalUrl: res.url || url,
          });
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });

  if (!spusGmXhr) return viaFetch();

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };
    try {
      spusGmXhr({
        method,
        url,
        headers,
        timeout,
        responseType,
        anonymous: true,
        onload: (resp) =>
          done(resolve, {
            status: resp.status || 0,
            ok: resp.status >= 200 && resp.status < 300,
            headersRaw: resp.responseHeaders || '',
            responseText: responseType === 'text' ? resp.responseText ?? '' : '',
            response: resp.response,
            finalUrl: resp.finalUrl || url,
          }),
        onerror: (resp) => {
          const err = new Error(`GM request failed: ${url}${resp?.error ? ` (${resp.error})` : ''}`);
          done(reject, err);
        },
        ontimeout: () => done(reject, new Error(`GM request timed out: ${url}`)),
        onabort: () => done(reject, new Error(`GM request aborted: ${url}`)),
      });
    } catch (err) {
      // Fall back to native fetch if the GM bridge rejected the call (e.g. blocked header)
      viaFetch().then((r) => done(resolve, r), (e) => done(reject, e));
    }
  });
}

function spusCompatResponse(text, status, headersRaw) {
  const statusNum = Number(status) || 0;
  const body = text === null || text === undefined ? '' : String(text);
  return {
    ok: statusNum >= 200 && statusNum < 300,
    status: statusNum,
    headers: { get: (name) => spusHeaderValue(headersRaw, name) },
    text: async () => body,
    json: async () => JSON.parse(body),
    blob: async () => new Blob([body]),
  };
}

// fetch()-compatible wrapper used by lyrics-engine.js fallbacks
async function gmFetchCompat(url, opts = {}) {
  const res = await gmRequest(url, {
    method: opts.method || 'GET',
    headers: opts.headers,
    timeout: opts.timeout ?? 8000,
    responseType: 'text',
  });
  return spusCompatResponse(res.responseText, res.status, res.headersRaw);
}

async function gmFetchText(url, opts = {}) {
  const res = await gmRequest(url, {
    method: opts.method || 'GET',
    headers: opts.headers,
    timeout: opts.timeout ?? 8000,
    responseType: 'text',
  });
  if (!(res.status >= 200 && res.status < 300)) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.responseText ?? '';
}

async function gmFetchJson(url, opts = {}) {
  const txt = await gmFetchText(url, opts);
  return JSON.parse(txt);
}

async function gmFetchBlob(url, opts = {}) {
  const res = await gmRequest(url, {
    method: opts.method || 'GET',
    headers: opts.headers,
    timeout: opts.timeout ?? 8000,
    responseType: 'blob',
  });
  if (!(res.status >= 200 && res.status < 300)) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  if (res.response instanceof Blob) return res.response;
  if (res.response instanceof ArrayBuffer) return new Blob([res.response]);
  if (res.responseText) return new Blob([res.responseText]);
  return new Blob([res.response || '']);
}

// ---------------------------------------------------------------------------
// Matching / scoring helpers (ported from server.py)
// ---------------------------------------------------------------------------

const KRC_XOR_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];

const SPUS_SYNC_RANK = { plain: 0, line_level: 1, syllable_level: 2, word_level: 3 };

const SPUS_PREFERRED_WORD_PROVIDERS = new Set([
  'apple music ttml',
  'boidu ttml',
  'polaris mono',
  'binimum',
  'kugou krc',
  'netease yrc',
  'lrclib word',
  'portato qq',
  'legato kugou',
]);

function spusRound1(n) {
  return Math.round(n * 10) / 10;
}

async function spusInflateBytes(bytes, format) {
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return await new Response(stream).text();
}

// KRC payload: base64("krc1" + XOR(deflate(raw), key16))
async function decodeKrc(b64Str) {
  try {
    const clean = String(b64Str || '').replace(/\s+/g, '');
    const bin = atob(clean);
    if (bin.length < 5) return null;
    if (bin.slice(0, 4) !== 'krc1') return null;
    const enc = new Uint8Array(bin.length - 4);
    for (let i = 4; i < bin.length; i++) {
      enc[i - 4] = bin.charCodeAt(i) ^ KRC_XOR_KEY[(i - 4) % 16];
    }
    for (const fmt of ['deflate', 'deflate-raw']) {
      try {
        const text = await spusInflateBytes(enc, fmt);
        if (text) return text;
      } catch {}
    }
    return null;
  } catch {
    return null;
  }
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3000-\u9fff\uac00-\ud7af]+/g, ' ')
    .trim();
}

function cleanTitle(s) {
  if (!s) return '';
  const cleaned = String(s).replace(/\s*[\(\-\[].*$/, '').trim();
  return cleaned || String(s).trim();
}

function simScore(a, b) {
  const na = normStr(a);
  const nb = normStr(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.88;
  const sa = new Set(na.split(' ').filter(Boolean));
  const sb = new Set(nb.split(' ').filter(Boolean));
  let inter = 0;
  for (const w of sa) {
    if (sb.has(w)) inter++;
  }
  if (!inter) return 0;
  return inter / Math.max(sa.size, sb.size);
}

function candidateSortKey(c) {
  const topPri = c.topPriority ? 1 : 0;
  const syncRank = SPUS_SYNC_RANK[c.syncLevel || 'plain'] ?? 0;
  const totalQ = c.quality?.total ?? 0;
  const prov = String(c.provider || '')
    .toLowerCase()
    .trim()
    .replace(/-/g, ' ')
    .replace(/_/g, ' ');
  const isWord = syncRank >= 2;
  const pref = isWord && SPUS_PREFERRED_WORD_PROVIDERS.has(prov) ? 1 : 0;
  return [topPri, syncRank, totalQ, pref];
}

function compareCandidateKeys(a, b) {
  const ka = candidateSortKey(a);
  const kb = candidateSortKey(b);
  for (let i = 0; i < 4; i++) {
    if (ka[i] !== kb[i]) return ka[i] - kb[i];
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Provider 1: Boidu Apple Music TTML
// ---------------------------------------------------------------------------

async function fetchBoiduTtmlProvider(track, artist, album, durationS) {
  const out = [];
  const titles = [...new Set([track, cleanTitle(track)])];
  for (const qTrack of titles) {
    try {
      const params = new URLSearchParams({ s: qTrack, a: artist });
      if (durationS > 0) params.set('d', String(Math.round(durationS)));
      if (album) params.set('al', album);
      const url = `https://lyrics-api.boidu.dev/getLyrics?${params}`;
      const data = await gmFetchJson(url, { headers: { 'User-Agent': SPUS_UA_WIN }, timeout: 6500 });
      const ttml = data?.ttml || '';
      if (!ttml.includes('<tt')) continue;

      const timingM = ttml.match(/(?:itunes|lrc):timing="([^"]+)"/i);
      const timingAttr = (timingM ? timingM[1] : '').toLowerCase();
      const hasWordSpans = /<span\b[^>]*\bbegin=/.test(ttml);
      let syncLevel;
      if (hasWordSpans) syncLevel = timingAttr === 'syllable' ? 'syllable_level' : 'word_level';
      else syncLevel = 'line_level';

      const syncQ = syncLevel === 'word_level' || syncLevel === 'syllable_level' ? 100 : 80;
      const totalQ = spusRound1(97.0 * 0.65 + syncQ * 0.35);
      out.push({
        provider: 'Apple Music TTML',
        syncLevel,
        topPriority: syncLevel === 'word_level' || syncLevel === 'syllable_level',
        quality: { total: totalQ, match: 97.0, content: 98, sync: syncQ, source: 99 },
        lyrics: { format: 'ttml', content: ttml },
      });
      break;
    } catch {}
  }
  return out;
}

// ---------------------------------------------------------------------------
// Provider 2: Better Lyrics via Boidu - Legato Kugou, Portato QQ, Unison
// ---------------------------------------------------------------------------

async function fetchBoiduExtraProviders(track, artist, album, durationS) {
  const out = [];
  const qTrack = cleanTitle(track) || track;
  const params = new URLSearchParams({ s: qTrack, a: artist });
  if (durationS > 0) params.set('d', String(Math.round(durationS)));
  if (album) params.set('al', album);

  const jobs = [];

  // 1. Legato Kugou (Enhanced Word LRC)
  jobs.push(
    (async () => {
      try {
        const d = await gmFetchJson(`https://lyrics-api.boidu.dev/kugou/getLyrics?${params}`, {
          headers: { 'User-Agent': SPUS_UA },
          timeout: 4500,
        });
        const lyr = d?.lyrics || '';
        if (lyr && /\[\d+:\d+/.test(lyr)) {
          const isWord = /<\d+:\d+\.\d+>/.test(lyr);
          out.push({
            provider: 'Legato Kugou',
            syncLevel: isWord ? 'word_level' : 'line_level',
            topPriority: isWord,
            quality: { total: isWord ? 95.0 : 82.0, match: 94, content: 94, sync: isWord ? 96 : 76, source: 94 },
            lyrics: { format: 'lrc', content: lyr },
          });
        }
      } catch {}
    })()
  );

  // 2. Portato QQ (QQ Music QRC)
  jobs.push(
    (async () => {
      try {
        const d = await gmFetchJson(`https://lyrics-api.boidu.dev/qq/getLyrics?${params}`, {
          headers: { 'User-Agent': SPUS_UA },
          timeout: 4500,
        });
        const lyr = d?.lyrics || '';
        if (lyr && !d?.error) {
          out.push({
            provider: 'Portato QQ',
            syncLevel: 'word_level',
            topPriority: true,
            quality: { total: 95.5, match: 94, content: 95, sync: 97, source: 95 },
            lyrics: { format: 'qrc', content: lyr },
          });
        }
      } catch {}
    })()
  );

  // 3. Unison (TTML / Enhanced LRC)
  jobs.push(
    (async () => {
      try {
        const uParams = new URLSearchParams({ song: qTrack, artist });
        if (durationS > 0) uParams.set('duration', String(Math.round(durationS)));
        if (album) uParams.set('album', album);
        const data = await gmFetchJson(`https://unison.boidu.dev/lyrics?${uParams}`, {
          headers: { 'User-Agent': SPUS_UA },
          timeout: 4500,
        });
        const ud = data?.data || {};
        const fmt = ud.format;
        const content = ud.lyrics || '';
        if ((fmt === 'ttml' || fmt === 'lrc') && content) {
          const isWord = (fmt === 'ttml' && content.includes('<span')) || /<\d+:\d+\.\d+>/.test(content);
          out.push({
            provider: 'Unison',
            syncLevel: isWord ? 'word_level' : 'line_level',
            topPriority: isWord,
            quality: { total: isWord ? 95.0 : 83.0, match: 94, content: 94, sync: isWord ? 96 : 78, source: 94 },
            lyrics: { format: fmt, content },
          });
        }
      } catch {}
    })()
  );

  await Promise.allSettled(jobs);
  return out;
}

// ---------------------------------------------------------------------------
// Provider 3: Binimum (Apple Music TTML via lrc.red)
// ---------------------------------------------------------------------------

async function fetchBinimumProvider(track, artist, album, durationS) {
  const out = [];
  const titles = [...new Set([track, cleanTitle(track)])];
  for (const qTrack of titles) {
    try {
      const params = new URLSearchParams({ track: qTrack, artist });
      if (durationS > 0) params.set('duration', String(Math.round(durationS)));
      if (album) params.set('album', album);
      const data = await gmFetchJson(`https://lyrics-api.binimum.org/?${params}`, {
        headers: { 'User-Agent': SPUS_UA_WIN },
        timeout: 6500,
      });
      const results = (data?.results || []).slice(0, 2);
      if (!results.length) continue;

      for (let idx = 0; idx < results.length; idx++) {
        const best = results[idx];
        const lurl = best?.lyricsUrl;
        if (!lurl) continue;

        const tSim = Math.max(
          simScore(track, best.track_name || ''),
          simScore(cleanTitle(track), cleanTitle(best.track_name || ''))
        );
        const aSim = simScore(artist, best.artist_name || '');
        if (tSim < 0.4 || aSim < 0.35) continue;

        const ttml = await gmFetchText(lurl, { headers: { 'User-Agent': SPUS_UA }, timeout: 5500 });
        if (!ttml.includes('<tt')) continue;

        const timingM = ttml.match(/(?:itunes|lrc):timing="([^"]+)"/i);
        const timingAttr = (timingM ? timingM[1] : best.timing_type || '').toLowerCase();
        const hasWordSpans = /<span\b[^>]*\bbegin=/.test(ttml);
        let syncLevel;
        if (hasWordSpans) syncLevel = timingAttr === 'syllable' ? 'syllable_level' : 'word_level';
        else syncLevel = 'line_level';

        const durVal = best.duration || durationS;
        const durDiff = durationS && durVal ? Math.abs(durVal - durationS) : 0;
        const durScore = Math.max(0, 1 - durDiff / 20);
        const matchQ = spusRound1((tSim * 0.45 + aSim * 0.35 + durScore * 0.2) * 100);
        const syncQ = syncLevel === 'word_level' || syncLevel === 'syllable_level' ? 100 : 78;
        const totalQ = spusRound1(matchQ * 0.65 + syncQ * 0.35);

        out.push({
          provider: idx === 0 ? 'Binimum' : 'Binimum v2',
          syncLevel,
          topPriority: (syncLevel === 'word_level' || syncLevel === 'syllable_level') && idx === 0,
          quality: { total: totalQ, match: matchQ, content: 96, sync: syncQ, source: 98 },
          lyrics: { format: 'ttml', content: ttml },
        });
      }
      if (out.length) return out;
    } catch {}
  }
  return out;
}

// ---------------------------------------------------------------------------
// Provider 4: Kugou KRC (word-level)
// ---------------------------------------------------------------------------

async function fetchKugouProvider(track, artist, album, durationS) {
  const out = [];
  try {
    const durMs = durationS > 0 ? Math.round(durationS * 1000) : 0;
    let candidates = [];
    outer: for (const qSong of [...new Set([track, cleanTitle(track)])]) {
      const kw = encodeURIComponent(`${artist} - ${qSong}`);
      const dParams = durMs ? [String(durMs), ''] : [''];
      for (const dParam of dParams) {
        try {
          const url = `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${kw}&duration=${dParam}&hash=`;
          const data = await gmFetchJson(url, { headers: { 'User-Agent': SPUS_UA }, timeout: 6500 });
          const cands = data?.candidates || [];
          if (cands.length) {
            candidates = cands;
            break outer;
          }
        } catch {}
      }
    }
    if (!candidates.length) return [];

    const scored = [];
    for (const c of candidates.slice(0, 8)) {
      const tSim = Math.max(simScore(track, c.song || ''), simScore(cleanTitle(track), cleanTitle(c.song || '')));
      const aSim = simScore(artist, c.singer || '');
      if (tSim < 0.42 || aSim < 0.32) continue;
      const cDur = (c.duration || 0) / 1000;
      const durDiff = durationS && cDur ? Math.abs(cDur - durationS) : 0;
      if (durationS && cDur && durDiff > 28) continue;
      const durScore = Math.max(0, 1 - durDiff / 28);
      const matchQ = spusRound1((tSim * 0.45 + aSim * 0.35 + durScore * 0.2) * 100);
      scored.push({ matchQ, c });
    }
    if (!scored.length) return [];
    scored.sort((a, b) => b.matchQ - a.matchQ);

    for (let idx = 0; idx < Math.min(2, scored.length); idx++) {
      const { matchQ, c: bestC } = scored[idx];
      const cid = bestC.id;
      const ak = bestC.accesskey;
      if (!cid || !ak) continue;
      try {
        const dlUrl = `https://lyrics.kugou.com/download?ver=1&client=pc&id=${cid}&accesskey=${ak}&fmt=krc&charset=utf8`;
        const dlData = await gmFetchJson(dlUrl, { headers: { 'User-Agent': SPUS_UA }, timeout: 5500 });
        if (!dlData?.content) continue;
        const krcText = await decodeKrc(dlData.content);
        if (!krcText || !/\[\d+,\d+\].*<\d+,\d+,\d+>/.test(krcText)) continue;
        const totalQ = spusRound1(matchQ * 0.65 + (96 - idx * 2) * 0.35);
        out.push({
          provider: idx === 0 ? 'Kugou KRC' : 'Kugou KRC v2',
          syncLevel: 'word_level',
          topPriority: idx === 0,
          quality: { total: totalQ, match: matchQ, content: 94, sync: 96 - idx * 2, source: 93 },
          lyrics: { format: 'qrc', content: krcText },
        });
      } catch {}
    }
  } catch {}
  return out;
}

// ---------------------------------------------------------------------------
// Provider 5: NetEase Cloud Music (YRC / KLyric / LRC)
// ---------------------------------------------------------------------------

async function fetchNeteaseProvider(track, artist, album, durationS) {
  const out = [];
  try {
    const q = encodeURIComponent(`${cleanTitle(track)} ${artist}`);
    const hdrs = { 'User-Agent': SPUS_UA, Referer: 'https://music.163.com/' };
    const data = await gmFetchJson(`https://music.163.com/api/cloudsearch/pc?s=${q}&type=1&offset=0&limit=6`, {
      headers: hdrs,
      timeout: 6500,
    });
    const songs = data?.result?.songs || [];
    let bestS = null;
    let bestMatch = -1;
    for (const s of songs.slice(0, 6)) {
      const sName = s.name || '';
      const sArtists = (s.ar || []).map((a) => a.name || '').join(' ');
      const tSim = Math.max(simScore(track, sName), simScore(cleanTitle(track), cleanTitle(sName)));
      const aSim = simScore(artist, sArtists);
      if (tSim < 0.42 || aSim < 0.32) continue;
      const sDur = (s.dt || 0) / 1000;
      const durDiff = durationS && sDur ? Math.abs(sDur - durationS) : 0;
      if (durationS && sDur && durDiff > 28) continue;
      const durScore = Math.max(0, 1 - durDiff / 28);
      const mq = spusRound1((tSim * 0.45 + aSim * 0.35 + durScore * 0.2) * 100);
      if (mq > bestMatch) {
        bestMatch = mq;
        bestS = s;
      }
    }
    if (!bestS) return [];

    const lyrUrl = `https://music.163.com/api/song/lyric?id=${bestS.id}&lv=1&kv=1&tv=-1&yv=1`;
    const ldata = await gmFetchJson(lyrUrl, { headers: hdrs, timeout: 6500 });

    const yrc = ldata?.yrc?.lyric;
    if (yrc && /\[\d+,\d+\].*\(\d+,\d+/.test(yrc)) {
      const totalQ = spusRound1(bestMatch * 0.65 + 95 * 0.35);
      out.push({
        provider: 'NetEase YRC',
        syncLevel: 'word_level',
        topPriority: true,
        quality: { total: totalQ, match: bestMatch, content: 93, sync: 95, source: 92 },
        lyrics: { format: 'qrc', content: yrc },
      });
    }

    const klyric = ldata?.klyric?.lyric;
    if (klyric && /(\[\d+,\d+\]|\(\d+,\d+\)|<\d+,\d+)/.test(klyric)) {
      const totalQ = spusRound1(bestMatch * 0.65 + 93 * 0.35);
      out.push({
        provider: 'NetEase Karaoke',
        syncLevel: 'word_level',
        topPriority: false,
        quality: { total: totalQ, match: bestMatch, content: 91, sync: 93, source: 90 },
        lyrics: { format: 'qrc', content: klyric },
      });
    }

    const lrc = ldata?.lrc?.lyric;
    if (lrc && /\[\d+:\d+/.test(lrc)) {
      const totalQ = spusRound1(bestMatch * 0.65 + 75 * 0.35);
      out.push({
        provider: 'NetEase',
        syncLevel: 'line_level',
        topPriority: false,
        quality: { total: totalQ, match: bestMatch, content: 88, sync: 75, source: 85 },
        lyrics: { format: 'lrc', content: lrc },
      });
    }
  } catch {}
  return out;
}

// ---------------------------------------------------------------------------
// Provider 6: QQ Music
// ---------------------------------------------------------------------------

async function fetchQqProvider(track, artist, album, durationS) {
  const out = [];
  try {
    const q = encodeURIComponent(`${cleanTitle(track)} ${artist}`);
    const hdrs = { 'User-Agent': SPUS_UA, Referer: 'https://y.qq.com/' };
    const d = await gmFetchJson(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${q}&p=1&n=5&format=json`, {
      headers: hdrs,
      timeout: 6500,
    });
    const songs = d?.data?.song?.list || [];
    let bestS = null;
    let bestMatch = -1;
    for (const s of songs.slice(0, 5)) {
      const sName = s.songname || '';
      const sArtists = (s.singer || []).map((a) => a.name || '').join(' ');
      const tSim = Math.max(simScore(track, sName), simScore(cleanTitle(track), cleanTitle(sName)));
      const aSim = simScore(artist, sArtists);
      if (tSim < 0.42 || aSim < 0.32) continue;
      const sDur = s.interval || 0;
      const durDiff = durationS && sDur ? Math.abs(sDur - durationS) : 0;
      if (durationS && sDur && durDiff > 28) continue;
      const durScore = Math.max(0, 1 - durDiff / 28);
      const mq = spusRound1((tSim * 0.45 + aSim * 0.35 + durScore * 0.2) * 100);
      if (mq > bestMatch) {
        bestMatch = mq;
        bestS = s;
      }
    }
    if (!bestS || !bestS.songmid) return [];

    const mid = bestS.songmid;
    const ld = await gmFetchJson(
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${mid}&format=json&nobase64=1`,
      { headers: hdrs, timeout: 6500 }
    );
    const lyr = ld?.lyric || '';
    if (lyr && /\[\d+:\d+/.test(lyr)) {
      const isWord = /<\d+:\d+\.\d+>|\(\d+,\d+\)/.test(lyr);
      const syncQ = isWord ? 94 : 78;
      const totalQ = spusRound1(bestMatch * 0.65 + syncQ * 0.35);
      out.push({
        provider: 'QQ Music',
        syncLevel: isWord ? 'word_level' : 'line_level',
        topPriority: isWord,
        quality: { total: totalQ, match: bestMatch, content: 90, sync: syncQ, source: 89 },
        lyrics: { format: 'lrc', content: lyr },
      });
    }
  } catch {}
  return out;
}

// ---------------------------------------------------------------------------
// Provider 7: LRCLib (Enhanced Word LRC + standard line/plain)
// ---------------------------------------------------------------------------

async function fetchLrclibProvider(track, artist, album, durationS) {
  const hdrs = {
    'User-Agent': 'SpotiPlus/2.0 (https://github.com/tryliner/desktop)',
    'Lrclib-Client': 'Braccato (https://github.com/braccato)',
  };
  const out = [];
  let exactItem = null;
  try {
    const params = new URLSearchParams({ track_name: track, artist_name: artist });
    if (album) params.set('album_name', album);
    if (durationS > 0) params.set('duration', String(Math.round(durationS)));
    exactItem = await gmFetchJson(`https://lrclib.net/api/get?${params}`, { headers: hdrs, timeout: 5500 });
    if (!(exactItem && (exactItem.syncedLyrics || exactItem.plainLyrics || exactItem.instrumental))) {
      exactItem = null;
    }
  } catch {
    exactItem = null;
  }

  let searchItems = [];
  try {
    const sParams = new URLSearchParams({ q: `${cleanTitle(track)} ${artist}` });
    const results = await gmFetchJson(`https://lrclib.net/api/search?${sParams}`, { headers: hdrs, timeout: 5500 });
    if (Array.isArray(results)) searchItems = results;
  } catch {}

  const allItems = [...(exactItem ? [exactItem] : []), ...searchItems];
  let bestEnhanced = null;
  let bestEnhQ = -1;
  let bestLine = null;
  let bestLineQ = -1;
  let bestPlain = null;

  for (const cand of allItems.slice(0, 15)) {
    if (!cand) continue;
    const tName = cand.trackName || cand.name || track;
    const aName = cand.artistName || artist;
    const tSim = Math.max(simScore(track, tName), simScore(cleanTitle(track), cleanTitle(tName)));
    const aSim = simScore(artist, aName);
    if (tSim < 0.42 || aSim < 0.32) continue;
    const cDur = cand.duration || 0;
    const durDiff = durationS && cDur ? Math.abs(cDur - durationS) : 0;
    if (durationS && cDur && durDiff > 28) continue;
    const durScore = Math.max(0, 1 - durDiff / 28);
    const mq = spusRound1((tSim * 0.45 + aSim * 0.35 + durScore * 0.2) * 100);

    const syncedLrc = cand.syncedLyrics;
    if (syncedLrc) {
      if (/<\d+:\d+\.\d+>/.test(syncedLrc)) {
        if (mq > bestEnhQ) {
          bestEnhQ = mq;
          bestEnhanced = { mq, text: syncedLrc };
        }
      } else if (mq > bestLineQ) {
        bestLineQ = mq;
        bestLine = { mq, text: syncedLrc };
      }
    } else if (cand.plainLyrics && !bestPlain) {
      bestPlain = { mq, text: cand.plainLyrics };
    }
  }

  if (bestEnhanced) {
    const { mq, text } = bestEnhanced;
    const totalQ = spusRound1(mq * 0.65 + 95 * 0.35);
    out.push({
      provider: 'LRCLib Word',
      syncLevel: 'word_level',
      topPriority: true,
      quality: { total: totalQ, match: mq, content: 94, sync: 95, source: 92 },
      lyrics: { format: 'lrc', content: text },
    });
  }
  if (bestLine) {
    const { mq, text } = bestLine;
    const totalQ = spusRound1(mq * 0.65 + 78 * 0.35);
    out.push({
      provider: 'LRCLib',
      syncLevel: 'line_level',
      topPriority: false,
      quality: { total: totalQ, match: mq, content: 90, sync: 78, source: 88 },
      lyrics: { format: 'lrc', content: text },
    });
  } else if (bestPlain && out.length === 0) {
    const { mq, text } = bestPlain;
    const totalQ = spusRound1(mq * 0.65 + 40 * 0.35);
    out.push({
      provider: 'LRCLib',
      syncLevel: 'plain',
      topPriority: false,
      quality: { total: totalQ, match: mq, content: 75, sync: 40, source: 80 },
      lyrics: { format: 'plain', content: text },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Aggregator (returns the same shape as the web app's server-side lyrics endpoint)
// ---------------------------------------------------------------------------

async function aggregateLinerLyrics(track, artist, album = '', durationS = 0) {
  const trackName = String(track || '').trim();
  const artistName = String(artist || '').trim();
  const albumName = String(album || '').trim();
  const duration = Number(durationS) || 0;
  if (!trackName) return { bestCandidate: null, candidates: [] };

  const results = await Promise.allSettled([
    fetchBoiduTtmlProvider(trackName, artistName, albumName, duration),
    fetchBinimumProvider(trackName, artistName, albumName, duration),
    fetchKugouProvider(trackName, artistName, albumName, duration),
    fetchNeteaseProvider(trackName, artistName, albumName, duration),
    fetchQqProvider(trackName, artistName, albumName, duration),
    fetchLrclibProvider(trackName, artistName, albumName, duration),
    fetchBoiduExtraProviders(trackName, artistName, albumName, duration),
  ]);

  const candidates = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) candidates.push(...r.value);
  }

  const byProvider = new Map();
  for (const c of candidates) {
    if (!c || !c.provider) continue;
    const key = String(c.provider).toLowerCase().trim();
    const prev = byProvider.get(key);
    if (!prev || compareCandidateKeys(c, prev) > 0) byProvider.set(key, c);
  }

  const sortedCandidates = [...byProvider.values()].sort((a, b) => compareCandidateKeys(b, a));
  return {
    bestCandidate: sortedCandidates[0] || null,
    candidates: sortedCandidates,
  };
}
