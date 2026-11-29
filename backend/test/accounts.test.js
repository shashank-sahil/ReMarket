/**
 * Tests for authentication configuration and API v1 account flows. The optional
 * MongoDB suite uses a temporary database and runs when TEST_MONGODB_URI is set.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { MongoClient } from 'mongodb';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { setupDatabase } from '../src/database/001-foundation.js';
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
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, {
      method, headers, redirect: 'manual', body: JSON.stringify(body),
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
