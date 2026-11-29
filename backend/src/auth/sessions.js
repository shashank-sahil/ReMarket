import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from './errors.js';

const DAY = 86400000;
const COOKIE = 'remarket_session';
export const token = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const cookieOptions = (config) => ({
  httpOnly: true,
  secure: config.environment !== 'local',
  sameSite: 'lax',
  path: '/',
});

export function sessions(db, config) {
  const collection = db.collection('sessions');
  const options = cookieOptions(config);

  async function revoke(request) {
    const raw = request.cookies[COOKIE];
    if (typeof raw === 'string') await collection.deleteOne({ _id: digest(raw) });
  }

  async function issue(request, response, userId) {
    await revoke(request);
    const raw = token();
    await collection.insertOne({
      _id: digest(raw),
      userId,
      expiresAt: new Date(Date.now() + 7 * DAY),
      maxExpiresAt: new Date(Date.now() + 30 * DAY),
    });
    response.cookie(COOKIE, raw, { ...options, maxAge: 7 * DAY });
  }

  async function requireSession(request, response, next) {
    const raw = request.cookies[COOKIE];
    const now = Date.now();
    const session = typeof raw === 'string'
      ? await collection.findOne({ _id: digest(raw), expiresAt: { $gt: new Date(now) } })
      : null;
    const user = session && await db.collection('users').findOne({ _id: session.userId });
    if (!user) throw new ApiError(401, 'AUTH_REQUIRED', 'Please sign in.');
    request.user = user;
    request.sessionId = session._id;

    if (session.expiresAt.getTime() - now < 6 * DAY) {
      const expiresAt = new Date(Math.min(now + 7 * DAY, session.maxExpiresAt.getTime()));
      const result = await collection.updateOne(
        { _id: session._id, expiresAt: { $gt: new Date(now), $lt: expiresAt } },
        { $set: { expiresAt } },
      );
      if (result.modifiedCount) response.cookie(COOKIE, raw, { ...options, maxAge: expiresAt - now });
    }
    next();
  }

  async function logout(request, response) {
    await revoke(request);
    response.clearCookie(COOKIE, options).sendStatus(204);
  }

  return { issue, requireSession, logout };
}
