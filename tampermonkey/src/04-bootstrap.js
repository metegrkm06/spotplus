// ============================================================================
// SpotiPlus Web - Lyrics++ Userscript Bootstrap
// Injects styles (reset + embedded verci.css + overrides), the floating
// launcher button, toast host, keyboard shortcuts and starts the Spotify bridge.
// ============================================================================

const SPUS_STYLE_ID = 'verci-userscript-styles';
const SPUS_FONT_LINK_ID = 'verci-userscript-font';
const SPUS_BOOT_FLAG = '__spusLyricsPlusBooted';

// App-equivalent global reset (`* { box-sizing: border-box; margin: 0; padding: 0; }`),
// scoped to our own roots. ID specificity (1,0,0) beats host element/class rules;
// the scoped verci.css rules that follow are (1,1,0)+ so they still override this.
const SPUS_RESET_CSS = `
#verci-container,
#verci-container *,
#verci-container *::before,
#verci-container *::after,
#verci-launcher,
#verci-launcher *,
#verci-launcher *::before,
#verci-launcher *::after,
#verci-toasts,
#verci-toasts *,
#verci-toasts *::before,
#verci-toasts *::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  -webkit-font-smoothing: antialiased;
}
`;

// Ported verbatim (scoped to the Lyrics++ window) from css/style.css: the web app
// keeps the provider dropdown styles in style.css rather than css/verci.css, so
// they must travel with the userscript too.
const SPUS_PORTED_CSS = `
#verci-container {
  --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
#verci-container .verci-provider-island {
  position: relative;
}
/* verci.css collapses the island with overflow:hidden; let the absolute dropdown escape it */
#verci-container .verci-provider-island:hover,
#verci-container .verci-provider-island:focus-within {
  overflow: visible;
}
#verci-container .verci-prov-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 225px;
  max-height: 290px;
  overflow-y: auto;
  background: rgba(12, 14, 18, 0.94);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  padding: 5px;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
}
#verci-container .verci-prov-dropdown.hidden {
  display: none !important;
}
#verci-container .verci-prov-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: rgba(255, 255, 255, 0.78);
  font-size: 12px;
  font-family: var(--font-sans);
  cursor: pointer;
  text-align: left;
  transition: background 0.14s ease, color 0.14s ease;
}
#verci-container .verci-prov-menu-item:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
#verci-container .verci-prov-menu-item.active {
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-weight: 600;
}
#verci-container .verci-prov-menu-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#verci-container .verci-prov-menu-idx {
  font-family: var(--font-mono);
  font-size: 10px;
  color: rgba(255, 255, 255, 0.55);
  min-width: 14px;
  text-align: right;
}
`;

