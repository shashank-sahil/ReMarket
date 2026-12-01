/**
 * Listing routes for signed-in buyers and store owners.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { ApiError } from '../auth/errors.js';
import { sessions } from '../auth/sessions.js';
import { categories, findStore } from '../stores/stores.js';
import { findListing, listListings, listingInput, listingView } from './listings.js';
import { attachUpload, releaseUploads } from '../uploads/uploads.js';

/** Register browse and owner-only listing operations. */
export function listingRoutes(db, config) {
  const router = Router();
  const { requireSession } = sessions(db, config);
  const listings = db.collection('listings');
  const fixtureOrigin = config.localImageOrigin;

  /** Claim each image in order within the listing transaction. */
  async function attachListingImages(session, ownerId, resourceId, ids) {
    for (const id of ids) {
      await attachUpload(db, session, { id, ownerId, purpose: 'listing_image', resourceId });
    }
  }

  /** Browse the catalog with bounded pagination, filters, and search. */
  router.get('/listings', requireSession, async (request, response) => {
    response.json(await listListings(db, request.query, categories, fixtureOrigin));
  });

  /** Browse one store after confirming that the storefront exists. */
  router.get('/stores/:storeId/listings', requireSession, async (request, response) => {
    const store = await findStore(db, { _id: request.params.storeId });
    response.json(await listListings(db, request.query, categories, fixtureOrigin, store._id));
  });

  /** Load a listing detail and its store summary. */
  router.get('/listings/:listingId', requireSession, async (request, response) => {
    const listing = await findListing(db, request.params.listingId);
    const store = await findStore(db, { _id: listing.storeId });
    response.json({ data: listingView(listing, store, fixtureOrigin) });
  });

  /** Add an item while serializing against deletion of its store. */
  router.post('/stores/:storeId/listings', requireSession, async (request, response) => {
    if (!request.user.phone) throw new ApiError(403, 'PHONE_VERIFICATION_REQUIRED', 'Verify your phone first.');
    const fields = listingInput(request.body);
    const data = await db.client.withSession((session) => session.withTransaction(async () => {
      const store = await findStore(db, { _id: request.params.storeId }, request.user._id, session);
      // Both listing creation and store deletion write this store document.
      await db.collection('stores').updateOne({ _id: store._id }, { $inc: { listingWriteVersion: 1 } }, { session });
      const listing = { _id: randomUUID(), storeId: store._id, createdAt: new Date(), ...fields };
      await attachListingImages(session, request.user._id, listing._id, listing.imageUploadIds ?? []);
      await listings.insertOne(listing, { session });
      return listingView(listing, store, fixtureOrigin);
    }, { readPreference: 'primary', writeConcern: { w: 'majority' } }));
    response.status(201).json({ data });
  });

  /** Validate the current owner before saving fields on the existing listing. */
  router.patch('/listings/:listingId', requireSession, async (request, response) => {
    const fields = listingInput(request.body, true);
    const listing = await findListing(db, request.params.listingId);
    const store = await findStore(db, { _id: listing.storeId }, request.user._id);
    const updated = await db.client.withSession((session) => session.withTransaction(async () => {
      const update = { $set: fields };
      if (fields.imageUploadIds !== undefined) update.$unset = { imageUploadId: '' };
      const saved = await listings.findOneAndUpdate({ _id: listing._id }, update, { session, returnDocument: 'after' });
      if (!saved) throw new ApiError(404, 'NOT_FOUND', 'Listing not found.');
      if (fields.imageUploadIds !== undefined) {
        await attachListingImages(session, request.user._id, listing._id, fields.imageUploadIds);
        await releaseUploads(db, session, 'listing_image', [listing._id], fields.imageUploadIds);
      }
      return saved;
    }));
    response.json({ data: listingView(updated, store, fixtureOrigin) });
  });

  /** Delete an item only after confirming ownership of its storefront. */
  router.delete('/listings/:listingId', requireSession, async (request, response) => {
    const listing = await findListing(db, request.params.listingId);
    await findStore(db, { _id: listing.storeId }, request.user._id);
    await db.client.withSession((session) => session.withTransaction(async () => {
      const result = await listings.deleteOne({ _id: listing._id }, { session });
      if (!result.deletedCount) throw new ApiError(404, 'NOT_FOUND', 'Listing not found.');
      await releaseUploads(db, session, 'listing_image', [listing._id]);
    }));
    response.sendStatus(204);
  });

  return router;
}
