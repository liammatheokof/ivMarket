import { useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';
import { api, setApiToken, type AuthStatus, type AuthUser } from '../lib/api.ts';
import { supabaseBrowser } from '../lib/supabase.ts';

export function AuthGate({
  status,
  onAuthenticated,
}: {
  status: AuthStatus;
  onAuthenticated: (user: AuthUser) => void;
}) {
  const defaultTab = status.needsInitialSetup
    ? 'setup'
    : status.supabaseAuthReady
      ? 'supabase'
      : 'local';

  const [mode, setMode] = useState<'setup' | 'local' | 'supabase'>(defaultTab);
  const [email, setEmail] = useState(status.localAdminEmailHint || '');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'setup') {
        const res = await api.authSetupAdmin({ email, displayName, password });
        setApiToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'local') {
        const res = await api.authLogin({ email, password });
        setApiToken(res.token);
        onAuthenticated(res.user);
      } else {
        if (!supabaseBrowser) {
          throw new Error('Service de connexion non configuré.');
        }
        const { data, error: sbErr } = await supabaseBrowser.auth.signInWithPassword({
          email,
          password,
        });
        if (sbErr || !data.session?.access_token) {
          throw new Error(sbErr?.message || 'Identifiants incorrects.');
        }
        setApiToken(data.session.access_token);
        const me = await api.authMe();
        if (!me.authenticated) {
          setApiToken(null);
          throw new Error('Ce compte n’a pas encore de rôle back-office dans user_roles.');
        }
        onAuthenticated(me.user);
      }
    } catch (err) {
      setError((err as Error).message || 'Connexion impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F8] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden"
      >
        <div className="bg-[#0F172A] px-6 py-5 text-white">
          <div className="flex items-center justify-between">
            <span className="font-display font-bold text-lg tracking-tight">BabiSource</span>
            <Lock className="w-4 h-4 text-teal-400" />
          </div>
          <p className="text-xs text-slate-300 mt-1">
            Accès sécurisé au back-office dropshipping · Côte d’Ivoire (XOF)
          </p>
        </div>

        <div className="p-6 space-y-5">
          {(status.supabaseAuthReady || (status.localAdminConfigured && status.supabaseConfigured)) && (
            <div className="flex border-b border-slate-200 text-xs font-medium">
              {status.supabaseAuthReady && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('supabase');
                    setError(null);
                  }}
                  className={`pb-2.5 px-3 border-b-2 transition-colors ${
                    mode === 'supabase'
                      ? 'border-teal-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Connexion email
                </button>
              )}
              {status.localAdminConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('local');
                    setError(null);
                  }}
                  className={`pb-2.5 px-3 border-b-2 transition-colors ${
                    mode === 'local'
                      ? 'border-teal-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Admin local
                </button>
              )}
            </div>
          )}

          {mode === 'setup' && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-600 leading-relaxed">
                <strong>Configuration initiale</strong> : créez votre accès Super Administrateur sécurisé (haché{' '}
                <span className="font-mono">scrypt</span> côté serveur). Ce formulaire se verrouille automatiquement après
                validation.
              </p>
            </div>
          )}

          {mode === 'local' && status.envPasscodeActive && (
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3">
              Saisissez le mot de passe défini dans <span className="font-mono">ADMIN_PASSCODE</span> côté serveur.
            </p>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'setup' && (
              <label className="block text-xs font-medium text-slate-700">
                Nom complet
                <input
                  type="text"
                  required
                  minLength={2}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ex : Kouadio Jean-Marc"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </label>
            )}

            <label className="block text-xs font-medium text-slate-700">
              Email administrateur
              <input
                type="email"
                required={!status.envPasscodeActive}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@babisource.ci"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Mot de passe
              <input
                type="password"
                required
                minLength={mode === 'setup' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'setup' ? 'Minimum 8 caractères' : '••••••••'}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </label>

            {error && (
              <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              {loading
                ? 'Vérification...'
                : mode === 'setup'
                  ? 'Créer et ouvrir le back-office'
                  : 'Se connecter'}
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {!status.supabaseAuthReady && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Une fois les scripts SQL <span className="font-mono">001</span> et{' '}
              <span className="font-mono">002_auth_rbac_rls.sql</span> en ligne, la connexion{' '}
              <strong>Connexion email</strong> apparaîtra automatiquement ici.
            </p>
          )}
        </div>
      </motion.div>
    </div>
  );
}
