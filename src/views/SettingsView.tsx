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
  GitBranch,
} from 'lucide-react';
import {
  ATTRIBUTION_MODE_LABELS,
  DEFAULT_ATTRIBUTION_RULES,
  PAYMENT_METHOD_LABELS,
  type AttributionMode,
  type AttributionRules,
  type AttributionWeights,
  type PaymentMethod,
  type RoleCode,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import { UsersRbacPanel } from '../components/settings/UsersRbacPanel.tsx';
import { AuditLogPanel } from '../components/settings/AuditLogPanel.tsx';

type SettingsTab = 'GENERAL' | 'RULES' | 'USERS' | 'SUPABASE' | 'AUDIT';

const WEIGHT_META: Array<{ key: keyof AttributionWeights; label: string; desc: string }> = [
  { key: 'stock', label: 'Stock vérifié & frais', desc: 'Privilégie les quantités vérifiées récemment.' },
  { key: 'reliability', label: 'Fiabilité historique', desc: 'Taux de confirmation et de livraison réussie.' },
  { key: 'priority', label: 'Priorité commerciale (P1/P2/P3)', desc: 'Avantage les fournisseurs contractuels prioritaires.' },
  { key: 'delay', label: 'Délai de préparation', desc: 'Récompense la rapidité de mise à disposition.' },
  { key: 'zone', label: 'Couverture géographique', desc: 'Bonus si la commune cliente est couverte.' },
  { key: 'margin', label: 'Marge unitaire', desc: 'Évite le biais prix d’achat le plus bas seul.' },
];

const WEIGHT_PRESETS: Array<{ label: string; desc: string; weights: AttributionWeights }> = [
  {
    label: 'Équilibré',
    desc: 'Défaut BabiSource',
    weights: { stock: 35, reliability: 25, priority: 15, delay: 10, zone: 5, margin: 10 },
  },
  {
    label: 'Fiabilité max',
    desc: 'Anti-rupture',
    weights: { stock: 35, reliability: 40, priority: 10, delay: 5, zone: 5, margin: 5 },
  },
  {
    label: 'Rapidité',
    desc: 'Express Abidjan',
    weights: { stock: 25, reliability: 20, priority: 10, delay: 25, zone: 15, margin: 5 },
  },
  {
    label: 'Marge',
    desc: 'Rentabilité',
    weights: { stock: 25, reliability: 20, priority: 10, delay: 10, zone: 5, margin: 30 },
  },
];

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
  const [rules, setRules] = useState<AttributionRules>(
    data.settings.attributionRules || DEFAULT_ATTRIBUTION_RULES
  );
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
  const [copiedSql, setCopiedSql] = useState<'001' | '002' | '003' | '004' | '005' | '006' | null>(null);

  useEffect(() => {
    setSettings(data.settings);
    setRules(data.settings.attributionRules || DEFAULT_ATTRIBUTION_RULES);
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

  const handleCopySql = async (file: '001' | '002' | '003' | '004' | '005' | '006') => {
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
                : file === '005'
                  ? 'Migration 005 (Portails Fournisseurs/Livreurs & isolation RLS) copiée. Exécutez-la après 004.'
                  : 'Migration 006 (durcissement RLS, bucket privé & tables manquantes) copiée. Exécutez-la après 005.'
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

  const totalWeight =
    rules.weights.stock +
    rules.weights.reliability +
    rules.weights.priority +
    rules.weights.delay +
    rules.weights.zone +
    rules.weights.margin;

  const handleSaveRules = () => {
    if (totalWeight <= 0) {
      notify('error', 'Au moins un critère doit avoir un poids supérieur à 0.');
      return;
    }
    handleSave({ attributionRules: rules });
  };

  const toggleExcludedSupplier = (supplierId: string) => {
    setRules((prev) => ({
      ...prev,
      excludedSupplierIds: prev.excludedSupplierIds.includes(supplierId)
        ? prev.excludedSupplierIds.filter((id) => id !== supplierId)
        : [...prev.excludedSupplierIds, supplierId],
    }));
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof SlidersHorizontal; badge?: string }> = [
    { id: 'GENERAL', label: 'Général', icon: SlidersHorizontal },
    {
      id: 'RULES',
      label: 'Règles d’attribution',
      icon: GitBranch,
      badge: rules.autoFailoverOnReject ? 'AUTO' : undefined,
    },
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
            <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-4">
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
            <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-4">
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
          <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-4">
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
          <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200">
            <h2 className="text-sm font-semibold text-slate-900">Périmètre opérationnel actif</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Le <strong>back-office SuperAdmin</strong>, le <strong>moteur de dropshipping multi-fournisseurs</strong> (CRM sans compte, catalogue multi-offres, attribution atomique, logistique Abidjan, comptabilité FCFA), la <strong>boutique publique client (avec commande invité)</strong> et les <strong>portails partenaires isolés</strong> (<span className="font-mono">/fournisseur</span> et <span className="font-mono">/livreur</span>) sont actifs et interconnectés.
            </p>
          </div>
        </div>
      )}

      {/* Onglet Configurateur de règles d'attribution */}
      {activeTab === 'RULES' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Pondération du moteur d’attribution multi-critères
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Les poids sont normalisés automatiquement sur 100 points lors du classement des fournisseurs.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs px-2 py-1 rounded bg-slate-100 text-slate-700">
                  Total : {totalWeight} pts
                </span>
                <button
                  type="button"
                  disabled={saving || totalWeight <= 0}
                  onClick={handleSaveRules}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Enregistrement…' : 'Enregistrer les règles'}
                </button>
              </div>
            </div>

            {/* Préréglages rapides */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-slate-500">Profils rapides :</span>
              {WEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setRules((prev) => ({ ...prev, weights: { ...preset.weights } }))}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs text-slate-800 transition-colors"
                >
                  <span className="font-medium">{preset.label}</span>
                  <span className="text-slate-400 ml-1">· {preset.desc}</span>
                </button>
              ))}
            </div>

            {/* Curseurs de poids */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {WEIGHT_META.map((item) => {
                const value = rules.weights[item.key];
                const normalizedPct = totalWeight > 0 ? Math.round((value / totalWeight) * 100) : 0;
                return (
                  <div key={item.key} className="p-3.5 rounded-md border border-slate-200 bg-slate-50/40 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">{item.label}</p>
                        <p className="text-[11px] text-slate-500">{item.desc}</p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded shrink-0">
                        {value} ({normalizedPct}%)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={5}
                      value={value}
                      onChange={(e) =>
                        setRules((prev) => ({
                          ...prev,
                          weights: { ...prev.weights, [item.key]: Number(e.target.value) },
                        }))
                      }
                      aria-label={`Poids ${item.label}`}
                      className="w-full accent-teal-700"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Automatisations & garde-fous */}
            <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Automatisations & garde-fous</h2>

              <label className="block space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">Seuil minimal de fiabilité fournisseur</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {rules.minReliabilityPct === 0 ? 'Désactivé' : `${rules.minReliabilityPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={95}
                  step={5}
                  value={rules.minReliabilityPct}
                  onChange={(e) =>
                    setRules((prev) => ({ ...prev, minReliabilityPct: Number(e.target.value) }))
                  }
                  className="w-full accent-teal-700"
                />
                <p className="text-[11px] text-slate-500">
                  Les fournisseurs avec un historique de livraison inférieur à ce seuil sont exclus du classement automatique.
                </p>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-md border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rules.autoFailoverOnReject}
                  onChange={(e) =>
                    setRules((prev) => ({ ...prev, autoFailoverOnReject: e.target.checked }))
                  }
                  className="mt-0.5 accent-teal-700"
                />
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Failover automatique sur rupture signalée
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Lorsqu’un fournisseur refuse une sous-commande, bascule automatiquement vers le meilleur candidat éligible (la confirmation de disponibilité reste obligatoire).
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-md border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rules.preferSameCommune}
                  onChange={(e) =>
                    setRules((prev) => ({ ...prev, preferSameCommune: e.target.checked }))
                  }
                  className="mt-0.5 accent-teal-700"
                />
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Bonus de proximité (même commune +5 pts)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Réduit les délais et le coût course en favorisant les commerçants situés dans la commune du client.
                  </p>
                </div>
              </label>
            </div>

            {/* Liste d'exclusion temporaire */}
            <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Exclusions temporaires du moteur auto
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cochez un fournisseur pour le retirer temporairement des recommandations automatiques (ex: congés, inventaire).
                  </p>
                </div>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                  {rules.excludedSupplierIds.length} exclu(s)
                </span>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-md">
                {data.suppliers.map((sup) => {
                  const excluded = rules.excludedSupplierIds.includes(sup.id);
                  return (
                    <label
                      key={sup.id}
                      className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                        excluded ? 'bg-amber-50/50' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={excluded}
                          onChange={() => toggleExcludedSupplier(sup.id)}
                          className="accent-amber-600"
                        />
                        <span className="font-medium text-slate-900 truncate">{sup.businessName}</span>
                        <span className="text-slate-400 shrink-0">{sup.commune}</span>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          sup.reliability.rate >= 85
                            ? 'text-emerald-700'
                            : sup.reliability.rate >= 65
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {sup.reliability.rate}%
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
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
        <div className="bg-white border border-slate-300/80 rounded-xl p-5 shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_22px_50px_-14px_rgba(15,23,42,0.25)] hover:border-teal-400/60 transition-all duration-200 space-y-4">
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
            <span className="font-mono text-slate-700">005</span>, puis{' '}
            <span className="font-mono text-slate-700">006_security_rls_hardening_and_missing_tables.sql</span>{' '}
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
              onClick={() => handleCopySql('006')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-emerald-700 bg-emerald-50/50 text-xs font-medium text-emerald-900 hover:bg-emerald-50"
            >
              {copiedSql === '006' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedSql === '006' ? '006 copiée' : 'Copier 006 (Durcissement RLS & tables)'}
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
      {activeTab === 'AUDIT' && <AuditLogPanel auditLogs={data.auditLogs} data={data} />}
    </div>
  );
}

