#!/usr/bin/env python3
"""
SpotiPlus Web - Local Development & Production Server
Serves SpotiPlus Web on http://127.0.0.1:8989 with CORS,
Range-request audio streaming support, multi-provider Liner lyrics aggregation, and correct MIME types.
"""

import sys
import os
import re
import json
import zlib
import base64
import socket
import webbrowser
import urllib.request
import urllib.parse
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

# In-memory pairing codes & sessions for fast login handoff
PAIRING_LOCK = threading.Lock()
PAIRING_CODES = {}
PAIRING_SESSIONS = {}


def clean_expired_pairing_codes():
    now = time.time()
    with PAIRING_LOCK:
        expired = [c for c, item in PAIRING_CODES.items() if item.get('expires_at', 0) <= now]
        for c in expired:
            del PAIRING_CODES[c]
        expired_sessions = [s for s, item in PAIRING_SESSIONS.items() if item.get('expires_at', 0) <= now]
        for s in expired_sessions:
            del PAIRING_SESSIONS[s]

# Ensure UTF-8 stdout even on Windows legacy codepages
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

PORT = 8989
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

# Kugou KRC decryption key (16-byte XOR key)
KRC_XOR_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]

SYNC_RANK = {
    'plain': 0,
    'line_level': 1,
    'syllable_level': 2,
    'word_level': 3,
}


def decode_krc(b64_str):
    try:
        raw = bytearray(base64.b64decode(b64_str))
        if raw[:4] != b'krc1':
            return None
        enc = raw[4:]
        for i in range(len(enc)):
            enc[i] ^= KRC_XOR_KEY[i % 16]
        return zlib.decompress(bytes(enc)).decode('utf-8', errors='replace')
    except Exception:
        return None


def norm_str(s):
    return re.sub(r'[^a-z0-9\u3000-\u9fff\uac00-\ud7af]+', ' ', (s or '').lower()).strip()


def clean_title(s):
    if not s:
        return ''
    cleaned = re.sub(r'\s*[\(\[\-].*$', '', s).strip()
    return cleaned or s.strip()


