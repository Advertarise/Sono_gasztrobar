'use strict';

const { app } = require('@azure/functions');
const { json, fail, handle } = require('../lib/http');
const { getPrincipal, isAdmin } = require('../lib/auth');
const { mailConfigured } = require('../lib/mail');

// Admin page bootstrap: who is signed in and may they edit?
app.http('manage-me', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'manage/me',
  handler: handle(async (request) => {
    const principal = getPrincipal(request);
    if (!principal) return fail(401, 'Bejelentkezés szükséges.');
    return json(200, {
      user: String(principal.userDetails || ''),
      provider: String(principal.identityProvider || ''),
      isAdmin: isAdmin(principal),
      storageConfigured: Boolean(process.env.STORAGE_CONNECTION_STRING),
      mailConfigured: mailConfigured(),
    });
  }),
});
