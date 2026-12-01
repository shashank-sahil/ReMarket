/**
 * Listing validation, response mapping, and marketplace queries.
 */
import { ApiError, invalid } from '../auth/errors.js';
import { requireUploadId, uploadUrl } from '../uploads/uploads.js';

const conditions = ['Like new', 'Good', 'Well used'];
const maxPrice = 9_999_999_999;
const maxImages = 5;

/** Normalize the ordered gallery input, including the older single-image field. */
function listingImageIds(input) {
  const { imageUploadId, imageUploadIds } = input;
  if (imageUploadIds === undefined) {
    if (imageUploadId === undefined) return undefined;
    return imageUploadId === null ? [] : [requireUploadId(imageUploadId, 'imageUploadId')];
  }
  if (imageUploadId !== undefined) throw invalid('imageUploadIds', 'Send only one image field.');
  if (!Array.isArray(imageUploadIds) || imageUploadIds.length > maxImages) {
    throw invalid('imageUploadIds', 'Choose up to five images.');
  }
  const ids = imageUploadIds.map((id, index) => requireUploadId(id, 'imageUploadIds.' + index));
  if (new Set(ids).size !== ids.length) throw invalid('imageUploadIds', 'Choose each image once.');
  return ids;
}

/** Validate listing edits and require the core fields on creation. */
export function listingInput(input, partial = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('listing', 'Enter listing details.');
  const fields = {};
  for (const key of ['name', 'pricePaise', 'condition', 'description']) {
    const value = input[key];
    if (value === undefined && (partial || key === 'description')) continue;
    if (key === 'pricePaise') {
      if (!Number.isSafeInteger(value) || value < 0 || value > maxPrice) throw invalid(key, 'Enter an amount in whole paise.');
      fields[key] = value;
    } else if (key === 'condition') {
      if (!conditions.includes(value)) throw invalid(key, 'Choose a valid condition.');
      fields[key] = value;
    } else {
      const max = key === 'name' ? 80 : 500;
      if (typeof value !== 'string' || value.trim().length > max || (key === 'name' && !value.trim())) {
        throw invalid(key, 'Enter text up to ' + max + ' characters.');
      }
      fields[key] = value.trim();
    }
  }
  const imageUploadIds = listingImageIds(input);
  if (imageUploadIds !== undefined) fields.imageUploadIds = imageUploadIds;
  if (partial && !Object.keys(fields).length) throw invalid('listing', 'Provide a field to update.');
  return fields;
}

/** Return the primary image and gallery in the order supplied by the fixture CSV. */
export function listingView(listing, store, fixtureOrigin) {
  const { _id, name, pricePaise, condition, description = '', imageUploadIds, imageUploadId, createdAt } = listing;
  const ids = imageUploadIds ?? (imageUploadId ? [imageUploadId] : []);
  const uploaded = imageUploadIds !== undefined || imageUploadId !== undefined;
  let imageUrls = uploaded ? ids.map((id) => uploadUrl(fixtureOrigin, id)).filter(Boolean)
    : listing.imageUrl ? [listing.imageUrl] : [];
  // A saved image choice, including an explicit removal, overrides the seed photos.
  if (!uploaded && listing.imageUrl === undefined && fixtureOrigin && Array.isArray(listing.fixtureImages)) {
    imageUrls = listing.fixtureImages.map((name) => fixtureOrigin + '/api/v1/fixture-images/' + encodeURIComponent(name));
  }
  return {
    id: _id, name, pricePaise, condition, description, imageUrl: imageUrls[0] ?? null,
    imageUrls, imageUploadIds: ids, createdAt, storeId: store._id,
    store: { id: store._id, handle: store.handle, name: store.name, category: store.category },
  };
}

/** Find a listing in the catalog and normalize a missing record to HTTP 404. */
export async function findListing(db, id) {
  const listing = await db.collection('listings').findOne({ _id: id });
  if (!listing) throw new ApiError(404, 'NOT_FOUND', 'Listing not found.');
  return listing;
}

