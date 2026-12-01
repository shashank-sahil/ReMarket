/**
 * Tests for authentication configuration and API v1 account flows. The optional
 * MongoDB suite uses a temporary database and runs when TEST_MONGODB_URI is set.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MongoClient } from 'mongodb';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { setupDatabase } from '../src/database/001-foundation.js';
import { setupStores } from '../src/database/002-stores.js';
import { setupListings } from '../src/database/003-listings.js';
import { setupUploads } from '../src/database/004-uploads.js';
import { cleanupUploads } from '../src/uploads/uploads.js';
import { resolveIdentity } from '../src/auth/accounts.js';

/**
 * Check that the fixed-code mode cannot be enabled with deployed or remote settings.
 */
test('reject local OTP for deployed or non-loopback settings', () => {
  const env = {
    MONGODB_URI: 'mongodb://127.0.0.1:27017',
    MONGODB_DATABASE: 'test',
    AUTH_LOCAL_OTP: 'true',
  };
  assert.throws(() => loadConfig({ ...env, HOST: '0.0.0.0' }), /AUTH_LOCAL_OTP/);
  assert.throws(() => loadConfig({ ...env, MONGODB_URI: 'mongodb://remote.example' }), /AUTH_LOCAL_OTP/);
  assert.throws(() => loadConfig({
    ...env, APP_ENV: 'production', FRONTEND_ORIGIN: 'https://market.example',
  }), /AUTH_LOCAL_OTP/);
});

/**
 * Exercise the Express API against MongoDB, including repeat verification, account
 * linking conflicts, profile updates, and session expiry and revocation.
 */