def sim_score(a, b):
    na, nb = norm_str(a), norm_str(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    if na in nb or nb in na:
        return 0.88
    sa, sb = set(na.split()), set(nb.split())
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / max(len(sa), len(sb))


def compare_candidates_key(c):
    # Ported from tryliner/desktop/src/features/lyrics/store/lyricsCache.ts compareLyricsCandidates
    top_pri = 1 if c.get('topPriority') else 0
    sync_rank = SYNC_RANK.get(c.get('syncLevel', 'plain'), 0)
    total_q = (c.get('quality') or {}).get('total', 0)
    prov = (c.get('provider') or '').lower().strip().replace('-', ' ').replace('_', ' ')
    is_word = sync_rank >= 2
    is_preferred_word_prov = 1 if (is_word and prov in (
        'apple music ttml', 'boidu ttml', 'polaris mono', 'binimum', 'kugou krc', 'netease yrc', 'lrclib word', 'portato qq', 'legato kugou'
    )) else 0
    return (top_pri, sync_rank, total_q, is_preferred_word_prov)


def fetch_boidu_ttml_provider(track, artist, album, duration_s):
    """Fetches Apple Music Syllable/Word TTML lyrics via Boidu (Braccato primary word/syllable provider)."""
    out = []
    try:
        for q_track in dict.fromkeys([track, clean_title(track)]):
            params = {'s': q_track, 'a': artist}
            if duration_s > 0:
                params['d'] = str(round(duration_s))
            if album:
                params['al'] = album
            url = f"https://lyrics-api.boidu.dev/getLyrics?{urllib.parse.urlencode(params)}"
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'})
            with urllib.request.urlopen(req, timeout=6) as r:
                data = json.loads(r.read().decode('utf-8', errors='replace'))
            ttml = data.get('ttml') or ''
            if '<tt' not in ttml:
                continue

            timing_attr_m = re.search(r'(?:itunes|lrc):timing="([^"]+)"', ttml, re.IGNORECASE)
            timing_attr = (timing_attr_m.group(1) if timing_attr_m else '').lower()
            has_word_spans = bool(re.search(r'<span\b[^>]*\bbegin=', ttml))

            if has_word_spans:
                sync_level = 'syllable_level' if timing_attr == 'syllable' else 'word_level'
            else:
                sync_level = 'line_level'

            sync_q = 100 if sync_level in ('word_level', 'syllable_level') else 80
            total_q = round(97.0 * 0.65 + sync_q * 0.35, 1)
            out.append({
                'provider': 'Apple Music TTML',
                'syncLevel': sync_level,
                'topPriority': sync_level in ('word_level', 'syllable_level'),
                'quality': {
                    'total': total_q,
                    'match': 97.0,
                    'content': 98,
                    'sync': sync_q,
                    'source': 99,
                },
                'lyrics': {
                    'format': 'ttml',
                    'content': ttml,
                }
            })
            break
    except Exception:
        pass
    return out


def fetch_boidu_extra_providers(track, artist, album, duration_s):
    """Fetches Better Lyrics Legato (Kugou Enhanced LRC), Portato (QQ QRC), and Unison word-sync providers."""
    out = []
    q_track = clean_title(track) or track
    params = {'s': q_track, 'a': artist}
    if duration_s > 0:
        params['d'] = str(round(duration_s))
    if album:
        params['al'] = album
    qs = urllib.parse.urlencode(params)

    # 1. Better Lyrics Legato (Kugou Enhanced Word LRC)
    try:
        url = f"https://lyrics-api.boidu.dev/kugou/getLyrics?{qs}"
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=4) as r:
            d = json.loads(r.read().decode('utf-8', errors='replace'))
        lyr = d.get('lyrics') or ''
        if lyr and re.search(r'\[\d+:\d+', lyr):
            is_word = bool(re.search(r'<\d+:\d+\.\d+>', lyr))
            out.append({
                'provider': 'Legato Kugou',
                'syncLevel': 'word_level' if is_word else 'line_level',
                'topPriority': is_word,
                'quality': {'total': 95.0 if is_word else 82.0, 'match': 94, 'content': 94, 'sync': 96 if is_word else 76, 'source': 94},
                'lyrics': {'format': 'lrc', 'content': lyr}
            })
    except Exception:
        pass

    # 2. Better Lyrics Portato (QQ Music QRC Word/Syllable Sync)
    try:
        url = f"https://lyrics-api.boidu.dev/qq/getLyrics?{qs}"
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=4) as r:
            d = json.loads(r.read().decode('utf-8', errors='replace'))
        lyr = d.get('lyrics') or ''
        if lyr and not d.get('error'):
            out.append({
                'provider': 'Portato QQ',
                'syncLevel': 'word_level',
                'topPriority': True,
                'quality': {'total': 95.5, 'match': 94, 'content': 95, 'sync': 97, 'source': 95},
                'lyrics': {'format': 'qrc', 'content': lyr}
            })
    except Exception:
        pass

    # 3. Unison (TTML / Enhanced LRC)
    try:
        u_params = {'song': q_track, 'artist': artist}
        if duration_s > 0:
            u_params['duration'] = str(round(duration_s))
        if album:
            u_params['album'] = album
        u_url = f"https://unison.boidu.dev/lyrics?{urllib.parse.urlencode(u_params)}"
        with urllib.request.urlopen(urllib.request.Request(u_url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=4) as r:
            ud = (json.loads(r.read().decode('utf-8', errors='replace')) or {}).get('data') or {}
        fmt = ud.get('format')
        content = ud.get('lyrics') or ''
        if fmt in ('ttml', 'lrc') and content:
            is_word = (fmt == 'ttml' and '<span' in content) or bool(re.search(r'<\d+:\d+\.\d+>', content))
            out.append({
                'provider': 'Unison',
                'syncLevel': 'word_level' if is_word else 'line_level',
                'topPriority': is_word,
                'quality': {'total': 95.0 if is_word else 83.0, 'match': 94, 'content': 94, 'sync': 96 if is_word else 78, 'source': 94},
                'lyrics': {'format': fmt, 'content': content}
            })
    except Exception:
        pass

    return out


def fetch_binimum_provider(track, artist, album, duration_s):
    """Fetches Apple Music TTML word/syllable/line lyrics via Binimum (used by Liner & Braccato)."""
    out = []
    try:
        for q_track in dict.fromkeys([track, clean_title(track)]):
            params = {'track': q_track, 'artist': artist}
            if duration_s > 0:
                params['duration'] = str(round(duration_s))
            if album:
                params['album'] = album
            url = f"https://lyrics-api.binimum.org/?{urllib.parse.urlencode(params)}"
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'})
            with urllib.request.urlopen(req, timeout=6) as r:
                data = json.loads(r.read().decode('utf-8', errors='replace'))
            results = data.get('results') or []
            if not results:
                continue

            for idx, best in enumerate(results[:2]):
                lurl = best.get('lyricsUrl')
                if not lurl:
                    continue

                t_sim = max(
                    sim_score(track, best.get('track_name', '')),
                    sim_score(clean_title(track), clean_title(best.get('track_name', '')))
                )
                a_sim = sim_score(artist, best.get('artist_name', ''))
                if t_sim < 0.4 or a_sim < 0.35:
                    continue

                with urllib.request.urlopen(
                    urllib.request.Request(lurl, headers={'User-Agent': 'Mozilla/5.0'}),
                    timeout=5
                ) as r2:
                    ttml = r2.read().decode('utf-8', errors='replace')

                if '<tt' not in ttml:
                    continue

                timing_attr_m = re.search(r'(?:itunes|lrc):timing="([^"]+)"', ttml, re.IGNORECASE)
                timing_attr = (timing_attr_m.group(1) if timing_attr_m else (best.get('timing_type') or '')).lower()
                has_word_spans = bool(re.search(r'<span\b[^>]*\bbegin=', ttml))

                if has_word_spans:
                    sync_level = 'syllable_level' if timing_attr == 'syllable' else 'word_level'
                else:
                    sync_level = 'line_level'

                dur_val = best.get('duration') or duration_s
                dur_diff = abs(dur_val - duration_s) if (duration_s and dur_val) else 0
                dur_score = max(0.0, 1.0 - dur_diff / 20.0)
                match_q = round((t_sim * 0.45 + a_sim * 0.35 + dur_score * 0.20) * 100, 1)
                sync_q = 100 if sync_level in ('word_level', 'syllable_level') else 78
                total_q = round(match_q * 0.65 + sync_q * 0.35, 1)

                out.append({
                    'provider': 'Binimum' if idx == 0 else 'Binimum v2',
                    'syncLevel': sync_level,
                    'topPriority': sync_level in ('word_level', 'syllable_level') and idx == 0,
                    'quality': {
                        'total': total_q,
                        'match': match_q,
                        'content': 96,
                        'sync': sync_q,
                        'source': 98,
                    },
                    'lyrics': {
                        'format': 'ttml',
                        'content': ttml,
                    }
                })
            if out:
                return out
    except Exception:
        pass
    return out


def fetch_kugou_provider(track, artist, album, duration_s):
    """Fetches up to 2 word-by-word synced KRC candidates from Kugou (Braccato Legato / Liner word-level source)."""
    out = []
    try:
        candidates = []
        dur_ms = int(duration_s * 1000) if duration_s > 0 else ''
        for q_song in dict.fromkeys([track, clean_title(track)]):
            kw = urllib.parse.quote(f"{artist} - {q_song}")
            for d_param in ([str(dur_ms), ''] if dur_ms else ['']):
                url = f"https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword={kw}&duration={d_param}&hash="
                req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(req, timeout=6) as r:
                    data = json.loads(r.read().decode('utf-8', errors='replace'))
                cands = data.get('candidates') or []
                if cands:
                    candidates = cands
                    break
            if candidates:
                break

        if not candidates:
            return []

        scored = []
        for c in candidates[:8]:
            t_sim = max(
                sim_score(track, c.get('song', '')),
                sim_score(clean_title(track), clean_title(c.get('song', '')))
            )
            a_sim = sim_score(artist, c.get('singer', ''))
            if t_sim < 0.42 or a_sim < 0.32:
                continue
            c_dur = (c.get('duration') or 0) / 1000.0
            dur_diff = abs(c_dur - duration_s) if (duration_s and c_dur) else 0
            if duration_s and c_dur and dur_diff > 28:
                continue
            dur_score = max(0.0, 1.0 - dur_diff / 28.0)
            match_q = round((t_sim * 0.45 + a_sim * 0.35 + dur_score * 0.20) * 100, 1)
            scored.append((match_q, c))

        if not scored:
            return []

        scored.sort(key=lambda x: x[0], reverse=True)
        for idx, (match_q, best_c) in enumerate(scored[:2]):
            cid, ak = best_c.get('id'), best_c.get('accesskey')
            if not cid or not ak:
                continue

            dl_url = f"https://lyrics.kugou.com/download?ver=1&client=pc&id={cid}&accesskey={ak}&fmt=krc&charset=utf8"
            with urllib.request.urlopen(
                urllib.request.Request(dl_url, headers={'User-Agent': 'Mozilla/5.0'}),
                timeout=5
            ) as r2:
                dl_data = json.loads(r2.read().decode('utf-8', errors='replace'))

            if not dl_data.get('content'):
                continue
            krc_text = decode_krc(dl_data['content'])
            if not krc_text or not re.search(r'\[\d+,\d+\].*<\d+,\d+,\d+>', krc_text):
                continue

            total_q = round(match_q * 0.65 + (96 - idx * 2) * 0.35, 1)
            out.append({
                'provider': 'Kugou KRC' if idx == 0 else 'Kugou KRC v2',
                'syncLevel': 'word_level',
                'topPriority': idx == 0,
                'quality': {
                    'total': total_q,
                    'match': match_q,
                    'content': 94,
                    'sync': 96 - idx * 2,
                    'source': 93,
                },
                'lyrics': {
                    'format': 'qrc',
                    'content': krc_text,
                }
            })
    except Exception:
        pass
    return out


def fetch_netease_provider(track, artist, album, duration_s):
    """Fetches NetEase Cloud Music YRC (word-level), KLyric (word-level karaoke), and LRC (line-level) lyrics."""
    out = []
    try:
        q = urllib.parse.quote(f"{clean_title(track)} {artist}")
        url = f"https://music.163.com/api/cloudsearch/pc?s={q}&type=1&offset=0&limit=6"
        hdrs = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/'}
        with urllib.request.urlopen(urllib.request.Request(url, headers=hdrs), timeout=6) as r:
            data = json.loads(r.read().decode('utf-8', errors='replace'))
        songs = (data.get('result') or {}).get('songs') or []
        best_s = None
        best_match = -1
        for s in songs[:6]:
            s_name = s.get('name', '')
            s_artists = ' '.join(a.get('name', '') for a in (s.get('ar') or []))
            t_sim = max(sim_score(track, s_name), sim_score(clean_title(track), clean_title(s_name)))
            a_sim = sim_score(artist, s_artists)
            if t_sim < 0.42 or a_sim < 0.32:
                continue
            s_dur = (s.get('dt') or 0) / 1000.0
            dur_diff = abs(s_dur - duration_s) if (duration_s and s_dur) else 0
            if duration_s and s_dur and dur_diff > 28:
                continue
            dur_score = max(0.0, 1.0 - dur_diff / 28.0)
            mq = round((t_sim * 0.45 + a_sim * 0.35 + dur_score * 0.20) * 100, 1)
            if mq > best_match:
                best_match = mq
                best_s = s

        if not best_s:
            return []

        sid = best_s['id']
        lyr_url = f"https://music.163.com/api/song/lyric?id={sid}&lv=1&kv=1&tv=-1&yv=1"
        with urllib.request.urlopen(urllib.request.Request(lyr_url, headers=hdrs), timeout=6) as r2:
            ldata = json.loads(r2.read().decode('utf-8', errors='replace'))

        yrc = (ldata.get('yrc') or {}).get('lyric')
        if yrc and re.search(r'\[\d+,\d+\].*\(\d+,\d+', yrc):
            total_q = round(best_match * 0.65 + 95 * 0.35, 1)
            out.append({
                'provider': 'NetEase YRC',
                'syncLevel': 'word_level',
                'topPriority': True,
                'quality': {
                    'total': total_q,
                    'match': best_match,
                    'content': 93,
                    'sync': 95,
                    'source': 92,
                },
                'lyrics': {
                    'format': 'qrc',
                    'content': yrc,
                }
            })

        klyric = (ldata.get('klyric') or {}).get('lyric')
        if klyric and re.search(r'(\[\d+,\d+\]|\(\d+,\d+\)|<\d+,\d+)', klyric):
            total_q = round(best_match * 0.65 + 93 * 0.35, 1)
            out.append({
                'provider': 'NetEase Karaoke',
                'syncLevel': 'word_level',
                'topPriority': False,
                'quality': {
                    'total': total_q,
                    'match': best_match,
                    'content': 91,
                    'sync': 93,
                    'source': 90,
                },
                'lyrics': {
                    'format': 'qrc',
                    'content': klyric,
                }
            })

        lrc = (ldata.get('lrc') or {}).get('lyric')
        if lrc and re.search(r'\[\d+:\d+', lrc):
            total_q = round(best_match * 0.65 + 75 * 0.35, 1)
            out.append({
                'provider': 'NetEase',
                'syncLevel': 'line_level',
                'topPriority': False,
                'quality': {
                    'total': total_q,
                    'match': best_match,
                    'content': 88,
                    'sync': 75,
                    'source': 85,
                },
                'lyrics': {
                    'format': 'lrc',
                    'content': lrc,
                }
            })
    except Exception:
        pass
    return out


def fetch_qq_provider(track, artist, album, duration_s):
    """Fetches QQ Music synced lyrics via c.y.qq.com."""
    out = []
    try:
        q = urllib.parse.quote(f"{clean_title(track)} {artist}")
        url = f"https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w={q}&p=1&n=5&format=json"
        hdrs = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://y.qq.com/'}
        with urllib.request.urlopen(urllib.request.Request(url, headers=hdrs), timeout=6) as r:
            d = json.loads(r.read().decode('utf-8', errors='replace'))
        songs = ((d.get('data') or {}).get('song') or {}).get('list') or []
        best_s = None
        best_match = -1
        for s in songs[:5]:
            s_name = s.get('songname', '')
            s_artists = ' '.join(a.get('name', '') for a in (s.get('singer') or []))
            t_sim = max(sim_score(track, s_name), sim_score(clean_title(track), clean_title(s_name)))
            a_sim = sim_score(artist, s_artists)
            if t_sim < 0.42 or a_sim < 0.32:
                continue
            s_dur = s.get('interval') or 0
            dur_diff = abs(s_dur - duration_s) if (duration_s and s_dur) else 0
            if duration_s and s_dur and dur_diff > 28:
                continue
            dur_score = max(0.0, 1.0 - dur_diff / 28.0)
            mq = round((t_sim * 0.45 + a_sim * 0.35 + dur_score * 0.20) * 100, 1)
            if mq > best_match:
                best_match = mq
                best_s = s

        if not best_s or not best_s.get('songmid'):
            return []

        mid = best_s['songmid']
        l_url = f"https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={mid}&format=json&nobase64=1"
        with urllib.request.urlopen(urllib.request.Request(l_url, headers=hdrs), timeout=6) as r2:
            ld = json.loads(r2.read().decode('utf-8', errors='replace'))
        lyr = ld.get('lyric') or ''
        if lyr and re.search(r'\[\d+:\d+', lyr):
            is_word = bool(re.search(r'<\d+:\d+\.\d+>|\(\d+,\d+\)', lyr))
            sync_q = 94 if is_word else 78
            total_q = round(best_match * 0.65 + sync_q * 0.35, 1)
            out.append({
                'provider': 'QQ Music',
                'syncLevel': 'word_level' if is_word else 'line_level',
                'topPriority': is_word,
                'quality': {
                    'total': total_q,
                    'match': best_match,
                    'content': 90,
                    'sync': sync_q,
                    'source': 89,
                },
                'lyrics': {
                    'format': 'lrc',
                    'content': lyr,
                }
            })
    except Exception:
        pass
    return out


def fetch_lrclib_provider(track, artist, album, duration_s):
    """Fetches LRCLib Enhanced Word LRC ('LRCLib Word') AND standard LRCLib via /api/get and /api/search."""
    hdrs = {
        'User-Agent': 'SpotiPlus/2.0 (https://github.com/tryliner/desktop)',
        'Lrclib-Client': 'Braccato (https://github.com/braccato)',
    }
    out = []
    exact_item = None
    try:
        params = {
            'track_name': track,
            'artist_name': artist,
        }
        if album:
            params['album_name'] = album
        if duration_s > 0:
            params['duration'] = str(round(duration_s))
        url = f"https://lrclib.net/api/get?{urllib.parse.urlencode(params)}"
        with urllib.request.urlopen(urllib.request.Request(url, headers=hdrs), timeout=5) as r:
            d = json.loads(r.read().decode('utf-8', errors='replace'))
            if d and (d.get('syncedLyrics') or d.get('plainLyrics') or d.get('instrumental')):
                exact_item = d
    except Exception:
        pass

    # Also search /api/search to discover community Enhanced Word LRC (<mm:ss.xx>) uploads!
    search_items = []
    try:
        s_params = urllib.parse.urlencode({'q': f"{clean_title(track)} {artist}"})
        s_url = f"https://lrclib.net/api/search?{s_params}"
        with urllib.request.urlopen(urllib.request.Request(s_url, headers=hdrs), timeout=5) as r2:
            results = json.loads(r2.read().decode('utf-8', errors='replace'))
        if isinstance(results, list):
            search_items = results
    except Exception:
        pass

    all_items = ([exact_item] if exact_item else []) + search_items
    best_enhanced = None
    best_enh_q = -1
    best_line = None
    best_line_q = -1
    best_plain = None

    for cand in all_items[:15]:
        if not cand:
            continue
        t_name = cand.get('trackName') or cand.get('name') or track
        a_name = cand.get('artistName') or artist
        t_sim = max(sim_score(track, t_name), sim_score(clean_title(track), clean_title(t_name)))
        a_sim = sim_score(artist, a_name)
        if t_sim < 0.42 or a_sim < 0.32:
            continue
        c_dur = cand.get('duration') or 0
        dur_diff = abs(c_dur - duration_s) if (duration_s and c_dur) else 0
        if duration_s and c_dur and dur_diff > 28:
            continue
        dur_score = max(0.0, 1.0 - dur_diff / 28.0)
        mq = round((t_sim * 0.45 + a_sim * 0.35 + dur_score * 0.20) * 100, 1)

        synced_lrc = cand.get('syncedLyrics')
        if synced_lrc:
            if re.search(r'<\d+:\d+\.\d+>', synced_lrc):
                if mq > best_enh_q:
                    best_enh_q = mq
                    best_enhanced = (mq, synced_lrc)
            else:
                if mq > best_line_q:
                    best_line_q = mq
                    best_line = (mq, synced_lrc)
        elif cand.get('plainLyrics') and not best_plain:
            best_plain = (mq, cand.get('plainLyrics'))

    if best_enhanced:
        mq, lrc_text = best_enhanced
        total_q = round(mq * 0.65 + 95 * 0.35, 1)
        out.append({
            'provider': 'LRCLib Word',
            'syncLevel': 'word_level',
            'topPriority': True,
            'quality': {'total': total_q, 'match': mq, 'content': 94, 'sync': 95, 'source': 92},
            'lyrics': {'format': 'lrc', 'content': lrc_text}
        })

    if best_line:
        mq, lrc_text = best_line
        total_q = round(mq * 0.65 + 78 * 0.35, 1)
        out.append({
            'provider': 'LRCLib',
            'syncLevel': 'line_level',
            'topPriority': False,
            'quality': {'total': total_q, 'match': mq, 'content': 90, 'sync': 78, 'source': 88},
            'lyrics': {'format': 'lrc', 'content': lrc_text}
        })
    elif best_plain and not out:
        mq, plain_text = best_plain
        total_q = round(mq * 0.65 + 40 * 0.35, 1)
        out.append({
            'provider': 'LRCLib',
            'syncLevel': 'plain',
            'topPriority': False,
            'quality': {'total': total_q, 'match': mq, 'content': 75, 'sync': 40, 'source': 80},
            'lyrics': {'format': 'plain', 'content': plain_text}
        })

    return out


def aggregate_liner_lyrics(track, artist, album='', duration_s=0):
    candidates = []
    with ThreadPoolExecutor(max_workers=7) as executor:
        futures = [
            executor.submit(fetch_boidu_ttml_provider, track, artist, album, duration_s),
            executor.submit(fetch_binimum_provider, track, artist, album, duration_s),
            executor.submit(fetch_kugou_provider, track, artist, album, duration_s),
            executor.submit(fetch_netease_provider, track, artist, album, duration_s),
            executor.submit(fetch_qq_provider, track, artist, album, duration_s),
            executor.submit(fetch_lrclib_provider, track, artist, album, duration_s),
            executor.submit(fetch_boidu_extra_providers, track, artist, album, duration_s),
        ]
        for fut in futures:
            try:
                res = fut.result(timeout=8)
                if res:
                    candidates.extend(res)
            except Exception:
                pass

    # Deduplicate by provider name and sort using Liner's compareLyricsCandidates priority
    by_provider = {}
    for c in candidates:
        key = c['provider'].lower().strip()
        if key not in by_provider or compare_candidates_key(c) > compare_candidates_key(by_provider[key]):
            by_provider[key] = c

    sorted_candidates = sorted(by_provider.values(), key=compare_candidates_key, reverse=True)
    return {
        'bestCandidate': sorted_candidates[0] if sorted_candidates else None,
        'candidates': sorted_candidates,
    }


class SpotiPlusServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class SpotiPlusHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass

    def do_GET(self):
        parsed_url = urllib.parse.urlparse(self.path)
        if parsed_url.path == '/api/lyrics':
            qs = urllib.parse.parse_qs(parsed_url.query)
            track = (qs.get('track') or qs.get('track_name') or [''])[0].strip()
            artist = (qs.get('artist') or qs.get('artist_name') or [''])[0].strip()
            album = (qs.get('album') or qs.get('album_name') or [''])[0].strip()
            try:
                duration_s = float((qs.get('duration') or ['0'])[0])
            except ValueError:
                duration_s = 0.0

            if not track:
                payload = json.dumps({'error': 'Missing track parameter', 'candidates': []}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return

            result = aggregate_liner_lyrics(track, artist, album, duration_s)
            payload = json.dumps(result, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if parsed_url.path == '/api/pair/session/check':
            qs = urllib.parse.parse_qs(parsed_url.query)
            session_id = (qs.get('id') or [''])[0].strip().upper()
            clean_expired_pairing_codes()
            with PAIRING_LOCK:
                item = PAIRING_SESSIONS.get(session_id) or PAIRING_SESSIONS.get((qs.get('id') or [''])[0].strip())
                if item and item.get('status') == 'authorized':
                    payload = item.get('payload')
                    PAIRING_SESSIONS.pop(session_id, None)
                    resp = json.dumps({'ok': True, 'authorized': True, 'payload': payload}).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
                    return
                # Also check if a 5-letter pairing code with the same key was created
                code_item = PAIRING_CODES.get(session_id)
                if code_item and code_item.get('payload'):
                    payload = code_item.get('payload')
                    PAIRING_CODES.pop(session_id, None)
                    resp = json.dumps({'ok': True, 'authorized': True, 'payload': payload}).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
                    return
            resp = json.dumps({'ok': True, 'authorized': False}).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)
            return

        # DEBUG: Proxy /me/playlists to see raw Spotify response
        if parsed_url.path == '/api/debug/playlists':
            auth_header = self.headers.get('Authorization', '')
            if not auth_header:
                payload = json.dumps({'error': 'No Authorization header'}).encode('utf-8')
                self.send_response(401)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return

            # Forward to Spotify
            req = urllib.request.Request('https://api.spotify.com/v1/me/playlists?limit=50&fields=items(id,name,description,images,owner,uri,public,collaborative,followers,tracks.total),total,next')
            req.add_header('Authorization', auth_header)
            try:
                with urllib.request.urlopen(req) as resp:
                    data = resp.read()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
            except Exception as e:
                payload = json.dumps({'error': str(e)}).encode('utf-8')
                self.send_response(500)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            return

        super().do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        parsed_url = urllib.parse.urlparse(self.path)
        if parsed_url.path == '/api/pair/session/create':
            try:
                length = int(self.headers.get('Content-Length', 0))
                body = self.rfile.read(length) if length > 0 else b'{}'
                data = json.loads(body.decode('utf-8'))
                session_id = str(data.get('sessionId', '')).strip().upper()
                ttl = float(data.get('ttl', 180.0))
                if session_id:
                    clean_expired_pairing_codes()
                    with PAIRING_LOCK:
                        PAIRING_SESSIONS[session_id] = {
                            'status': 'pending',
                            'expires_at': time.time() + ttl,
                            'payload': None,
                        }
                    resp = json.dumps({'ok': True, 'sessionId': session_id, 'expires_in': ttl}).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
                    return
                else:
                    raise ValueError('Missing sessionId')
            except Exception as e:
                resp = json.dumps({'ok': False, 'error': str(e)}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return

        if parsed_url.path == '/api/pair/session/authorize':
            try:
                length = int(self.headers.get('Content-Length', 0))
                body = self.rfile.read(length) if length > 0 else b'{}'
                data = json.loads(body.decode('utf-8'))
                session_id = str(data.get('sessionId', '')).strip().upper()
                payload = data.get('payload', {})
                clean_expired_pairing_codes()
                if session_id and payload:
                    with PAIRING_LOCK:
                        PAIRING_SESSIONS[session_id] = {
                            'status': 'authorized',
                            'payload': payload,
                            'expires_at': time.time() + 180.0,
                        }
                    resp = json.dumps({'ok': True}).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
                    return
                resp = json.dumps({'ok': False, 'error': 'Missing sessionId or payload'}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            except Exception as e:
                resp = json.dumps({'ok': False, 'error': str(e)}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
        parsed_url = urllib.parse.urlparse(self.path)
        if parsed_url.path == '/api/pair/create':
            try:
                length = int(self.headers.get('Content-Length', 0))
                body = self.rfile.read(length) if length > 0 else b'{}'
                data = json.loads(body.decode('utf-8'))
                code = str(data.get('code', '')).strip().upper()
                payload = data.get('payload', {})
                ttl = float(data.get('ttl', 10.0))
                if len(code) == 5 and payload:
                    clean_expired_pairing_codes()
                    with PAIRING_LOCK:
                        PAIRING_CODES[code] = {
                            'payload': payload,
                            'expires_at': time.time() + ttl,
                        }
                    resp = json.dumps({'ok': True, 'code': code, 'expires_in': ttl}).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Length', str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
                    return
                else:
                    raise ValueError('Invalid pairing code or payload')
            except Exception as e:
                resp = json.dumps({'ok': False, 'error': str(e)}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return

        if parsed_url.path == '/api/pair/claim':
            try:
                length = int(self.headers.get('Content-Length', 0))
                body = self.rfile.read(length) if length > 0 else b'{}'
                data = json.loads(body.decode('utf-8'))
                code = str(data.get('code', '')).strip().upper()
                clean_expired_pairing_codes()
                with PAIRING_LOCK:
                    item = PAIRING_CODES.get(code)
                    if item and item.get('expires_at', 0) > time.time():
                        payload = item['payload']
                        del PAIRING_CODES[code]
                        resp = json.dumps({'ok': True, 'payload': payload}).encode('utf-8')
                        self.send_response(200)
                        self.send_header('Content-Type', 'application/json; charset=utf-8')
                        self.send_header('Content-Length', str(len(resp)))
                        self.end_headers()
                        self.wfile.write(resp)
                        return
                resp = json.dumps({'ok': False, 'error': 'Pairing code expired or not found'}).encode('utf-8')
                self.send_response(404)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            except Exception as e:
                resp = json.dumps({'ok': False, 'error': str(e)}).encode('utf-8')
                self.send_response(400)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return

        self.send_response(404)
        self.end_headers()

    def end_headers(self):
        # Allow cross-origin requests & embeds
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range')
        self.send_header('Cache-Control', 'no-cache, must-revalidate')
        super().end_headers()

    def translate_path(self, path):
        # Strip query string and fragment for route matching
        clean_path = path.split('?', 1)[0].split('#', 1)[0]
        if clean_path in ('/login', '/login/'):
            return os.path.join(DIRECTORY, 'index.html')
        return super().translate_path(path)

    def guess_type(self, path):
        # Ensure audio and web types are properly mapped
        if path.endswith('.mp3'):
            return 'audio/mpeg'
        if path.endswith('.ogg'):
            return 'audio/ogg'
        if path.endswith('.svg'):
            return 'image/svg+xml'
        if path.endswith('.bmp'):
            return 'image/bmp'
        if path.endswith('.png'):
            return 'image/png'
        if path.endswith('.js'):
            return 'application/javascript'
        if path.endswith('.css'):
            return 'text/css'
        if path.endswith('.json'):
            return 'application/json'
        if path.endswith('.wasm'):
            return 'application/wasm'
        return super().guess_type(path)


SpotiplusServer = SpotiPlusServer
SpotiplusHandler = SpotiPlusHandler


def find_available_port(start_port=8989, max_attempts=10):
    for port in range(start_port, start_port + max_attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(('127.0.0.1', port)) != 0:
                return port
    return start_port


def get_local_lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('8.8.8.8', 80))
            return s.getsockname()[0]
    except Exception:
        return None


def main():
    os.chdir(DIRECTORY)
    port = find_available_port(PORT)
    url = f"http://127.0.0.1:{port}/"
    lan_ip = get_local_lan_ip()
    lan_url = f"http://{lan_ip}:{port}/" if lan_ip else None

    print("=" * 60)
    print(" [SpotiPlus Web] Spotify, native and fast.")
    print("=" * 60)
    print(f" Local PC:   {url}")
    if lan_url:
        print(f" Phone WiFi: {lan_url}")
        print(" Note: Spotify OAuth requires 127.0.0.1 or HTTPS (Netlify)")
        print("       for login, so use QR/Code pairing on Phone WiFi.")
    print(" Press Ctrl+C to stop.")
    print("=" * 60)

    server = SpotiPlusServer(('0.0.0.0', port), SpotiPlusHandler)

    if '--no-browser' not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSpotiPlus Web stopped.")
        server.server_close()


if __name__ == '__main__':
    main()
