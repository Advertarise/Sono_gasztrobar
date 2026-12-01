'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectFileType } = require('../src/lib/files');
const { getPrincipal, isAdmin } = require('../src/lib/auth');

test('detects allowed file types by their magic bytes', () => {
  assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).ext, 'jpg');
  assert.equal(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])).ext, 'png');
  assert.equal(detectFileType(Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'latin1')).ext, 'webp');
  assert.equal(detectFileType(Buffer.from('%PDF-1.7\n')).ext, 'pdf');
});

test('rejects SVG, HTML and unknown data', () => {
  assert.equal(detectFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(detectFileType(Buffer.from('<!doctype html><script>alert(1)</script>')), null);
  assert.equal(detectFileType(Buffer.from('GIF89a......')), null);
  assert.equal(detectFileType(Buffer.alloc(0)), null);
  assert.equal(detectFileType('not a buffer'), null);
});

function requestWith(principal) {
  const headers = new Map();
  if (principal !== undefined) {
    headers.set('x-ms-client-principal', typeof principal === 'string' ? principal : Buffer.from(JSON.stringify(principal)).toString('base64'));
  }
  return { headers: { get: (k) => headers.get(k.toLowerCase()) ?? null } };
}

test('reads the Static Web Apps client principal', () => {
  assert.equal(getPrincipal(requestWith()), null);
  assert.equal(getPrincipal(requestWith('%%%not-base64-json')), null);
  const p = getPrincipal(requestWith({ userId: 'abc', userDetails: 'Owner@Example.com', identityProvider: 'aad', userRoles: ['anonymous', 'authenticated'] }));
  assert.equal(p.userDetails, 'Owner@Example.com');
});

test('admin = "admin" role or listed in ADMIN_USERS (case insensitive)', () => {
  const before = process.env.ADMIN_USERS;
  try {
    process.env.ADMIN_USERS = 'owner@example.com, Fejleszto ; other@example.com';
    const base = { userId: 'x', userRoles: ['anonymous', 'authenticated'] };
    assert.equal(isAdmin({ ...base, userDetails: 'OWNER@example.com' }), true);
    assert.equal(isAdmin({ ...base, userDetails: 'fejleszto' }), true);
    assert.equal(isAdmin({ ...base, userDetails: 'stranger@example.com' }), false);
    assert.equal(isAdmin({ ...base, userDetails: '' }), false);
    assert.equal(isAdmin({ ...base, userDetails: 'someone', userRoles: ['authenticated', 'admin'] }), true);
    assert.equal(isAdmin(null), false);
    process.env.ADMIN_USERS = '';
    assert.equal(isAdmin({ ...base, userDetails: 'owner@example.com' }), false);
  } finally {
    process.env.ADMIN_USERS = before;
  }
});
