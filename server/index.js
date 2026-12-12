import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApp } from './app.js';
import { createDatabase } from './db.js';
import { startScheduler } from './scheduler.js';

const PORT = Number(process.env.PORT || 3000);
const distDir = path.resolve('./dist');

async function main() {
  const db = await createDatabase();
  const app = createApp(db);

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: `API route not found: ${req.method} ${req.path}` });
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  startScheduler(db);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Valora Field App] Server running on http://localhost:${PORT} (DB: ${db.dialect}, TZ: ${process.env.TZ || 'Asia/Kolkata'})`);
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
