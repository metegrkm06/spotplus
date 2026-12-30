// Netlify Serverless Function: Multi-Provider Liner Lyrics Aggregator
// Providers:
// - Apple Music TTML (Boidu) (Syllable / Word Sync)
// - Binimum & Binimum v2 (Apple Music TTML Word/Syllable Sync)
// - Kugou KRC & Kugou KRC v2 (Word-by-word decrypted KRC)
// - NetEase YRC & NetEase Karaoke (Word-by-word YRC / KLyric) + NetEase LRC
// - LRCLib Word (Enhanced <mm:ss.xx> Word LRC) + LRCLib Line
// - Portato QQ / Legato Kugou / Unison / QQ Music

const zlib = require('zlib');

const KRC_XOR_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];

function decodeKrc(b64Str) {
  try {
    const raw = Buffer.from(b64Str, 'base64');
    if (raw.length < 5 || raw.subarray(0, 4).toString('ascii') !== 'krc1') return null;
    const enc = Buffer.from(raw.subarray(4));
    for (let i = 0; i < enc.length; i++) {
      enc[i] ^= KRC_XOR_KEY[i % 16];
    }
    return zlib.inflateSync(enc).toString('utf8');
  } catch {
    return null;
  }
}

function cleanTitle(s) {
  if (!s) return '';
  return s.replace(/\s*[\(\[\-].*$/, '').trim() || s.trim();
}

function normStr(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3000-\u9fff\uac00-\ud7af]+/g, ' ')
    .trim();
}

function simScore(a, b) {
  const na = normStr(a);
  const nb = normStr(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) return 0.88;
  const sa = new Set(na.split(/\s+/));
  const sb = new Set(nb.split(/\s+/));
  let inter = 0;
  for (const w of sa) {
    if (sb.has(w)) inter++;
  }
  return inter / Math.max(sa.size, sb.size);
}

async function fetchBoiduTTML(track, artist, album, duration) {
  const titles = Array.from(new Set([track, cleanTitle(track)]));
  for (const t of titles) {
    try {
      const params = new URLSearchParams({ s: t, a: artist });
      if (duration > 0) params.set('d', String(Math.round(duration)));
      if (album) params.set('al', album);
      const res = await fetch(`https://lyrics-api.boidu.dev/getLyrics?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const ttml = data?.ttml || '';
      if (!ttml.includes('<tt')) continue;
      const timingMatch = ttml.match(/(?:itunes|lrc):timing="([^"]+)"/i);
      const timingAttr = (timingMatch ? timingMatch[1] : '').toLowerCase();
      const hasWordSpans = /<span\b[^>]*\bbegin=/.test(ttml);
      const syncLevel = hasWordSpans
        ? timingAttr === 'syllable'
          ? 'syllable_level'
          : 'word_level'
        : 'line_level';
      const syncQ = hasWordSpans ? 100 : 80;
      const totalQ = Math.round((97 * 0.65 + syncQ * 0.35) * 10) / 10;
      return [{
        provider: 'Apple Music TTML',
        syncLevel,
        topPriority: hasWordSpans,
        quality: { total: totalQ, match: 97, content: 98, sync: syncQ, source: 99 },
        lyrics: { format: 'ttml', content: ttml },
      }];
    } catch {}
  }
  return [];
}

async function fetchBoiduExtra(track, artist, album, duration) {
  const out = [];
  const qTrack = cleanTitle(track) || track;
  const params = new URLSearchParams({ s: qTrack, a: artist });
  if (duration > 0) params.set('d', String(Math.round(duration)));
  if (album) params.set('al', album);

  await Promise.allSettled([
    (async () => {
      const res = await fetch(`https://lyrics-api.boidu.dev/kugou/getLyrics?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d?.lyrics && /\[\d+:\d+/.test(d.lyrics)) {
        const isWord = /<\d+:\d+\.\d+>/.test(d.lyrics);
        out.push({
          provider: 'Legato Kugou',
          syncLevel: isWord ? 'word_level' : 'line_level',
          topPriority: isWord,
          quality: { total: isWord ? 95 : 82, match: 94, content: 94, sync: isWord ? 96 : 76, source: 94 },
          lyrics: { format: 'lrc', content: d.lyrics },
        });
      }
    })(),
    (async () => {
      const res = await fetch(`https://lyrics-api.boidu.dev/qq/getLyrics?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d?.lyrics && !d.error) {
        out.push({
          provider: 'Portato QQ',
          syncLevel: 'word_level',
          topPriority: true,
          quality: { total: 95.5, match: 94, content: 95, sync: 97, source: 95 },
          lyrics: { format: 'qrc', content: d.lyrics },
        });
      }
    })(),
    (async () => {
      const uParams = new URLSearchParams({ song: qTrack, artist });
      if (duration > 0) uParams.set('duration', String(Math.round(duration)));
      if (album) uParams.set('album', album);
      const res = await fetch(`https://unison.boidu.dev/lyrics?${uParams}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return;
      const ud = (await res.json())?.data;
      if (ud?.lyrics && (ud.format === 'ttml' || ud.format === 'lrc')) {
        const isWord = (ud.format === 'ttml' && ud.lyrics.includes('<span')) || /<\d+:\d+\.\d+>/.test(ud.lyrics);
        out.push({
          provider: 'Unison',
          syncLevel: isWord ? 'word_level' : 'line_level',
          topPriority: isWord,
          quality: { total: isWord ? 95 : 83, match: 94, content: 94, sync: isWord ? 96 : 78, source: 94 },
          lyrics: { format: ud.format, content: ud.lyrics },
        });
      }
    })(),
  ]);
  return out;
}

