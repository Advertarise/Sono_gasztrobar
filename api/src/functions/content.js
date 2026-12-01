'use strict';

const { app } = require('@azure/functions');
const { readJson, writeJson, isStatus } = require('../lib/storage');
const { json, fail, handle, requireAdmin, readJsonBody } = require('../lib/http');
const { sanitizeContent } = require('../lib/validate');

const CONTENT_BLOB = 'content/content.json';
const MAX_BODY_BYTES = 512 * 1024;

// Public: the published content, read by every page of the site.
app.http('content', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'content',
  handler: handle(async (request) => {
    const doc = await readJson(CONTENT_BLOB);
    // 204 = nothing saved yet; the site then uses the bundled /data/content.json.
    // (Not 404: browsers would log every page view as a console error.)
    if (!doc) return { status: 204, headers: { 'Cache-Control': 'no-cache' } };
    const headers = { 'Cache-Control': 'no-cache', ETag: doc.etag };
    if (request.headers.get('if-none-match') === doc.etag) return { status: 304, headers };
    const { updatedBy, ...publicContent } = doc.data; // never expose the editor's e-mail address
    return { status: 200, jsonBody: publicContent, headers };
  }),
});

// Admin: read the editable document together with its ETag, or save a new version.
app.http('manage-content', {
  methods: ['GET', 'PUT'],
  authLevel: 'anonymous',
  route: 'manage/content',
  handler: requireAdmin(async (request, context, principal) => {
    if (request.method === 'GET') {
      const doc = await readJson(CONTENT_BLOB);
      return json(200, { content: doc ? doc.data : null, etag: doc ? doc.etag : null });
    }

    const body = await readJsonBody(request, MAX_BODY_BYTES);
    if (!body || typeof body !== 'object' || !body.content || typeof body.content !== 'object') {
      return fail(400, 'Hibás kérés.');
    }

    const content = sanitizeContent(body.content);
    content.updatedAt = new Date().toISOString();
    content.updatedBy = String(principal.userDetails || '');

    let etag;
    try {
      // Optimistic concurrency: only overwrite the version the editor started from.
      const conditions = body.etag ? { ifMatch: String(body.etag) } : { ifNoneMatch: '*' };
      etag = await writeJson(CONTENT_BLOB, content, conditions);
    } catch (err) {
      if (isStatus(err, 409, 412)) {
        return fail(409, 'A tartalmat időközben máshol (másik ablakban vagy eszközön) módosították. Töltsd újra az oldalt, és végezd el újra a módosítást.');
      }
      throw err;
    }

    try {
      await writeJson(`content/history/${content.updatedAt.replace(/[:.]/g, '-')}.json`, content);
    } catch (err) {
      context.warn(`Could not write history copy: ${err && err.message}`);
    }

    return json(200, { content, etag });
  }),
});
