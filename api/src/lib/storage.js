'use strict';

/**
 * Azure Blob Storage helper.
 *
 * Everything lives in one private container (default name: "sono"):
 *   content/content.json        – the published site content (menu, weekly offers, hours…)
 *   content/history/<ts>.json   – a copy of every saved version (manual restore if needed)
 *   media/<uuid>.<ext>          – uploaded images / PDFs, served through /api/media/<name>
 *   messages/<id>.json          – contact form messages (newest first by name)
 *
 * The client is created lazily so that a missing setting never breaks module loading
 * (a load-time error would take down every function of the app).
 */

const { BlobServiceClient } = require('@azure/storage-blob');

class StorageNotConfiguredError extends Error {
  constructor() {
    super('STORAGE_CONNECTION_STRING is not set');
    this.name = 'StorageNotConfiguredError';
  }
}

let containerPromise = null;

function getContainer() {
  if (!containerPromise) {
    const connectionString = process.env.STORAGE_CONNECTION_STRING;
    if (!connectionString) return Promise.reject(new StorageNotConfiguredError());
    const name = (process.env.STORAGE_CONTAINER || 'sono').toLowerCase();
    const container = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(name);
    containerPromise = container
      .createIfNotExists()
      .then(() => container)
      .catch((err) => {
        containerPromise = null;
        throw err;
      });
  }
  return containerPromise;
}

function isStatus(err, ...codes) {
  return Boolean(err) && codes.includes(err.statusCode);
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

/** Downloads a blob (single request, so body and ETag always match). Null when missing. */
async function download(blobName) {
  const blob = (await getContainer()).getBlockBlobClient(blobName);
  try {
    const res = await blob.download();
    const buffer = await streamToBuffer(res.readableStreamBody);
    return { buffer, contentType: res.contentType || 'application/octet-stream', etag: res.etag };
  } catch (err) {
    if (isStatus(err, 404)) return null;
    throw err;
  }
}

/** Reads and parses a JSON blob. Returns null when it does not exist. */
async function readJson(blobName) {
  const file = await download(blobName);
  if (!file) return null;
  return { data: JSON.parse(file.buffer.toString('utf8')), etag: file.etag };
}

/**
 * Writes a JSON blob. `conditions` may contain { ifMatch } or { ifNoneMatch: '*' } for
 * optimistic concurrency. Returns the new ETag.
 */
async function writeJson(blobName, data, conditions) {
  const blob = (await getContainer()).getBlockBlobClient(blobName);
  const body = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
  const res = await blob.uploadData(body, {
    blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
    conditions: conditions || undefined,
  });
  return res.etag;
}

async function uploadBuffer(blobName, buffer, contentType) {
  const blob = (await getContainer()).getBlockBlobClient(blobName);
  await blob.uploadData(buffer, {
    blobHTTPHeaders: { blobContentType: contentType },
  });
}

async function deleteBlob(blobName) {
  const blob = (await getContainer()).getBlockBlobClient(blobName);
  const res = await blob.deleteIfExists();
  return res.succeeded;
}

/** Lists blob names under a prefix in lexicographic order (at most `max`). */
async function listBlobNames(prefix, max) {
  const container = await getContainer();
  const names = [];
  for await (const item of container.listBlobsFlat({ prefix })) {
    names.push(item.name);
    if (names.length >= max) break;
  }
  return names;
}

module.exports = {
  StorageNotConfiguredError,
  isStatus,
  download,
  readJson,
  writeJson,
  uploadBuffer,
  deleteBlob,
  listBlobNames,
};
