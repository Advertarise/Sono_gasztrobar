'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeContent, source } = require('../src/lib/validate');

const UUID = '0b5f3c1e-8a2d-4c1b-9e7f-1234567890ab';

test('keeps a valid document and drops unknown fields', () => {
  const out = sanitizeContent({
    hacker: true,
    weekly: {
      title: '  Heti ajánlat  ',
      subtitle: 'Alcím',
      period: 'December 1–5.',
      items: [
        { id: 'w-1', name: 'Tagliatelle', description: 'Pesztó', price: '3 490 Ft', tags: ['Vegán'], image: `/api/media/${UUID}.webp`, visible: true, extra: 1 },
      ],
    },
    menu: { note: 'Árak forintban.', pages: [{ id: 'm-1', title: 'Pizzák', src: `/api/media/${UUID}.webp`, w: 1485, h: 1856 }] },
    hours: [{ label: 'Hétfő – Péntek', value: '11:00 – 21:00' }],
    announcement: { enabled: true, text: 'Szenteste zárva.' },
  });
  assert.equal(out.hacker, undefined);
  assert.equal(out.weekly.title, 'Heti ajánlat');
  assert.deepEqual(out.weekly.items[0], {
    id: 'w-1',
    name: 'Tagliatelle',
    description: 'Pesztó',
    price: '3 490 Ft',
    tags: ['Vegán'],
    image: `/api/media/${UUID}.webp`,
    visible: true,
  });
  assert.deepEqual(out.menu.pages[0], { id: 'm-1', title: 'Pizzák', type: 'image', src: `/api/media/${UUID}.webp`, w: 1485, h: 1856 });
  assert.deepEqual(out.announcement, { enabled: true, text: 'Szenteste zárva.' });
});

test('rejects foreign or dangerous image sources', () => {
  for (const bad of [
    'https://evil.example/x.webp',
    'javascript:alert(1)',
    '/api/media/../../secret.webp',
    `/api/media/${UUID}.svg`,
    '/images/../admin/index.html',
    '//evil.example/a.png',
  ]) {
    assert.equal(source(bad), null, bad);
  }
  assert.deepEqual(source('/images/heti/karaj.webp'), { src: '/images/heti/karaj.webp', kind: 'image' });
  assert.deepEqual(source(`/api/media/${UUID}.pdf`), { src: `/api/media/${UUID}.pdf`, kind: 'pdf' });
});

test('menu pages: PDF type comes from the file, bad pages are dropped', () => {
  const out = sanitizeContent({
    menu: {
      pages: [
        { title: 'Itallap', type: 'image', src: `/api/media/${UUID}.pdf`, w: 10, h: 10 },
        { title: 'Rossz', src: 'https://x.y/z.png' },
        null,
      ],
    },
  });
  assert.equal(out.menu.pages.length, 1);
  assert.equal(out.menu.pages[0].type, 'pdf');
  assert.equal(out.menu.pages[0].w, undefined);
  assert.match(out.menu.pages[0].id, /^m-[a-f0-9]{10}$/);
});

test('weekly items: empty rows removed, PDF not allowed as photo, limits applied', () => {
  const items = [{ name: '', image: '' }, { name: 'Leves', image: `/api/media/${UUID}.pdf` }];
  for (let i = 0; i < 60; i++) items.push({ name: `Étel ${i}`, tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] });
  const out = sanitizeContent({ weekly: { items } });
  assert.equal(out.weekly.items[0].name, 'Leves');
  assert.equal(out.weekly.items[0].image, '');
  assert.equal(out.weekly.items.length, 40);
  assert.equal(out.weekly.items[1].tags.length, 6);
  assert.equal(out.weekly.title, 'Heti Ajánlataink');
});

test('strings are trimmed, single-line fields lose line breaks, control chars removed', () => {
  const out = sanitizeContent({
    weekly: { items: [{ name: 'Csirke\ncomb\u0007', description: 'Első sor\r\nMásodik sor\n\n\n\nHarmadik', visible: false }] },
    announcement: { enabled: 'yes', text: 'x'.repeat(1000) },
  });
  const item = out.weekly.items[0];
  assert.equal(item.name, 'Csirke comb');
  assert.equal(item.description, 'Első sor\nMásodik sor\n\nHarmadik');
  assert.equal(item.visible, false);
  assert.equal(out.announcement.enabled, false);
  assert.equal(out.announcement.text.length, 300);
});

test('handles garbage input without throwing', () => {
  for (const input of [null, undefined, 42, 'x', [], { weekly: 'x', menu: [], hours: {} }]) {
    const out = sanitizeContent(input);
    assert.deepEqual(out.weekly.items, []);
    assert.deepEqual(out.menu.pages, []);
    assert.deepEqual(out.hours, []);
  }
});
