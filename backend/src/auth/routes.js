/**
 * HTTP routes for authentication, account settings, and entitlements. Route
 * handlers connect API v1 request and response shapes to the underlying services.
 */
import { Router } from 'express';
import { accountView, resolveIdentity } from './accounts.js';
import { invalid } from './errors.js';
import { googleAuth } from './google.js';
import { phoneChallenges } from './phone.js';
import { sessions } from './sessions.js';

/**
 * Register public sign-in and logout routes, then apply session checks to private
 * account routes under /me.
 */
export function accountRoutes(db, config) {
  const router = Router();
  const session = sessions(db, config);
  const google = googleAuth(db, config, session);
  const phone = phoneChallenges(db, config);

  router.get('/auth/google/start', google.start);
  router.get('/auth/google/callback', google.callback);
  router.post('/auth/logout', session.logout);
  /**
   * Start phone sign-in and return the challenge ID and timing information.
   */
  router.post('/auth/phone/challenges', async (request, response) => {
    response.status(201).json({ data: await phone.start(request.body?.phone, 'sign-in') });
  });
  /**
   * Verify the sign-in challenge, resolve the phone identity, and issue a session.
   */
  router.post('/auth/phone/challenges/:id/verify', async (request, response) => {
    const number = await phone.verify(request.params.id, request.body?.code, 'sign-in');
    const user = await resolveIdentity(db, 'phone', number);
    const data = await accountView(db, user);
    await session.issue(request, response, user._id);
    response.json({ data });
  });

  router.use('/me', session.requireSession);
  /**
   * Return the authenticated account and its current seller eligibility.
   */
  router.get('/me', async (request, response) => {
    response.json({ data: await accountView(db, request.user) });
  });
  /**
   * Return the store quota and eligibility section of the account response.
   */
  router.get('/me/entitlements', async (request, response) => {
    const { entitlements } = await accountView(db, request.user);
    response.json({ data: entitlements });
  });
  /**
   * Validate and save the private address for the signed-in account.
   */
  router.patch('/me/profile', async (request, response) => {
    const address = request.body?.address;
    if (typeof address !== 'string' || address.length > 300) {
      throw invalid('address', 'Use an address of up to 300 characters.');
    }
    const user = await db.collection('users').findOneAndUpdate(
      { _id: request.user._id }, { $set: { address } }, { returnDocument: 'after' },
    );
    response.json({ data: await accountView(db, user) });
  });
  router.get('/me/google/start', google.start);
  /**
   * Start a phone change challenge bound to the signed-in account.
   */
  router.post('/me/phone/challenges', async (request, response) => {
    response.status(201).json({ data: await phone.start(request.body?.phone, 'change', request.user._id) });
  });
  /**
   * Verify the new number and attach it to the account. The account keeps its
   * previous number if verification or identity linking fails.
   */
  router.post('/me/phone/challenges/:id/verify', async (request, response) => {
    const number = await phone.verify(request.params.id, request.body?.code, 'change', request.user._id);
    const user = await resolveIdentity(db, 'phone', number, {}, request.user._id);
    response.json({ data: await accountView(db, user) });
  });

  return router;
}