async function fetchBinimum(track, artist, album, duration) {
  const out = [];
  const titles = Array.from(new Set([track, cleanTitle(track)]));
  for (const t of titles) {
    try {
      const params = new URLSearchParams({ track: t, artist });
      if (duration > 0) params.set('duration', String(Math.round(duration)));
      if (album) params.set('album', album);
      const res = await fetch(`https://lyrics-api.binimum.org/?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const results = (data?.results || []).slice(0, 2);
      for (let idx = 0; idx < results.length; idx++) {
        const item = results[idx];
        if (!item?.lyricsUrl) continue;
        const tRes = await fetch(item.lyricsUrl, { signal: AbortSignal.timeout(5000) });
        if (!tRes.ok) continue;
        const ttml = await tRes.text();
        if (!ttml.includes('<tt')) continue;
        const timingMatch = ttml.match(/(?:itunes|lrc):timing="([^"]+)"/i);
        const timingAttr = (timingMatch ? timingMatch[1] : item.timing_type || '').toLowerCase();
        const hasWordSpans = /<span\b[^>]*\bbegin=/.test(ttml);
        const syncLevel = hasWordSpans
          ? timingAttr === 'syllable'
            ? 'syllable_level'
            : 'word_level'
          : 'line_level';
        out.push({
          provider: idx === 0 ? 'Binimum' : 'Binimum v2',
          syncLevel,
          topPriority: hasWordSpans && idx === 0,
          quality: { total: hasWordSpans ? 97 - idx : 85, match: 95, content: 96, sync: hasWordSpans ? 100 : 75, source: 98 },
          lyrics: { format: 'ttml', content: ttml },
        });
      }
      if (out.length) return out;
    } catch {}
  }
  return out;
}

async function fetchKugou(track, artist, duration) {
  const out = [];
  try {
    const durMs = duration > 0 ? Math.round(duration * 1000) : '';
    const kw = encodeURIComponent(`${artist} - ${cleanTitle(track) || track}`);
    const sRes = await fetch(
      `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${kw}&duration=${durMs}&hash=`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5500) }
    );
    if (!sRes.ok) return [];
    const sData = await sRes.json();
    const candidates = (sData?.candidates || []).slice(0, 6);
    const scored = [];
    for (const c of candidates) {
      const tSim = Math.max(simScore(track, c.song), simScore(cleanTitle(track), cleanTitle(c.song)));
      const aSim = simScore(artist, c.singer);
      if (tSim < 0.42 || aSim < 0.32) continue;
      const mq = Math.round((tSim * 0.55 + aSim * 0.45) * 1000) / 10;
      scored.push({ mq, c });
    }
    scored.sort((a, b) => b.mq - a.mq);
    for (let idx = 0; idx < Math.min(2, scored.length); idx++) {
      const { mq, c } = scored[idx];
      if (!c.id || !c.accesskey) continue;
      const dlRes = await fetch(
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${c.id}&accesskey=${c.accesskey}&fmt=krc&charset=utf8`,
        { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000) }
      );
      if (!dlRes.ok) continue;
      const dlData = await dlRes.json();
      if (!dlData?.content) continue;
      const krcText = decodeKrc(dlData.content);
      if (!krcText || !/\[\d+,\d+\].*<\d+,\d+,\d+>/.test(krcText)) continue;
      const totalQ = Math.round((mq * 0.65 + (96 - idx * 2) * 0.35) * 10) / 10;
      out.push({
        provider: idx === 0 ? 'Kugou KRC' : 'Kugou KRC v2',
        syncLevel: 'word_level',
        topPriority: idx === 0,
        quality: { total: totalQ, match: mq, content: 94, sync: 96 - idx * 2, source: 93 },
        lyrics: { format: 'qrc', content: krcText },
      });
    }
  } catch {}
  return out;
}

