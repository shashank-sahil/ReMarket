/**
 * Browser session management. The browser receives an opaque HttpOnly cookie,
 * while MongoDB stores its digest, the account reference, and expiry dates.
 */
import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from './errors.js';

const DAY = 86400000;
const COOKIE = 'remarket_session';
/**
 * Generate a cryptographically random token suitable for use in cookies or URLs.
 */
export const token = () => randomBytes(32).toString('base64url');
/**
 * Create a deterministic lookup key from an opaque token.
 */
export const digest = (value) => createHash('sha256').update(value).digest('hex');
/**
 * Apply shared cookie settings for sessions and OAuth, including HTTPS in deployed environments.
 */
export const cookieOptions = (config) => ({
  httpOnly: true,
  secure: config.environment !== 'local',
  sameSite: 'lax',
  path: '/',
});

/**
 * Create the session handlers for this database and environment.
 */
export function sessions(db, config) {
  const collection = db.collection('sessions');
  const options = cookieOptions(config);

  /**
   * Delete the session identified by the incoming cookie, if one is present.
   */
  async function revoke(request) {
    const raw = request.cookies[COOKIE];
    if (typeof raw === 'string') await collection.deleteOne({ _id: digest(raw) });
  }

  /**
   * Replace the current browser session after sign-in and set a fresh cookie.
   * The database records both the inactivity deadline and the absolute lifetime.
   */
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

  /**
   * Load an unexpired session and its user, then expose them to downstream routes.
   * Renew active sessions once they cross the renewal threshold, capped at 30 days
   * from issuance. Check expiry in the query because TTL cleanup is asynchronous.
   */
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

  /**
   * Revoke the current session and clear its browser cookie.
   */
  async function logout(request, response) {
    await revoke(request);
    response.clearCookie(COOKIE, options).sendStatus(204);
  }

  return { issue, requireSession, logout };
}
