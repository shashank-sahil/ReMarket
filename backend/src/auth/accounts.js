import { randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';

const KGP_DOMAIN = /@(?:[a-z0-9-]+\.)*iitkgp\.ac\.in$/i;

export async function accountView(db, user) {
  const storeLimit = user.storeLimit ?? 1;
  const storeCount = await db.collection('stores').countDocuments({ ownerId: user._id });
  const emailVerified = Boolean(user.emailVerified);
  const kgpian = emailVerified && KGP_DOMAIN.test(user.email);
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
    accountType: kgpian ? 'kgpians' : 'nonkgpians',
    entitlements: {
      storeLimit,
      storeCount,
      canCreateStore: kgpian && phoneVerified && storeCount < storeLimit,
    },
  };
}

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
