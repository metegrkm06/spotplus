// SpotiPlus Web - Fast Login & Pairing Transfer
// 1. Sign-in Gate shows QR Code -> Settings on logged-in device opens camera and scans it to authorize.
// 2. Settings generates 5-Letter Pairing Code (10s rotation) -> Sign-in Gate enters code to sign in.

import { state, events, saveSettings, toast } from './state.js';
import { spotify } from './spotify-api.js';

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomPairCode(len = 5) {
  let res = '';
  for (let i = 0; i < len; i++) {
    res += CHARS.charAt(Math.floor(Math.random() * CHARS.length));
  }
  return res;
}

function randomSessionId() {
  return randomPairCode(5);
}

/** Applies an authorized auth payload to localStorage and state, then completes login */
export function applyAuthPayload(payload) {
  if (!payload || !payload.auth) {
    throw new Error('Invalid login payload');
  }

  localStorage.setItem('spotiplus_auth', JSON.stringify(payload.auth));
  spotify.auth = payload.auth;

  if (payload.clientId) {
    state.settings.clientId = payload.clientId.trim();
  }
  if (payload.deviceName) {
    state.settings.deviceName = payload.deviceName.trim();
  }
  saveSettings();

  toast('Signed in successfully!', 'success');

  setTimeout(() => {
    window.location.reload();
  }, 350);
}

/** Check if current URL was opened with a direct authorization or quick login hash */
export function checkQuickLoginFromUrl() {
  const hash = window.location.hash || '';
  const search = window.location.search || '';

  // 1. Phone native camera scanned a sign-in QR: #pair_session=...
  let pairSessionMatch = hash.match(/pair_session=([^&]+)/) || search.match(/pair_session=([^&]+)/);
  if (pairSessionMatch) {
    const sessionId = decodeURIComponent(pairSessionMatch[1]);
    window.history.replaceState(null, document.title, window.location.pathname);

    // If currently signed in, authorize this session!
    if (spotify.isSignedIn()) {
      authorizeSession(sessionId).then((ok) => {
        if (ok) {
          toast('Other device authorized successfully!', 'success', 5000);
        } else {
          toast('QR session expired or invalid. Please refresh the sign-in screen.', 'error');
        }
      });
      return false;
    }
  }

  // 2. Direct quick login payload: #quick_login=...
  let quickLoginMatch = hash.match(/quick_login=([^&]+)/) || search.match(/quick_login=([^&]+)/);
  if (quickLoginMatch) {
    try {
      const encoded = decodeURIComponent(quickLoginMatch[1]);
      const payload = JSON.parse(atob(encoded));
      window.history.replaceState(null, document.title, window.location.pathname);
      applyAuthPayload(payload);
      return true;
    } catch (e) {
      console.error('Failed to parse quick_login payload:', e);
    }
  }

  return false;
}

/** Authorize a pending sign-in session using current device's credentials */
async function authorizeSession(rawSessionId) {
  const sessionId = String(rawSessionId || '').trim().toUpperCase();
  if (!sessionId) return false;

  const payload = {
    auth: spotify.auth,
    clientId: state.settings.clientId || '',
    deviceName: state.settings.deviceName || 'SpotiPlus Web',
  };

  // Same-origin tabs fallback
  try {
    localStorage.setItem(`spotiplus_session_${sessionId}`, JSON.stringify({
      status: 'authorized',
      payload,
    }));
  } catch {}

  try {
    const res = await fetch('/api/pair/session/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, payload }),
    });
    return res.ok;
  } catch (e) {
    console.warn('Authorize session fetch error:', e);
    return false;
  }
}

