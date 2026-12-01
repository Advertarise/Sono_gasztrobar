'use strict';

const { StorageNotConfiguredError } = require('./storage');
const { getPrincipal, isAdmin } = require('./auth');

function json(status, body, headers) {
  return {
    status,
    jsonBody: body,
    headers: { 'Cache-Control': 'no-store', ...(headers || {}) },
  };
}

function fail(status, message, extra) {
  return json(status, { error: message, ...(extra || {}) });
}

/** Wraps a handler: turns unexpected exceptions into a JSON 500/503. */
function handle(fn) {
  return async (request, context) => {
    try {
      return await fn(request, context);
    } catch (err) {
      if (err instanceof StorageNotConfiguredError) {
        context.error('Storage is not configured: set STORAGE_CONNECTION_STRING in the Static Web App settings.');
        return fail(503, 'A tárhely nincs beállítva (STORAGE_CONNECTION_STRING). Szólj a weboldal üzemeltetőjének.');
      }
      if (err && ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN'].includes(err.code)) {
        // Locally: the Azurite emulator is not running ("npm run storage").
        context.error(`Storage is unreachable (${err.code}): ${err.message}`);
        return fail(503, 'A tárhely jelenleg nem érhető el. Kérjük, próbáld újra néhány perc múlva.');
      }
      context.error(err);
      return fail(500, 'Váratlan szerverhiba. Kérjük, próbáld újra később.');
    }
  };
}

/**
 * Wraps an admin-only handler. Besides authentication and authorization it requires the
 * custom `x-sono-admin` header on state-changing requests: browsers only send custom
 * headers cross-site after a CORS preflight, which this API never approves (CSRF guard).
 */
function requireAdmin(fn) {
  return handle(async (request, context) => {
    const principal = getPrincipal(request);
    if (!principal) return fail(401, 'Bejelentkezés szükséges.');
    if (!isAdmin(principal)) return fail(403, 'Ehhez a fiókhoz nincs szerkesztési jogosultság.');
    if (request.method !== 'GET' && request.headers.get('x-sono-admin') !== '1') {
      return fail(400, 'Hiányzó biztonsági fejléc.');
    }
    return fn(request, context, principal);
  });
}

/** Parses a JSON body with a size limit. Returns undefined when invalid. */
async function readJsonBody(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maxBytes) return undefined;
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

module.exports = { json, fail, handle, requireAdmin, readJsonBody };
