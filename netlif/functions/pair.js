// Netlify Serverless Function: Pairing Code & Session Relay
const PAIRING_CODES = {};
const PAIRING_SESSIONS = {};

function cleanExpired() {
  const now = Date.now();
  for (const [code, item] of Object.entries(PAIRING_CODES)) {
    if (item.expiresAt <= now) {
      delete PAIRING_CODES[code];
    }
  }
  for (const [sid, item] of Object.entries(PAIRING_SESSIONS)) {
    if (item.expiresAt <= now) {
      delete PAIRING_SESSIONS[sid];
    }
  }
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers };
  }

  cleanExpired();

  const path = event.path || '';
  const qs = event.queryStringParameters || {};
  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {}

  // 1. Session check (GET)
  if (path.includes('/session/check') || qs.action === 'session-check') {
    const sid = (qs.id || body.sessionId || '').trim().toUpperCase();
    const item = PAIRING_SESSIONS[sid] || PAIRING_SESSIONS[(qs.id || '').trim()];
    if (item && item.status === 'authorized' && item.payload) {
      const payload = item.payload;
      delete PAIRING_SESSIONS[sid];
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, authorized: true, payload }),
      };
    }
    const codeItem = PAIRING_CODES[sid];
    if (codeItem && codeItem.payload) {
      const payload = codeItem.payload;
      delete PAIRING_CODES[sid];
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, authorized: true, payload }),
      };
    }
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ok: true, authorized: false }),
    };
  }

  // 2. Session create (POST)
  if (path.includes('/session/create') || qs.action === 'session-create') {
    const sid = String(body.sessionId || '').trim().toUpperCase();
    const ttl = parseFloat(body.ttl || 180) * 1000;
    if (sid) {
      PAIRING_SESSIONS[sid] = {
        status: 'pending',
        expiresAt: Date.now() + ttl,
        payload: null,
      };
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, sessionId: sid, expires_in: ttl / 1000 }),
      };
    }
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ ok: false, error: 'Missing sessionId' }),
    };
  }

  // 3. Session authorize (POST from scanning device - always upserts so cold-started instances work)
  if (path.includes('/session/authorize') || qs.action === 'session-authorize') {
    const sid = String(body.sessionId || '').trim().toUpperCase();
    const payload = body.payload;
    if (sid && payload) {
      PAIRING_SESSIONS[sid] = {
        status: 'authorized',
        payload,
        expiresAt: Date.now() + 180000,
      };
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true }),
      };
    }
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ ok: false, error: 'Missing sessionId or payload' }),
    };
  }

  // 4. 5-Letter Pairing Code create (POST)
  const code = String(body.code || '').trim().toUpperCase();
  if (path.endsWith('/create') || qs.action === 'create') {
    const payload = body.payload;
    const ttl = parseFloat(body.ttl || 10) * 1000;
    if (code.length === 5 && payload) {
      PAIRING_CODES[code] = {
        payload,
        expiresAt: Date.now() + ttl,
      };
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, code, expires_in: ttl / 1000 }),
      };
    }
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ ok: false, error: 'Invalid pairing code or payload' }),
    };
  }

  // 5. 5-Letter Pairing Code claim (POST)
  if (path.endsWith('/claim') || qs.action === 'claim') {
    const item = PAIRING_CODES[code] || PAIRING_SESSIONS[code];
    if (item && item.expiresAt > Date.now() && item.payload) {
      const payload = item.payload;
      delete PAIRING_CODES[code];
      delete PAIRING_SESSIONS[code];
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, payload }),
      };
    }
    return {
      statusCode: 404,
      headers,
      body: JSON.stringify({ ok: false, error: 'Pairing code expired or not found' }),
    };
  }

  return {
    statusCode: 404,
    headers,
    body: JSON.stringify({ ok: false, error: 'Route not found' }),
  };
};
