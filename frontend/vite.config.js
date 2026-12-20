/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 */
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'odyssey-local-https-status',
      apply: 'serve',
      configureServer(server) {
        const { hmr, host } = server.config.server;
        if (host !== '127.0.0.1' || hmr?.protocol !== 'wss' || hmr.clientPort !== 18443) return;
        server.middlewares.use(async (req, res, next) => {
          if (req.method !== 'GET' || !['/setup/context.json', '/setup/status.json'].includes(req.url)) return next();
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'application/json');
          if (req.url === '/setup/context.json') return res.end(JSON.stringify({ project: null }));
          try {
            const cert = new X509Certificate(await readFile(resolve(homedir(), '.local/state/odyssey-working-https/localhost.crt')));
            if (!cert.checkHost('localhost')) throw new Error('localhost');
            res.end(JSON.stringify({ type: 'local', expires: new Date(cert.validTo).toISOString() }));
          } catch {
            res.statusCode = 404;
            res.end('{}');
          }
        });
      },
    },
  ],

  resolve: {
    alias: {
      '@odyssey/registry': resolve(frontendDir, 'src/registry.ts'),
    },
  },

  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
