import { useCallback, useEffect, useState } from 'react';
import {
  Bike,
  LogOut,
  RefreshCw,
  MapPin,
  Phone,
  CheckCircle2,
  AlertTriangle,
  Camera,
  X,
  PackageCheck,
  Navigation,
} from 'lucide-react';
import {
  DELIVERY_FAILURE_REASON_LABELS,
  PAYMENT_METHOD_LABELS,
  ORDER_STATUS_LABELS,
  formatDateTime,
  formatXOF,
  type DeliveryFailureReason,
  type OrderStatus,
} from '../../shared/types.ts';
import { api, type AuthUser, type CourierPortalOverview } from '../lib/api.ts';
import { compressProductImage } from '../lib/imageOptimizer.ts';

export function CourierPortalView({
  user,
  onLogout,
  notify,
}: {
  user: AuthUser;
  onLogout: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [overview, setOverview] = useState<CourierPortalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modal Preuve de livraison
  const [deliverTargetId, setDeliverTargetId] = useState<string | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [confirmationCode, setConfirmationCode] = useState('');
  const [podNote, setPodNote] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  // C2 — encaissement à la livraison
  const [cashReceived, setCashReceived] = useState('');
  const [changeGiven, setChangeGiven] = useState('');
  const [cashRefused, setCashRefused] = useState(false);
  const [refusalReason, setRefusalReason] = useState('');

  // Modal Échec de livraison
  const [failTargetId, setFailTargetId] = useState<string | null>(null);
  const [failReason, setFailReason] = useState<DeliveryFailureReason>('NO_ANSWER');
  const [failNote, setFailNote] = useState('');
  const [rescheduledFor, setRescheduledFor] = useState('');
  const [markDisputed, setMarkDisputed] = useState(false);

  // C2 — montant dû lors de la livraison en cours de confirmation
  const deliverTarget = overview?.deliveries.find((d) => d.id === deliverTargetId) ?? null;
  const cashDueXof = deliverTarget?.delivery?.codAmountToCollectXof ?? 0;
  const cashReceivedNum = Number(cashReceived || 0);
  const changeGivenNum = Number(changeGiven || 0);
  const cashNetXof = Math.max(0, cashReceivedNum - changeGivenNum);
  const maxChangeXof = Math.max(0, cashReceivedNum - cashDueXof);
  const cashValid =
    cashDueXof <= 0
      ? cashReceivedNum === 0
      : cashRefused
        ? cashReceivedNum === 0 && refusalReason.trim().length >= 5
        : cashReceivedNum >= cashDueXof && changeGivenNum <= maxChangeXof;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.courierPortalOverview();
      setOverview(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleStatus = async (subOrderId: string, toStatus: 'PICKED_UP' | 'IN_TRANSIT') => {
    setBusyId(subOrderId);
    try {
      await api.courierUpdateStatus(subOrderId, { toStatus });
      notify('success', toStatus === 'PICKED_UP' ? 'Colis marqué récupéré.' : 'Course marquée en livraison.');
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handlePhotoChange = async (file: File | null) => {
    if (!file) {
      setPhotoDataUrl(null);
      return;
    }
    setCompressing(true);
    try {
      const compressed = await compressProductImage(file, 'image/webp', 1200, 0.8);
      setPhotoDataUrl(compressed.dataUrl);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmitDelivery = async () => {
    if (!deliverTargetId) return;
    setBusyId(deliverTargetId);
    try {
      const result = (await api.courierDeliverSubOrder(deliverTargetId, {
        recipientName: recipientName.trim(),
        confirmationCode: confirmationCode.trim(),
        note: podNote.trim(),
        photoDataUrl,
        cashReceivedXof: cashRefused ? 0 : Number(cashReceived || 0),
        changeGivenXof: cashRefused ? 0 : Number(changeGiven || 0),
        cashRefused,
        refusalReason: refusalReason.trim(),
      })) as {
        cash?: { netXof: number; refused: boolean; overLimit: boolean; courierBalanceAfterXof: number | null };
        receipt?: { number: string; amountXof: number; printUrl?: string } | null;
      };
      const cash = result.cash;
      if (cash && cash.netXof > 0) {
        notify(
          'success',
          `Livraison confirmée · ${formatXOF(cash.netXof)} encaissés (reçu ${result.receipt?.number ?? '—'})${
            cash.overLimit ? ' — plafond de caisse dépassé : remisez rapidement.' : ''
          }`
        );
      } else if (cash?.refused) {
        notify('success', 'Livraison confirmée · paiement refusé par le client (encaissement en attente).');
      } else {
        notify('success', 'Livraison confirmée avec preuve.');
      }
      setDeliverTargetId(null);
      setRecipientName('');
      setConfirmationCode('');
      setPodNote('');
      setPhotoDataUrl(null);
      setCashReceived('');
      setChangeGiven('');
      setCashRefused(false);
      setRefusalReason('');
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitFailure = async () => {
    if (!failTargetId) return;
    setBusyId(failTargetId);
    try {
      await api.courierReportFailure(failTargetId, {
        reason: failReason,
        note: failNote.trim(),
        rescheduledFor: rescheduledFor || null,
        markDisputed,
      });
      notify(
        'success',
        markDisputed
          ? 'Tentative enregistrée et course basculée en litige.'
          : 'Tentative de livraison enregistrée.'
      );
      setFailTargetId(null);
      setFailNote('');
      setRescheduledFor('');
      setMarkDisputed(false);
      await load();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F8] text-slate-900 flex flex-col">
      <header className="bg-[#0F172A] text-white border-b border-slate-800 sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-teal-600/20 border border-teal-500/40 flex items-center justify-center shrink-0">
              <Bike className="w-5 h-5 text-teal-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">
                {overview?.courier.name || 'Portail Livreur'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                Courses Abidjan · {user.displayName}
                {overview?.courier.vehicle ? ` · ${overview.courier.vehicle}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="p-2 rounded-md border border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              aria-label="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-700 bg-slate-800/70 text-xs font-medium text-rose-300 hover:bg-slate-800"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Quitter</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl w-full mx-auto px-4 py-5 space-y-5 flex-1">
        {error && (
          <div className="bg-white border border-rose-200 rounded-lg p-5 text-sm text-rose-700 space-y-1">
            <p className="font-semibold">Impossible de charger vos courses</p>
            <p className="text-xs text-slate-600">{error}</p>
          </div>
        )}

        {overview && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] text-slate-500">À collecter</p>
                <p className="text-xl font-semibold font-mono text-amber-700 mt-0.5">
                  {overview.kpis.toPickupCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] text-slate-500">En cours</p>
                <p className="text-xl font-semibold font-mono text-teal-700 mt-0.5">
                  {overview.kpis.inTransitCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] text-slate-500">Livrées aujourd’hui</p>
                <p className="text-xl font-semibold font-mono text-emerald-700 mt-0.5">
                  {overview.kpis.deliveredTodayCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                <p className="text-[11px] text-slate-500">Courses COD</p>
                <p className="text-xl font-semibold font-mono text-slate-900 mt-0.5">
                  {overview.kpis.codToCollectCount}
                </p>
              </div>
            </div>

            {overview.cash && (
              <div
                className={`rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-2 ${
                  overview.cash.isOverLimit
                    ? 'bg-red-50 border-red-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-slate-500 font-semibold">
                    Espèces que je détiens
                  </p>
                  <p className="font-mono text-lg font-bold text-slate-900">
                    {formatXOF(overview.cash.balanceXof)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {overview.cash.heldPaymentsCount} encaissement(s) non remis
                    {overview.cash.heldHours !== null ? ` · plus ancien : ${Math.round(overview.cash.heldHours)} h` : ''}
                    {' · plafond '}
                    {overview.cash.cashLimitXof > 0 ? formatXOF(overview.cash.cashLimitXof) : 'illimité'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    En poche avec mon fonds de caisse : {formatXOF(overview.cash.cashInHandsXof)}
                    {overview.cash.cashLimitXof > 0
                      ? ` · capacité restante ${formatXOF(overview.cash.capacityXof)}`
                      : ''}
                  </p>
                  {overview.cash.isSuspended && (
                    <p className="mt-1 text-[11px] font-semibold text-red-700">
                      Compte suspendu : {overview.cash.suspensionReason || 'remise de caisse attendue'} —
                      aucune nouvelle course cash ne vous sera confiée.
                    </p>
                  )}
                </div>
                <div className="text-right">
                  {overview.cash.isOverLimit ? (
                    <p className="text-[11px] font-semibold text-red-700">
                      Plafond dépassé de {formatXOF(overview.cash.overLimitXof)} — remisez au bureau.
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-500">Remise au bureau depuis le back-office.</p>
                  )}
                  {overview.cash.remittances[0] && (
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                      Dernier mouvement : {overview.cash.remittances[0].reference} (
                      {overview.cash.remittances[0].amountXof > 0 ? '+' : ''}
                      {formatXOF(overview.cash.remittances[0].amountXof)})
                    </p>
                  )}
                </div>
              </div>
            )}

            {overview.receipts.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Mes derniers reçus</h2>
                  <span className="text-[11px] text-slate-500">
                    {overview.receipts.length} reçu(s) · imprimables en 58 mm
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {overview.receipts.map((receipt) => (
                    <li key={receipt.number} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-slate-900">
                          {receipt.number}
                          {receipt.status === 'VOID' && (
                            <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-semibold">
                              annulé
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {receipt.orderReference} · {receipt.customerName} ·{' '}
                          {new Date(receipt.issuedAt).toLocaleString('fr-FR')} · code{' '}
                          <span className="font-mono">{receipt.verificationCode}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {formatXOF(receipt.amountPaidXof)}
                        </span>
                        <a
                          href={receipt.printUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Imprimer
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3">
              {overview.deliveries.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
                  Aucune course assignée pour le moment.
                </div>
              ) : (
                overview.deliveries.map((d) => {
                  const isBusy = busyId === d.id;
                  const statusLabel = ORDER_STATUS_LABELS[d.status as OrderStatus] || d.status;
                  return (
                    <div key={d.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900">
                              {d.reference}
                            </span>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              {statusLabel}
                            </span>
                            {d.returnPickupNeeded && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                Retour à récupérer
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-medium text-slate-900 mt-1">
                            {d.quantity}× {d.productNameSnapshot}{' '}
                            <span className="text-xs font-normal text-slate-500">({d.variantLabel})</span>
                          </p>
                        </div>
                        {d.delivery && d.delivery.codAmountToCollectXof > 0 && (
                          <div className="text-right shrink-0">
                            <p className="text-[10px] uppercase tracking-wide text-amber-700 font-semibold">
                              À encaisser COD
                            </p>
                            <p className="font-mono text-sm font-bold text-amber-800">
                              {formatXOF(d.delivery.codAmountToCollectXof)}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        {d.pickup && (
                          <div className="rounded-md bg-slate-50 border border-slate-200/80 p-3 space-y-1">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              1. Retrait boutique
                            </p>
                            <p className="font-semibold text-slate-900">{d.pickup.businessName}</p>
                            <p className="text-slate-600 flex items-start gap-1">
                              <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                              {d.pickup.commune} — {d.pickup.address}
                            </p>
                            <a
                              href={`tel:${d.pickup.phone}`}
                              className="inline-flex items-center gap-1 text-teal-700 font-mono font-medium"
                            >
                              <Phone className="w-3.5 h-3.5" /> {d.pickup.phone}
                            </a>
                          </div>
                        )}
                        {d.delivery && (
                          <div className="rounded-md bg-teal-50/40 border border-teal-200/70 p-3 space-y-1">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-teal-800">
                              2. Livraison client
                            </p>
                            <p className="font-semibold text-slate-900">{d.delivery.customerName}</p>
                            <p className="text-slate-700 flex items-start gap-1">
                              <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-teal-600" />
                              {d.delivery.commune} — {d.delivery.addressLandmark}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <a
                                href={`tel:${d.delivery.customerPhone}`}
                                className="inline-flex items-center gap-1 text-teal-700 font-mono font-medium"
                              >
                                <Phone className="w-3.5 h-3.5" /> {d.delivery.customerPhone}
                              </a>
                              <span className="text-[11px] text-slate-600">
                                {PAYMENT_METHOD_LABELS[d.delivery.paymentMethod]}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {d.deliveryAttempts > 0 && d.lastFailure && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                          {d.deliveryAttempts} tentative(s) — dernier motif :{' '}
                          <strong>{DELIVERY_FAILURE_REASON_LABELS[d.lastFailure.reason]}</strong>
                        </p>
                      )}

                      {d.disputeSummary && (
                        <p className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                          <strong>Litige :</strong> {d.disputeSummary.reason}
                          {d.disputeSummary.resolvedAt ? ' (résolu)' : ' — en cours'}
                        </p>
                      )}

                      {d.proofOfDelivery && (
                        <p className="text-[11px] text-emerald-700">
                          Reçu par <strong>{d.proofOfDelivery.recipientName}</strong> le{' '}
                          {formatDateTime(d.proofOfDelivery.capturedAt)}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {d.status === 'READY_FOR_PICKUP' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStatus(d.id, 'PICKED_UP')}
                            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            Colis collecté
                          </button>
                        )}
                        {d.status === 'PICKED_UP' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStatus(d.id, 'IN_TRANSIT')}
                            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
                          >
                            <Navigation className="w-3.5 h-3.5" />
                            En route vers le client
                          </button>
                        )}
                        {['PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(d.status) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setDeliverTargetId(d.id);
                              setRecipientName(d.delivery?.customerName || '');
                              setConfirmationCode('');
                              setPodNote('');
                              setPhotoDataUrl(null);
                              const due = d.delivery?.codAmountToCollectXof ?? 0;
                              setCashReceived(due > 0 ? String(due) : '');
                              setChangeGiven('');
                              setCashRefused(false);
                              setRefusalReason('');
                            }}
                            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Confirmer livraison
                          </button>
                        )}
                        {['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(d.status) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setFailTargetId(d.id);
                              setFailReason('NO_ANSWER');
                              setFailNote('');
                              setRescheduledFor('');
                              setMarkDisputed(false);
                            }}
                            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md border border-amber-300 bg-amber-50 text-amber-800 text-xs font-medium hover:bg-amber-100 disabled:opacity-50"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Signaler échec
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </main>

      {/* Modal Preuve de livraison */}
      {deliverTargetId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Preuve de livraison</h2>
              <button
                type="button"
                onClick={() => setDeliverTargetId(null)}
                className="p-1 rounded hover:bg-slate-100"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Nom du réceptionnaire
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Code client à 4 chiffres
              <input
                type="text"
                inputMode="numeric"
                maxLength={8}
                value={confirmationCode}
                onChange={(e) => setConfirmationCode(e.target.value)}
                placeholder="Ex. 4821"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tracking-widest"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Photo justificative (optionnel, compressée WebP)
              <div className="mt-1 flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-100">
                  <Camera className="w-3.5 h-3.5" />
                  {compressing ? 'Compression...' : photoDataUrl ? 'Photo prête' : 'Prendre / choisir photo'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handlePhotoChange(e.target.files?.[0] || null)}
                  />
                </label>
                {photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(null)}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    Retirer
                  </button>
                )}
              </div>
            </label>
            {/* C2 — encaissement des espèces à la livraison */}
            {cashDueXof > 0 ? (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-amber-900">Encaissement espèces</p>
                  <p className="font-mono text-sm font-bold text-amber-900">{formatXOF(cashDueXof)}</p>
                </div>
                <p className="text-[11px] text-amber-800">
                  À percevoir auprès du client. Le montant reçu entre dans votre caisse jusqu’à la remise au bureau.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Espèces reçues (FCFA)
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      disabled={cashRefused}
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-slate-700">
                    Monnaie rendue (FCFA)
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      disabled={cashRefused}
                      value={changeGiven}
                      onChange={(e) => setChangeGiven(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-600">Net encaissé</span>
                  <span className="font-mono font-semibold text-slate-900">{formatXOF(cashNetXof)}</span>
                </div>
                {!cashRefused && cashReceivedNum > 0 && cashReceivedNum < cashDueXof && (
                  <p className="text-[11px] font-medium text-red-700">
                    Insuffisant : {formatXOF(cashDueXof - cashReceivedNum)} manquants. Déclarez un refus avec motif
                    si le client ne paie pas.
                  </p>
                )}
                {!cashRefused && changeGivenNum > maxChangeXof && (
                  <p className="text-[11px] font-medium text-red-700">
                    Monnaie rendue supérieure au trop-perçu ({formatXOF(maxChangeXof)}).
                  </p>
                )}
                <label className="flex items-center gap-2 text-[11px] font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={cashRefused}
                    onChange={(e) => {
                      setCashRefused(e.target.checked);
                      if (e.target.checked) {
                        setCashReceived('');
                        setChangeGiven('');
                      } else {
                        setCashReceived(String(cashDueXof));
                      }
                    }}
                  />
                  Le client a refusé de payer
                </label>
                {cashRefused && (
                  <label className="block text-[11px] font-medium text-slate-700">
                    Motif du refus *
                    <textarea
                      required
                      rows={2}
                      minLength={5}
                      value={refusalReason}
                      onChange={(e) => setRefusalReason(e.target.value)}
                      placeholder="Ex. client absent, conteste le prix, paiera demain…"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
                Aucun encaissement à faire sur cette livraison.
                {deliverTarget?.delivery && deliverTarget.delivery.orderCashRemainingXof > 0
                  ? ` ${formatXOF(deliverTarget.delivery.orderCashRemainingXof)} restent dus sur la commande et seront encaissés à sa dernière livraison.`
                  : ''}
              </div>
            )}
            <label className="block text-xs font-medium text-slate-700">
              Remarque (optionnel)
              <input
                type="text"
                value={podNote}
                onChange={(e) => setPodNote(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="button"
              disabled={
                busyId === deliverTargetId ||
                compressing ||
                recipientName.trim().length < 2 ||
                confirmationCode.trim().length < 4 ||
                !cashValid
              }
              onClick={handleSubmitDelivery}
              className="w-full py-2.5 rounded-md bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
            >
              Valider la livraison
            </button>
          </div>
        </div>
      )}

      {/* Modal Échec de livraison */}
      {failTargetId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Signaler une tentative échouée</h2>
              <button
                type="button"
                onClick={() => setFailTargetId(null)}
                className="p-1 rounded hover:bg-slate-100"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Motif
              <select
                value={failReason}
                onChange={(e) => setFailReason(e.target.value as DeliveryFailureReason)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {Object.entries(DELIVERY_FAILURE_REASON_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Date de replanification (optionnel)
              <input
                type="date"
                value={rescheduledFor}
                onChange={(e) => setRescheduledFor(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Précision
              <textarea
                rows={2}
                value={failNote}
                onChange={(e) => setFailNote(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={markDisputed}
                onChange={(e) => setMarkDisputed(e.target.checked)}
              />
              Signaler en litige (DISPUTED) auprès de l’équipe SAV
            </label>
            <button
              type="button"
              disabled={busyId === failTargetId}
              onClick={handleSubmitFailure}
              className="w-full py-2.5 rounded-md bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50"
            >
              Enregistrer l’échec
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
