import express from 'express';
import { z } from 'zod';
import {
  checkRateLimit,
  claimFirstAdmin,
  getLocalAdminEmail,
  isEnvPasscodeConfigured,
  isLocalAdminConfigured,
  issueLocalSessionToken,
  requireAuth,
  resetRateLimit,
  resolveAuthFromRequest,
  revokeLocalSessionTokenFromRequest,
  verifyLocalAdminCredentials,
} from '../middleware/auth.ts';
import { getSupabaseClient } from '../supabase.ts';

export const authRouter = express.Router();

authRouter.get('/status', async (_req, res) => {
  const supabaseConfigured = Boolean(getSupabaseClient());
  let supabaseAuthReady = false;
  if (supabaseConfigured) {
    const sb = getSupabaseClient()!;
    const { error, status } = await sb.from('user_roles').select('role_code').limit(0);
    supabaseAuthReady = !error && status < 400;
  }

  res.json({
    supabaseConfigured,
    supabaseAuthReady,
    localAdminConfigured: isLocalAdminConfigured(),
    envPasscodeActive: isEnvPasscodeConfigured(),
    localAdminEmailHint: getLocalAdminEmail(),
    needsInitialSetup: !isLocalAdminConfigured() && !supabaseAuthReady,
  });
});

authRouter.get('/me', async (req, res) => {
  const auth = await resolveAuthFromRequest(req);
  if (!auth) {
    res.status(401).json({ authenticated: false });
    return;
  }
  res.json({ authenticated: true, user: auth });
});

authRouter.post('/setup-admin', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    return;
  }
  const schema = z.object({
    email: z.string().email(),
    displayName: z.string().min(2).max(100),
    password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email valide, nom et mot de passe (min. 8 caractères) requis.' });
    return;
  }
  try {
    const rec = claimFirstAdmin(parsed.data.email, parsed.data.displayName, parsed.data.password);
    resetRateLimit(ip);
    const token = issueLocalSessionToken({
      userId: 'local-claimed-admin',
      email: rec.email,
      displayName: rec.displayName,
      role: 'SUPER_ADMIN',
    });
    res.status(201).json({
      token,
      user: {
        userId: 'local-claimed-admin',
        email: rec.email,
        displayName: rec.displayName,
        role: 'SUPER_ADMIN',
        effectiveRole: 'SUPER_ADMIN',
        authSource: 'local_admin',
      },
    });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Impossible de configurer le compte administrateur.' });
  }
});

authRouter.post('/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    return;
  }
  const schema = z.object({
    email: z.string().email().or(z.literal('')).optional().default(''),
    password: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Identifiants invalides.' });
    return;
  }
  if (!isLocalAdminConfigured()) {
    res.status(400).json({ error: 'Aucun compte administrateur local configuré.' });
    return;
  }
  const user = verifyLocalAdminCredentials(parsed.data.email, parsed.data.password);
  if (!user) {
    res.status(401).json({ error: 'Email ou mot de passe incorrect.' });
    return;
  }
  resetRateLimit(ip);
  const token = issueLocalSessionToken(user);
  res.json({
    token,
    user: {
      ...user,
      effectiveRole: user.role,
      authSource: 'local_admin',
    },
  });
});

authRouter.post('/logout', requireAuth, (req, res) => {
  revokeLocalSessionTokenFromRequest(req);
  res.json({ ok: true });
});