// Layer above Spotify's own chrome (modals, context menus, now-playing bar).
const SPUS_OVERRIDE_CSS = `
#verci-container {
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #f2f4f6;
  color-scheme: dark;
  outline: none;
  z-index: 2147482000 !important;
}
#verci-container.verci-lockscreen {
  z-index: 2147483000 !important;
}

#verci-launcher {
  position: fixed;
  right: 20px;
  bottom: 100px;
  z-index: 2147481000;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 15px 0 11px;
  margin: 0;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(18, 18, 24, 0.88);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);
  color: #f2f4f6;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.01em;
  text-transform: none;
  cursor: pointer;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  transition: transform 0.18s ease, background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease, color 0.18s ease;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  appearance: none;
  -webkit-appearance: none;
}
#verci-launcher:hover {
  transform: translateY(-1px);
  background: rgba(30, 30, 38, 0.94);
  border-color: rgba(251, 110, 144, 0.55);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5), 0 0 0 3px rgba(251, 110, 144, 0.12);
}
#verci-launcher:active {
  transform: translateY(0) scale(0.97);
}
#verci-launcher:focus-visible {
  outline: 2px solid #fb6e90;
  outline-offset: 2px;
}
#verci-launcher.active {
  background: linear-gradient(135deg, rgba(251, 110, 144, 0.26), rgba(179, 62, 96, 0.26)), rgba(18, 18, 24, 0.92);
  border-color: rgba(251, 110, 144, 0.7);
  color: #ffffff;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45), 0 0 22px rgba(251, 110, 144, 0.28);
}
#verci-launcher svg {
  width: 20px;
  height: 20px;
  display: block;
  flex: 0 0 auto;
  pointer-events: none;
}
#verci-launcher .verci-launcher-label {
  pointer-events: none;
  white-space: nowrap;
}

#verci-toasts {
  position: fixed;
  left: 50%;
  bottom: 112px;
  transform: translateX(-50%);
  z-index: 2147483500;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: min(92vw, 520px);
  margin: 0;
  padding: 0;
  pointer-events: none;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
.verci-toast {
  pointer-events: auto;
  max-width: 100%;
  padding: 10px 16px;
  margin: 0;
  border-radius: 10px;
  background: #2f353f;
  border: 1px solid #2a3038;
  color: #f2f4f6;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  text-align: center;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  cursor: pointer;
  user-select: none;
  animation: verci-us-toast-in 0.22s cubic-bezier(0.16, 1, 0.3, 1) both;
}
.verci-toast.verci-toast-error {
  border-color: rgba(245, 113, 127, 0.6);
  color: #f5717f;
  background: #2c2a31;
}
.verci-toast.verci-toast-success {
  border-color: rgba(30, 215, 96, 0.5);
  color: #7ef0a6;
}
.verci-toast.verci-toast-warning {
  border-color: rgba(242, 184, 92, 0.55);
  color: #f2b85c;
}
.verci-toast.verci-toast-leaving {
  animation: verci-us-toast-out 0.18s ease both;
}
@keyframes verci-us-toast-in {
  from { opacity: 0; transform: translateY(8px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes verci-us-toast-out {
  from { opacity: 1; transform: translateY(0) scale(1); }
  to { opacity: 0; transform: translateY(6px) scale(0.97); }
}
@media (max-width: 720px) {
  #verci-launcher {
    right: 12px;
    bottom: 86px;
    height: 36px;
    padding: 0 12px 0 9px;
    font-size: 12px;
  }
  #verci-launcher svg {
    width: 18px;
    height: 18px;
  }
  #verci-toasts {
    bottom: 96px;
  }
}

/* Userscript layout fix (desktop widths only; the app's own <=768px rules stay intact):
   In the 500px-wide window the single-row titlebar only has room for the brand,
   the action buttons and roughly one dropdown, so the palette / background /
   offset controls end up clipped by .verci-titlebar-left's overflow:hidden.
   Let the titlebar wrap into two rows (brand + actions, then all header controls
   at full width) so every style, palette, background and offset control is
   reachable at the default window size. */
@media (min-width: 769px) {
  #verci-container:not(.verci-lockscreen) .verci-titlebar {
    height: auto;
    min-height: 48px;
    flex-wrap: wrap;
    padding: 8px 12px;
    row-gap: 8px;
  }
  #verci-container:not(.verci-lockscreen) .verci-titlebar-left {
    display: contents;
  }
  #verci-container:not(.verci-lockscreen) .verci-brand {
    order: 1;
  }
  #verci-container:not(.verci-lockscreen) .verci-actions-group {
    order: 2;
    margin-left: auto;
  }
  #verci-container:not(.verci-lockscreen) .verci-header-controls {
    order: 3;
    flex: 1 1 100%;
    min-width: 0;
    flex-wrap: wrap;
    gap: 5px;
    row-gap: 6px;
  }
  #verci-container:not(.verci-lockscreen) .verci-select {
    max-width: 92px;
  }
}
`;

// ---------------------------------------------------------------------------
// Styles + fonts
// ---------------------------------------------------------------------------

