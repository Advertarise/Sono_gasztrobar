'use strict';

/**
 * Normalises the content document sent by the admin UI. Unknown fields are dropped,
 * strings are trimmed and length-limited, and only image/PDF paths that this site
 * serves itself are kept, so the public pages never receive anything unexpected.
 */

const crypto = require('node:crypto');

const LIMITS = {
  weeklyItems: 40,
  menuPages: 40,
  hours: 10,
  tags: 6,
};

const MEDIA_RE = /^\/api\/media\/[a-f0-9-]{36}\.(webp|jpg|png|pdf)$/;
const STATIC_RE = /^\/images\/[a-z0-9][a-z0-9/_-]*\.(webp|jpg|jpeg|png)$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

function text(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

function line(value, max) {
  return text(value, max * 2).replace(/\s*\n\s*/g, ' ').slice(0, max).trim();
}

function id(value, prefix) {
  return typeof value === 'string' && ID_RE.test(value) ? value : newId(prefix);
}

function dimension(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 && n <= 20000 ? n : undefined;
}

/** Returns { src, kind } for an allowed path, or null. kind is "image" or "pdf". */
function source(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  const media = MEDIA_RE.exec(v);
  if (media) return { src: v, kind: media[1] === 'pdf' ? 'pdf' : 'image' };
  if (STATIC_RE.test(v)) return { src: v, kind: 'image' };
  return null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function sanitizeWeeklyItem(item) {
  if (!item || typeof item !== 'object') return null;
  const image = source(item.image);
  const tags = asArray(item.tags)
    .map((t) => line(t, 24))
    .filter(Boolean)
    .slice(0, LIMITS.tags);
  const clean = {
    id: id(item.id, 'w'),
    name: line(item.name, 80),
    description: text(item.description, 400),
    price: line(item.price, 40),
    tags,
    image: image && image.kind === 'image' ? image.src : '',
    visible: item.visible !== false,
  };
  // An item without a name and without an image is just an empty form row.
  return clean.name || clean.image ? clean : null;
}

function sanitizeMenuPage(page) {
  if (!page || typeof page !== 'object') return null;
  const file = source(page.src);
  if (!file) return null;
  const clean = {
    id: id(page.id, 'm'),
    title: line(page.title, 80),
    type: file.kind,
    src: file.src,
  };
  if (file.kind === 'image') {
    const w = dimension(page.w);
    const h = dimension(page.h);
    if (w && h) Object.assign(clean, { w, h });
  }
  return clean;
}

function sanitizeHoursRow(row) {
  if (!row || typeof row !== 'object') return null;
  const clean = { label: line(row.label, 40), value: line(row.value, 60) };
  return clean.label || clean.value ? clean : null;
}

function sanitizeContent(input) {
  const src = input && typeof input === 'object' ? input : {};
  const weekly = src.weekly && typeof src.weekly === 'object' ? src.weekly : {};
  const menu = src.menu && typeof src.menu === 'object' ? src.menu : {};
  const announcement = src.announcement && typeof src.announcement === 'object' ? src.announcement : {};

  return {
    version: 1,
    weekly: {
      title: line(weekly.title, 80) || 'Heti Ajánlataink',
      subtitle: line(weekly.subtitle, 160),
      period: line(weekly.period, 80),
      items: asArray(weekly.items).map(sanitizeWeeklyItem).filter(Boolean).slice(0, LIMITS.weeklyItems),
    },
    menu: {
      note: text(menu.note, 600),
      pages: asArray(menu.pages).map(sanitizeMenuPage).filter(Boolean).slice(0, LIMITS.menuPages),
    },
    hours: asArray(src.hours).map(sanitizeHoursRow).filter(Boolean).slice(0, LIMITS.hours),
    announcement: {
      enabled: announcement.enabled === true,
      text: text(announcement.text, 300),
    },
  };
}

module.exports = { sanitizeContent, source, text, line, LIMITS };
