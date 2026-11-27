import { randomUUID } from 'node:crypto';
import express from 'express';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/v1/health', (_request, response) => {
    response.set('Cache-Control', 'no-store').json({ data: { status: 'ok' } });
  });

  app.use((_request, response) => {
    response.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: randomUUID(),
      },
    });
  });

  return app;
}
