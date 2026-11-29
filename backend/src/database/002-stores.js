/**
 * MongoDB indexes for seller verification and newest-first store browsing.
 */

/** Ensure challenge expiry and store pagination remain indexed after each deploy. */
export async function setupStores(db) {
  await Promise.all([
    db.collection('storeChallenges').createIndexes([
      { key: { cleanupAt: 1 }, expireAfterSeconds: 0 },
    ]),
    db.collection('stores').createIndexes([
      { key: { createdAt: -1, _id: -1 } },
      { key: { ownerId: 1, createdAt: -1, _id: -1 } },
      { key: { category: 1, createdAt: -1, _id: -1 } },
    ]),
  ]);
}
