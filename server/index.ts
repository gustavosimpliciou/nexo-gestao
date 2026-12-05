import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db';
import { createApp } from './app';
import { seed } from './seed';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const prod = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 5180);

const db = openDb(process.env.NEXO_DB ?? join(root, 'data', 'nexo.db'));
seed(db);
const app = createApp(db, { secureCookies: process.env.COOKIE_SECURE === '1' });

if (prod) {
  const dist = join(root, 'dist');
  app.use(express.static(dist, { index: false }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
} else {
  // Em desenvolvimento, o Vite roda dentro do mesmo servidor (uma porta só).
  const { createServer } = await import('vite');
  const vite = await createServer({ root, server: { middlewareMode: true, hmr: { port: port + 1 } }, appType: 'spa' });
  // No Windows, arquivos bloqueados durante a gravação geram EBUSY no observador; não derrubar o servidor por isso.
  vite.watcher.on('error', (e) => console.warn('[vite] observador de arquivos:', e instanceof Error ? e.message : e));
  app.use(vite.middlewares);
}

app.listen(port, () => {
  console.log(`NEXO Gestão em http://localhost:${port}`);
});
