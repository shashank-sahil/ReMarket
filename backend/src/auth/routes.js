import { Router } from 'express';
import { accountView, resolveIdentity } from './accounts.js';
import { invalid } from './errors.js';
import { googleAuth } from './google.js';
import { phoneChallenges } from './phone.js';
import { sessions } from './sessions.js';

export function accountRoutes(db, config) {
  const router = Router();
  const session = sessions(db, config);
  const google = googleAuth(db, config, session);
  const phone = phoneChallenges(db, config);

  router.get('/auth/google/start', google.start);
  router.get('/auth/google/callback', google.callback);
  router.post('/auth/logout', session.logout);
  router.post('/auth/phone/challenges', async (request, response) => {
    response.status(201).json({ data: await phone.start(request.body?.phone, 'sign-in') });
  });
  router.post('/auth/phone/challenges/:id/verify', async (request, response) => {
    const number = await phone.verify(request.params.id, request.body?.code, 'sign-in');
    const user = await resolveIdentity(db, 'phone', number);
    const data = await accountView(db, user);
    await session.issue(request, response, user._id);
    response.json({ data });
  });

  router.use('/me', session.requireSession);
  router.get('/me', async (request, response) => {
    response.json({ data: await accountView(db, request.user) });
  });
  router.get('/me/entitlements', async (request, response) => {
    const { entitlements } = await accountView(db, request.user);
    response.json({ data: entitlements });
  });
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
  router.post('/me/phone/challenges', async (request, response) => {
    response.status(201).json({ data: await phone.start(request.body?.phone, 'change', request.user._id) });
  });
  router.post('/me/phone/challenges/:id/verify', async (request, response) => {
    const number = await phone.verify(request.params.id, request.body?.code, 'change', request.user._id);
    const user = await resolveIdentity(db, 'phone', number, {}, request.user._id);
    response.json({ data: await accountView(db, user) });
  });

  return router;
}
