/**
 * API v1 routes for store browsing, seller edits, and verified store actions.
 */
import { Router } from 'express';
import { ApiError, invalid } from '../auth/errors.js';
import { sessions } from '../auth/sessions.js';
import { attachUpload, releaseUploads } from '../uploads/uploads.js';
import { storeChallenges } from './challenges.js';
import { categories, findStore, listStores, storeHandle, storeInput, storeView, throwStoreWriteError } from './stores.js';

/** Register signed-in store routes. Mutations use the account from the session. */
export function storeRoutes(db, config) {
  const router = Router();
  const { requireSession } = sessions(db, config);
  const challenges = storeChallenges(db, config);
  const stores = db.collection('stores');
  const origin = config.localImageOrigin;
  router.use(['/stores', '/me/stores', '/store-actions'], requireSession);

  /** Return the categories accepted by store forms and search filters. */
  router.get('/stores/categories', (_request, response) => response.json({ data: categories }));

  /** Check a handle while allowing a seller to keep their current one. */
  router.get('/stores/handle-availability', async (request, response) => {
    const handle = storeHandle(request.query.handle);
    const filter = { handle };
    if (request.query.storeId !== undefined) {
      if (typeof request.query.storeId !== 'string') throw invalid('storeId', 'Choose a store.');
      const owned = await findStore(db, { _id: request.query.storeId }, request.user._id);
      filter._id = { $ne: owned._id };
    }
    response.json({ data: { available: !await stores.findOne(filter, { projection: { _id: 1 } }) } });
  });

  /** Browse with optional category and literal case-insensitive text matching. */
  router.get('/stores', async (request, response) => {
    const { q, category } = request.query;
    const filter = {};
    if (category !== undefined) {
      if (!categories.includes(category)) throw invalid('category', 'Choose a store category.');
      filter.category = category;
    }
    if (q !== undefined) {
      if (typeof q !== 'string' || q.length > 100) throw invalid('q', 'Use a search query of up to 100 characters.');
      const term = q.trim().replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, '\\$&');
      if (term) filter.$or = ['name', 'handle', 'description', 'category'].map((field) => ({
        [field]: { $regex: term, $options: 'i' },
      }));
    }
    response.json(await listStores(db, filter, request.query, request.user._id, origin));
  });

  /** List the signed-in seller's stores. */
  router.get('/me/stores', async (request, response) => {
    response.json(await listStores(db, { ownerId: request.user._id }, request.query, request.user._id, origin));
  });

  /** Add the current listing count to a store detail response. */
  async function sendStore(response, store, viewerId) {
    const count = await db.collection('listings').countDocuments({ storeId: store._id });
    response.json({ data: storeView(store, viewerId, count, origin) });
  }

  /** Resolve a shared storefront URL by handle. */
  router.get('/stores/by-handle/:handle', async (request, response) => {
    await sendStore(response, await findStore(db, { handle: request.params.handle }), request.user._id);
  });

  /** Fetch a store by its stable document ID. */
  router.get('/stores/:storeId', async (request, response) => {
    await sendStore(response, await findStore(db, { _id: request.params.storeId }), request.user._id);
  });

  /** Save validated fields while requiring ownership in the write filter. */
  router.patch('/stores/:storeId', async (request, response) => {
    const fields = storeInput(request.body, true);
    const store = await findStore(db, { _id: request.params.storeId }, request.user._id);
    try {
      const updated = await db.client.withSession((session) => session.withTransaction(async () => {
        const saved = await stores.findOneAndUpdate(
          { _id: store._id, ownerId: request.user._id }, { $set: fields }, { session, returnDocument: 'after' },
        );
        if (!saved) throw new ApiError(404, 'NOT_FOUND', 'Store not found.');
        if (fields.bannerUploadId !== undefined) {
          await attachUpload(db, session, {
            id: fields.bannerUploadId, ownerId: request.user._id, purpose: 'store_banner', resourceId: store._id,
          });
          await releaseUploads(db, session, 'store_banner', [store._id], fields.bannerUploadId ? [fields.bannerUploadId] : []);
        }
        return saved;
      }));
      await sendStore(response, updated, request.user._id);
    } catch (error) {
      throwStoreWriteError(error);
    }
  });

  /** Record the seller's requested action and return its verification challenge. */
  router.post('/store-actions/challenges', async (request, response) => {
    response.status(201).json({ data: await challenges.start(request.user, request.body) });
  });

  /** Verify both codes and return the result of the saved action. */
  router.post('/store-actions/challenges/:id/verify', async (request, response) => {
    const data = await challenges.verify(request.user._id, request.params.id, request.body);
    if (data) response.status(201).json({ data });
    else response.sendStatus(204);
  });

  return router;
}
