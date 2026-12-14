// The Express app, without starting a server. server.js listens on a port for
// local use; on Vercel, api/index.js hands this app to the serverless runtime.
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import routes from './routes.js';

const app = express();
const isProd = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
// Behind a reverse proxy - Vercel, or LiteSpeed/Passenger on cPanel - the real
// client address arrives in X-Forwarded-For. Trust one hop so the rate limiter
// keys on the real client instead of the proxy, and so express-rate-limit does
// not throw on the forwarded header.
if (process.env.VERCEL || isProd) app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(','),
  credentials: true,
}));
// The Product Studio save bundles the whole product (long text fields + the
// photo list + every Option) in one request, so it needs more than the tight
// default. This parser matches first and marks the body parsed; the 16kb
// parser below then skips it and still guards every other route.
app.use('/api/catalog/product-studio', express.json({ limit: '512kb' }));
app.use(express.json({ limit: '16kb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 120 }));
app.use('/api', routes);

// Self-hosted production (npm start after a build): serve the React app from
// the same origin. On Vercel the static files are served by Vercel itself.
// The cPanel release packages the combined storefront/admin build at the
// application root as dist/. Keep this relative to api/_src so the same
// package works regardless of the account's absolute home directory.
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
if (!process.env.VERCEL && existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// Errors are logged on the server; the client only gets a generic message in production.
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: isProd ? 'Internal server error' : err.message });
});

export default app;
