/**
 * MongoDB indexes for listing browsing and price-based pagination.
 */

/** Create indexes that match the catalog's default and price sort orders. */
export async function setupListings(db) {
  await db.collection('listings').createIndexes([
    { key: { createdAt: -1, _id: -1 } },
    { key: { storeId: 1, createdAt: -1, _id: -1 } },
    { key: { pricePaise: 1, _id: -1 } },
    { key: { pricePaise: -1, _id: -1 } },
  ]);
}
