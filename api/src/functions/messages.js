'use strict';

const crypto = require('node:crypto');
const { app } = require('@azure/functions');
const { readJson, writeJson, deleteBlob, listBlobNames } = require('../lib/storage');
const { json, fail, handle, requireAdmin, readJsonBody } = require('../lib/http');
const { text, line } = require('../lib/validate');
const { notifyNewMessage } = require('../lib/mail');

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
const ID_RE = /^\d{13}-[a-f0-9]{8}$/;
const MAX_LIST = 200;
const MIN_FILL_MS = 2500;

// Blob names sort ascending, so an inverted timestamp lists the newest message first.
function newMessageId(now) {
  return `${String(9_999_999_999_999 - now).padStart(13, '0')}-${crypto.randomBytes(4).toString('hex')}`;
}

// Public: contact form submission.
app.http('contact', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'contact',
  handler: handle(async (request, context) => {
    const body = await readJsonBody(request, 16 * 1024);
    if (!body || typeof body !== 'object') return fail(400, 'Hibás kérés.');

    // Spam traps: the hidden "website" field is filled in, or the form was sent faster
    // than a person could type. Bots get a normal-looking answer and nothing is stored.
    const elapsed = Number(body.elapsed);
    if (line(body.website, 200) || !Number.isFinite(elapsed) || elapsed < MIN_FILL_MS) {
      return json(200, { ok: true });
    }

    const msg = {
      name: line(body.name, 100),
      email: line(body.email, 200),
      phone: line(body.phone, 40),
      message: text(body.message, 4000),
    };
    if (!msg.name || !EMAIL_RE.test(msg.email) || msg.message.length < 2) {
      return fail(400, 'Kérjük, adja meg a nevét, egy érvényes e-mail címet és az üzenetét.');
    }

    const now = Date.now();
    const record = { id: newMessageId(now), createdAt: new Date(now).toISOString(), ...msg };
    await writeJson(`messages/${record.id}.json`, record);
    await notifyNewMessage(record, context);
    return json(201, { ok: true });
  }),
});

// Admin: list messages, newest first.
app.http('manage-messages', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'manage/messages',
  handler: requireAdmin(async () => {
    const names = await listBlobNames('messages/', MAX_LIST);
    const messages = [];
    for (let i = 0; i < names.length; i += 10) {
      const batch = await Promise.all(names.slice(i, i + 10).map((n) => readJson(n).catch(() => null)));
      for (const doc of batch) if (doc && doc.data) messages.push(doc.data);
    }
    return json(200, { messages, truncated: names.length >= MAX_LIST });
  }),
});

// Admin: delete one message.
app.http('manage-message-delete', {
  methods: ['DELETE'],
  authLevel: 'anonymous',
  route: 'manage/messages/{id}',
  handler: requireAdmin(async (request) => {
    const id = String(request.params.id || '');
    if (!ID_RE.test(id)) return fail(400, 'Hibás üzenet-azonosító.');
    await deleteBlob(`messages/${id}.json`);
    return json(200, { ok: true });
  }),
});
