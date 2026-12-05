import express from 'express';
import type { DB } from './db';
import { authenticate } from './auth';
import { apiRouter } from './routes';

/** Aplicação HTTP sem a parte de interface (usada pelo servidor e pelos testes de API). */
export function createApp(db: DB, opts: { secureCookies?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(authenticate(db));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', apiRouter(db, { secureCookies: !!opts.secureCookies }));
  return app;
}
