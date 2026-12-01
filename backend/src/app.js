/**
 * Express application factory. It defines middleware order, the health check,
 * and the shared JSON response format for errors across API v1.
 */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import { ApiError } from './auth/errors.js';
import { accountRoutes } from './auth/routes.js';
import { listingRoutes } from './listings/routes.js';
import { storeRoutes } from './stores/routes.js';
import { uploadRoutes } from './uploads/routes.js';

/**
 * Assemble the HTTP application using the existing database and validated config.
 * The caller owns the listening socket and database connection lifecycle.
 */
export function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');

  /**
   * Allow credentialed browser requests from the configured frontend origin.
   * Answer its preflight requests and reject writes from other origins.
   */
  app.use('/api/v1', (request, response, next) => {
    const origin = request.get('Origin');
    response.vary('Origin').set('Cache-Control', 'no-store');
    if (origin === config.frontendOrigin) {
      response.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Expose-Headers': 'Retry-After',
      });
      if (request.method === 'OPTIONS') {
        return response.set({
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE',
          'Access-Control-Allow-Headers': 'Content-Type',
        }).sendStatus(204);
      }
    } else if (!['GET', 'HEAD'].includes(request.method)) {
      throw new ApiError(403, 'FORBIDDEN', 'Request origin is not allowed.');
    }
    next();
  });

  /**
   * Report that Express can serve requests. MongoDB connectivity is checked at startup.
   */
  app.get('/api/v1/health', (_request, response) => {
    response.json({ data: { status: 'ok' } });
  });

  // Mount only the image directory so the seller and product CSVs stay private.
  if (config.environment === 'local') {
    const fixtureImages = fileURLToPath(new URL('../assets/images/', import.meta.url));
    app.use('/api/v1/fixture-images', express.static(fixtureImages, {
      dotfiles: 'deny', index: false, redirect: false,
    }));
  }

  app.use('/api/v1', express.json({ limit: '16kb' }), cookieParser(),
    uploadRoutes(db, config), listingRoutes(db, config), storeRoutes(db, config), accountRoutes(db, config));
  /**
   * Send unmatched routes through the same error formatter as feature routes.
   */
  app.use(() => {
    throw new ApiError(404, 'NOT_FOUND', 'Route not found.');
  });

  /**
   * Translate known errors into API status codes and JSON. Log a request ID for
   * unexpected failures while returning a generic message to the client.
   */
  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    const requestId = randomUUID();
    if (error.type === 'entity.parse.failed') {
      error = new ApiError(400, 'VALIDATION_ERROR', 'Send a valid JSON body.');
    }
    if (error.type === 'entity.too.large') {
      error = new ApiError(413, 'BODY_TOO_LARGE', 'The request body is too large.');
    }
    if (!(error instanceof ApiError)) {
      console.error('Request failed', requestId, error.name);
      error = new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong. Try again.');
    }
    if (error.retryAfter) response.set('Retry-After', String(error.retryAfter));
    response.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        fields: error.fields,
        requestId,
      },
    });
  });

  return app;
}
