/**
 * Versioned MongoDB foundation applied during startup. It defines account
 * validation and indexes for identity lookup, expiration, and marketplace relationships.
 */
/**
 * Create the validated users collection on a fresh database and ensure required
 * indexes exist. MongoDB enforces identity and handle uniqueness and periodically
 * cleans up temporary authentication records through TTL indexes.
 */
export async function setupDatabase(db) {
  try {
    await db.createCollection('users', {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['_id', 'address', 'storeLimit'],
          properties: {
            _id: { bsonType: 'string' },
            address: { bsonType: 'string', maxLength: 300 },
            storeLimit: { bsonType: 'int', minimum: 1, maximum: 5 },
            googleSubject: { bsonType: 'string' },
            phone: { bsonType: 'string', pattern: '^\\+[1-9][0-9]{7,14}$' },
          },
        },
      },
    });
  } catch (error) {
    if (error.code !== 48) throw error; // Another startup may have created the collection.
  }
  await Promise.all([
    db.collection('users').createIndexes([
      { key: { googleSubject: 1 }, unique: true, sparse: true },
      { key: { phone: 1 }, unique: true, sparse: true },
    ]),
    db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('googleRequests').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('phoneChallenges').createIndexes([
      { key: { id: 1 }, unique: true },
      { key: { cleanupAt: 1 }, expireAfterSeconds: 0 },
    ]),
    db.collection('stores').createIndexes([
      { key: { handle: 1 }, unique: true },
      { key: { ownerId: 1 } },
    ]),
    db.collection('listings').createIndex({ storeId: 1 }),
  ]);
}