// ==========================================================
// 1. SIGN-IN GATE: SHOW QR CODE (Device waiting to sign in)
// ==========================================================
export function showGateQrModal() {
  const existing = document.getElementById('gate-qr-modal');
  if (existing) existing.remove();

  const sessionId = randomSessionId();
  let pollInterval = null;

  // Create session on server
  fetch('/api/pair/session/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, ttl: 180 }),
  }).catch(() => {});

  // Ultra-short 8-char alphanumeric payload ('SP:' + 5 chars) -> Version 1 (21x21) giant-module QR code!
  const qrShortPayload = `SP:${sessionId}`;
  const sessionUrl = `${window.location.origin}/#pair_session=${sessionId}`;

  const modal = document.createElement('div');
  modal.id = 'gate-qr-modal';
  modal.className = 'pair-modal-overlay';
  modal.innerHTML = `
    <div class="pair-modal-card">
      <button class="pair-modal-close" id="btn-close-gate-qr">&times;</button>
      <div class="pair-modal-header">
        <div class="pair-modal-icon-badge">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg>
        </div>
        <h3 class="pair-modal-title">Sign in with QR Code</h3>
        <p class="pair-modal-desc">
          On your signed-in device, open <b>Settings → Scan QR Code</b> and point your camera here.
        </p>
      </div>

      <div class="pair-qr-wrap" id="gate-qr-canvas-wrap" style="padding:18px;background:#ffffff;border-radius:16px;display:inline-flex;align-items:center;justify-content:center;margin:8px auto;"></div>

      <div style="margin-top:8px;font-size:12px;color:var(--color-secondary);font-family:var(--font-mono);">
        Session Key: <strong style="color:var(--color-primary);letter-spacing:3px;font-size:14px;">${sessionId}</strong>
      </div>

      <div class="pair-status-indicator" style="margin-top:10px;">
        <span class="pair-pulse-dot"></span>
        <span id="gate-qr-status-text">Waiting for scan...</span>
      </div>

      <div class="pair-actions" style="margin-top:14px;">
        <button class="settings-btn" id="btn-copy-gate-session-url" style="width:100%;font-size:12px;">
          Copy Authorization Link
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  // Render Ultra-Low-Density Version 1 QR Code (8 uppercase alphanumeric chars)
  const qrWrap = modal.querySelector('#gate-qr-canvas-wrap');
  if (window.QRCode) {
    try {
      new window.QRCode(qrWrap, {
        text: qrShortPayload,
        width: 240,
        height: 240,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: window.QRCode.CorrectLevel.L,
      });
    } catch (e) {
      qrWrap.innerHTML = `<p style="color:var(--color-danger)">QR generation error: ${e.message}</p>`;
    }
  } else {
    qrWrap.innerHTML = `<p style="color:var(--color-secondary);font-size:13px;padding:20px;">QR code library loading...</p>`;
  }

  const stopPolling = () => {
    if (pollInterval) clearInterval(pollInterval);
    modal.remove();
  };

  modal.querySelector('#btn-close-gate-qr').addEventListener('click', stopPolling);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) stopPolling();
  });

  // Copy link helper
  const copyBtn = modal.querySelector('#btn-copy-gate-session-url');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(sessionUrl);
      copyBtn.textContent = 'Link Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy Authorization Link'), 2000);
    } catch {
      toast('Failed to copy', 'error');
    }
  });

  // Poll for authorization
  pollInterval = setInterval(async () => {
    // 1. Check local storage (same-origin tabs)
    try {
      const localData = JSON.parse(localStorage.getItem(`spotiplus_session_${sessionId}`) || 'null');
      if (localData && localData.status === 'authorized' && localData.payload) {
        localStorage.removeItem(`spotiplus_session_${sessionId}`);
        stopPolling();
        applyAuthPayload(localData.payload);
        return;
      }
    } catch {}

    // 2. Query /api/pair/session/check
    try {
      const res = await fetch(`/api/pair/session/check?id=${sessionId}`);
      const data = await res.json();
      if (res.ok && data.ok && data.authorized && data.payload) {
        stopPolling();
        applyAuthPayload(data.payload);
        return;
      }
    } catch {}
  }, 1200);
}

// ==========================================================
// 2. SETTINGS: OPEN CAMERA SCANNER (Signed-in device scans QR)
// ==========================================================
export function openSettingsScannerModal() {
  const existing = document.getElementById('settings-qr-scanner-modal');
  if (existing) existing.remove();

  let mediaStream = null;
  let scanAnimId = null;

  const modal = document.createElement('div');
  modal.id = 'settings-qr-scanner-modal';
  modal.className = 'pair-modal-overlay';
  modal.innerHTML = `
    <div class="pair-modal-card pair-scanner-card">
      <button class="pair-modal-close" id="btn-close-scanner">&times;</button>
      <div class="pair-modal-header">
        <div class="pair-modal-icon-badge">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
        </div>
        <h3 class="pair-modal-title">Scan QR Code to Sign In</h3>
        <p class="pair-modal-desc">Point your camera at the QR code displayed on the sign-in screen of your other device.</p>
      </div>

      <div class="pair-scanner-viewport" id="pair-scanner-viewport">
        <video id="scanner-video" playsinline muted autoplay></video>
        <canvas id="scanner-canvas" style="display:none;"></canvas>
        <div class="scanner-reticle">
          <div class="scanner-laser"></div>
        </div>
      </div>

      <div class="scanner-error hidden" id="scanner-error"></div>

      <div style="margin-top:12px;display:flex;gap:8px;align-items:center;">
        <input type="text" id="scanner-manual-key" class="settings-input" maxlength="8" placeholder="Or enter 5-letter Session Key" style="flex:1;text-transform:uppercase;letter-spacing:2px;text-align:center;font-family:var(--font-mono);" />
        <button type="button" class="settings-btn btn-primary" id="btn-scanner-manual-auth">Authorize</button>
      </div>

      <div class="pair-actions" style="margin-top:10px;">
        <label class="settings-btn" style="cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
          Upload Photo of QR Code
          <input type="file" id="scanner-file-input" accept="image/*" style="display:none;" />
        </label>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const video = modal.querySelector('#scanner-video');
  const canvas = modal.querySelector('#scanner-canvas');
  const errorEl = modal.querySelector('#scanner-error');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const stopCamera = () => {
    if (scanAnimId) cancelAnimationFrame(scanAnimId);
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    modal.remove();
  };

  modal.querySelector('#btn-close-scanner').addEventListener('click', stopCamera);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) stopCamera();
  });

  function extractSessionId(rawText) {
    if (!rawText) return null;
    const trimmed = rawText.trim();
    if (/^SP:[A-Z0-9]{4,12}$/i.test(trimmed)) {
      return trimmed.slice(3).toUpperCase();
    }
    if (trimmed.includes('pair_session=')) {
      const m = trimmed.match(/pair_session=([^&#\s]+)/i);
      if (m) return decodeURIComponent(m[1]).trim().toUpperCase();
    }
    if (/^sqr_[a-z0-9]+$/i.test(trimmed)) {
      return trimmed.toUpperCase();
    }
    if (/^[A-Z0-9]{5}$/i.test(trimmed)) {
      return trimmed.toUpperCase();
    }
    return null;
  }

  let isAuthorizing = false;
  async function handleScannedText(text) {
    if (isAuthorizing) return false;
    const sessionId = extractSessionId(text);
    if (!sessionId) return false;

    isAuthorizing = true;
    stopCamera();
    toast('Authorizing sign-in...', 'info');
    const ok = await authorizeSession(sessionId);
    if (ok) {
      toast('Device successfully signed in!', 'success', 5000);
    } else {
      toast('QR session expired. Please refresh the QR code on your other device.', 'error');
    }
    return true;
  }

  // Manual 5-letter session key fallback inside scanner modal
  const manualInput = modal.querySelector('#scanner-manual-key');
  const manualBtn = modal.querySelector('#btn-scanner-manual-auth');
  manualBtn?.addEventListener('click', () => {
    const val = (manualInput?.value || '').trim();
    if (val) handleScannedText(val);
  });
  manualInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = (manualInput.value || '').trim();
      if (val) handleScannedText(val);
    }
  });

  // BarcodeDetector + jsQR dual-engine detection (runs jsQR whenever BarcodeDetector is absent or returns empty)
  let barcodeDetector = null;
  if ('BarcodeDetector' in window) {
    try {
      barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {}
  }

  async function scanLoop() {
    if (!video || video.readyState < 2 || !video.videoWidth) {
      scanAnimId = requestAnimationFrame(scanLoop);
      return;
    }

    try {
      if (barcodeDetector) {
        try {
          const codes = await barcodeDetector.detect(video);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            if (await handleScannedText(codes[0].rawValue)) return;
          }
        } catch {}
      }

      if (window.jsQR) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const scale = vw > 640 ? 640 / vw : 1;
        canvas.width = Math.round(vw * scale);
        canvas.height = Math.round(vh * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = window.jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (code && code.data) {
          if (await handleScannedText(code.data)) return;
        }
      }
    } catch {}

    scanAnimId = requestAnimationFrame(scanLoop);
  }

  // Start Camera
  navigator.mediaDevices?.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
  }).then((stream) => {
    mediaStream = stream;
    video.srcObject = stream;
    video.play();
    scanAnimId = requestAnimationFrame(scanLoop);
  }).catch(() => {
    errorEl.classList.remove('hidden');
    errorEl.textContent = 'Camera unavailable or permission denied. You can upload a photo of the QR code below.';
  });

  // Photo upload fallback
  const fileInput = modal.querySelector('#scanner-file-input');
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = async () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0);

      if (barcodeDetector) {
        try {
          const codes = await barcodeDetector.detect(canvas);
          if (codes && codes.length > 0 && await handleScannedText(codes[0].rawValue)) return;
        } catch {}
      }

      if (window.jsQR) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = window.jsQR(imgData.data, imgData.width, imgData.height);
        if (code && code.data && await handleScannedText(code.data)) return;
      }

      errorEl.classList.remove('hidden');
      errorEl.textContent = 'No QR code found in photo. Please ensure the QR code on the sign-in screen is visible.';
    };
    img.src = URL.createObjectURL(file);
  });
}

