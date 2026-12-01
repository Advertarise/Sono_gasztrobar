'use strict';

/**
 * Detects the real file type from the first bytes ("magic numbers") instead of trusting
 * the declared Content-Type. Only formats that are safe to serve back are accepted
 * (no SVG/HTML, which could carry scripts).
 */

const TYPES = [
  { ext: 'jpg', contentType: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'png',
    contentType: 'image/png',
    test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    ext: 'webp',
    contentType: 'image/webp',
    test: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  },
  { ext: 'pdf', contentType: 'application/pdf', test: (b) => b.length > 5 && b.toString('latin1', 0, 5) === '%PDF-' },
];

function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  const found = TYPES.find((t) => t.test(buffer));
  return found ? { ext: found.ext, contentType: found.contentType } : null;
}

const CONTENT_TYPES = Object.fromEntries(TYPES.map((t) => [t.ext, t.contentType]));

module.exports = { detectFileType, CONTENT_TYPES };
