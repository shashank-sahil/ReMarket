/**
 * Process entry point for Express. This file owns startup, the shared MongoDB
 * connection pool, and shutdown when the process receives a termination signal.
 */
import { once } from 'node:events';
import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { setupDatabase } from './database/001-foundation.js';
import { setupStores } from './database/002-stores.js';
import { setupListings } from './database/003-listings.js';
import { setupUploads } from './database/004-uploads.js';
import { cleanupUploads } from './uploads/uploads.js';

/**
 * Validate configuration, verify MongoDB is reachable, and apply database setup
 * before accepting HTTP requests. Close the database client if startup fails.
 */
async function start() {
  const config = loadConfig();
  let client;
  try {
    client = new MongoClient(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    await client.db(config.databaseName).command({ ping: 1 });
  } catch (error) {
    await client?.close();
    // Driver errors can contain connection details.
    throw new Error(`MongoDB connection failed (${error.name}). Check MONGODB_URI and MongoDB availability.`);
  }

  const db = client.db(config.databaseName);
  try {
    await setupDatabase(db);
    await setupStores(db);
    await setupListings(db);
    await setupUploads(db);
  } catch (error) {
    await client.close();
    throw new Error('MongoDB setup failed (' + error.name + '). Check database permissions and indexes.');
  }

  const app = createApp(db, config);
  const server = app.listen(config.port, config.host);

  try {
    await once(server, 'listening');
  } catch (error) {
    await client.close();
    throw new Error(`Cannot listen at ${config.host}:${config.port} (${error.code ?? error.name}).`);
  }

  console.info(`ReMarket API listening at http://${config.host}:${config.port} (${config.environment}).`);

  // Sweep local previews and released images once at startup and once per minute.
  let cleanup;
  let cleanupTimer;
  if (config.environment === 'local') {
    /** Run one cleanup pass at a time, including during a slow disk operation. */
    const sweep = () => {
      if (cleanup) return;
      cleanup = cleanupUploads(db).catch((error) => {
        console.error('Local upload cleanup failed:', error.name);
      }).finally(() => { cleanup = undefined; });
    };
    sweep();
    cleanupTimer = setInterval(sweep, 60_000);
    cleanupTimer.unref();
  }

  let stopping = false;
  /**
   * Stop accepting HTTP requests and let active requests finish before closing
   * the shared MongoDB client. Ignore repeated shutdown signals while draining.
   */
  function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(cleanupTimer);
    /**
     * Release the database connection pool after Express has stopped serving requests.
     */
    server.close(async () => {
      try {
        await cleanup;
        await client.close();
      } catch {
        console.error('Could not close the MongoDB client.');
        process.exitCode = 1;
      }
    });
  }

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/**
 * Report a startup failure and leave a nonzero exit status for the process runner.
 */
start().catch((error) => {
  console.error(`Startup failed: ${error.message}`);
  process.exitCode = 1;
});