function spusInjectStyles() {
  const head = document.head || document.documentElement;

  if (!document.getElementById(SPUS_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = SPUS_STYLE_ID;
    style.textContent = `${SPUS_RESET_CSS}\n${VERCI_CSS_SCOPED}\n${SPUS_PORTED_CSS}\n${SPUS_OVERRIDE_CSS}`;
    head.appendChild(style);
  }

  if (!document.getElementById(SPUS_FONT_LINK_ID)) {
    const addLink = (rel, href, crossOrigin) => {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      if (crossOrigin) link.crossOrigin = 'anonymous';
      head.appendChild(link);
    };
    addLink('preconnect', 'https://fonts.googleapis.com');
    addLink('preconnect', 'https://fonts.gstatic.com', true);
    const font = document.createElement('link');
    font.id = SPUS_FONT_LINK_ID;
    font.rel = 'stylesheet';
    font.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap';
    head.appendChild(font);
  }
}

// ---------------------------------------------------------------------------
// Container
// ---------------------------------------------------------------------------

function spusEnsureContainer() {
  let container = document.getElementById('verci-container');
  if (container) return container;
  container = document.createElement('div');
  container.id = 'verci-container';
  container.className = 'hidden';
  container.setAttribute('tabindex', '-1');
  container.setAttribute('role', 'region');
  container.setAttribute('aria-label', 'Lyrics++');
  document.body.appendChild(container);
  return container;
}

// Keys pressed inside the Lyrics++ window should not trigger Spotify shortcuts.
// Escape, H (Zen) and Ctrl/Cmd+M are left to bubble so the shared handlers run.
function spusBindContainerKeys(container) {
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'h' || e.key === 'H') return;
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'm') return;
    e.stopPropagation();
  });
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

function spusDismissToast(el) {
  if (!el || !el.isConnected || el.dataset.usLeaving === '1') return;
  el.dataset.usLeaving = '1';
  el.classList.add('verci-toast-leaving');
  setTimeout(() => {
    try {
      el.remove();
    } catch {}
  }, 200);
}