test('account flows against MongoDB', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  const config = loadConfig({
    MONGODB_URI: process.env.TEST_MONGODB_URI,
    MONGODB_DATABASE: 'remarket_test_' + randomUUID().replaceAll('-', ''),
    AUTH_LOCAL_OTP: 'true',
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
  });
  const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(config.databaseName);
  /**
   * Remove the unique test database and close its client after the suite.
   */
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  await setupDatabase(db);
  await setupDatabase(db);
  await setupStores(db);
  await setupStores(db);
  await setupListings(db);
  await setupUploads(db);
  config.uploadRoot = await mkdtemp(join(tmpdir(), 'remarket-uploads-'));
  t.after(() => rm(config.uploadRoot, { recursive: true, force: true }));

  const server = createApp(db, config).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const origin = config.frontendOrigin;

  /**
   * Send an HTTP request with the selected origin and optional session cookie.
   * Return the parsed API body and cookie for assertions and subsequent requests.
   */
  async function request(path, { method = 'GET', body, cookie, caller = origin } = {}) {
    const headers = { Origin: caller };
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, {
      method, headers, redirect: 'manual', body: multipart ? body : JSON.stringify(body),
    });
    const payload = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : {};
    return { response, ...payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  /**
   * Request a challenge on either the public sign-in or private phone-change route.
   */
  function challenge(phone, path = '/auth/phone/challenges', cookie) {
    return request(path, { method: 'POST', body: { phone }, cookie });
  }

  /**
   * Submit a code for the selected challenge and return the HTTP result.
   */
  function verify(id, code = '0000', path = '/auth/phone/challenges', cookie) {
    return request(path + '/' + id + '/verify', { method: 'POST', body: { code }, cookie });
  }

  assert.equal((await request('/health')).data.status, 'ok');
  assert.equal((await request('/me')).error.code, 'AUTH_REQUIRED');
  assert.equal((await request('/auth/logout', { method: 'POST', caller: 'http://other.test' })).response.status, 403);

  const google = await request('/auth/google/start');
  assert.equal(google.response.status, 302);
  const redirect = new URL(google.response.headers.get('location'));
  assert.equal(redirect.searchParams.get('code_challenge_method'), 'S256');
  const badCallback = await request('/auth/google/callback?code=invalid&state=wrong', { cookie: google.cookie });
  assert.match(badCallback.response.headers.get('location'), /GOOGLE_SIGN_IN_FAILED/);
  assert.equal((await db.collection('googleRequests').countDocuments()), 1);

  const first = await challenge('+919876543211');
  assert.equal(first.response.status, 201);
  const limited = await challenge('+919876543211');
  assert.equal(limited.error.code, 'RATE_LIMITED');
  assert.ok(Number(limited.response.headers.get('retry-after')) > 0);
  assert.equal((await verify(first.data.id, '1234')).error.code, 'INVALID_CODE');

  const attempts = await Promise.all([verify(first.data.id), verify(first.data.id)]);
  const [success, duplicate] = attempts.sort((a, b) => a.response.status - b.response.status);
  assert.equal(success.response.status, 200);
  assert.equal(duplicate.error.code, 'CHALLENGE_USED');
  assert.match(success.response.headers.get('set-cookie'), /HttpOnly/i);
  assert.equal(success.data.accountType, 'nonkgpians');
  assert.equal(success.data.entitlements.storeLimit, 1);

  const cookie = success.cookie;
  assert.equal((await request('/me', { cookie })).data.id, success.data.id);
  const address = await request('/me/profile', { method: 'PATCH', cookie, body: { address: 'Hall E' } });
  assert.equal(address.data.address, 'Hall E');

  await resolveIdentity(db, 'googleSubject', 'google-test-subject', {
    email: 'student@kgpian.iitkgp.ac.in', emailVerified: true,
  }, success.data.id);
  const linked = await request('/me', { cookie });
  assert.equal(linked.data.id, success.data.id);
  assert.equal(linked.data.accountType, 'kgpians');
  assert.equal(linked.data.entitlements.canCreateStore, true);
  assert.equal((await resolveIdentity(db, 'googleSubject', 'google-test-subject'))._id, success.data.id);

  await db.collection('phoneChallenges').updateOne({ id: first.data.id }, {
    $set: { resendAvailableAt: new Date(0) },
  });
  const repeat = await challenge('+919876543211');
  assert.equal((await verify(repeat.data.id)).data.id, success.data.id);

  const second = await challenge('+919876543212');
  const other = await verify(second.data.id);
  await assert.rejects(resolveIdentity(db, 'googleSubject', 'google-test-subject', {}, other.data.id), {
    code: 'IDENTITY_IN_USE',
  });
  const changePath = '/me/phone/challenges';
  const conflict = await challenge(other.data.phone, changePath, cookie);
  assert.equal((await verify(conflict.data.id, '0000', changePath, other.cookie)).error.code, 'NOT_FOUND');
  assert.equal((await verify(conflict.data.id, '0000', changePath, cookie)).error.code, 'IDENTITY_IN_USE');
  const change = await challenge('+919876543213', changePath, cookie);
  assert.equal((await verify(change.data.id, '0000', changePath, cookie)).data.phone, '+919876543213');


  // Exercise the store API with a verified KGPian, a non-KGPian, and a signed-out caller.
  const actionPath = '/store-actions/challenges';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xl9sAAAAASUVORK5CYII=', 'base64');
  /** Send an image as multipart data while preserving the browser-generated boundary. */
  function upload(purpose, bytes = png, type = 'image/png', sessionCookie = cookie) {
    const body = new FormData();
    body.set('purpose', purpose);
    body.set('file', new Blob([bytes], { type }), 'photo.png');
    return request('/uploads', { method: 'POST', cookie: sessionCookie, body });
  }

  /** Request the local route used in the preview and attachment URLs. */
  function preview(id) {
    return request('/uploads/' + id + '/file');
  }

  assert.equal((await upload('store_banner', Buffer.from('text'))).error.code, 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal((await upload('listing_image', Buffer.alloc(5 * 1024 * 1024 + 1))).error.code, 'FILE_TOO_LARGE');
  const banner = (await upload('store_banner')).data;
  assert.equal((await preview(banner.id)).response.headers.get('content-type'), 'image/png');
  assert.equal((await request('/uploads/' + banner.id, { method: 'DELETE', cookie: other.cookie })).error.code, 'NOT_FOUND');
  const store = { name: 'Campus Books', handle: 'campus-books', category: 'Books & notes', hall: 'Hall E', bannerUploadId: banner.id };
  const goodCodes = { emailCode: '0000', smsCode: '0000' };
  /** Start a store action with the chosen session. */
  const startStore = (body, sessionCookie = cookie) =>
    request(actionPath, { method: 'POST', body, cookie: sessionCookie });
  /** Submit both codes for the stored intent. */
  const verifyStore = (id, body = goodCodes, sessionCookie = cookie) =>
    request(actionPath + '/' + id + '/verify', { method: 'POST', body, cookie: sessionCookie });
  assert.equal((await request('/stores')).error.code, 'AUTH_REQUIRED');
  assert.equal((await startStore({ action: 'create', store }, other.cookie)).error.code, 'KGPIAN_REQUIRED');

  const pending = await startStore({ action: 'create', store });
  assert.equal(pending.response.status, 201);
  assert.equal((await startStore({ action: 'create', store })).error.code, 'RATE_LIMITED');
  assert.equal((await verifyStore(pending.data.id, goodCodes, other.cookie)).error.code, 'NOT_FOUND');
  assert.equal((await verifyStore(pending.data.id, { ...goodCodes, smsCode: '1234' })).error.code, 'INVALID_CODE');
  const created = await Promise.all([verifyStore(pending.data.id), verifyStore(pending.data.id)]);
  const saved = created.find((result) => result.response.status === 201)?.data;
  assert.ok(saved);
  assert.equal(saved.name, store.name);
  assert.equal(saved.bannerUrl, banner.url);
  assert.equal((await request('/uploads/' + banner.id, { method: 'DELETE', cookie })).error.code, 'UPLOAD_IN_USE');
  assert.equal(created.find((result) => result.response.status === 409)?.error.code, 'CHALLENGE_USED');
  assert.equal((await startStore({ action: 'create', store })).error.code, 'STORE_LIMIT_REACHED');

  const storePath = '/stores/' + saved.id;
  assert.equal((await request('/stores/by-handle/campus-books', { cookie: other.cookie })).data.isOwner, false);
  assert.equal((await request('/stores?q=BOOKS', { cookie })).data[0].id, saved.id);
  assert.equal((await request('/stores?q=%2E%2A', { cookie })).data.length, 0);
  assert.equal((await request('/me/stores', { cookie })).data.length, 1);
  assert.equal((await request(storePath, { method: 'PATCH', body: { name: 'Other' }, cookie: other.cookie })).error.code, 'FORBIDDEN');
  const edited = await request(storePath, { method: 'PATCH', body: { name: 'Books and Notes' }, cookie });
  assert.equal(edited.data.name, 'Books and Notes');
  assert.equal((await request(storePath, { method: 'PATCH', body: { bannerUploadId: [banner.id] }, cookie })).error.code, 'VALIDATION_ERROR');
  await resolveIdentity(db, 'googleSubject', 'other-google-subject', {
    email: 'other@example.test', emailVerified: true,
  }, other.data.id);
  assert.equal((await startStore({ action: 'delete', storeId: saved.id }, other.cookie)).error.code, 'FORBIDDEN');

  const listingBody = { name: 'Calculus textbook', pricePaise: 10000, condition: 'Good' };
  const listingsPath = storePath + '/listings';
  assert.equal((await request('/listings')).error.code, 'AUTH_REQUIRED');
  assert.equal((await request(listingsPath, { method: 'POST', body: listingBody, cookie: other.cookie })).error.code, 'FORBIDDEN');
  const photo = (await upload('listing_image')).data;
  const listing = await request(listingsPath, { method: 'POST', body: { ...listingBody, imageUploadId: photo.id }, cookie });
  assert.equal(listing.response.status, 201);
  assert.equal(listing.data.imageUrl, photo.url);
  assert.equal((await request(listingsPath, { method: 'POST', body: { ...listingBody, imageUploadId: photo.id }, cookie })).error.code, 'UPLOAD_IN_USE');
  assert.equal((await request(listingsPath, { method: 'POST', body: { ...listingBody, imageUploadId: banner.id }, cookie })).error.code, 'NOT_FOUND');
  const listingPath = '/listings/' + listing.data.id;
  assert.equal((await request('/listings?q=books&minPricePaise=10000', { cookie: other.cookie })).data[0].id, listing.data.id);
  assert.equal((await request(listingPath, { cookie: other.cookie })).data.store.id, saved.id);
  assert.equal((await request(listingPath, { method: 'PATCH', body: { pricePaise: 0 }, cookie: other.cookie })).error.code, 'FORBIDDEN');
  assert.equal((await request(listingPath, { method: 'DELETE', cookie: other.cookie })).error.code, 'FORBIDDEN');
  assert.equal((await request(listingPath, { method: 'PATCH', body: { pricePaise: 0 }, cookie })).data.pricePaise, 0);
  const replacement = (await upload('listing_image')).data;
  assert.equal((await request(listingPath, { method: 'PATCH', body: { imageUploadId: replacement.id }, cookie })).data.imageUrl, replacement.url);
  assert.equal((await preview(photo.id)).response.status, 404);
  assert.equal((await request(listingPath, { method: 'PATCH', body: { imageUploadId: null }, cookie })).data.imageUrl, null);
  assert.equal((await preview(replacement.id)).response.status, 404);
  const discarded = (await upload('listing_image')).data;
  assert.equal((await request('/uploads/' + discarded.id, { method: 'DELETE', cookie })).response.status, 204);
  assert.equal((await preview(discarded.id)).response.status, 404);
  const expired = (await upload('listing_image')).data;
  await db.collection('uploads').updateOne({ _id: expired.id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await request(listingPath, { method: 'PATCH', body: { imageUploadId: expired.id }, cookie })).error.code, 'UPLOAD_EXPIRED');
  await cleanupUploads(db, config.uploadRoot);
  assert.equal(await db.collection('uploads').countDocuments({ _id: expired.id }), 0);
  // A complete gallery is attached atomically and its order determines the cover.
  const gallery = [];
  for (let i = 0; i < 6; i++) gallery.push((await upload('listing_image')).data);
  const ids = gallery.map(({ id }) => id);
  const tooMany = await request(listingsPath, { method: 'POST', body: { ...listingBody, imageUploadIds: ids }, cookie });
  assert.equal(tooMany.error.code, 'VALIDATION_ERROR');
  const duplicateGallery = await request(listingPath, { method: 'PATCH', body: { imageUploadIds: [ids[0], ids[0]] }, cookie });
  assert.equal(duplicateGallery.error.code, 'VALIDATION_ERROR');
  const spare = await request(listingsPath, { method: 'POST', body: {
    ...listingBody, name: 'Notebook', imageUploadIds: ids.slice(0, 5),
  }, cookie });
  assert.equal(spare.response.status, 201);
  assert.deepEqual(spare.data.imageUploadIds, ids.slice(0, 5));
  assert.deepEqual(spare.data.imageUrls, gallery.slice(0, 5).map(({ url }) => url));
  assert.equal(spare.data.imageUrl, gallery[0].url);
  const sparePath = '/listings/' + spare.data.id;
  const reordered = await request(sparePath, { method: 'PATCH', body: { imageUploadIds: [ids[4], ids[0]] }, cookie });
  assert.deepEqual(reordered.data.imageUrls, [gallery[4].url, gallery[0].url]);
  assert.equal((await preview(ids[1])).response.status, 404);
  assert.equal((await preview(ids[4])).response.status, 200);
  const attachForCascade = await request(listingPath, { method: 'PATCH', body: { imageUploadIds: [ids[5]] }, cookie });
  assert.equal(attachForCascade.data.imageUrl, gallery[5].url);
  const firstPage = await request('/listings?sort=price_asc&limit=1', { cookie });
  assert.equal(firstPage.data[0].id, listing.data.id);
  const secondPage = await request('/listings?sort=price_asc&limit=1&cursor=' + firstPage.page.nextCursor, { cookie });
  assert.equal(secondPage.data[0].id, spare.data.id);
  assert.equal(secondPage.page.nextCursor, null);
  assert.equal((await request('/listings/' + spare.data.id, { method: 'DELETE', cookie })).response.status, 204);
  assert.equal((await preview(ids[4])).response.status, 404);
  assert.equal((await request(listingsPath, { cookie })).data.length, 1);
  assert.equal((await request(storePath, { cookie })).data.listingCount, 1);
  await db.collection('storeChallenges').updateOne({ _id: success.data.id }, { $set: { resendAvailableAt: new Date(0) } });
  const removal = await startStore({ action: 'delete', storeId: saved.id });
  const [removed, concurrentListing] = await Promise.all([
    verifyStore(removal.data.id),
    request(listingsPath, { method: 'POST', body: listingBody, cookie }),
  ]);
  assert.equal(removed.response.status, 204);
  assert.equal((await preview(banner.id)).response.status, 404);
  assert.equal((await preview(ids[5])).response.status, 404);
  assert.ok([201, 404].includes(concurrentListing.response.status));
  assert.equal((await request(storePath, { cookie })).response.status, 404);
  assert.equal(await db.collection('listings').countDocuments({ storeId: saved.id }), 0);

  const challenges = db.collection('storeChallenges');
  await challenges.updateOne({ _id: success.data.id }, { $set: { resendAvailableAt: new Date(0) } });
  const stale = await startStore({ action: 'create', store });
  await challenges.updateOne({ _id: success.data.id }, { $set: { expiresAt: new Date(0), resendAvailableAt: new Date(0) } });
  assert.equal((await verifyStore(stale.data.id)).error.code, 'CHALLENGE_EXPIRED');
  const exhausted = await startStore({ action: 'create', store });
  await challenges.updateOne({ _id: success.data.id }, { $set: { attempts: 4, resendAvailableAt: new Date(0) } });
  assert.equal((await verifyStore(exhausted.data.id, { ...goodCodes, emailCode: '1111' })).error.code, 'ATTEMPTS_EXHAUSTED');
  assert.equal((await verifyStore(exhausted.data.id)).error.code, 'ATTEMPTS_EXHAUSTED');

  const staleQuota = await startStore({ action: 'create', store });
  await db.collection('stores').insertOne({
    _id: 'quota-fixture', ownerId: success.data.id, handle: 'elsewhere', createdAt: new Date(),
  });
  assert.equal((await verifyStore(staleQuota.data.id)).error.code, 'STORE_LIMIT_REACHED');
  assert.equal((await challenges.findOne({ _id: success.data.id })).consumed, false);

  await db.collection('sessions').updateMany({ userId: success.data.id }, {
    $set: { expiresAt: new Date(Date.now() + 90000) },
  });
  assert.ok((await request('/me', { cookie })).cookie, 'active session renews its cookie');
  assert.equal((await request('/auth/logout', { method: 'POST', cookie })).response.status, 204);
  assert.equal((await request('/me', { cookie })).error.code, 'AUTH_REQUIRED');

  await db.collection('sessions').updateMany({ userId: other.data.id }, {
    $set: { expiresAt: new Date(0) },
  });
  assert.equal((await request('/me', { cookie: other.cookie })).error.code, 'AUTH_REQUIRED');
});
