#!/usr/bin/env node
// ============================================================================
// SpotiPlus Web - Lyrics++ Userscript Builder
//
// Bundles the userscript sources with the real SpotiPlus Web engines
// (js/lyrics-engine.js and js/verci.js) and css/verci.css into a single
// self-contained Tampermonkey userscript:
//
//   tampermonkey/SpotiPlus-LyricsPlus.user.js
//
// Usage:  node tampermonkey/build.mjs
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(__dirname, 'src');
const OUT_FILE = path.join(__dirname, 'SpotiPlus-LyricsPlus.user.js');

const VERSION = '1.0.0';

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function fail(message) {
  console.error(`\n[build] FAILED: ${message}\n`);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function replaceOnce(source, search, replacement, label) {
  const idx = source.indexOf(search);
  if (idx < 0) fail(`build transform: could not find ${label}`);
  if (source.indexOf(search, idx + search.length) >= 0) {
    fail(`build transform: ${label} is not unique`);
  }
  return source.slice(0, idx) + replacement + source.slice(idx + search.length);
}

// ---------------------------------------------------------------------------
// Metadata block
// ---------------------------------------------------------------------------

const METADATA = `// ==UserScript==
// @name         SpotiPlus Web - Lyrics++
// @namespace    https://spotiplus.local/lyrics-plus
// @version      ${VERSION}
// @description  Lyrics++ for the official Spotify Web Player: 14 visual styles, auto album palette, word/syllable-synced lyrics from multiple providers, per-track offset & timing, Picture-in-Picture, full-screen lock screen and Zen mode.
// @author       SpotiPlus Web
// @match        https://open.spotify.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        unsafeWindow
// @connect      lyrics-api.boidu.dev
// @connect      lyrics-api.binimum.org
// @connect      unison.boidu.dev
// @connect      lrc.red
// @connect      lyrics.kugou.com
// @connect      music.163.com
// @connect      c.y.qq.com
// @connect      lrclib.net
// @connect      i.scdn.co
// @connect      fonts.googleapis.com
// @connect      fonts.gstatic.com
// ==/UserScript==
`;

// ---------------------------------------------------------------------------
// Shared ES-module -> IIFE transforms
// ---------------------------------------------------------------------------

function stripModuleSyntax(code, label) {
  let out = code;

  // Remove single-line and multi-line `import ... from '...';` statements.
  out = out.replace(/^[ \t]*import\s+(?:[\s\S]*?)\s+from\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '');
  // Remove side-effect imports (`import './x.css';`).
  out = out.replace(/^[ \t]*import\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '');
  // Remove the `export` keyword in front of declarations.
  out = out.replace(/^([ \t]*)export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, '$1');

  if (/^[ \t]*import\s/m.test(out)) fail(`${label}: residual import statement after transform`);
  if (/^[ \t]*export\s/m.test(out)) fail(`${label}: residual export statement after transform`);
  if (/\bexport\s+default\b/.test(out)) fail(`${label}: unsupported export default`);

  return out;
}

// ---------------------------------------------------------------------------
// js/lyrics-engine.js transform
// ---------------------------------------------------------------------------

function transformLyricsEngine(src) {
  let out = stripModuleSyntax(src, 'js/lyrics-engine.js');
  const before = out;

  // 1. Replace the dead `params` block (was only used by the /api/lyrics URL).
  const paramsBlock = `  const params = new URLSearchParams({
    track: track.name,
    artist: artistName,
    album: albumName,
    duration: String(durationSec),
  });

  let candidates = [];`;
  out = replaceOnce(out, paramsBlock, '  let candidates = [];', 'lyrics-engine params block');

  // 2. Replace the web-app `/api/lyrics` request with the built-in aggregator.
  const apiStartMarker = "  // 1. Query SpotiPlus's multi-provider Liner aggregator endpoint (/api/lyrics)";
  const apiEndMarker = '  // 2. Direct browser parallel word-sync fallback if /api/lyrics returned nothing';
  const apiStart = out.indexOf(apiStartMarker);
  assert(apiStart >= 0, 'lyrics-engine: /api/lyrics block start not found');
  const apiEnd = out.indexOf(apiEndMarker, apiStart);
  assert(apiEnd >= 0, 'lyrics-engine: /api/lyrics block end not found');
  const removedBlock = out.slice(apiStart, apiEnd);
  assert(
    removedBlock.includes('const res = await fetch(`/api/lyrics?${params}`);'),
    'lyrics-engine: /api/lyrics block has an unexpected shape'
  );

  const replacementBlock = `  // 1. Query the built-in multi-provider Liner aggregator (userscript port of server.py)
  try {
    const data = await aggregateLinerLyrics(track.name, artistName, albumName, durationSec);
    if (Array.isArray(data?.candidates) && data.candidates.length > 0) {
      candidates = data.candidates.filter(shouldCacheLyricsCandidate);
    }
  } catch (err) {
    console.warn('[Lyrics++] Multi-provider aggregator failed, falling back to direct providers:', err);
  }

  // 2. Direct browser parallel word-sync fallback if the aggregator returned nothing
`;
  out = out.slice(0, apiStart) + replacementBlock + out.slice(apiEnd + apiEndMarker.length);

  assert(!out.includes('/api/lyrics'), 'lyrics-engine: residual /api/lyrics reference');

  // 3. Route the remaining direct-provider fallback fetches through GM_xmlhttpRequest.
  let fetchRewrites = 0;
  out = out.replace(/await fetch\(/g, () => {
    fetchRewrites += 1;
    return 'await gmFetchCompat(';
  });
  assert(fetchRewrites === 4, `lyrics-engine: expected 4 fallback fetch() calls, rewrote ${fetchRewrites}`);
  assert(!/(?<![A-Za-z0-9_$])fetch\s*\(/.test(out), 'lyrics-engine: residual raw fetch() call');

  assert(out !== before, 'lyrics-engine: transform made no changes');
  return out;
}

// ---------------------------------------------------------------------------
// js/verci.js transform
// ---------------------------------------------------------------------------

function transformVerci(src) {
  let out = stripModuleSyntax(src, 'js/verci.js');
  const before = out;

  // 0. Refresh the stale style list in the section comment.
  const staleStyleLine =
    '// - 8 display styles (Fisheye V2, Apple Glow, Kinetic Bounce, Neon Capsule, Hologram 3D, Spotlight Stage, Brat, Visual)';
  if (out.includes(staleStyleLine)) {
    out = replaceOnce(
      out,
      staleStyleLine,
      '// - 14 display styles (Fisheye V2, Apple Glow, Kinetic Bounce, Neon Capsule, Hologram 3D, Spotlight Stage, Brat, Vinyl Spin, Typewriter, Karaoke Bar, Aurora Wave, Editorial, Pulse Prism, Visual)',
      'verci stale style comment'
    );
  }

  // 0b. The bundled "eye" icon path has a trailing 2-number segment, which makes
  //     Chromium reject the <path> (and log a console error on every render).
  //     Swap it for a well-formed 24x24 eye path (Lucide) in the bundled copy only.
  const badEyePath = 'd="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"';
  const goodEyePath = 'd="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"';
  let eyePathFixes = 0;
  out = out.replace(new RegExp(badEyePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), () => {
    eyePathFixes += 1;
    return goodEyePath;
  });
  assert(eyePathFixes === 3, `verci: expected 3 malformed eye-icon paths, fixed ${eyePathFixes}`);
  assert(!out.includes('8-4 8-11 8-11-8z'), 'verci: residual malformed eye-icon path');

  // 1. PiP head: drop the relative css/verci.css URL (it would 404 on open.spotify.com).
  const cssUrlLine = "        const verciCssUrl = new URL('css/verci.css', window.location.href).href;\n";
  out = replaceOnce(out, cssUrlLine, '', 'verci verciCssUrl line');

  const cssLinkTag = '<link rel="stylesheet" href="${verciCssUrl}" />';
  out = replaceOnce(
    out,
    cssLinkTag,
    [
      '<link rel="preconnect" href="https://fonts.googleapis.com" />',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" />',
    ].join('\n          '),
    'verci PiP stylesheet link'
  );
  assert(!out.includes('verciCssUrl'), 'verci: residual verciCssUrl reference');

  // 2. PiP head: embed the bundled VERCI_CSS right after head.innerHTML is assigned.
  const headAssign = 'pipWin.document.head.innerHTML = `';
  const headStart = out.indexOf(headAssign);
  assert(headStart >= 0, 'verci: PiP head.innerHTML assignment not found');
  const headEnd = out.indexOf('`;', headStart + headAssign.length);
  assert(headEnd >= 0, 'verci: PiP head.innerHTML template end not found');
  const headTemplate = out.slice(headStart + headAssign.length, headEnd);
  assert(!headTemplate.includes('`'), 'verci: unexpected nested backtick in PiP head template');
  assert(headTemplate.includes('<title>Lyrics++ PiP</title>'), 'verci: PiP head template unexpected');
  const styleInject = `

        const pipStyle = pipWin.document.createElement('style');
        pipStyle.textContent = VERCI_CSS;
        pipWin.document.head.appendChild(pipStyle);`;
  out = out.slice(0, headEnd + 2) + styleInject + out.slice(headEnd + 2);
  assert(out.includes('pipWin.document.head.appendChild(pipStyle);'), 'verci: PiP style injection missing');

  // 3. Drop verci's own extractColorsFromImage; 01-core.js provides a CORS + GM blob fallback version.
  const fnMarker = '\nfunction extractColorsFromImage(imgUrl) {';
  const fnStart = out.indexOf(fnMarker);
  assert(fnStart >= 0, 'verci: extractColorsFromImage definition not found');
  const endAnchor = '\nconst verci = new VerciLyricsPlayer();';
  const fnEnd = out.indexOf(endAnchor, fnStart);
  assert(fnEnd >= 0, 'verci: bundled verci instance not found after extractColorsFromImage');
  const removedFn = out.slice(fnStart, fnEnd);
  assert(
    removedFn.includes("img.crossOrigin = 'anonymous'") && removedFn.trimEnd().endsWith('}'),
    'verci: extractColorsFromImage block has an unexpected shape'
  );
  out = out.slice(0, fnStart) + out.slice(fnEnd);
  assert(!out.includes('function extractColorsFromImage('), 'verci: residual extractColorsFromImage definition');
  assert(out.includes('await extractColorsFromImage(imgUrl)'), 'verci: extractColorsFromImage call site missing');
  assert(out.includes('const verci = new VerciLyricsPlayer();'), 'verci: verci instance missing');

  assert(out !== before, 'verci: transform made no changes');
  return out;
}

// ---------------------------------------------------------------------------
// css/verci.css scoping for the main document
// ---------------------------------------------------------------------------
// On open.spotify.com the bundled stylesheet shares the page with Spotify's own
// CSS. Prefixing every verci.css selector with `#verci-container` (and turning
// `:root` into `#verci-container`) raises its specificity to (1, x, 0), so the
// host page's class/element rules can no longer override Lyrics++ styling. The
// unscoped stylesheet is still embedded separately for the PiP window, whose
// root element is `#verci-pip-card` and whose own <style> relies on the
// original specificity.

function scopeVerciCss(css, label) {
  function splitTopLevel(sel) {
    const parts = [];
    let depth = 0;
    let quote = null;
    let cur = '';
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        cur += ch;
        if (ch === '\\') {
          cur += sel[++i] ?? '';
        } else if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    parts.push(cur);
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  function prefixSelector(sel) {
    if (sel === ':root') return '#verci-container';
    if (sel.startsWith('#verci-container')) return sel;
    return '#verci-container ' + sel;
  }

  function processRange(text) {
    let i = 0;
    let out = '';
    const n = text.length;
    while (i < n) {
      const brace = text.indexOf('{', i);
      if (brace < 0) {
        out += text.slice(i);
        break;
      }
      const preludeRaw = text.slice(i, brace);
      // Find the matching closing brace (ignoring braces inside quoted strings).
      let depth = 1;
      let j = brace + 1;
      let quote = null;
      while (j < n && depth > 0) {
        const ch = text[j];
        if (quote) {
          if (ch === '\\') j++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
        }
        j++;
      }
      assert(depth === 0, `${label}: unbalanced braces while scoping CSS`);
      const inner = text.slice(brace + 1, j - 1);
      const preludeTrim = preludeRaw.replace(/\/\*[\s\S]*?\*\//g, '').trim();

      if (preludeTrim.startsWith('@')) {
        if (/^@(?:-webkit-)?keyframes\b/.test(preludeTrim) || /^@(?:font-face|property)\b/.test(preludeTrim)) {
          out += preludeRaw + '{' + inner + '}';
        } else if (/^@(?:media|supports|container|layer)\b/.test(preludeTrim)) {
          out += preludeRaw + '{' + processRange(inner) + '}';
        } else {
          fail(`${label}: unsupported at-rule while scoping CSS: ${preludeTrim.slice(0, 60)}`);
        }
      } else {
        const leadMatch = preludeRaw.match(/^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)/);
        const lead = leadMatch ? leadMatch[1] : '';
        const selectorText = preludeRaw.slice(lead.length);
        const selectors = splitTopLevel(selectorText);
        assert(selectors.length > 0, `${label}: empty selector before '{'`);
        assert(
          !selectors.some((s) => /^(?:html|body|:root\b|\*)/.test(s) && s !== ':root'),
          `${label}: selector cannot be scoped safely: ${selectors.find((s) => /^(?:html|body|\*)/.test(s))}`
        );
        out += lead + selectors.map(prefixSelector).join(',\n') + ' {' + inner + '}';
      }
      i = j;
    }
    return out;
  }

  return processRange(css);
}

function verifyScopedCss(scoped, raw, label) {
  assert(scoped.length > raw.length, `${label}: scoped CSS did not grow`);
  assert(!/(^|\})\s*:root\b/.test(scoped), `${label}: residual :root selector after scoping`);
  const count = (s, re) => (s.match(re) || []).length;
  assert(count(scoped, /@keyframes\b/g) === count(raw, /@keyframes\b/g), `${label}: @keyframes count changed`);
  assert(count(scoped, /@media\b/g) === count(raw, /@media\b/g), `${label}: @media count changed`);
  for (const needle of [
    '#verci-container .verci-line',
    '#verci-container .verci-lyrics-stack.style-fisheye-v2',
    '#verci-container .verci-word',
    '#verci-container .verci-customizer-popover',
    '#verci-container.verci-lockscreen',
    '#verci-container.hide-island .verci-provider-island',
  ]) {
    assert(scoped.includes(needle), `${label}: scoped CSS missing expected selector: ${needle}`);
  }
  // Every rule selector (outside keyframes) must be anchored to #verci-container.
  const flat = scoped
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    .replace(/@media[^{]*\{/g, '');
  let re = /(?:^|\}|;)\s*([^{}@]+)\{/g;
  let m;
  let checked = 0;
  while ((m = re.exec(flat))) {
    const sel = m[1].trim();
    if (!sel) continue;
    checked++;
    for (const part of sel.split(',')) {
      assert(part.trim().startsWith('#verci-container'), `${label}: unscoped selector survived: ${part.trim().slice(0, 80)}`);
    }
  }
  assert(checked > 100, `${label}: unexpectedly few rules verified (${checked})`);
  return { verifiedRules: checked };
}

// ---------------------------------------------------------------------------
// Top-level declaration collision check
// ---------------------------------------------------------------------------

function topLevelNames(code) {
  const names = [];
  const re = /^(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(code))) names.push(m[1]);
  // `const a = 1, b = 2;` style declarations are rare here; only the first name is listed.
  return names;
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const coreSrc = read(path.join(SRC_DIR, '01-core.js'));
const providersSrc = read(path.join(SRC_DIR, '02-providers.js'));
const bridgeSrc = read(path.join(SRC_DIR, '03-bridge.js'));
const bootstrapSrc = read(path.join(SRC_DIR, '04-bootstrap.js'));

const lyricsRaw = read(path.join(ROOT, 'js', 'lyrics-engine.js'));
const verciRaw = read(path.join(ROOT, 'js', 'verci.js'));
const verciCssRaw = read(path.join(ROOT, 'css', 'verci.css'));

const lyricsSrc = transformLyricsEngine(lyricsRaw);
const verciSrc = transformVerci(verciRaw);

const verciCss = verciCssRaw.trim();
assert(verciCss.length > 10000, 'css/verci.css looks unexpectedly small');
assert(!verciCss.includes('</style'), 'css/verci.css contains a closing style tag');
const verciCssScoped = scopeVerciCss(verciCss, 'css/verci.css');
const scopedStats = verifyScopedCss(verciCssScoped, verciCss, 'css/verci.css');
assert(scopedStats.verifiedRules > 0, 'css/verci.css: no rules verified');

// Collision check across the concatenated parts (scripts run in one IIFE scope).
const sections = [
  ['01-core.js', coreSrc],
  ['02-providers.js', providersSrc],
  ['js/lyrics-engine.js', lyricsSrc],
  ['js/verci.js', verciSrc],
  ['03-bridge.js', bridgeSrc],
  ['04-bootstrap.js', bootstrapSrc],
];
const seen = new Map();
const collisions = [];
for (const [label, code] of sections) {
  for (const name of topLevelNames(code)) {
    if (seen.has(name) && seen.get(name) !== label) {
      collisions.push(`${name} (${seen.get(name)} <-> ${label})`);
    } else if (!seen.has(name)) {
      seen.set(name, label);
    }
  }
}
if (collisions.length) fail(`Top-level name collisions between bundled sections:\n  ${collisions.join('\n  ')}`);

const banner = `// ============================================================================
// SpotiPlus Web - Lyrics++ for the official Spotify Web Player
// Generated by tampermonkey/build.mjs - DO NOT EDIT THIS FILE DIRECTLY.
//
// Source layout:
//   tampermonkey/src/01-core.js       GM-backed storage, state, helpers
//   tampermonkey/src/02-providers.js  GM network + multi-provider aggregator (port of server.py)
//   js/lyrics-engine.js               parsers, scoring, cache, clock, provider switcher
//   js/verci.js                       Lyrics++ player (14 styles, palettes, PiP, lockscreen, Zen)
//   tampermonkey/src/03-bridge.js     Spotify Web Player DOM / MediaSession / media bridge
//   tampermonkey/src/04-bootstrap.js  styles, launcher, toasts, keyboard shortcuts
//   css/verci.css                     embedded as VERCI_CSS (PiP) + VERCI_CSS_SCOPED (page)
// ============================================================================
`;

const bundle = [
  METADATA,
  banner,
  '(function () {',
  "  'use strict';",
  '',
  '  // ===== [tampermonkey/src/01-core.js] =====================================',
  coreSrc.trimEnd(),
  '',
  '  // ===== [tampermonkey/src/02-providers.js] ================================',
  providersSrc.trimEnd(),
  '',
  '  // ===== [js/lyrics-engine.js] =============================================',
  lyricsSrc.trimEnd(),
  '',
  '  // ===== [css/verci.css] ====================================================',
  '  // VERCI_CSS: verbatim stylesheet, injected into the Document PiP window.',
  '  // VERCI_CSS_SCOPED: every selector anchored to #verci-container, injected into',
  '  // the host page so Spotify\'s own CSS cannot out-rank Lyrics++ rules.',
  `  const VERCI_CSS = ${JSON.stringify(verciCss)};`,
  `  const VERCI_CSS_SCOPED = ${JSON.stringify(verciCssScoped)};`,
  '',
  '  // ===== [js/verci.js] ======================================================',
  verciSrc.trimEnd(),
  '',
  '  // ===== [tampermonkey/src/03-bridge.js] ===================================',
  bridgeSrc.trimEnd(),
  '',
  '  // ===== [tampermonkey/src/04-bootstrap.js] ================================',
  bootstrapSrc.trimEnd(),
  '',
  '})();',
  '',
].join('\n');

fs.writeFileSync(OUT_FILE, bundle, 'utf8');

const sizeKb = (Buffer.byteLength(bundle, 'utf8') / 1024).toFixed(1);
console.log(`[build] Wrote ${path.relative(ROOT, OUT_FILE)} (${sizeKb} KB, ${bundle.split('\n').length} lines)`);
console.log(`[build] Transforms OK: lyrics-engine fallback fetches=${4}, verci PiP CSS embedded, extractColorsFromImage from core`);
console.log(`[build] Scoped CSS OK: ${scopedStats.verifiedRules} rules anchored to #verci-container (${verciCss.length} -> ${verciCssScoped.length} chars)`);
