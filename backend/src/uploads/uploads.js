/**
 * Local upload storage. MongoDB tracks ownership and attachment state, while
 * image bytes live on disk under generated IDs.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, invalid } from '../auth/errors.js';

export const uploadRoot = fileURLToPath(new URL('../../.local-uploads/', import.meta.url));
export const uploadLimit = 5 * 1024 * 1024;
const lifetime = 24 * 60 * 60_000;
const uploadIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** Validate the generated ID before it is used as a database key or filename. */
export function requireUploadId(id, field = 'uploadId') {
  if (typeof id !== 'string' || !uploadIdPattern.test(id)) {
    throw invalid(field, 'Choose a valid upload.');
  }
  return id;
}

/** Build a browser URL from the current local API origin and the stored ID. */
export function uploadUrl(origin, id) {
  return origin && id ? origin + '/api/v1/uploads/' + id + '/file' : null;
}

/** Identify supported image signatures independently of the submitted filename. */
function imageType(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Save a verified image and register an expiring, seller-owned preview. */
export async function saveUpload(db, origin, ownerId, purpose, file, root = uploadRoot) {
  if (!['store_banner', 'listing_image'].includes(purpose)) throw invalid('purpose', 'Choose an upload purpose.');
  if (!file?.buffer?.length) throw invalid('file', 'Choose an image.');
  if (file.size > uploadLimit) throw new ApiError(413, 'FILE_TOO_LARGE', 'Images must be at most 5 MiB.');
  const contentType = imageType(file.buffer);
  if (!contentType || contentType !== file.mimetype) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Choose a JPEG, PNG, or WebP image.');
  }
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + lifetime);
  await mkdir(root, { recursive: true });
  const path = join(root, id);
  await writeFile(path, file.buffer, { flag: 'wx' });
  try {
    await db.collection('uploads').insertOne({ _id: id, ownerId, purpose, contentType, expiresAt, resourceId: null });
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
  return { id, url: uploadUrl(origin, id), expiresAt };
}

/** Claim a live preview for a resource in the same transaction as its write. */
export async function attachUpload(db, session, { id, ownerId, purpose, resourceId }) {
  if (!id) return;
  const collection = db.collection('uploads');
  const filter = { _id: id, ownerId, purpose };
  const result = await collection.updateOne({
    ...filter,
    $or: [{ resourceId: null, expiresAt: { $gt: new Date() } }, { resourceId }],
  }, { $set: { resourceId }, $unset: { expiresAt: '' } }, { session });
  if (result.matchedCount) return;
  const current = await collection.findOne(filter, { session });
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Upload not found for this purpose.');
  if (current.resourceId) throw new ApiError(409, 'UPLOAD_IN_USE', 'Upload is already attached.');
  throw new ApiError(410, 'UPLOAD_EXPIRED', 'Upload the file again.');
}

/** Mark replaced or deleted resource images for cleanup without touching other resources. */
export async function releaseUploads(db, session, purpose, resourceIds, keepIds = []) {
  if (!resourceIds.length) return;
  await db.collection('uploads').updateMany({
    purpose, resourceId: { $in: resourceIds }, _id: { $nin: keepIds },
  }, { $set: { resourceId: null, expiresAt: new Date() } }, { session });
}

/** Remove expired files, then remove their metadata after disk cleanup succeeds. */
export async function cleanupUploads(db, root = uploadRoot) {
  const collection = db.collection('uploads');
  const filter = { resourceId: null, expiresAt: { $lte: new Date() } };
  const expired = await collection.find(filter).limit(100).toArray();
  for (const { _id } of expired) {
    requireUploadId(_id);
    await rm(join(root, _id), { force: true });
    await collection.deleteOne({ ...filter, _id });
  }
}
