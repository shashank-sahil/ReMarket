/**
 * Store verification and transaction logic. Local development uses fixed email
 * and phone codes. Store intent, account verification, and writes are checked
 * again when the challenge is consumed.
 */
import { randomUUID } from 'node:crypto';
import { accountType } from '../auth/accounts.js';
import { ApiError, invalid } from '../auth/errors.js';
import { findStore, storeInput, storeView, throwStoreWriteError } from './stores.js';
import { attachUpload, releaseUploads } from '../uploads/uploads.js';

const cooldown = 60_000;
const lifetime = 600_000;
const maxAttempts = 5;

/** Check the verified contact channels and creation eligibility. */
function authorize(user, action) {
  if (!user) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in.');
  if (action === 'create' && accountType(user) !== 'kgpians') {
    throw new ApiError(403, 'KGPIAN_REQUIRED', 'A verified IIT Kharagpur account is required.');
  }
  if (!user.email || !user.emailVerified) {
    throw new ApiError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email first.');
  }
  if (!user.phone) throw new ApiError(403, 'PHONE_VERIFICATION_REQUIRED', 'Verify your phone first.');
}

/** Use the same quota rule at challenge creation and transactional commit. */
async function checkQuota(db, user, session) {
  const count = await db.collection('stores').countDocuments({ ownerId: user._id }, { session });
  if (count >= (user.storeLimit ?? 1)) throw new ApiError(409, 'STORE_LIMIT_REACHED', 'Your store limit has been reached.');
}

/** Return an appropriate contract error when a challenge update matches no record. */
async function unavailable(collection, filter, session) {
  const challenge = await collection.findOne(filter, { session });
  if (!challenge) throw new ApiError(404, 'NOT_FOUND', 'Verification challenge unavailable.');
  if (challenge.expiresAt <= new Date()) throw new ApiError(410, 'CHALLENGE_EXPIRED', 'Request new codes.');
  if (challenge.consumed) throw new ApiError(409, 'CHALLENGE_USED', 'This challenge has already been used.');
  throw new ApiError(429, 'ATTEMPTS_EXHAUSTED', 'Request new codes.', {
    retryAfter: Math.max(1, Math.ceil((challenge.resendAvailableAt - Date.now()) / 1000)),
  });
}

/** Build challenge creation and verification operations for this environment. */
export function storeChallenges(db, config) {
  const collection = db.collection('storeChallenges');

  /** The same loopback-only setting gates both temporary verification channels. */
  function requireDelivery() {
    if (!config.localOtp) throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'Store verification delivery is unavailable.');
  }

  /** Store an immutable intent and replace the account's previous challenge after cooldown. */
  async function start(user, input) {
    const action = input?.action;
    if (action !== 'create' && action !== 'delete') throw invalid('action', 'Choose create or delete.');
    authorize(user, action);
    requireDelivery();

    const intent = action === 'create'
      ? { action, store: storeInput(input.store, false, 'store.') }
      : { action, storeId: input.storeId };
    if (action === 'create') {
      await checkQuota(db, user);
      if (await db.collection('stores').findOne({ handle: intent.store.handle })) {
        throw new ApiError(409, 'HANDLE_TAKEN', 'That store handle is already in use.');
      }
    } else {
      if (typeof intent.storeId !== 'string' || !intent.storeId) throw invalid('storeId', 'Choose a store.');
      await findStore(db, { _id: intent.storeId }, user._id);
    }

    const now = Date.now();
    const id = randomUUID();
    const expiresAt = new Date(now + lifetime);
    const resendAvailableAt = new Date(now + cooldown);
    try {
      await collection.updateOne({ _id: user._id, resendAvailableAt: { $lte: new Date(now) } }, {
        $set: {
          id, intent, email: user.email, phone: user.phone, expiresAt, resendAvailableAt,
          cleanupAt: new Date(now + 86_400_000), attempts: 0, consumed: false,
        },
      }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      throw new ApiError(429, 'RATE_LIMITED', 'Wait before requesting new codes.', { retryAfter: cooldown / 1000 });
    }

    const [emailName, domain] = user.email.split('@');
    return { id, expiresAt, resendAvailableAt, action, emailHint: emailName[0] + '***@' + domain,
      phoneHint: '***' + user.phone.slice(-4) };
  }

  /** Count wrong submissions atomically and commit valid intents exactly once. */
  async function verify(accountId, id, codes) {
    requireDelivery();
    for (const field of ['emailCode', 'smsCode']) {
      if (typeof codes?.[field] !== 'string' || !/^\d{4,6}$/.test(codes[field])) {
        throw invalid(field, 'Enter the verification code.');
      }
    }
    const filter = { _id: accountId, id };
    /** Use a fresh expiry cutoff on every transaction retry. */
    const active = () => ({ ...filter, consumed: false, expiresAt: { $gt: new Date() }, attempts: { $lt: maxAttempts } });
    if (codes.emailCode !== '0000' || codes.smsCode !== '0000') {
      const challenge = await collection.findOneAndUpdate(active(), { $inc: { attempts: 1 } }, { returnDocument: 'after' });
      if (!challenge || challenge.attempts >= maxAttempts) await unavailable(collection, filter);
      throw new ApiError(400, 'INVALID_CODE', 'One or both codes are incorrect.');
    }

    try {
      return await db.client.withSession((session) => session.withTransaction(async () => {
        const challenge = await collection.findOneAndUpdate(active(), { $set: { consumed: true } }, { session });
        if (!challenge) await unavailable(collection, filter, session);

        // Touch the account document before counting stores so seller writes serialize per account.
        const user = await db.collection('users').findOneAndUpdate(
          { _id: accountId }, { $inc: { storeWriteVersion: 1 } }, { session, returnDocument: 'after' },
        );
        const { intent } = challenge;
        authorize(user, intent.action);
        if (challenge.email !== user.email || challenge.phone !== user.phone) {
          throw new ApiError(410, 'CHALLENGE_EXPIRED', 'Contact details changed. Request new codes.');
        }
        if (intent.action === 'create') {
          await checkQuota(db, user, session);
          const store = { _id: randomUUID(), ownerId: accountId, createdAt: new Date(), ...intent.store };
          await attachUpload(db, session, { id: store.bannerUploadId, ownerId: accountId, purpose: 'store_banner', resourceId: store._id });
          await db.collection('stores').insertOne(store, { session });
          return storeView(store, accountId, 0, config.localImageOrigin);
        }
        await findStore(db, { _id: intent.storeId }, accountId, session);
        await db.collection('stores').deleteOne({ _id: intent.storeId, ownerId: accountId }, { session });
        const listings = db.collection('listings');
        const images = await listings.find({
          storeId: intent.storeId,
          $or: [{ imageUploadId: { $type: 'string' } }, { 'imageUploadIds.0': { $exists: true } }],
        }, {
          session, projection: { _id: 1 },
        }).toArray();
        await releaseUploads(db, session, 'store_banner', [intent.storeId]);
        await releaseUploads(db, session, 'listing_image', images.map(({ _id }) => _id));
        await listings.deleteMany({ storeId: intent.storeId }, { session });
        return null;
      }, { readPreference: 'primary', writeConcern: { w: 'majority' } }));
    } catch (error) {
      throwStoreWriteError(error);
    }
  }

  return { start, verify };
}
