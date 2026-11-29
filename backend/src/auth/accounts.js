/**
 * Account persistence and response mapping. A MongoDB user document holds verified
 * sign-in identities, private profile fields, and the store allowance.
 */
import { randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';

const KGP_DOMAIN = /@(?:[a-z0-9-]+\.)*iitkgp\.ac\.in$/i;

/** Derive seller account type from a verified IIT Kharagpur email. */
export function accountType(user) {
  return user.emailVerified && KGP_DOMAIN.test(user.email) ? 'kgpians' : 'nonkgpians';
}

/**
 * Build the private Me response for the signed-in user. Derive KGPian status
 * from the verified email and calculate store eligibility from the current count.
 */
export async function accountView(db, user) {
  const storeLimit = user.storeLimit ?? 1;
  const storeCount = await db.collection('stores').countDocuments({ ownerId: user._id });
  const emailVerified = Boolean(user.emailVerified);
  const type = accountType(user);
  const phoneVerified = Boolean(user.phone);
  return {
    id: user._id,
    fullName: user.fullName ?? '',
    avatarUrl: user.avatarUrl ?? null,
    email: user.email ?? null,
    emailVerified,
    phone: user.phone ?? null,
    phoneVerified,
    address: user.address ?? '',
    accountType: type,
    entitlements: {
      storeLimit,
      storeCount,
      canCreateStore: type === 'kgpians' && phoneVerified && storeCount < storeLimit,
    },
  };
}

/**
 * Resolve a verified provider identity to an account. Sign-in reuses or creates
 * an account, while linking updates the specified account. Unique indexes prevent
 * the same Google identity or phone number from belonging to multiple accounts.
 */
export async function resolveIdentity(db, field, value, profile = {}, accountId) {
  const users = db.collection('users');
  if (accountId) {
    const filter = { _id: accountId };
    if (field === 'googleSubject') {
      filter.$or = [{ googleSubject: value }, { googleSubject: { $exists: false } }];
    }
    try {
      const user = await users.findOneAndUpdate(
        filter, { $set: { [field]: value, ...profile } }, { returnDocument: 'after' },
      );
      if (user) return user;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    throw new ApiError(409, 'IDENTITY_IN_USE', 'This identity cannot be linked to your account.');
  }

  const filter = { [field]: value };
  try {
    return await users.findOneAndUpdate(filter, {
      $set: { [field]: value, ...profile },
      $setOnInsert: { _id: randomUUID(), address: '', storeLimit: 1 },
    }, { upsert: true, returnDocument: 'after' });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const user = await users.findOne(filter);
    if (user) return user;
    throw error;
  }
}