// ==========================================================
// 3. SETTINGS: 5-LETTER PAIRING CODE GENERATOR (10s rotation)
// ==========================================================
export function openCodeModal() {
  const existing = document.getElementById('code-pair-modal');
  if (existing) existing.remove();

  let activeCode = '';
  let intervalId = null;
  let remainingMs = 10000;
  const TOTAL_CYCLE_MS = 10000;

  const modal = document.createElement('div');
  modal.id = 'code-pair-modal';
  modal.className = 'pair-modal-overlay';
  modal.innerHTML = `
    <div class="pair-modal-card">
      <button class="pair-modal-close" id="btn-close-code">&times;</button>
      <div class="pair-modal-header">
        <div class="pair-modal-icon-badge">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 12h10"/><path d="M12 7v10"/></svg>
        </div>
        <h3 class="pair-modal-title">Sign in by 5-Letter Code</h3>
        <p class="pair-modal-desc">Type this code on the sign-in screen of your other device. A new code is generated every 10 seconds and expires at 10 seconds.</p>
      </div>

      <div class="pair-code-container">
        <div class="pair-code-digits" id="pair-code-display">-----</div>
        
        <div class="pair-progress-wrap">
          <div class="pair-progress-bar" id="pair-progress-bar" style="width: 100%"></div>
        </div>

        <div class="pair-countdown-text" id="pair-countdown-text">Generating code...</div>
      </div>

      <div class="pair-actions">
        <button class="settings-btn btn-primary" id="btn-force-new-code" style="width:100%">
          Generate New Code Now
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const codeDisplay = modal.querySelector('#pair-code-display');
  const progressBar = modal.querySelector('#pair-progress-bar');
  const countdownText = modal.querySelector('#pair-countdown-text');

  async function registerAndDisplayCode() {
    activeCode = randomPairCode(5);
    remainingMs = TOTAL_CYCLE_MS;
    codeDisplay.textContent = activeCode.split('').join(' ');

    const payload = {
      auth: spotify.auth,
      clientId: state.settings.clientId || '',
      deviceName: state.settings.deviceName || 'SpotiPlus Web',
    };

    // Store in localStorage for same-origin tabs
    try {
      localStorage.setItem('spotiplus_pair_active', JSON.stringify({
        code: activeCode,
        payload,
        expiresAt: Date.now() + TOTAL_CYCLE_MS,
      }));
    } catch {}

    // Send to server
    try {
      await fetch('/api/pair/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: activeCode, payload, ttl: 10 }),
      });
    } catch {}
  }

  registerAndDisplayCode();

  const TICK_MS = 100;
  intervalId = setInterval(() => {
    remainingMs -= TICK_MS;
    if (remainingMs <= 0) {
      registerAndDisplayCode();
    } else {
      const pct = Math.max(0, (remainingMs / TOTAL_CYCLE_MS) * 100);
      progressBar.style.width = `${pct}%`;
      const secs = (remainingMs / 1000).toFixed(1);
      countdownText.textContent = `Expires in ${secs}s • Auto-refreshes every 10s`;
    }
  }, TICK_MS);

  const closeModal = () => {
    if (intervalId) clearInterval(intervalId);
    modal.remove();
  };

  modal.querySelector('#btn-close-code').addEventListener('click', closeModal);
  modal.querySelector('#btn-force-new-code').addEventListener('click', () => registerAndDisplayCode());
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
}

// ==========================================================
// 4. SIGN-IN GATE: SIGN IN WITH 5-LETTER CODE
// ==========================================================
export function openCodeLoginModal() {
  const existing = document.getElementById('code-login-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'code-login-modal';
  modal.className = 'pair-modal-overlay';
  modal.innerHTML = `
    <div class="pair-modal-card">
      <button class="pair-modal-close" id="btn-close-code-login">&times;</button>
      <div class="pair-modal-header">
        <div class="pair-modal-icon-badge">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="8" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="16" cy="12" r="1"/></svg>
        </div>
        <h3 class="pair-modal-title">Sign in with Code</h3>
        <p class="pair-modal-desc">Type the 5-letter pairing code currently showing in Settings on your signed-in device.</p>
      </div>

      <div class="pair-input-wrap">
        <input type="text" id="pair-claim-input" class="pair-claim-input" maxlength="5" placeholder="ABCDE" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" />
      </div>

      <div class="scanner-error hidden" id="pair-claim-error"></div>

      <div class="pair-actions">
        <button class="settings-btn btn-primary" id="btn-submit-code-claim" style="width:100%">
          Sign In
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const input = modal.querySelector('#pair-claim-input');
  const errorEl = modal.querySelector('#pair-claim-error');
  const submitBtn = modal.querySelector('#btn-submit-code-claim');

  input.focus();

  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    errorEl.classList.add('hidden');
    if (input.value.length === 5) {
      attemptClaim();
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptClaim();
  });

  async function attemptClaim() {
    const code = input.value.trim().toUpperCase();
    if (code.length !== 5) {
      errorEl.classList.remove('hidden');
      errorEl.textContent = 'Please enter all 5 letters.';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Verifying...';

    // 1. Local storage check (same-origin tabs)
    try {
      const saved = JSON.parse(localStorage.getItem('spotiplus_pair_active') || 'null');
      if (saved && saved.code === code && saved.expiresAt > Date.now()) {
        modal.remove();
        applyAuthPayload(saved.payload);
        return;
      }
    } catch {}

    // 2. Query /api/pair/claim
    try {
      const res = await fetch('/api/pair/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.payload) {
        modal.remove();
        applyAuthPayload(data.payload);
        return;
      } else {
        errorEl.classList.remove('hidden');
        errorEl.textContent = data.error || 'Code expired or invalid (codes expire every 10 seconds). Please check your other device.';
      }
    } catch {
      errorEl.classList.remove('hidden');
      errorEl.textContent = 'Connection failed. Please verify your network or use QR code.';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  }

  submitBtn.addEventListener('click', attemptClaim);
  modal.querySelector('#btn-close-code-login').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });
}
