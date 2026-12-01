/**
 * MongoDB indexes for resolving resource attachments and cleaning up expired
 * local uploads without scanning attached images.
 */

/** Index expiry and attachment lookups. The application removes bytes first. */
export async function setupUploads(db) {
  await db.collection('uploads').createIndexes([
    { key: { resourceId: 1, expiresAt: 1 } },
    { key: { purpose: 1, resourceId: 1 } },
  ]);
}
