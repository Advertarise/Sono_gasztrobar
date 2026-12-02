#!/usr/bin/env node
/**
 * Static build for GitHub Pages: copies src/ to _site/ without the admin and the
 * Azure-only parts, and rewrites root-absolute URLs ("/css/…") to the Pages base
 * path ("/Sono_gasztrobar/css/…"). Content comes from data/content.json and the
 * contact form opens the visitor's mail app (see data-static in js/site.js).
 *
 *   node scripts/build-pages.mjs [basePath] [outDir]
 *   BASE_PATH=/Sono_gasztrobar node scripts/build-pages.mjs
 *
 * basePath: "" for a custom domain or <user>.github.io repo, otherwise "/<repo>".
 */
import { cp, mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'src');
const OUT = path.resolve(root, process.argv[3] || '_site');
const BASE = normalizeBase(process.argv[2] ?? process.env.BASE_PATH ?? '');

// Not published: the admin UI and Azure Static Web Apps configuration.
const EXCLUDE = new Set(['admin', 'css/admin.css', 'js/admin.js', 'staticwebapp.config.json']);

function normalizeBase(value) {
  const trimmed = String(value).trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^\/[\w.\-/]+$/.test(trimmed)) throw new Error(`Invalid base path: ${value}`);
  return trimmed;
}

const isRootPath = (v) => typeof v === 'string' && v.startsWith('/') && !v.startsWith('//');
const prefix = (v) => (isRootPath(v) ? BASE + v : v);

function rewriteHtml(html) {
  const htmlTag = /<html lang="hu">/;
  if (!htmlTag.test(html)) throw new Error('missing <html lang="hu">');
  return html
    .replace(htmlTag, `<html lang="hu" data-base="${BASE}" data-static>`)
    .replace(/(\s(?:href|src|action|poster))="(\/(?!\/)[^"]*)"/g, (_, attr, url) => `${attr}="${BASE}${url}"`)
    .replace(/(\ssrcset)="([^"]*)"/g, (_, attr, value) =>
      `${attr}="${value.split(',').map((part) => part.replace(/^(\s*)(\S+)/, (m, ws, url) => ws + prefix(url))).join(',')}"`);
}

const rewriteCss = (css) => css.replace(/url\((['"]?)(\/(?!\/))/g, (_, q, slash) => `url(${q}${BASE}${slash}`);

function rewriteJson(text) {
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return prefix(v);
  };
  return `${JSON.stringify(walk(JSON.parse(text)), null, 2)}\n`;
}

const REWRITERS = {
  '.html': rewriteHtml,
  '.css': rewriteCss,
  '.json': rewriteJson,
  '.webmanifest': rewriteJson,
};

async function* files(dir, rel = '') {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (EXCLUDE.has(relPath)) continue;
    if (entry.isDirectory()) yield* files(path.join(dir, entry.name), relPath);
    else yield relPath;
  }
}

/* ---------- Check: every local URL in the output must exist ---------- */

function collectUrls(relPath, text) {
  const ext = path.extname(relPath);
  const urls = [];
  if (ext === '.html') {
    for (const m of text.matchAll(/\s(?:href|src|action|poster)="([^"]*)"/g)) urls.push(m[1]);
    for (const m of text.matchAll(/\ssrcset="([^"]*)"/g)) urls.push(...m[1].split(',').map((p) => p.trim().split(/\s+/)[0]));
  } else if (ext === '.css') {
    for (const m of text.matchAll(/url\(['"]?([^'")]+)/g)) urls.push(m[1]);
  } else if (ext === '.json' || ext === '.webmanifest') {
    JSON.stringify(JSON.parse(text), (_, v) => (typeof v === 'string' && isRootPath(v) && urls.push(v), v));
  }
  return urls.filter(isRootPath);
}

async function exists(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function checkUrls(relPath, text) {
  const problems = [];
  for (const url of collectUrls(relPath, text)) {
    const clean = url.split(/[?#]/)[0];
    if (BASE && !(clean === BASE || clean.startsWith(`${BASE}/`))) {
      problems.push(`${relPath}: ${url} is outside the base path`);
      continue;
    }
    let target = path.join(OUT, clean.slice(BASE.length));
    if (clean.endsWith('/') || clean === BASE) target = path.join(target, 'index.html');
    if (!(await exists(target))) problems.push(`${relPath}: ${url} → missing file`);
  }
  return problems;
}

/* ---------- Build ---------- */

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const problems = [];
const written = [];
for await (const relPath of files(SRC)) {
  const from = path.join(SRC, relPath);
  const to = path.join(OUT, relPath);
  await mkdir(path.dirname(to), { recursive: true });
  const rewrite = REWRITERS[path.extname(relPath)];
  if (rewrite) {
    const text = rewrite(await readFile(from, 'utf8'));
    await writeFile(to, text);
    written.push([relPath, text]);
  } else {
    await cp(from, to);
  }
}
for (const [relPath, text] of written) problems.push(...(await checkUrls(relPath, text)));

if (problems.length) {
  console.error(`Broken references:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`GitHub Pages build ready: ${path.relative(root, OUT) || OUT} (base path: "${BASE || '/'}")`);
