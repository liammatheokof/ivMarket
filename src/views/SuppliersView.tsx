import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Plus, Search, Phone, MessageSquare, CheckCircle2, Ban } from 'lucide-react';
import {
  ELEVATED_TABLE_CARD,
  buttonHover,
  buttonTap,
  tableRowHover,
} from '../lib/animations.ts';
import {
  OPERATING_MODE_LABELS,
  PAYMENT_METHOD_LABELS,
  formatDateTime,
  formatXOF,
  type PaymentMethod,
  type SupplierOperatingMode,
  type SupplierStatus,
} from '../../shared/types.ts';
import { api, type BootstrapPayload, type EnrichedSupplier } from '../lib/api.ts';
import { Drawer, Modal } from '../components/ModalDrawer.tsx';
import { StockStatusText, SupplierStatusText } from '../components/StatusText.tsx';
import { WhatsAppModal } from '../components/WhatsAppModal.tsx';

const COMMUNES_ABIDJAN = [
  'Adjamé',
  'Treichville',
  'Marcory',
  'Cocody',
  'Plateau',
  'Yopougon',
  'Abobo',
  'Koumassi',
  'Port-Bouët',
  'Bingerville',
];

export function SuppliersView({
  data,
  onRefresh,
  notify,
  initialSearch = '',
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
  initialSearch?: string;
}) {
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'MANUAL' | 'WHATSAPP_ASSISTED' | 'PENDING_VALIDATION' | 'SUSPENDED'>('ALL');
  const [search, setSearch] = useState(initialSearch);
  const [sortBy, setSortBy] = useState<'reliability_desc' | 'reliability_asc' | 'due_desc' | 'name_asc'>('reliability_desc');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [waSupplier, setWaSupplier] = useState<EnrichedSupplier | null>(null);
  const [noteContent, setNoteContent] = useState('');
  const [noteChannel, setNoteChannel] = useState<'INTERNAL' | 'PHONE' | 'WHATSAPP' | 'VISIT'>('PHONE');

  const [form, setForm] = useState({
    businessName: '',
    managerName: '',
    phonePrimary: '+225 ',
    whatsappNumber: '',
    address: '',
    commune: 'Adjamé',
    operatingMode: 'MANUAL' as SupplierOperatingMode,
    status: 'ACTIVE' as SupplierStatus,
    preparationDelayHours: 3,
    categoryIds: ['cat-acc'] as string[],
    paymentMethods: ['COD', 'WAVE'] as PaymentMethod[],
    paymentAccountRef: '',
    commercialTerms: '',
    hasContract: false,
  });
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data.suppliers.filter((s) => {
      if (filter === 'ACTIVE' && s.status !== 'ACTIVE') return false;
      if (filter === 'PENDING_VALIDATION' && s.status !== 'PENDING_VALIDATION' && s.status !== 'PROSPECT') return false;
      if (filter === 'SUSPENDED' && s.status !== 'SUSPENDED' && s.status !== 'INACTIVE') return false;
      if (filter === 'MANUAL' && s.operatingMode !== 'MANUAL') return false;
      if (filter === 'WHATSAPP_ASSISTED' && s.operatingMode !== 'WHATSAPP_ASSISTED') return false;
      if (!q) return true;
      return (
        s.businessName.toLowerCase().includes(q) ||
        s.managerName.toLowerCase().includes(q) ||
        s.commune.toLowerCase().includes(q) ||
        s.phonePrimary.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'reliability_desc') return b.reliability.rate - a.reliability.rate;
      if (sortBy === 'reliability_asc') return a.reliability.rate - b.reliability.rate;
      if (sortBy === 'due_desc') return b.dueBalanceXof - a.dueBalanceXof;
      return a.businessName.localeCompare(b.businessName, 'fr');
    });
  }, [data.suppliers, filter, search, sortBy]);

  const selected = useMemo(
    () => data.suppliers.find((s) => s.id === selectedId) || null,
    [data.suppliers, selectedId]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.createSupplier(form);
      notify('success', `Fournisseur « ${form.businessName} » enregistré sans compte utilisateur requis.`);
      setCreateOpen(false);
      setForm({
        businessName: '',
        managerName: '',
        phonePrimary: '+225 ',
        whatsappNumber: '',
        address: '',
        commune: 'Adjamé',
        operatingMode: 'MANUAL',
        status: 'ACTIVE',
        preparationDelayHours: 3,
        categoryIds: ['cat-acc'],
        paymentMethods: ['COD', 'WAVE'],
        paymentAccountRef: '',
        commercialTerms: '',
        hasContract: false,
      });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (sup: EnrichedSupplier, status: SupplierStatus) => {
    try {
      await api.updateSupplier(sup.id, { status });
      notify('success', `Statut de ${sup.businessName} mis à jour.`);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !noteContent.trim()) return;
    try {
      await api.addSupplierNote(selected.id, { content: noteContent.trim(), channel: noteChannel });
      setNoteContent('');
      notify('success', 'Note ajoutée à la fiche fournisseur.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const toggleArrayItem = <T extends string>(list: T[], item: T): T[] =>
    list.includes(item) ? list.filter((i) => i !== item) : [...list, item];

  const selectedOffers = selected ? data.offers.filter((o) => o.supplierId === selected.id) : [];
  const selectedOrders = selected ? data.subOrders.filter((s) => s.assignedSupplierId === selected.id) : [];
  const selectedComms = selected ? data.communications.filter((c) => c.supplierId === selected.id) : [];

  return (
    <div className="space-y-5 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Centre des fournisseurs</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Gérez vos commerçants d’Abidjan en mode Manuel ou WhatsApp assisté — aucun compte obligatoire.
          </p>
        </div>
        <motion.button
          type="button"
          onClick={() => setCreateOpen(true)}
          whileHover={buttonHover}
          whileTap={buttonTap}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 shadow-[0_10px_24px_-8px_rgba(15,118,110,0.5)] whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Ajouter un commerçant
        </motion.button>
      </div>

      {/* Filtres et recherche */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {[
            { id: 'ALL', label: `Tous (${data.suppliers.length})` },
            { id: 'ACTIVE', label: 'Actifs' },
            { id: 'MANUAL', label: 'Sans compte' },
            { id: 'WHATSAPP_ASSISTED', label: 'WhatsApp assisté' },
            { id: 'PENDING_VALIDATION', label: 'En validation' },
            { id: 'SUSPENDED', label: 'Suspendus' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                filter === tab.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full lg:w-auto">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Trier les fournisseurs"
            className="px-2.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 shrink-0"
          >
            <option value="reliability_desc">Fiabilité ↓</option>
            <option value="reliability_asc">Fiabilité ↑</option>
            <option value="due_desc">Solde dû ↓</option>
            <option value="name_asc">Nom A–Z</option>
          </select>
          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nom, responsable, commune, +225..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Tableau fournisseurs */}
      <div className={ELEVATED_TABLE_CARD}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-xs text-slate-500 font-medium">
                <th className="text-left px-5 py-3">Commerce</th>
                <th className="text-left px-4 py-3">Commune</th>
                <th className="text-left px-4 py-3">Mode</th>
                <th className="text-left px-4 py-3">Statut</th>
                <th className="text-right px-4 py-3">Offres</th>
                <th className="text-right px-4 py-3">Fiabilité</th>
                <th className="text-right px-4 py-3">Solde dû</th>
                <th className="text-right px-5 py-3">Contact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-500">
                    Aucun fournisseur ne correspond à ce filtre.
                  </td>
                </tr>
              ) : (
                filtered.map((sup) => (
                  <motion.tr
                    key={sup.id}
                    onClick={() => setSelectedId(sup.id)}
                    whileHover={tableRowHover}
                    className="cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900">{sup.businessName}</p>
                      <p className="text-xs text-slate-500">
                        {sup.code} · {sup.managerName}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">{sup.commune}</td>
                    <td className="px-4 py-3.5 text-xs text-slate-700 whitespace-nowrap">
                      {OPERATING_MODE_LABELS[sup.operatingMode]}
                    </td>
                    <td className="px-4 py-3.5">
                      <SupplierStatusText status={sup.status} />
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-tabular text-slate-700">
                      {sup.offerCount}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {(() => {
                        const rate = sup.reliability.rate;
                        const textCls =
                          rate >= 85 ? 'text-emerald-700' : rate >= 65 ? 'text-amber-700' : 'text-red-700';
                        const barCls =
                          rate >= 85 ? 'bg-emerald-500' : rate >= 65 ? 'bg-amber-500' : 'bg-red-500';
                        return (
                          <div className="inline-flex flex-col items-end gap-1 min-w-[78px]">
                            <span className={`font-mono font-tabular font-semibold text-xs ${textCls}`}>
                              {rate}%
                            </span>
                            <div className="w-16 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barCls}`}
                                style={{ width: `${Math.max(0, Math.min(100, rate))}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono text-slate-400">
                              {sup.reliability.delivered}/{sup.reliability.total} livr.
                            </span>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-tabular font-medium text-slate-900">
                      {formatXOF(sup.dueBalanceXof)}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={`tel:${sup.phonePrimary.replace(/\s+/g, '')}`}
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                          title={`Appeler ${sup.phonePrimary}`}
                          aria-label={`Appeler ${sup.businessName}`}
                        >
                          <Phone className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => setWaSupplier(sup)}
                          className="p-1.5 rounded border border-slate-200 text-teal-700 hover:bg-teal-50"
                          title="Message WhatsApp assisté"
                          aria-label={`Écrire sur WhatsApp à ${sup.businessName}`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </motion.tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tiroir détail fournisseur */}
      <Drawer
        open={!!selected}
        onClose={() => setSelectedId(null)}
        title={selected?.businessName || ''}
        subtitle={selected ? `${selected.code} · ${selected.commune} · ${OPERATING_MODE_LABELS[selected.operatingMode]}` : ''}
      >
        {selected && (
          <div className="space-y-6">
            {/* Actions rapides de statut */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <SupplierStatusText status={selected.status} />
                <span className="text-xs text-slate-400">·</span>
                <span className="text-xs text-slate-600">
                  Délai prép. : <strong className="font-mono">{selected.preparationDelayHours}h</strong>
                </span>
                <span className="text-xs text-slate-400">·</span>
                <span className="text-xs text-slate-600">
                  Contrat : {selected.hasContract ? 'Signé' : 'À régulariser'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {selected.status !== 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => handleStatusChange(selected, 'ACTIVE')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Valider & activer
                  </button>
                )}
                {selected.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => handleStatusChange(selected, 'SUSPENDED')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Suspendre
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWaSupplier(selected)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  WhatsApp
                </button>
              </div>
            </div>

            {/* Coordonnées & Finances */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500">Coordonnées & localisation</p>
                <p className="font-medium text-slate-900">{selected.managerName}</p>
                <p className="font-mono text-xs text-slate-700">{selected.phonePrimary}</p>
                {selected.phoneSecondary && (
                  <p className="font-mono text-xs text-slate-500">{selected.phoneSecondary}</p>
                )}
                <p className="text-xs text-slate-600">{selected.address}</p>
                <p className="text-xs text-slate-600">{selected.commune} · {selected.businessHours}</p>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500">Conditions & solde FCFA</p>
                <p className="text-xs text-slate-700">
                  Solde dû : <strong className="font-mono font-tabular text-amber-700">{formatXOF(selected.dueBalanceXof)}</strong>
                </p>
                <p className="text-xs text-slate-700">
                  Total réglé : <strong className="font-mono font-tabular text-slate-900">{formatXOF(selected.paidTotalXof)}</strong>
                </p>
                <p className="text-xs text-slate-700">
                  Fiabilité réelle : <strong className="font-mono">{selected.reliability.rate}%</strong> ({selected.reliability.confirmed} confirmées / {selected.reliability.rejected} refus)
                </p>
                <p className="text-xs text-slate-600">Compte : {selected.paymentAccountRef || 'Non renseigné'}</p>
                <p className="text-xs text-slate-600">{selected.commercialTerms || '—'}</p>
              </div>
            </div>

            {/* Offres rattachées */}
            <div className="pt-4 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900 mb-3">
                Offres rattachées au catalogue ({selectedOffers.length})
              </h3>
              {selectedOffers.length === 0 ? (
                <p className="text-xs text-slate-500">Aucune offre produit rattachée à ce commerçant.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                  {selectedOffers.map((o) => {
                    const prod = data.products.find((p) => p.id === o.productId);
                    return (
                      <div key={o.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">{prod?.name || o.productId}</p>
                          <p className="text-slate-500 font-mono font-tabular">
                            PA privé : {formatXOF(o.purchasePriceXof)} · P{o.priority} · Réf. {o.supplierReference}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <StockStatusText status={o.stockStatus} isStale={o.isStale} />
                          <p className="text-slate-500 font-mono font-tabular">{o.availableToSell} dispo</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Historique commandes & échanges */}
            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 gap-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Sous-commandes attribuées ({selectedOrders.length})
                </h3>
                {selectedOrders.length === 0 ? (
                  <p className="text-xs text-slate-500">Aucune sous-commande pour ce fournisseur.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {selectedOrders.map((sub) => (
                      <div key={sub.id} className="px-3.5 py-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-medium text-slate-900">{sub.reference}</span>
                        <span className="text-slate-600 truncate mx-2 flex-1">{sub.quantity}x {sub.productNameSnapshot}</span>
                        <span className="font-mono font-tabular text-slate-900">{formatXOF(sub.supplierTotalCostXof)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Journal des échanges & notes internes ({selected.notes.length + selectedComms.length})
                </h3>
                <form onSubmit={handleAddNote} className="flex flex-col sm:flex-row gap-2 mb-3">
                  <select
                    value={noteChannel}
                    onChange={(e) => setNoteChannel(e.target.value as typeof noteChannel)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="PHONE">Appel</option>
                    <option value="WHATSAPP">WhatsApp</option>
                    <option value="VISIT">Visite</option>
                    <option value="INTERNAL">Interne</option>
                  </select>
                  <input
                    type="text"
                    value={noteContent}
                    onChange={(e) => setNoteContent(e.target.value)}
                    placeholder="Consigner une info (horaires, stock annoncé, accord...)"
                    className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                  >
                    Ajouter
                  </button>
                </form>

                <div className="space-y-2">
                  {selectedComms.map((c) => (
                    <div key={c.id} className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs">
                      <p className="text-slate-500 font-mono mb-1">
                        {c.channel} · {formatDateTime(c.createdAt)} {c.replyCode ? `· Réponse : ${c.replyCode}` : ''}
                      </p>
                      <p className="text-slate-800 whitespace-pre-line">{c.message}</p>
                      {c.supplierReply && (
                        <p className="mt-1.5 text-teal-800 font-medium">Réponse commerçant : {c.supplierReply}</p>
                      )}
                    </div>
                  ))}
                  {selected.notes.map((n) => (
                    <div key={n.id} className="p-3 rounded-md bg-white border border-slate-200 text-xs">
                      <p className="text-slate-500 font-mono mb-1">
                        {n.channel} · {n.author} · {formatDateTime(n.createdAt)}
                      </p>
                      <p className="text-slate-800">{n.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* Modale création fournisseur sans compte */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Ajouter un fournisseur partenaire"
        subtitle="Fonctionne immédiatement même si le commerçant ne possède ni ordinateur, ni compte utilisateur."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Nom commercial *
              <input
                required
                type="text"
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                placeholder="Ex: Éts Diabaté Accessoires"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Nom du responsable *
              <input
                required
                type="text"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                placeholder="Ex: Issa Diabaté"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Téléphone principal (+225) *
              <input
                required
                type="text"
                value={form.phonePrimary}
                onChange={(e) => setForm({ ...form, phonePrimary: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Numéro WhatsApp (si différent)
              <input
                type="text"
                value={form.whatsappNumber}
                onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                placeholder="22507..."
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Commune *
              <select
                value={form.commune}
                onChange={(e) => setForm({ ...form, commune: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {COMMUNES_ABIDJAN.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Adresse / Repère physique *
              <input
                required
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Ex: Marché Forum, Allée C, Box 18"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Mode de fonctionnement
              <select
                value={form.operatingMode}
                onChange={(e) => setForm({ ...form, operatingMode: e.target.value as SupplierOperatingMode })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="MANUAL">Manuel (appel / SMS, zéro compte)</option>
                <option value="WHATSAPP_ASSISTED">WhatsApp assisté</option>
                <option value="DIGITAL_PORTAL">Portail digital (facultatif)</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Statut initial
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as SupplierStatus })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="ACTIVE">Actif (offres publiables)</option>
                <option value="PENDING_VALIDATION">En validation (offres bloquées)</option>
                <option value="PROSPECT">Prospect</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Délai de préparation (heures)
              <input
                type="number"
                min={1}
                max={72}
                value={form.preparationDelayHours}
                onChange={(e) => setForm({ ...form, preparationDelayHours: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Compte de règlement (Wave / OM / Espèces)
              <input
                type="text"
                value={form.paymentAccountRef}
                onChange={(e) => setForm({ ...form, paymentAccountRef: e.target.value })}
                placeholder="Ex: Wave 07 08 42 15 90"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">Catégories fournies</p>
            <div className="flex flex-wrap gap-2">
              {data.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setForm({ ...form, categoryIds: toggleArrayItem(form.categoryIds, cat.id) })}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    form.categoryIds.includes(cat.id)
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">Modes de règlement acceptés</p>
            <div className="flex flex-wrap gap-2">
              {(['COD', 'WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'MOOV_MONEY'] as PaymentMethod[]).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setForm({ ...form, paymentMethods: toggleArrayItem(form.paymentMethods, pm) })}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    form.paymentMethods.includes(pm)
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  {PAYMENT_METHOD_LABELS[pm]}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Conditions commerciales
            <textarea
              rows={2}
              value={form.commercialTerms}
              onChange={(e) => setForm({ ...form, commercialTerms: e.target.value })}
              placeholder="Ex: Paiement après livraison et encaissement effectif, retour défaut sous 48h."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={form.hasContract}
              onChange={(e) => setForm({ ...form, hasContract: e.target.checked })}
              className="rounded border-slate-300 text-teal-700"
            />
            Accord / contrat commercial signé et archivé
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
            >
              {submitting ? 'Enregistrement...' : 'Créer le fournisseur'}
            </button>
          </div>
        </form>
      </Modal>

      <WhatsAppModal
        open={!!waSupplier}
        onClose={() => setWaSupplier(null)}
        supplierId={waSupplier?.id || null}
        supplierName={waSupplier?.businessName || ''}
        initialTemplate="STOCK_CHECK"
        onLogged={onRefresh}
        notify={notify}
      />
    </div>
  );
}