async function fetchNetEase(track, artist, duration) {
  const out = [];
  try {
    const q = encodeURIComponent(`${cleanTitle(track)} ${artist}`);
    const hdrs = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' };
    const sRes = await fetch(`https://music.163.com/api/cloudsearch/pc?s=${q}&type=1&offset=0&limit=5`, {
      headers: hdrs,
      signal: AbortSignal.timeout(5500),
    });
    if (!sRes.ok) return [];
    const sData = await sRes.json();
    const songs = sData?.result?.songs || [];
    let bestSong = null;
    let bestMq = -1;
    for (const s of songs.slice(0, 5)) {
      const sArtists = (s.ar || []).map((a) => a.name).join(' ');
      const tSim = Math.max(simScore(track, s.name), simScore(cleanTitle(track), cleanTitle(s.name)));
      const aSim = simScore(artist, sArtists);
      if (tSim < 0.42 || aSim < 0.32) continue;
      const mq = Math.round((tSim * 0.55 + aSim * 0.45) * 1000) / 10;
      if (mq > bestMq) {
        bestMq = mq;
        bestSong = s;
      }
    }
    if (!bestSong?.id) return [];

    const lRes = await fetch(
      `https://music.163.com/api/song/lyric?id=${bestSong.id}&lv=1&kv=1&tv=-1&yv=1`,
      { headers: hdrs, signal: AbortSignal.timeout(5500) }
    );
    if (!lRes.ok) return [];
    const lData = await lRes.json();

    const yrc = lData?.yrc?.lyric;
    if (yrc && /\[\d+,\d+\].*\(\d+,\d+/.test(yrc)) {
      out.push({
        provider: 'NetEase YRC',
        syncLevel: 'word_level',
        topPriority: true,
        quality: { total: Math.round((bestMq * 0.65 + 95 * 0.35) * 10) / 10, match: bestMq, content: 93, sync: 95, source: 92 },
        lyrics: { format: 'qrc', content: yrc },
      });
    }

    const klyric = lData?.klyric?.lyric;
    if (klyric && /(\[\d+,\d+\]|\(\d+,\d+\)|<\d+,\d+)/.test(klyric)) {
      out.push({
        provider: 'NetEase Karaoke',
        syncLevel: 'word_level',
        topPriority: false,
        quality: { total: Math.round((bestMq * 0.65 + 93 * 0.35) * 10) / 10, match: bestMq, content: 91, sync: 93, source: 90 },
        lyrics: { format: 'qrc', content: klyric },
      });
    }

    const lrc = lData?.lrc?.lyric;
    if (lrc && /\[\d+:\d+/.test(lrc)) {
      out.push({
        provider: 'NetEase',
        syncLevel: 'line_level',
        topPriority: false,
        quality: { total: Math.round((bestMq * 0.65 + 75 * 0.35) * 10) / 10, match: bestMq, content: 88, sync: 75, source: 85 },
        lyrics: { format: 'lrc', content: lrc },
      });
    }
  } catch {}
  return out;
}

async function fetchQQMusic(track, artist) {
  const out = [];
  try {
    const q = encodeURIComponent(`${cleanTitle(track)} ${artist}`);
    const hdrs = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://y.qq.com/' };
    const sRes = await fetch(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${q}&p=1&n=4&format=json`, {
      headers: hdrs,
      signal: AbortSignal.timeout(5500),
    });
    if (!sRes.ok) return [];
    const sData = await sRes.json();
    const songs = sData?.data?.song?.list || [];
    const first = songs[0];
    if (!first?.songmid) return [];

    const lRes = await fetch(
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${first.songmid}&format=json&nobase64=1`,
      { headers: hdrs, signal: AbortSignal.timeout(5000) }
    );
    if (!lRes.ok) return [];
    const lData = await lRes.json();
    const lyr = lData?.lyric || '';
    if (lyr && /\[\d+:\d+/.test(lyr)) {
      const isWord = /<\d+:\d+\.\d+>|\(\d+,\d+\)/.test(lyr);
      out.push({
        provider: 'QQ Music',
        syncLevel: isWord ? 'word_level' : 'line_level',
        topPriority: isWord,
        quality: { total: isWord ? 92 : 82, match: 90, content: 90, sync: isWord ? 94 : 78, source: 89 },
        lyrics: { format: 'lrc', content: lyr },
      });
    }
  } catch {}
  return out;
}

async function fetchLRCLib(track, artist, album, duration) {
  const out = [];
  const hdrs = {
    'User-Agent': 'SpotiPlus-Web-Netlify/2.0',
    'Lrclib-Client': 'Braccato (https://github.com/braccato)',
  };

  let exactItem = null;
  try {
    const params = new URLSearchParams({ track_name: track, artist_name: artist });
    if (album) params.set('album_name', album);
    if (duration > 0) params.set('duration', String(Math.round(duration)));
    const res = await fetch(`https://lrclib.net/api/get?${params}`, {
      headers: hdrs,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) exactItem = await res.json();
  } catch {}

  let searchItems = [];
  try {
    const sParams = new URLSearchParams({ q: `${cleanTitle(track)} ${artist}` });
    const sRes = await fetch(`https://lrclib.net/api/search?${sParams}`, {
      headers: hdrs,
      signal: AbortSignal.timeout(5000),
    });
    if (sRes.ok) {
      const arr = await sRes.json();
      if (Array.isArray(arr)) searchItems = arr;
    }
  } catch {}

  const allItems = [...(exactItem ? [exactItem] : []), ...searchItems];
  let bestEnhanced = null;
  let bestLine = null;
  let bestPlain = null;

  for (const item of allItems.slice(0, 15)) {
    if (!item) continue;
    if (item.syncedLyrics) {
      if (/<\d+:\d+\.\d+>/.test(item.syncedLyrics)) {
        if (!bestEnhanced) bestEnhanced = item.syncedLyrics;
      } else if (!bestLine) {
        bestLine = item.syncedLyrics;
      }
    } else if (item.plainLyrics && !bestPlain) {
      bestPlain = item.plainLyrics;
    }
  }

  if (bestEnhanced) {
    out.push({
      provider: 'LRCLib Word',
      syncLevel: 'word_level',
      topPriority: true,
      quality: { total: 94, match: 93, content: 94, sync: 95, source: 92 },
      lyrics: { format: 'lrc', content: bestEnhanced },
    });
  }
  if (bestLine) {
    out.push({
      provider: 'LRCLib',
      syncLevel: 'line_level',
      topPriority: false,
      quality: { total: 82, match: 92, content: 90, sync: 78, source: 88 },
      lyrics: { format: 'lrc', content: bestLine },
    });
  } else if (bestPlain && out.length === 0) {
    out.push({
      provider: 'LRCLib',
      syncLevel: 'plain',
      topPriority: false,
      quality: { total: 65, match: 85, content: 70, sync: 40, source: 80 },
      lyrics: { format: 'plain', content: bestPlain },
    });
  }

  return out;
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=3600, s-maxage=7200',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers };
  }

  const qs = event.queryStringParameters || {};
  const track = (qs.track || qs.track_name || '').trim();
  const artist = (qs.artist || qs.artist_name || '').trim();
  const album = (qs.album || qs.album_name || '').trim();
  const duration = parseFloat(qs.duration || '0') || 0;

  if (!track) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Missing track parameter', candidates: [] }),
    };
  }

  const results = await Promise.allSettled([
    fetchBoiduTTML(track, artist, album, duration),
    fetchBinimum(track, artist, album, duration),
    fetchKugou(track, artist, duration),
    fetchNetEase(track, artist, duration),
    fetchQQMusic(track, artist),
    fetchLRCLib(track, artist, album, duration),
    fetchBoiduExtra(track, artist, album, duration),
  ]);

  const candidates = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      candidates.push(...r.value);
    }
  }

  const byProvider = {};
  for (const c of candidates) {
    const key = (c.provider || '').toLowerCase().trim();
    if (!byProvider[key] || (c.quality?.total ?? 0) > (byProvider[key].quality?.total ?? 0)) {
      byProvider[key] = c;
    }
  }

  const sortedCandidates = Object.values(byProvider).sort((a, b) => {
    if (Boolean(a.topPriority) !== Boolean(b.topPriority)) return a.topPriority ? -1 : 1;
    const rankMap = { word_level: 3, syllable_level: 2, line_level: 1, plain: 0 };
    const rA = rankMap[a.syncLevel] ?? 0;
    const rB = rankMap[b.syncLevel] ?? 0;
    if (rA !== rB) return rB - rA;
    return (b.quality?.total ?? 0) - (a.quality?.total ?? 0);
  });

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      bestCandidate: sortedCandidates[0] || null,
      candidates: sortedCandidates,
    }),
  };
};