function spusShowToast(host, message, kind, ms) {
  const el = document.createElement('div');
  el.className = `verci-toast${kind ? ` verci-toast-${String(kind).toLowerCase()}` : ''}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = message;
  el.title = 'Click to dismiss';
  el.addEventListener('click', () => spusDismissToast(el));

  while (host.children.length >= 4) {
    try {
      host.firstElementChild.remove();
    } catch {
      break;
    }
  }
  host.appendChild(el);

  const duration = Math.max(1200, Number(ms) || 4000);
  setTimeout(() => spusDismissToast(el), duration);
}

function spusSetupToasts() {
  let host = document.getElementById('verci-toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'verci-toasts';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  events.on('toast', (payload) => {
    const message = typeof payload === 'string' ? payload : payload?.message;
    if (!message) return;
    const kind = (payload && typeof payload === 'object' && payload.kind) || 'info';
    const ms = (payload && typeof payload === 'object' && payload.ms) || 4000;
    spusShowToast(host, String(message), kind, ms);
  });
  return host;
}

// ---------------------------------------------------------------------------
// Launcher button (bottom-right pill with the Lyrics++ gradient mark)
// ---------------------------------------------------------------------------

const SPUS_LAUNCHER_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="verci-us-launcher-grad" x1="10" y1="10" x2="70" y2="90" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fb6e90"></stop>
      <stop offset="0.55" stop-color="#dc4a74"></stop>
      <stop offset="1" stop-color="#b33e60"></stop>
    </linearGradient>
  </defs>
  <rect x="11" y="16" width="68" height="12" rx="6" fill="url(#verci-us-launcher-grad)"></rect>
  <rect x="11" y="36" width="52" height="12" rx="6" fill="url(#verci-us-launcher-grad)"></rect>
  <rect x="11" y="56" width="78" height="12" rx="6" fill="url(#verci-us-launcher-grad)"></rect>
  <rect x="11" y="76" width="34" height="12" rx="6" fill="url(#verci-us-launcher-grad)"></rect>
</svg>`;

function spusCreateLauncher() {
  const existing = document.getElementById('verci-launcher');
  if (existing) return existing;

  const btn = document.createElement('button');
  btn.id = 'verci-launcher';
  btn.type = 'button';
  btn.title = 'Toggle Lyrics++ (Ctrl+M)';
  btn.setAttribute('aria-label', 'Toggle Lyrics++');
  btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = `${SPUS_LAUNCHER_SVG}<span class="verci-launcher-label">Lyrics++</span>`;

  const sync = () => {
    const open = Boolean(state.ui.verciOpen);
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-pressed', open ? 'true' : 'false');
  };

  btn.addEventListener('mousedown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      verci.toggle();
    } catch (err) {
      console.error('[Lyrics++] toggle failed:', err);
    }
    sync();
  });

  events.on('verci:opened', sync);
  events.on('verci:closed', sync);

  document.body.appendChild(btn);
  sync();
  return btn;
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts (capture phase, so Spotify's own handlers never see them)
//   Ctrl/Cmd+M  toggle Lyrics++ (also works while the window is focused)
//   F           toggle full-screen lock screen (while open)
//   H           toggle Zen mode (handled by verci.js)
//   Esc         close customizer (verci.js) / exit lock screen / exit Zen / close
// ---------------------------------------------------------------------------

function spusIsEditableTarget(target) {
  if (!target || target.nodeType !== 1) return false;
  const tag = target.tagName;
  if (tag === 'INPUT') {
    const type = String(target.getAttribute('type') || 'text').toLowerCase();
    // Sliders, checkboxes and colour pickers (e.g. the Lyrics++ customizer) are not text fields.
    if (['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(type)) return false;
    return true;
  }
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  try {
    if (
      target.closest &&
      target.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="searchbox"], [role="combobox"]')
    ) {
      return true;
    }
  } catch {}
  return false;
}

function spusSetupKeyboard() {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;

      const active = document.activeElement;
      const target = e.target && e.target.nodeType === 1 ? e.target : active;
      if (spusIsEditableTarget(target) || spusIsEditableTarget(active)) {
        // Mirror the app: Escape in a text field only blurs it.
        if (e.key === 'Escape' && active && typeof active.blur === 'function') active.blur();
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      if (mod && !e.altKey && String(key).toLowerCase() === 'm') {
        e.preventDefault();
        e.stopImmediatePropagation();
        verci.toggle();
        return;
      }

      if (e.altKey || mod) return;

      if (key === 'Escape') {
        // verci.js has its own Escape handler for the open customizer.
        if (verci.customizerOpen) return;
        if (verci.isLockscreen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          verci.toggleLockscreen(false);
          return;
        }
        if (verci.isZenMode && state.ui.verciOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          verci.toggleZenMode(false);
          return;
        }
        if (state.ui.verciOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          verci.close();
        }
        return;
      }

      if ((key === 'f' || key === 'F') && state.ui.verciOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        verci.toggleLockscreen();
      }
      // H (Zen mode) bubbles to verci.js, which toggles it when the window is open.
    },
    true
  );
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function spusBoot() {
  if (__spPageWin && __spPageWin[SPUS_BOOT_FLAG]) return;
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', spusBoot, { once: true });
    return;
  }
  try {
    __spPageWin[SPUS_BOOT_FLAG] = true;
  } catch {}
  // Defensive: another copy of the script may have injected the UI already.
  if (document.getElementById('verci-launcher')) return;

  try {
    spusInjectStyles();
  } catch (err) {
    console.error('[Lyrics++] Style injection failed:', err);
  }

  try {
    const container = spusEnsureContainer();
    spusBindContainerKeys(container);
    spusSetupToasts();
    verci.attach(container);

    // Keep the header / lock-screen metadata fresh on every track commit.
    events.on('playback:track', () => {
      const current = state.playback.currentTrack;
      if (current) verci._updateHeaderTrack(current);
    });

    spusCreateLauncher();
    spusSetupKeyboard();
    spotifyBridge.start();
    console.info('[Lyrics++] ready - press Ctrl+M or click the Lyrics++ button.');
  } catch (err) {
    console.error('[Lyrics++] Failed to start:', err);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', spusBoot, { once: true });
} else {
  spusBoot();
}
