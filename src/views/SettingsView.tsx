import { useEffect, useState } from 'react';
import {
  RotateCcw,
  Copy,
  Check,
  Database,
  RefreshCw,
  SlidersHorizontal,
  Users,
  ScrollText,
  Save,
} from 'lucide-react';
import {
  ATTRIBUTION_MODE_LABELS,
  PAYMENT_METHOD_LABELS,
  type AttributionMode,
  type PaymentMethod,
  type RoleCode,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import { UsersRbacPanel } from '../components/settings/UsersRbacPanel.tsx';
import { AuditLogPanel } from '../components/settings/AuditLogPanel.tsx';

type SettingsTab = 'GENERAL' | 'USERS' | 'SUPABASE' | 'AUDIT';

const ALL_PAYMENT_METHODS: PaymentMethod[] = [
  'COD',
  'WAVE',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'MOOV_MONEY',
];

export function SettingsView({
  data,
  onRefresh,
  notify,
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('GENERAL');
  const [settings, setSettings] = useState(data.settings);
  const [saving, setSaving] = useState(false);
  const [sbInfo, setSbInfo] = useState<{
    status: string;
    url: string | null;
    bridgeActive: boolean;
    message: string;
    tablesFound: number;
    tablesExpected: number;
  } | null>(null);
  const [sbLoading, setSbLoading] = useState(false);
  const [copiedSql, setCopiedSql] = useState<'001' | '002' | '003' | '004' | '005' | null>(null);

  useEffect(() => {
    setSettings(data.settings);
  }, [data.settings]);

  const loadSbStatus = async () => {
    setSbLoading(true);
    try {
      const info = await api.supabaseStatus();
      setSbInfo(info);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSbLoading(false);
    }
  };

  useEffect(() => {
    loadSbStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopySql = async (file: '001' | '002' | '003' | '004' | '005') => {
    try {
      const { sql } = await api.supabaseSql(file);
      await navigator.clipboard.writeText(sql);
      setCopiedSql(file);
      notify(
        'success',
        file === '001'
          ? 'Migration 001 copiée. Exécutez-la en premier dans l\'éditeur SQL.'
          : file === '002'
            ? 'Migration 002 (RBAC + RLS strict) copiée. Exécutez-la après la migration 001.'
            : file === '003'
              ? 'Migration 003 (brands, variantes, Storage & RPC FOR UPDATE) copiée. Exécutez-la après 002.'
              : file === '004'
                ? 'Migration 004 (SAV, preuves, remboursements & rapprochements) copiée. Exécutez-la après 003.'
                : 'Migration 005 (Portails Fournisseurs/Livreurs & isolation RLS) copiée. Exécutez-la après 004.'
      );
      setTimeout(() => setCopiedSql(null), 2200);
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSyncSupabase = async (seedIfEmpty: boolean) => {
    setSbLoading(true);
    try {
      const res = await api.supabaseSync(seedIfEmpty);
      setSbInfo({ ...res, url: sbInfo?.url || null });
      notify(res.bridgeActive ? 'success' : 'error', res.message);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSbLoading(false);
    }
  };

  const handleSave = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      const updated = (await api.updateSettings(patch)) as typeof settings;
      setSettings(updated);
      notify('success', 'Paramètres enregistrés.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePaymentMethod = (method: PaymentMethod) => {
    const exists = settings.enabledPaymentMethods.includes(method);
    if (exists && settings.enabledPaymentMethods.length <= 1) {
      notify('error', 'Au moins un moyen de paiement doit rester actif.');
      return;
    }
    const next = exists
      ? settings.enabledPaymentMethods.filter((m) => m !== method)
      : [...settings.enabledPaymentMethods, method];
    setSettings({ ...settings, enabledPaymentMethods: next });
  };

  const handleSavePlatformAndPayments = () => {
    handleSave({
      platformName: settings.platformName.trim(),
      returnPolicyDays: Number(settings.returnPolicyDays),
      enabledPaymentMethods: settings.enabledPaymentMethods,
      mobileMoneyFeePct: settings.mobileMoneyFeePct,
    });
  };

  const handleResetDemo = async () => {
    try {
      await api.resetDemo();
      notify('success', 'Données de démonstration réinitialisées.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof SlidersHorizontal; badge?: string }> = [
    { id: 'GENERAL', label: 'Général', icon: SlidersHorizontal },
    { id: 'USERS', label: 'Utilisateurs & rôles', icon: Users },
    {
      id: 'SUPABASE',
      label: 'Base de connexion',
      icon: Database,
      badge: sbInfo ? `${sbInfo.tablesFound}/${sbInfo.tablesExpected}` : undefined,
    },
    {
      id: 'AUDIT',
      label: 'Journal d’audit',
      icon: ScrollText,
      badge: String(data.auditLogs.length),
    },
  ];

  return (
    <div className="space-y-6 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
            Paramètres, rôles & journal d’audit
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Configuration opérationnelle centralisée pour la Côte d’Ivoire (Africa/Abidjan · XOF · +225).
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetDemo}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Réinitialiser les données démo
        </button>
      </div>

      {/* Onglets */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex gap-1 min-w-max" aria-label="Sections des paramètres">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-teal-700 text-teal-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
                {tab.badge && (
                  <span
                    className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                      active ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Onglet Général */}
      {activeTab === 'GENERAL' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Règles du moteur dropshipping */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Règles du moteur de dropshipping
              </h2>

              <label className="block text-xs font-medium text-slate-700">
                Mode d’attribution par défaut
                <select
                  value={settings.defaultAttributionMode}
                  onChange={(e) =>
                    handleSave({ defaultAttributionMode: e.target.value as AttributionMode })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {Object.entries(ATTRIBUTION_MODE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Durée de validité par défaut d’une confirmation de stock (heures)
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={settings.defaultStockValidityHours}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultStockValidityHours: Number(e.target.value) })
                  }
                  onBlur={() =>
                    handleSave({ defaultStockValidityHours: settings.defaultStockValidityHours })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Règle frais de livraison multi-fournisseurs
                <select
                  value={settings.multiSupplierShippingRule}
                  onChange={(e) => handleSave({ multiSupplierShippingRule: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="PER_SUBORDER">
                    Par sous-commande / colis (réaliste au lancement)
                  </option>
                  <option value="GROUPED_FLAT">Forfait unique regroupé</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={settings.requireHumanValidationBeforeDispatch}
                  onChange={(e) =>
                    handleSave({ requireHumanValidationBeforeDispatch: e.target.checked })
                  }
                />
                Exiger validation humaine avant toute transmission fournisseur
              </label>
              {saving && <p className="text-xs text-slate-500">Enregistrement...</p>}
            </div>

            {/* Identité plateforme & retours */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Plateforme & politique commerciale
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Paramètres généraux utilisés sur le back-office et la boutique publique.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                  CI · XOF · +225
                </span>
              </div>

              <label className="block text-xs font-medium text-slate-700">
                Nom de la plateforme
                <input
                  type="text"
                  minLength={2}
                  maxLength={80}
                  value={settings.platformName}
                  onChange={(e) => setSettings({ ...settings, platformName: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Délai de retour client (jours)
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={settings.returnPolicyDays}
                  onChange={(e) =>
                    setSettings({ ...settings, returnPolicyDays: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs text-slate-600">
                <div>
                  <span className="text-slate-400">Fuseau horaire</span>
                  <p className="font-mono text-slate-800 mt-0.5">{settings.timezone}</p>
                </div>
                <div>
                  <span className="text-slate-400">Devise</span>
                  <p className="font-mono text-slate-800 mt-0.5">{settings.currency} (entiers)</p>
                </div>
              </div>
            </div>
          </div>

          {/* Moyens de paiement & frais Mobile Money */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Moyens de paiement & frais par transaction (%)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Activez les canaux acceptés au checkout et ajustez les frais Mobile Money pris en compte dans le résultat opérationnel.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={handleSavePlatformAndPayments}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50 shrink-0 self-start sm:self-auto"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Enregistrement...' : 'Enregistrer les paramètres'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {ALL_PAYMENT_METHODS.map((method) => {
                const enabled = settings.enabledPaymentMethods.includes(method);
                const feeValue = settings.mobileMoneyFeePct[method] ?? 0;
                return (
                  <div
                    key={method}
                    className={`rounded-md border p-3.5 space-y-3 transition-colors ${
                      enabled ? 'border-teal-700/60 bg-teal-50/20' : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => handleTogglePaymentMethod(method)}
                      />
                      <span>{PAYMENT_METHOD_LABELS[method]}</span>
                    </label>
                    <label className="block text-[11px] text-slate-600">
                      Frais (%)
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={20}
                        value={feeValue}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          setSettings({
                            ...settings,
                            mobileMoneyFeePct: {
                              ...settings.mobileMoneyFeePct,
                              [method]: Number.isFinite(nextVal) ? nextVal : 0,
                            },
                          });
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Note périmètre plateforme */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900">Périmètre opérationnel actif</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Le <strong>back-office SuperAdmin</strong>, le <strong>moteur de dropshipping multi-fournisseurs</strong> (CRM sans compte, catalogue multi-offres, attribution atomique, logistique Abidjan, comptabilité FCFA), la <strong>boutique publique client (avec commande invité)</strong> et les <strong>portails partenaires isolés</strong> (<span className="font-mono">/fournisseur</span> et <span className="font-mono">/livreur</span>) sont actifs et interconnectés.
            </p>
          </div>
        </div>
      )}

      {/* Onglet Utilisateurs & rôles */}
      {activeTab === 'USERS' && (
        <UsersRbacPanel
          currentUser={data.currentUser}
          activeDemoRole={settings.activeDemoRole}
          suppliers={data.suppliers}
          couriers={data.couriers}
          onChangeDemoRole={(role: RoleCode) => handleSave({ activeDemoRole: role })}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {/* Onglet connexion */}
      {activeTab === 'SUPABASE' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Database className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Base de données PostgreSQL
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {sbInfo ? sbInfo.message : 'Vérification du schéma...'}
                  {sbInfo?.url ? ` · ${sbInfo.url}` : ''}
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                sbInfo?.bridgeActive ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {sbInfo?.bridgeActive
                ? `Synchronisé (${sbInfo.tablesFound}/${sbInfo.tablesExpected})`
                : sbInfo
                  ? `En attente (${sbInfo.tablesFound}/${sbInfo.tablesExpected} tables)`
                  : '...'}
            </span>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Exécutez dans l’ordre <span className="font-mono text-slate-700">001</span>,{' '}
            <span className="font-mono text-slate-700">002</span>,{' '}
            <span className="font-mono text-slate-700">003</span>,{' '}
            <span className="font-mono text-slate-700">004</span>, puis{' '}
            <span className="font-mono text-slate-700">005_portals_rls_isolation.sql</span>{' '}
            dans votre éditeur SQL, puis cliquez sur « Vérifier la connexion ».
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleCopySql('001')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              {copiedSql === '001' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '001' ? '001 copiée' : 'Copier 001_babisource_schema.sql'}
            </button>
            <button
              type="button"
              onClick={() => handleCopySql('002')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-teal-700 bg-teal-50/40 text-xs font-medium text-teal-800 hover:bg-teal-50"
            >
              {copiedSql === '002' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '002' ? '002 copiée' : 'Copier 002_auth_rbac_rls.sql'}
            </button>
            <button
              type="button"
              onClick={() => handleCopySql('003')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-800 bg-slate-900/5 text-xs font-medium text-slate-900 hover:bg-slate-100"
            >
              {copiedSql === '003' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '003' ? '003 copiée' : 'Copier 003 (brands, RPC FOR UPDATE)'}
            </button>
            <button
              type="button"
              onClick={() => handleCopySql('004')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-800 bg-slate-900/5 text-xs font-medium text-slate-900 hover:bg-slate-100"
            >
              {copiedSql === '004' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '004' ? '004 copiée' : 'Copier 004 (SAV, remb., rapprochement)'}
            </button>
            <button
              type="button"
              onClick={() => handleCopySql('005')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-teal-700 bg-teal-50/40 text-xs font-medium text-teal-800 hover:bg-teal-50"
            >
              {copiedSql === '005' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '005' ? '005 copiée' : 'Copier 005 (Portails & RLS)'}
            </button>
            <button
              type="button"
              disabled={sbLoading}
              onClick={() => handleSyncSupabase(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sbLoading ? 'animate-spin' : ''}`} />
              Vérifier la connexion
            </button>
            <button
              type="button"
              disabled={sbLoading || sbInfo?.status !== 'connected'}
              onClick={() => handleSyncSupabase(true)}
              className="px-3 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
            >
              Initialiser la base (données Abidjan)
            </button>
          </div>
        </div>
      )}

      {/* Onglet Journal d'audit */}
      {activeTab === 'AUDIT' && <AuditLogPanel auditLogs={data.auditLogs} />}
    </div>
  );
}

