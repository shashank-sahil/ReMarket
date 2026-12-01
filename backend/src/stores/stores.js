/**
 * Store input validation and persistence shared by seller operations and browsing.
 */
import { ApiError, invalid } from '../auth/errors.js';
import { requireUploadId, uploadUrl } from '../uploads/uploads.js';

export const categories = ['Campus essentials', 'Tech & gadgets', 'Books & notes', 'Cycles', 'Room essentials', 'Other'];
const lengths = { name: 60, hall: 80, tagline: 100, description: 500, pickupNote: 160 };
const required = ['name', 'handle', 'category', 'hall'];

/** Validate the handle used by store links and the unique database index. */
export function storeHandle(value, field = 'handle') {
  if (typeof value !== 'string' || !/^[a-z0-9-]{3,30}$/.test(value)) {
    throw invalid(field, 'Use 3–30 lowercase letters, numbers, or hyphens.');
  }
  return value;
}

/** Validate editable fields. A create requires the complete store form. */
export function storeInput(input, partial = false, prefix = '') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid(prefix ? prefix.slice(0, -1) : 'store', 'Enter store details.');
  }
  if (input.bannerUploadIds !== undefined) throw invalid(prefix + 'bannerUploadId', 'Choose one store banner.');
  const values = {};
  for (const key of [...required, 'tagline', 'description', 'pickupNote', 'bannerUploadId']) {
    const value = input[key];
    if (value === undefined && (partial || !required.includes(key))) continue;
    const field = prefix + key;
    if (key === 'handle') values.handle = storeHandle(value, field);
    else if (key === 'category') {
      if (!categories.includes(value)) throw invalid(field, 'Choose a store category.');
      values.category = value;
    } else if (key === 'bannerUploadId') {
      values.bannerUploadId = value === null ? null : requireUploadId(value, field);
    } else {
      if (typeof value !== 'string' || value.trim().length > lengths[key]
          || (required.includes(key) && !value.trim())) {
        throw invalid(field, 'Enter text up to ' + lengths[key] + ' characters.');
      }
      values[key] = value.trim();
    }
  }
  if (partial && !Object.keys(values).length) throw invalid('store', 'Provide a field to update.');
  return values;
}

/** Build the public store shape and expose ownership as a viewer-specific boolean. */
export function storeView(store, viewerId, listingCount = 0, origin) {
  const { _id, ownerId, name, handle, category, hall, tagline = '', description = '',
    pickupNote = '', bannerUploadId, createdAt } = store;
  const bannerUrl = bannerUploadId === undefined ? store.bannerUrl ?? null : uploadUrl(origin, bannerUploadId);
  return {
    id: _id, name, handle, category, hall, tagline, description, pickupNote, bannerUrl,
    createdAt, listingCount, isOwner: ownerId === viewerId,
  };
}

/** Read a store and, for a seller action, enforce ownership. */
export async function findStore(db, filter, ownerId, session) {
  const store = await db.collection('stores').findOne(filter, { session });
  if (!store) throw new ApiError(404, 'NOT_FOUND', 'Store not found.');
  if (ownerId && store.ownerId !== ownerId) throw new ApiError(403, 'FORBIDDEN', 'Only the owner can manage this store.');
  return store;
}

/** Translate concurrent handle conflicts from MongoDB into the API error contract. */
export function throwStoreWriteError(error) {
  if (error.code === 11000 && error.keyPattern?.handle) {
    throw new ApiError(409, 'HANDLE_TAKEN', 'That store handle is already in use.');
  }
  throw error;
}

/** Parse and apply a stable newest-first cursor to a bounded store query. */
export async function listStores(db, filter, query, viewerId, origin) {
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (typeof query.limit === 'object' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw invalid('limit', 'Choose a limit between 1 and 100.');
  }
  if (query.cursor !== undefined) {
    let cursor;
    try {
      if (typeof query.cursor !== 'string' || query.cursor.length > 200) throw new Error();
      cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString());
      if (!Array.isArray(cursor) || cursor.length !== 2 || typeof cursor[0] !== 'string'
          || !Number.isFinite(Date.parse(cursor[0])) || typeof cursor[1] !== 'string') throw new Error();
    } catch {
      throw new ApiError(400, 'INVALID_CURSOR', 'Start again from the first page.');
    }
    const createdAt = new Date(cursor[0]);
    filter = { $and: [filter, { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: cursor[1] } }] }] };
  }
  const stores = await db.collection('stores').find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray();
  const hasNext = stores.length > limit;
  if (hasNext) stores.pop();
  const counts = stores.length ? await db.collection('listings').aggregate([
    { $match: { storeId: { $in: stores.map((store) => store._id) } } },
    { $group: { _id: '$storeId', count: { $sum: 1 } } },
  ]).toArray() : [];
  const byStore = new Map(counts.map(({ _id, count }) => [_id, count]));
  const data = stores.map((store) => storeView(store, viewerId, byStore.get(store._id), origin));
  const last = stores.at(-1);
  const nextCursor = hasNext ? Buffer.from(JSON.stringify([last.createdAt, last._id])).toString('base64url') : null;
  return { data, page: { nextCursor } };
}
