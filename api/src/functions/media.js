'use strict';

const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { download, uploadBuffer } = require('../lib/storage');
const { json, fail, handle, requireAdmin } = require('../lib/http');
const { detectFileType } = require('../lib/files');

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const NAME_RE = /^[a-f0-9-]{36}\.(webp|jpg|png|pdf)$/;

// Public: serves an uploaded image / PDF. Names are random and never reused, so the
// response can be cached by browsers forever.
app.http('media', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'media/{name}',
  handler: handle(async (request) => {
    const name = String(request.params.name || '');
    if (!NAME_RE.test(name)) return fail(404, 'A fájl nem található.');
    const file = await download(`media/${name}`);
    if (!file) return fail(404, 'A fájl nem található.');
    return {
      status: 200,
      body: file.buffer,
      headers: {
        'Content-Type': file.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Disposition': `inline; filename="${name}"`,
        'X-Content-Type-Options': 'nosniff',
        ETag: file.etag,
      },
    };
  }),
});

// Admin: upload one file as the raw request body. The admin page resizes photos in the
// browser before sending them, so uploads are usually well below 1 MB.
app.http('manage-upload', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'manage/upload',
  handler: requireAdmin(async (request) => {
    if (Number(request.headers.get('content-length') || 0) > MAX_UPLOAD_BYTES) {
      return fail(413, 'A fájl túl nagy (legfeljebb 15 MB lehet).');
    }
    const buffer = Buffer.from(await request.arrayBuffer());
    if (buffer.length === 0) return fail(400, 'A fájl üres.');
    if (buffer.length > MAX_UPLOAD_BYTES) return fail(413, 'A fájl túl nagy (legfeljebb 15 MB lehet).');

    const type = detectFileType(buffer);
    if (!type) return fail(415, 'Csak JPG, PNG vagy WebP kép, illetve PDF tölthető fel.');

    const name = `${crypto.randomUUID()}.${type.ext}`;
    await uploadBuffer(`media/${name}`, buffer, type.contentType);
    return json(201, { src: `/api/media/${name}`, contentType: type.contentType, size: buffer.length });
  }),
});
