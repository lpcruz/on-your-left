import 'dotenv/config';
import { createServer } from 'http';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import sameOrigin from './middleware/sameOrigin.ts';
import apiRouter from './routes/api.ts';
import authRouter from './routes/auth.ts';
import webhookRouter from './routes/webhook.ts';
import internalRouter from './routes/internal.ts';
import { assertEncryptionConfig } from './lib/crypto.ts';

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '../..', 'frontend/dist');
const isProd = process.env.NODE_ENV === 'production';

// Fail closed: without a real secret anyone could forge a session cookie.
if (isProd && !process.env.JWT_SECRET) {
  console.error('❌ JWT_SECRET must be set in production');
  process.exit(1);
}
try {
  if (!assertEncryptionConfig() && isProd) {
    console.warn('⚠️  TOKEN_ENCRYPTION_KEY is not set — Strava tokens are being stored UNENCRYPTED');
  }
} catch (err) {
  console.error('❌', err instanceof Error ? err.message : String(err));
  process.exit(1);
}

// Heroku puts exactly one proxy in front of us. Without this, req.ip is the router's IP,
// so every user shares one rate-limit bucket; with it, req.ip is the real client.
app.set('trust proxy', 1);

app.use(helmet({
  // Enforced. Helmet's defaults already restrict scripts/styles to same-origin; we only widen
  // img-src for Strava profile photos. If a future change needs another origin, add it here.
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      imgSrc: ["'self'", 'data:', 'https:'], // Strava profile photos
      frameAncestors: ["'none'"],
    },
  },
}));

// In production the frontend is served from the same origin — no CORS needed for it.
// Keep CORS only for local dev.
if (!isProd) {
  app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
    methods: ['GET', 'POST', 'PATCH'],
  }));
}

app.use(express.json());
app.use(cookieParser());

// Browser-driven, cookie-authenticated routes only; the Strava webhook is server-to-server.
const csrfGuard = sameOrigin([
  process.env.FRONTEND_URL || 'http://localhost:5173',
  process.env.API_BASE || `http://localhost:${PORT}`,
]);

app.use('/api', csrfGuard, apiRouter);
app.use('/auth', csrfGuard, authRouter);
app.use('/webhook', webhookRouter);
app.use('/internal', internalRouter);

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Serve built frontend in production
if (isProd && existsSync(DIST)) {
  app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false }));
  app.use(express.static(DIST));
  app.get('/{*path}', (_req, res) => res.sendFile(join(DIST, 'index.html')));
}

const server = createServer(app);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🏃 project-pahina API running on port ${PORT}`);
});

server.on('error', (err: Error) => {
  console.error('❌ Server error:', err.message);
  process.exit(1);
});
