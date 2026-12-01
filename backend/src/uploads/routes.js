/**
 * Seller upload endpoints and local image delivery. The production adapter can
 * use the same metadata and routes with object storage.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { accountType } from '../auth/accounts.js';
import { ApiError, invalid } from '../auth/errors.js';
import { sessions } from '../auth/sessions.js';
import { requireUploadId, saveUpload, uploadLimit, uploadRoot } from './uploads.js';

const multipart = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 1, fileSize: uploadLimit + 1, fieldSize: 64 },
}).single('file');

/** Normalize multipart parser failures to the existing API error envelope. */
function parseImage(request, response, next) {
  multipart(request, response, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return next(new ApiError(413, 'FILE_TOO_LARGE', 'Images must be at most 5 MiB.'));
    }
    return next(error ? invalid('file', 'Send one image and its purpose as multipart form data.') : undefined);
  });
}

/** Register preview, upload, and discard endpoints using the configured storage directory. */
export function uploadRoutes(db, config) {
  const router = Router();
  const { requireSession } = sessions(db, config);
  const collection = db.collection('uploads');
  const origin = config.localImageOrigin;
  const root = config.uploadRoot ?? uploadRoot;

  /** Gate new uploads to eligible sellers and the configured local storage adapter. */
  async function requireSeller(request, _response, next) {
    if (!origin) throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'Image storage is unavailable.');
    if (accountType(request.user) !== 'kgpians'
        && !await db.collection('stores').findOne({ ownerId: request.user._id }, { projection: { _id: 1 } })) {
      throw new ApiError(403, 'KGPIAN_REQUIRED', 'A seller account is required.');
    }
    next();
  }

  /** Accept one multipart image and return an expiring preview. */
  router.post('/uploads', requireSession, requireSeller, parseImage, async (request, response) => {
    const data = await saveUpload(db, origin, request.user._id, request.body?.purpose, request.file, root);
    response.status(201).json({ data });
  });

  /** Serve a live preview or attached image by its generated URL. */
  router.get('/uploads/:uploadId/file', async (request, response, next) => {
    if (!origin) throw new ApiError(404, 'NOT_FOUND', 'Image not found.');
    const id = requireUploadId(request.params.uploadId);
    const image = await collection.findOne({
      _id: id, $or: [{ resourceId: { $ne: null } }, { expiresAt: { $gt: new Date() } }],
    });
    if (!image) throw new ApiError(404, 'NOT_FOUND', 'Image not found.');
    response.type(image.contentType).set('X-Content-Type-Options', 'nosniff');
    response.sendFile(id, { root, cacheControl: false }, (error) => {
      if (error?.status === 404) return next(new ApiError(404, 'NOT_FOUND', 'Image not found.'));
      if (error) next(error);
    });
  });

  /** Discard a seller's unattached preview and make its URL unavailable immediately. */
  router.delete('/uploads/:uploadId', requireSession, async (request, response) => {
    if (!origin) throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'Image storage is unavailable.');
    const filter = { _id: requireUploadId(request.params.uploadId), ownerId: request.user._id };
    const deleted = await collection.findOneAndUpdate(
      { ...filter, resourceId: null }, { $set: { expiresAt: new Date() } },
    );
    if (!deleted) {
      if (await collection.findOne(filter)) throw new ApiError(409, 'UPLOAD_IN_USE', 'Upload is already attached.');
      throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
    }
    await rm(join(root, filter._id), { force: true });
    await collection.deleteOne({ ...filter, resourceId: null });
    response.sendStatus(204);
  });

  return router;
}
