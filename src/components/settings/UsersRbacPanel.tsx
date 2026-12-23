import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  UserPlus,
  RefreshCw,
  KeyRound,
  ShieldCheck,
  ShieldOff,
  Check,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  formatDateTime,
  type RoleCode,
  type StaffUserAccount,
} from '../../../shared/types.ts';
import { api, type AuthUser } from '../../lib/api.ts';

const STAFF_ROLE_OPTIONS: RoleCode[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'CATALOG_MANAGER',
  'ORDER_OPERATOR',
  'FINANCE_MANAGER',
  'LOGISTICS_MANAGER',
  'CUSTOMER_SUPPORT',
  'SUPPLIER',
  'COURIER',
];

export function UsersRbacPanel({
  currentUser,
  activeDemoRole,
  suppliers = [],
  couriers = [],
  onChangeDemoRole,
  onRefresh,
  notify,
}: {
  currentUser?: AuthUser;
  activeDemoRole: RoleCode;
  suppliers?: Array<{ id: string; businessName: string; code: string; operatingMode: string }>;
  couriers?: Array<{ id: string; name: string; phone: string }>;
  onChangeDemoRole: (role: RoleCode) => void;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [users, setUsers] = useState<StaffUserAccount[]>([]);
  const [supabaseUsersLoaded, setSupabaseUsersLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Formulaire de création
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleCode>('ORDER_OPERATOR');
  const [supplierId, setSupplierId] = useState('');
  const [courierId, setCourierId] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);

  // Actions par ligne
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetPasswordUserId, setResetPasswordUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listUsers();
      setUsers(res.users);
      setSupabaseUsersLoaded(res.supabaseUsersLoaded);
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify('error', msg);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      notify('error', 'Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (role === 'SUPPLIER' && !supplierId) {
      notify('error', 'Sélectionnez le fournisseur rattaché à ce compte portail.');
      return;
    }
    if (role === 'COURIER' && !courierId) {
      notify('error', 'Sélectionnez le livreur rattaché à ce compte portail.');
      return;
    }
    setCreating(true);
    try {
      await api.createUser({
        displayName: displayName.trim(),
        email: email.trim(),
        role,
        password,
        supplierId: role === 'SUPPLIER' ? supplierId : null,
        courierId: role === 'COURIER' ? courierId : null,
      });
      notify('success', `Compte ${displayName.trim()} créé (${ROLE_LABELS[role]}).`);
      setDisplayName('');
      setEmail('');
      setRole('ORDER_OPERATOR');
      setSupplierId('');
      setCourierId('');
      setPassword('');
      setShowCreateForm(false);
      await loadUsers();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateUser = async (
    id: string,
    patch: { role?: RoleCode; isActive?: boolean; password?: string },
    successMessage: string
  ) => {
    setBusyId(id);
    try {
      const updated = await api.updateUser(id, patch);
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
      notify('success', successMessage);
      if (patch.password) {
        setResetPasswordUserId(null);
        setNewPassword('');
      }
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Comptes opérateurs réels */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Comptes opérateurs & rôles ({users.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Authentification réelle par mot de passe haché (scrypt) et rôles RBAC appliqués côté serveur.
              {supabaseUsersLoaded ? ' Comptes connexion email inclus.' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadUsers}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
            >
              {showCreateForm ? <X className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
              {showCreateForm ? 'Fermer' : 'Nouvel opérateur'}
            </button>
          </div>
        </div>

        {/* Formulaire de création */}
        {showCreateForm && (
          <form
            onSubmit={handleCreate}
            className="px-5 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <label className="block text-xs font-medium text-slate-700">
              Nom complet
              <input
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ex. Awa Koné"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              E-mail professionnel
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="awa@babisource.ci"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Rôle assigné
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as RoleCode)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {STAFF_ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Mot de passe (8+ car.)
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
              />
            </label>
            {role === 'SUPPLIER' && (
              <label className="block text-xs font-medium text-slate-700 md:col-span-2">
                Fournisseur rattaché (portail isolé)
                <select
                  required
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">— Choisir un fournisseur —</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.businessName} ({s.code}) — {s.operatingMode}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {role === 'COURIER' && (
              <label className="block text-xs font-medium text-slate-700 md:col-span-2">
                Livreur rattaché (portail isolé)
                <select
                  required
                  value={courierId}
                  onChange={(e) => setCourierId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">— Choisir un livreur —</option>
                  {couriers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={creating}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {creating ? 'Création...' : 'Créer le compte'}
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="px-5 py-3 bg-rose-50 border-b border-rose-200 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                <th className="text-left px-5 py-2.5">Utilisateur</th>
                <th className="text-left px-4 py-2.5">Rôle</th>
                <th className="text-left px-4 py-2.5">Source</th>
                <th className="text-left px-4 py-2.5">Statut</th>
                <th className="text-left px-4 py-2.5">Mise à jour</th>
                <th className="text-right px-5 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                    Chargement des comptes...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                    Aucun compte opérateur trouvé.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isEditable = !u.isPrimaryAdmin && u.authSource === 'local_admin';
                  const isBusy = busyId === u.id;
                  const isResetting = resetPasswordUserId === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-5 py-3">
                        <p className="text-xs font-semibold text-slate-900">{u.displayName}</p>
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5">{u.email}</p>
                        {isResetting && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <input
                              type="password"
                              minLength={8}
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Nouveau mot de passe (8+)"
                              className="w-48 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                            />
                            <button
                              type="button"
                              disabled={isBusy || newPassword.length < 8}
                              onClick={() =>
                                handleUpdateUser(
                                  u.id,
                                  { password: newPassword },
                                  `Mot de passe réinitialisé pour ${u.displayName}.`
                                )
                              }
                              className="px-2.5 py-1.5 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800 disabled:opacity-50"
                            >
                              Valider
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetPasswordUserId(null);
                                setNewPassword('');
                              }}
                              className="px-2 py-1.5 rounded-md border border-slate-300 text-[11px] text-slate-600 hover:bg-slate-100"
                            >
                              Annuler
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isEditable ? (
                          <select
                            disabled={isBusy}
                            value={u.role}
                            onChange={(e) =>
                              handleUpdateUser(
                                u.id,
                                { role: e.target.value as RoleCode },
                                `Rôle de ${u.displayName} mis à jour (${ROLE_LABELS[e.target.value as RoleCode]}).`
                              )
                            }
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 disabled:opacity-50"
                          >
                            {STAFF_ROLE_OPTIONS.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-xs font-medium text-slate-800">
                            {ROLE_LABELS[u.role] || u.role}
                          </span>
                        )}
                        {u.supplierId && (
                          <p className="text-[11px] text-teal-700 mt-0.5">
                            {suppliers.find((s) => s.id === u.supplierId)?.businessName || u.supplierId}
                          </p>
                        )}
                        {u.courierId && (
                          <p className="text-[11px] text-teal-700 mt-0.5">
                            {couriers.find((c) => c.id === u.courierId)?.name || u.courierId}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="text-xs text-slate-600">
                          {u.authSource === 'supabase'
                            ? 'Connexion email'
                            : u.isPrimaryAdmin
                              ? 'Principal (local)'
                              : 'Opérateur local'}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium ${
                            u.isActive ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {u.isActive ? (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5" /> Actif
                            </>
                          ) : (
                            <>
                              <ShieldOff className="w-3.5 h-3.5" /> Désactivé
                            </>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {u.isPrimaryAdmin ? '—' : formatDateTime(u.updatedAt)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        {isEditable ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setResetPasswordUserId(isResetting ? null : u.id);
                                setNewPassword('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              title="Réinitialiser le mot de passe"
                            >
                              <KeyRound className="w-3 h-3" />
                              Mot de passe
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleUpdateUser(
                                  u.id,
                                  { isActive: !u.isActive },
                                  u.isActive
                                    ? `Compte ${u.displayName} désactivé.`
                                    : `Compte ${u.displayName} réactivé.`
                                )
                              }
                              className={`px-2.5 py-1.5 rounded-md border text-[11px] font-medium disabled:opacity-50 ${
                                u.isActive
                                  ? 'border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-50'
                                  : 'border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {u.isActive ? 'Désactiver' : 'Réactiver'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {u.isPrimaryAdmin
                              ? 'Protégé'
                              : 'Géré via connexion email'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simulation RBAC pour tests de permissions */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Simulation de rôle (test des refus HTTP 403)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Session vérifiée : <strong>{currentUser?.email || '—'}</strong> (
            {currentUser?.authSource === 'supabase' ? 'Connexion email' : 'Admin local scrypt'}).
            Contrairement aux comptes réels ci-dessus, ce sélecteur permet uniquement au Super Admin de simuler un rôle inférieur dans l’interface.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {(Object.keys(ROLE_LABELS) as RoleCode[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChangeDemoRole(r)}
              className={`p-3 rounded-md border text-left transition-colors ${
                activeDemoRole === r
                  ? 'border-teal-700 bg-teal-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <p className="text-xs font-semibold text-slate-900">{ROLE_LABELS[r]}</p>
              <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                {ROLE_PERMISSIONS[r].join(', ')}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
