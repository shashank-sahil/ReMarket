/**
 * Google OAuth handlers for sign-in and account linking. Google supplies the
 * verified identity, and ReMarket manages the resulting account and browser session.
 */
import { OAuth2Client } from 'google-auth-library';
import { ApiError } from './errors.js';
import { resolveIdentity } from './accounts.js';
import { cookieOptions, digest, token } from './sessions.js';

const COOKIE = 'remarket_google';
const LIFETIME = 10 * 60_000;

/**
 * Configure the Google client and return the handlers that start and complete OAuth.
 */
export function googleAuth(db, config, session) {
  const collection = db.collection('googleRequests');
  const client = config.google && new OAuth2Client(
    config.google.clientId, config.google.clientSecret, config.google.callbackUrl,
  );
  const options = cookieOptions(config);
  const frontendCallback = new URL('/auth/callback', config.frontendOrigin);

  /**
   * Create a short-lived OAuth attempt with state, a browser token, and a PKCE verifier.
   * For account linking, also record the session and account that initiated the flow.
   */
  async function start(request, response) {
    if (!client) throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'Google sign-in is unavailable.');
    const state = token();
    const browserToken = token();
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    await collection.insertOne({
      _id: digest(state),
      browserToken: digest(browserToken),
      codeVerifier,
      sessionId: request.sessionId ?? null,
      userId: request.user?._id ?? null,
      expiresAt: new Date(Date.now() + LIFETIME),
    });
    response.cookie(COOKIE, browserToken, { ...options, maxAge: LIFETIME });
    response.redirect(client.generateAuthUrl({
      scope: ['openid', 'email', 'profile'],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }));
  }

  /**
   * Consume the matching OAuth attempt, verify the linking session when applicable,
   * and exchange the authorization code using PKCE. Verify the Google ID token
   * before updating an account and redirecting back to the frontend.
   */
  async function callback(request, response) {
    const destination = new URL(frontendCallback);
    const { state, code } = request.query;
    const browserToken = request.cookies[COOKIE];
    response.clearCookie(COOKIE, options);

    try {
      if (!client || typeof state !== 'string' || typeof code !== 'string' || typeof browserToken !== 'string') {
        throw new Error('Invalid callback.');
      }
      const attempt = await collection.findOneAndDelete({
        _id: digest(state),
        browserToken: digest(browserToken),
        expiresAt: { $gt: new Date() },
      });
      if (!attempt) throw new Error('Invalid callback state.');

      if (attempt.sessionId) {
        const rawSession = request.cookies.remarket_session;
        const sessionId = typeof rawSession === 'string' ? digest(rawSession) : null;
        if (sessionId !== attempt.sessionId || !await db.collection('sessions').findOne({
          _id: sessionId, userId: attempt.userId, expiresAt: { $gt: new Date() },
        })) throw new Error('Linking session expired.');
      }

      const { tokens } = await client.getToken({ code, codeVerifier: attempt.codeVerifier });
      if (!tokens.id_token) throw new Error('Google did not return an identity.');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.google.clientId });
      const profile = ticket.getPayload();
      if (!profile?.sub) throw new Error('Google identity missing.');
      const user = await resolveIdentity(db, 'googleSubject', profile.sub, {
        fullName: profile.name ?? '',
        avatarUrl: profile.picture ?? null,
        email: profile.email ?? null,
        emailVerified: Boolean(profile.email && profile.email_verified === true),
      }, attempt.userId);
      if (!attempt.userId) await session.issue(request, response, user._id);
    } catch (error) {
      destination.searchParams.set('error', error instanceof ApiError ? error.code : 'GOOGLE_SIGN_IN_FAILED');
    }
    response.redirect(destination.href);
  }

  return { start, callback };
}
