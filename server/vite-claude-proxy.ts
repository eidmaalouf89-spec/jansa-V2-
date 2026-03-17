/**
 * server/vite-claude-proxy.ts
 *
 * Vite plugin that proxies /api/claude/* requests to https://api.anthropic.com/v1/*
 * This avoids CORS issues when calling the Anthropic API from the browser.
 *
 * The plugin reads the x-api-key header from the client request and forwards it
 * to the Anthropic API. No API keys are stored server-side.
 */

import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'http';
import https from 'https';

const ANTHROPIC_HOST = 'api.anthropic.com';
const LOCAL_PREFIX = '/api/claude';

export function claudeProxyPlugin(): Plugin {
  return {
    name: 'claude-proxy',
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith(LOCAL_PREFIX)) {
          next();
          return;
        }

        // Map /api/claude/messages → /v1/messages
        const targetPath = '/v1' + req.url.slice(LOCAL_PREFIX.length);

        // Collect request body
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const body = Buffer.concat(chunks);

          const proxyReq = https.request(
            {
              hostname: ANTHROPIC_HOST,
              port: 443,
              path: targetPath,
              method: req.method || 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': (req.headers['x-api-key'] as string) || '',
                'anthropic-version': (req.headers['anthropic-version'] as string) || '2023-06-01',
                'Content-Length': body.length.toString(),
              },
            },
            (proxyRes) => {
              res.writeHead(proxyRes.statusCode || 500, {
                'Content-Type': proxyRes.headers['content-type'] || 'application/json',
                'Access-Control-Allow-Origin': '*',
              });
              proxyRes.pipe(res);
            },
          );

          proxyReq.on('error', (err) => {
            console.error('[claude-proxy] Error:', err.message);
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Proxy error: ' + err.message } }));
          });

          proxyReq.write(body);
          proxyReq.end();
        });
      });
    },
  };
}
