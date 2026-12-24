import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { isSupabaseActive, refreshSupabaseBridge } from './server/store.ts';
import { authRouter } from './server/routes/auth.ts';
import { systemRouter } from './server/routes/system.ts';
import { suppliersRouter } from './server/routes/suppliers.ts';
import { catalogRouter } from './server/routes/catalog.ts';
import { ordersRouter } from './server/routes/orders.ts';
import { logisticsRouter } from './server/routes/logistics.ts';
import { financeRouter } from './server/routes/finance.ts';
import { cashRouter } from './server/routes/cash.ts';
import { receiptsPublicRouter, receiptsRouter } from './server/routes/receipts.ts';
import { settingsRouter } from './server/routes/settings.ts';
import { storefrontRouter } from './server/routes/storefront.ts';
import { usersRouter } from './server/routes/users.ts';
import { portalsRouter } from './server/routes/portals.ts';
import { paymentsRouter, paymentsWebhookRouter } from './server/routes/payments.ts';
import { isPaymentsLegacyEnabled } from './server/lib/payments/index.ts';
import { proofsRouter } from './server/routes/proofs.ts';
import { assertProductionSecrets } from './server/lib/env.ts';
import { startScheduler } from './server/scheduler.ts';
import helmet from 'helmet';

const app = express();
app.disable('x-powered-by');
// Fait confiance au premier reverse proxy (configurable via TRUST_PROXY=0/1/2) pour un rate-limit fiable sur req.ip.
const trustProxyRaw = (process.env.TRUST_PROXY ?? '1').trim().toLowerCase();
const trustProxyValue =
  trustProxyRaw === 'false' || trustProxyRaw === '0'
    ? false
    : Number.isInteger(Number(trustProxyRaw)) && Number(trustProxyRaw) >= 0
      ? Number(trustProxyRaw)
      : 1;
app.set('trust proxy', trustProxyValue);
// Espèces uniquement : les passerelles de paiement sont archivées. Elles ne sont
// montées que si PAYMENTS_LEGACY=1 (diagnostic / relecture de flux historiques),
// voir docs/PAIEMENTS.md. En dehors de ce mode, /payments/* renvoie 404.
if (isPaymentsLegacyEnabled()) {
  // Webhooks paiement montés AVANT express.json() afin de conserver le corps brut pour HMAC.
  app.use('/api/v1/payments/webhooks', paymentsWebhookRouter);
}
app.use(express.json({ limit: '5mb' }));

// Monitoring : logging structuré JSON (une ligne par requête API, greppable
// et parsable par un agrégateur). Désactivable via LOG_REQUESTS=0.
app.use((req, res, next) => {
  if (process.env.LOG_REQUESTS === '0' || !req.path.startsWith('/api/')) {
    next();
    return;
  }
  const start = Date.now();
  res.on('finish', () => {
    const entry = {
      ts: new Date().toISOString(),
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Date.now() - start,
    };
    if (res.statusCode >= 500) {
      console.error(JSON.stringify({ level: 'error', ...entry }));
    } else if (res.statusCode >= 400) {
      console.warn(JSON.stringify({ level: 'warn', ...entry }));
    } else {
      console.log(JSON.stringify({ level: 'info', ...entry }));
    }
  });
  next();
});

// En-têtes de sécurité HTTP (pas de CORS wildcard sur API authentifiée).
// Production : helmet complet + CSP adaptée au SPA (polices Google Fonts,
// images produits externes/Supabase Storage, API Supabase en connect-src).
// Développement : CSP désactivée (le client HMR de Vite et les prévisualisations
// exigent des scripts/websockets non compatibles avec une CSP stricte) —
// seuls nosniff + Referrer-Policy sont posés, comme avant.
if (process.env.NODE_ENV === 'production') {
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          fontSrc: ["'self'", 'https:', 'data:'],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
          objectSrc: ["'none'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          connectSrc: ["'self'", 'https://*.supabase.co', 'wss://*.supabase.co'],
          workerSrc: ["'self'", 'blob:'],
          manifestSrc: ["'self'"],
          // À activer derrière un terminateur HTTPS (les navigateurs
          // l'ignorent sur les origines locales non sécurisées).
          upgradeInsecureRequests: null,
        },
      },
      // COEP bloquerait les images produits externes sans en-têtes CORP/CORS.
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      frameguard: { action: 'sameorigin' },
    })
  );
} else {
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
}

// Routeurs modulaires par domaine métier
app.use('/api/v1/storefront', storefrontRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1', systemRouter);
app.use('/api/v1/suppliers', suppliersRouter);
app.use('/api/v1', catalogRouter);
app.use('/api/v1', ordersRouter);
app.use('/api/v1', logisticsRouter);
app.use('/api/v1', financeRouter);
app.use('/api/v1', cashRouter);
app.use('/api/v1/public/receipts', receiptsPublicRouter);
app.use('/api/v1/receipts', receiptsRouter);
app.use('/api/v1/settings', settingsRouter);
app.use('/api/v1/users', usersRouter);
app.use('/api/v1/portals', portalsRouter);
if (isPaymentsLegacyEnabled()) {
  app.use('/api/v1/payments', paymentsRouter);
}
app.use('/api/v1/proofs', proofsRouter);

// Blocage explicite des anciens chemins publics de justificatifs
app.use('/uploads/proofs', (_req, res) => {
  res.status(403).json({ error: 'Accès direct aux justificatifs interdit. Utilisez la route authentifiée.' });
});

// Médias produits publics compressés (fallback local lorsque le bucket Supabase Storage n'est pas encore actif)
app.use('/uploads', express.static(path.resolve(process.cwd(), 'public/uploads'), {
  maxAge: '7d',
  fallthrough: true,
}));

// Compatibilité des URLs image héritées : les états persistés avant la
// migration JPG → WebP référencent encore d'anciens fichiers .jpg.
// Le fichier source porte le même nom en .webp — on le sert directement
// plutôt que de casser les images des déploiements existants.
app.use('/src/assets/images', (req, res, next) => {
  if (!req.path.endsWith('.jpg')) {
    next();
    return;
  }
  const webpName = `${path.basename(req.path, '.jpg')}.webp`;
  const candidates = [
    path.resolve(process.cwd(), 'src/assets/images', webpName),
    path.resolve(process.cwd(), 'dist/src/assets/images', webpName),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    next();
    return;
  }
  res.sendFile(found);
});

// Gestion centralisée des erreurs API
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint API introuvable.' });
});

function parseCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  const prefix = `${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function startServer() {
  // Échoue immédiatement (message explicite) si des secrets de session
  // obligatoires en production sont absents, au lieu de démarrer en mode dégradé.
  assertProductionSecrets();
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(parseCliArg('--port') || (isProd ? process.env.PORT : undefined) || 3000);
  const host = parseCliArg('--host') || '0.0.0.0';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, host, () => {
    console.log(`BabiSource server listening on http://${host}:${port} (supabaseActive=${isSupabaseActive()})`);
    // Jobs planifiés internes (sweep-stale quotidien, voir server/scheduler.ts)
    startScheduler();
    refreshSupabaseBridge(false)
      .then((info) => {
        if (info.status === 'not_configured') {
          console.log('Supabase non configuré — fonctionnement sur le stockage local.');
        } else if (info.status === 'connected') {
          console.log(`Supabase bridge connecté (active=${isSupabaseActive()}).`);
        } else {
          console.log(`Supabase bridge: ${info.message}`);
        }
      })
      .catch((err) => {
        console.warn('Supabase bridge check skipped on startup:', (err as Error).message);
      });
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
