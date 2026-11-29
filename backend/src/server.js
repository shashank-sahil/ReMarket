import { once } from 'node:events';
import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { setupDatabase } from './database/001-foundation.js';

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

  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    server.close(async () => {
      try {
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

start().catch((error) => {
  console.error(`Startup failed: ${error.message}`);
  process.exitCode = 1;
});
