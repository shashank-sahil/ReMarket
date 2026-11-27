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

  return {
    environment,
    mongoUri,
    databaseName,
    port,
    host: env.HOST ?? (environment === 'local' ? '127.0.0.1' : '0.0.0.0'),
  };
}
