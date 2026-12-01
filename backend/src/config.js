/**
 * Server configuration and environment validation. This module reads database,
 * HTTP, and authentication settings before the service opens a listening socket.
 */
/**
 * Validate environment settings and return the configuration used by the server.
 * Fixed OTP mode requires local operation and loopback API, frontend, and database hosts.
 */
export function loadConfig(env = process.env) {
  const environment = env.APP_ENV ?? 'local';
  if (!['local', 'staging', 'production'].includes(environment)) {
    throw new Error('APP_ENV must be local, staging, or production.');
  }

  const mongoUri = env.MONGODB_URI?.trim();
  if (!mongoUri || !/^mongodb(?:\+srv)?:\/\//.test(mongoUri)) {
    throw new Error('MONGODB_URI must be a MongoDB connection string.');
  }

  const databaseName = env.MONGODB_DATABASE?.trim();
  if (!databaseName || !/^[a-zA-Z0-9_-]{1,63}$/.test(databaseName)) {
    throw new Error('MONGODB_DATABASE must contain 1–63 letters, digits, underscores, or hyphens.');
  }

  const port = Number(env.PORT ?? '3001');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.');
  }

  const host = env.HOST ?? (environment === 'local' ? '127.0.0.1' : '0.0.0.0');
  const frontendOrigin = readOrigin(env.FRONTEND_ORIGIN, 'FRONTEND_ORIGIN', environment, 'http://localhost:5173');
  const localOtp = env.AUTH_LOCAL_OTP === 'true';
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'];
  if (localOtp && (environment !== 'local' || !loopback.includes(host)
      || !loopback.includes(new URL(frontendOrigin).hostname)
      || !/^mongodb:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/.test(mongoUri))) {
    throw new Error('AUTH_LOCAL_OTP requires local mode and loopback-only API, frontend, and database hosts.');
  }

  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const apiOrigin = environment === 'local' || googleClientId || googleClientSecret
    ? readOrigin(env.API_ORIGIN, 'API_ORIGIN', environment, 'http://localhost:' + port)
    : null;
  let google = null;
  if (googleClientId || googleClientSecret) {
    if (!googleClientId || !googleClientSecret) {
      throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
    }
    google = { clientId: googleClientId, clientSecret: googleClientSecret, callbackUrl: apiOrigin + '/api/v1/auth/google/callback' };
  }

  return {
    environment,
    mongoUri,
    databaseName,
    port,
    host,
    frontendOrigin,
    localImageOrigin: environment === 'local' ? apiOrigin : null,
    localOtp,
    google,
  };
}

/**
 * Accept a bare origin suitable for exact CORS matching and callback URLs.
 * Allow HTTP and default values only in local mode.
 */
function readOrigin(value, name, environment, localDefault) {
  const raw = value || (environment === 'local' ? localDefault : '');
  try {
    const url = new URL(raw);
    if (url.origin === raw && (url.protocol === 'https:' || (environment === 'local' && url.protocol === 'http:'))) {
      return url.origin;
    }
  } catch {
    // Report the variable name without printing its value.
  }
  throw new Error(name + ' must be an origin without a path or trailing slash. Use HTTPS outside local development.');
}