/** Parse an optional inclusive price bound from the URL. */
function priceBound(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value) || Number(value) > maxPrice) {
    throw invalid(field, 'Enter an amount in whole paise.');
  }
  return Number(value);
}

/** Decode a cursor for the current ordering. The ID breaks sort ties. */
function listingCursor(raw, sort, priceSorted, keys) {
  try {
    if (typeof raw !== 'string' || raw.length > 240) throw new Error();
    const values = JSON.parse(Buffer.from(raw, 'base64url').toString());
    if (!Array.isArray(values) || values.length !== 3 || values[0] !== sort || typeof values[2] !== 'string') throw new Error();
    const value = priceSorted ? values[1] : new Date(values[1]);
    if (priceSorted ? !Number.isSafeInteger(value) : !Number.isFinite(value.getTime())) throw new Error();
    const [field, direction] = keys;
    const operator = direction === 1 ? '$gt' : '$lt';
    return { $or: [{ [field]: { [operator]: value } }, { [field]: value, _id: { $lt: values[2] } }] };
  } catch {
    throw new ApiError(400, 'INVALID_CURSOR', 'Start again from the first page.');
  }
}

/** Query the newest or price-ordered catalog with store-aware search filters. */
export async function listListings(db, query, categories, fixtureOrigin, storeId) {
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (typeof query.limit === 'object' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw invalid('limit', 'Choose a limit between 1 and 100.');
  }
  const sort = query.sort ?? 'newest';
  if (!['newest', 'price_asc', 'price_desc'].includes(sort)) throw invalid('sort', 'Choose a supported sort.');
  const priceSorted = sort !== 'newest';
  const keys = priceSorted ? ['pricePaise', sort === 'price_asc' ? 1 : -1] : ['createdAt', -1];
  const [field, direction] = keys;
  const filter = storeId ? { storeId } : {};
  if (query.condition !== undefined) {
    if (!conditions.includes(query.condition)) throw invalid('condition', 'Choose a valid condition.');
    filter.condition = query.condition;
  }
  const min = priceBound(query.minPricePaise, 'minPricePaise');
  const max = priceBound(query.maxPricePaise, 'maxPricePaise');
  if (min !== undefined && max !== undefined && min > max) throw invalid('maxPricePaise', 'Choose a maximum at least as large as the minimum.');
  if (min !== undefined || max !== undefined) {
    filter.pricePaise = { ...(min === undefined ? {} : { $gte: min }), ...(max === undefined ? {} : { $lte: max }) };
  }
  const stages = [{ $match: filter }];
  if (query.cursor !== undefined) stages.push({ $match: listingCursor(query.cursor, sort, priceSorted, keys) });
  const afterJoin = {};
  if (query.category !== undefined) {
    if (!categories.includes(query.category)) throw invalid('category', 'Choose a store category.');
    afterJoin['store.category'] = query.category;
  }
  if (query.q !== undefined) {
    if (typeof query.q !== 'string' || query.q.length > 100) throw invalid('q', 'Use a search query of up to 100 characters.');
    const term = query.q.trim().replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, '\\$&');
    if (term) afterJoin.$or = ['name', 'description', 'condition', 'store.name', 'store.category'].map((key) => ({
      [key]: { $regex: term, $options: 'i' },
    }));
  }
  // Sorting before the join lets MongoDB use listing indexes. Store data is needed for search and response summaries.
  stages.push({ $sort: { [field]: direction, _id: -1 } });
  stages.push({ $lookup: { from: 'stores', localField: 'storeId', foreignField: '_id', as: 'store' } }, { $unwind: '$store' });
  if (Object.keys(afterJoin).length) stages.push({ $match: afterJoin });
  stages.push({ $limit: limit + 1 });
  const rows = await db.collection('listings').aggregate(stages).toArray();
  const more = rows.length > limit;
  if (more) rows.pop();
  const last = rows.at(-1);
  return {
    data: rows.map((row) => listingView(row, row.store, fixtureOrigin)),
    page: { nextCursor: more ? Buffer.from(JSON.stringify([sort, last[field], last._id])).toString('base64url') : null },
  };
}
