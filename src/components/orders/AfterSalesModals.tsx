import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Camera, Loader2 } from 'lucide-react';
import {
  ACTIVE_PAYMENT_METHODS,
  DELIVERY_FAILURE_REASON_LABELS,
  DISPUTE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  formatXOF,
  type Courier,
  type DeliveryFailureReason,
  type DisputeCategory,
  type Order,
  type PaymentMethod,
  type SupplierSubOrder,
} from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';
import { compressProductImage } from '../../lib/imageOptimizer.ts';
import { Modal } from '../ModalDrawer.tsx';

export function DeliveryFailureModal({
  sub,
  onClose,
  onSaved,
  notify,
}: {
  sub: SupplierSubOrder | null;
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [reason, setReason] = useState<DeliveryFailureReason>('NO_ANSWER');
  const [note, setNote] = useState('');
  const [rescheduledFor, setRescheduledFor] = useState('');
  const [feeXof, setFeeXof] = useState(0);
  const [markDisputed, setMarkDisputed] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sub) return;
    setSaving(true);
    try {
      await api.logDeliveryFailure(sub.id, {
        reason,
        note: note.trim(),
        rescheduledFor: rescheduledFor || null,
        feeXof: Math.max(0, Math.round(feeXof || 0)),
        markDisputed,
      });
      notify('success', `Échec de livraison enregistré sur ${sub.reference}.`);
      setNote('');
      setRescheduledFor('');
      setFeeXof(0);
      setMarkDisputed(false);
      onClose();
      onSaved();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!sub}
      onClose={onClose}
      title={`Signaler un échec de livraison — ${sub?.reference || ''}`}
      subtitle="Chaque tentative infructueuse est tracée avec son motif, sa date de report et son éventuel coût de course."
    >
      {sub && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block text-xs font-medium text-slate-700">
            Motif principal *
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as DeliveryFailureReason)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {Object.entries(DELIVERY_FAILURE_REASON_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Replanifier pour (optionnel)
              <input
                type="date"
                value={rescheduledFor}
                onChange={(e) => setRescheduledFor(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Frais de course perdue (FCFA)
              <input
                type="number"
                min={0}
                step={100}
                value={feeXof}
                onChange={(e) => setFeeXof(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Commentaire livreur / opérateur
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex : 2 appels sans réponse à 14h15 et 14h40."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={markDisputed}
              onChange={(e) => setMarkDisputed(e.target.checked)}
            />
            Basculer immédiatement cette sous-commande en litige (DISPUTED)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-amber-700 text-white text-xs font-medium hover:bg-amber-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Enregistrer la tentative
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function ProofOfDeliveryModal({
  sub,
  couriers,
  onClose,
  onSaved,
  notify,
}: {
  sub: SupplierSubOrder | null;
  couriers: Courier[];
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [recipientName, setRecipientName] = useState('');
  const [confirmationCode, setConfirmationCode] = useState('');
  const [courierId, setCourierId] = useState('');
  const [note, setNote] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);

  const handlePhotoChange = async (file: File | undefined) => {
    if (!file) return;
    setCompressing(true);
    try {
      const optimized = await compressProductImage(file, 'image/webp', 1200, 0.8);
      setPhotoDataUrl(optimized.dataUrl);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sub) return;
    setSaving(true);
    try {
      await api.submitProofOfDelivery(sub.id, {
        recipientName: recipientName.trim(),
        confirmationCode: confirmationCode.trim(),
        courierId: courierId || sub.courierId || couriers[0]?.id || null,
        note: note.trim(),
        photoDataUrl,
        markDelivered: ['PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(sub.status),
      });
      notify('success', `Preuve de livraison validée pour ${sub.reference}.`);
      setRecipientName('');
      setConfirmationCode('');
      setNote('');
      setPhotoDataUrl(null);
      onClose();
      onSaved();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!sub}
      onClose={onClose}
      title="Preuve & confirmation de livraison"
      subtitle="Le code à 4 chiffres empêche les clôtures fictives. Ajoutez le nom du réceptionnaire et une photo justificative si disponible."
    >
      {sub && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Code de remise attendu : <strong className="font-mono text-slate-900">{sub.deliveryConfirmationCode}</strong>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Nom du réceptionnaire *
              <input
                required
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Ex : Kouassi Awa"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Code de confirmation client *
              <input
                required
                type="text"
                value={confirmationCode}
                onChange={(e) => setConfirmationCode(e.target.value)}
                placeholder="Ex : 4821"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Livreur ayant remis le colis
            <select
              value={courierId || sub.courierId || couriers[0]?.id || ''}
              onChange={(e) => setCourierId(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">Photo / justificatif de remise (optionnel, compressée WebP)</span>
            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-md border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-700 cursor-pointer hover:bg-slate-100">
              {compressing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
              <span>{photoDataUrl ? 'Changer la photo justificative' : 'Joindre une photo de remise'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                className="hidden"
                onChange={(e) => handlePhotoChange(e.target.files?.[0])}
              />
            </label>
            {photoDataUrl && (
              <div className="flex items-center gap-3 pt-1">
                <img src={photoDataUrl} alt="Aperçu justificatif" className="w-16 h-16 rounded object-cover border border-slate-200" />
                <button
                  type="button"
                  onClick={() => setPhotoDataUrl(null)}
                  className="text-xs text-red-700 hover:underline"
                >
                  Retirer la photo
                </button>
              </div>
            )}
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Remarque (optionnel)
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex : Remis à la réception immeuble B."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving || compressing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Valider la preuve & livraison
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export type ReturnDisputeAction =
  | 'REQUEST_RETURN'
  | 'CONFIRM_RETURNED'
  | 'REJECT_RETURN'
  | 'OPEN_DISPUTE'
  | 'RESOLVE_DISPUTE';

const ACTION_TITLES: Record<ReturnDisputeAction, string> = {
  REQUEST_RETURN: 'Demander un retour client',
  CONFIRM_RETURNED: 'Confirmer la réception du retour',
  REJECT_RETURN: 'Refuser la demande de retour',
  OPEN_DISPUTE: 'Ouvrir un litige',
  RESOLVE_DISPUTE: 'Résoudre le litige',
};

export function ReturnDisputeModal({
  ctx,
  onClose,
  onSaved,
  notify,
}: {
  ctx: { sub: SupplierSubOrder; action: ReturnDisputeAction } | null;
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [condition, setCondition] = useState<'SEALED' | 'OPENED' | 'DAMAGED' | 'WRONG_ITEM'>('SEALED');
  const [disputeCategory, setDisputeCategory] = useState<DisputeCategory>('DAMAGED_PRODUCT');
  const [restockOffer, setRestockOffer] = useState(true);
  const [returnFeeXof, setReturnFeeXof] = useState(0);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [resolutionStatus, setResolutionStatus] = useState<'DELIVERED' | 'RETURNED' | 'CANCELLED' | 'COMPLETED'>('COMPLETED');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!ctx) return;
    setReason('');
    setCondition(ctx.sub.returnInfo?.condition || 'SEALED');
    setDisputeCategory(ctx.sub.disputeInfo?.category || 'DAMAGED_PRODUCT');
    setRestockOffer(ctx.action === 'CONFIRM_RETURNED');
    setReturnFeeXof(0);
    setPhotoDataUrl(null);
    setResolutionStatus('COMPLETED');
  }, [ctx]);

  const handlePhotoChange = async (file: File | undefined) => {
    if (!file) return;
    setCompressing(true);
    try {
      const optimized = await compressProductImage(file, 'image/webp', 1200, 0.8);
      setPhotoDataUrl(optimized.dataUrl);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setCompressing(false);
    }
  };

  const showFeeField =
    ctx?.action === 'CONFIRM_RETURNED' ||
    (ctx?.action === 'RESOLVE_DISPUTE' && resolutionStatus === 'RETURNED');
  const showRestockCheckbox =
    ctx?.action === 'CONFIRM_RETURNED' ||
    (ctx?.action === 'RESOLVE_DISPUTE' && resolutionStatus === 'RETURNED');
  const showPhotoField = ctx && ctx.action !== 'REJECT_RETURN';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ctx) return;
    setSaving(true);
    try {
      await api.submitSubOrderReturn(ctx.sub.id, {
        action: ctx.action,
        reason: reason.trim(),
        condition: ctx.action === 'REQUEST_RETURN' || ctx.action === 'CONFIRM_RETURNED' ? condition : undefined,
        disputeCategory: ctx.action === 'OPEN_DISPUTE' ? disputeCategory : undefined,
        restockOffer: showRestockCheckbox ? restockOffer : false,
        returnFeeXof: showFeeField ? Math.max(0, Math.round(returnFeeXof || 0)) : undefined,
        photoDataUrl: showPhotoField ? photoDataUrl : undefined,
        resolutionStatus: ctx.action === 'RESOLVE_DISPUTE' ? resolutionStatus : undefined,
      });
      notify('success', `${ACTION_TITLES[ctx.action]} enregistré pour ${ctx.sub.reference}.`);
      setReason('');
      setPhotoDataUrl(null);
      setReturnFeeXof(0);
      onClose();
      onSaved();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!ctx}
      onClose={onClose}
      title={ctx ? `${ACTION_TITLES[ctx.action]} — ${ctx.sub.reference}` : ''}
      subtitle="Chaque retour ou litige est historisé pour le suivi qualité et la finance."
    >
      {ctx && (
        <form onSubmit={handleSubmit} className="space-y-4">
          {ctx.action === 'REJECT_RETURN' && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Le refus clôture la demande de retour et remet la sous-commande au statut <strong>Clôturée (COMPLETED)</strong>. Le motif sera visible par le client dans le suivi.
            </div>
          )}

          {(ctx.action === 'REQUEST_RETURN' || ctx.action === 'CONFIRM_RETURNED') && (
            <label className="block text-xs font-medium text-slate-700">
              État du produit
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as typeof condition)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="SEALED">Neuf / scellé (emballage intact)</option>
                <option value="OPENED">Ouvert mais complet</option>
                <option value="DAMAGED">Endommagé / défectueux</option>
                <option value="WRONG_ITEM">Mauvaise référence / taille</option>
              </select>
            </label>
          )}

          {ctx.action === 'OPEN_DISPUTE' && (
            <label className="block text-xs font-medium text-slate-700">
              Catégorie du litige *
              <select
                value={disputeCategory}
                onChange={(e) => setDisputeCategory(e.target.value as DisputeCategory)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {Object.entries(DISPUTE_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
          )}

          {ctx.action === 'RESOLVE_DISPUTE' && (
            <label className="block text-xs font-medium text-slate-700">
              Statut de clôture du litige
              <select
                value={resolutionStatus}
                onChange={(e) => setResolutionStatus(e.target.value as typeof resolutionStatus)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="COMPLETED">Clôturer (livraison validée)</option>
                <option value="DELIVERED">Remettre en livrée</option>
                <option value="RETURNED">Marquer retournée</option>
                <option value="CANCELLED">Annuler la sous-commande</option>
              </select>
            </label>
          )}

          {showFeeField && (
            <label className="block text-xs font-medium text-slate-700">
              Frais de logistique retour (FCFA — comptabilisés en dépense)
              <input
                type="number"
                min={0}
                step={100}
                value={returnFeeXof}
                onChange={(e) => setReturnFeeXof(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          )}

          {showRestockCheckbox && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={restockOffer}
                onChange={(e) => setRestockOffer(e.target.checked)}
              />
              Réintégrer la quantité ({ctx.sub.quantity}) au stock vérifié du fournisseur
            </label>
          )}

          <label className="block text-xs font-medium text-slate-700">
            {ctx.action === 'RESOLVE_DISPUTE'
              ? 'Décision / justification de résolution *'
              : ctx.action === 'REJECT_RETURN'
                ? 'Motif du refus *'
                : 'Motif détaillé *'}
            <textarea
              required
              rows={3}
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                ctx.action === 'REJECT_RETURN'
                  ? 'Ex : Délai de retour dépassé ou produit consommé.'
                  : 'Décrivez précisément la situation et l’accord trouvé...'
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          {showPhotoField && (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">
                Photo justificative (optionnel, compressée WebP)
              </span>
              <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-md border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-700 cursor-pointer hover:bg-slate-100">
                {compressing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                <span>{photoDataUrl ? 'Changer la photo justificative' : 'Joindre une photo du colis / défaut'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  className="hidden"
                  onChange={(e) => handlePhotoChange(e.target.files?.[0])}
                />
              </label>
              {photoDataUrl && (
                <div className="flex items-center gap-3 pt-1">
                  <img src={photoDataUrl} alt="Preuve SAV" className="w-16 h-16 rounded object-cover border border-slate-200" />
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(null)}
                    className="text-xs text-red-700 hover:underline"
                  >
                    Retirer la photo
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving || compressing}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-white text-xs font-medium disabled:opacity-50 ${
                ctx.action === 'REJECT_RETURN'
                  ? 'bg-amber-700 hover:bg-amber-800'
                  : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Confirmer
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function QuickRefundModal({
  ctx,
  onClose,
  onSaved,
  notify,
}: {
  ctx: { order: Order; sub: SupplierSubOrder; maxRefundable: number } | null;
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [amountXof, setAmountXof] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('COD');
  const [paymentReference, setPaymentReference] = useState('');
  const [reason, setReason] = useState('');
  const [markSubOrderRefunded, setMarkSubOrderRefunded] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!ctx) return;
    const lineAmount = ctx.sub.unitPublicPriceXof * ctx.sub.quantity;
    setAmountXof(Math.min(ctx.maxRefundable, lineAmount > 0 ? lineAmount : ctx.maxRefundable));
    setMethod('COD'); // Espèces uniquement, y compris pour une commande historique.
    setPaymentReference('');
    setReason(ctx.sub.returnInfo?.reason || ctx.sub.disputeInfo?.reason || 'Remboursement suite à retour/litige validé');
    setMarkSubOrderRefunded(true);
  }, [ctx]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ctx) return;
    setSaving(true);
    try {
      const res = await api.createRefund({
        orderId: ctx.order.id,
        subOrderId: ctx.sub.id,
        amountXof: Math.round(amountXof),
        method,
        paymentReference: paymentReference.trim(),
        reason: reason.trim(),
        markSubOrderRefunded,
      });
      if (res.supplierAdjustmentRequired) {
        notify(
          'success',
          `Remboursement ${formatXOF(amountXof)} enregistré. Attention : le fournisseur avait déjà été réglé (${ctx.sub.settlementId}) — régularisation requise.`
        );
      } else {
        notify('success', `Remboursement de ${formatXOF(amountXof)} enregistré pour ${ctx.sub.reference}.`);
      }
      onClose();
      onSaved();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!ctx}
      onClose={onClose}
      title={ctx ? `Rembourser — ${ctx.sub.reference}` : ''}
      subtitle="Strictement plafonné au montant encaissé restant. Inscrit immédiatement au grand livre FCFA."
    >
      {ctx && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
            <p className="text-slate-700">
              Commande <strong>{ctx.order.reference}</strong> · Colis : {ctx.sub.quantity}× {ctx.sub.productNameSnapshot}
            </p>
            <p className="font-mono text-slate-900">
              Plafond remboursable : <strong>{formatXOF(ctx.maxRefundable)}</strong>
            </p>
          </div>
          {ctx.sub.settlementId && (
            <div className="flex items-start gap-2 p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Ce fournisseur a déjà été réglé (<strong>{ctx.sub.settlementId}</strong>). Pensez à déduire ce montant sur son prochain reversement.
              </span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Montant (FCFA) *
              <input
                required
                type="number"
                min={1}
                max={ctx.maxRefundable}
                value={amountXof}
                onChange={(e) => setAmountXof(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Canal de remboursement *
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {ACTIVE_PAYMENT_METHODS.map((k) => (
                  <option key={k} value={k}>{PAYMENT_METHOD_LABELS[k]}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Référence du reçu espèces *
            <input
              required
              type="text"
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="Ex : WV-RFD-90421"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Motif du remboursement *
            <input
              required
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={markSubOrderRefunded}
              onChange={(e) => setMarkSubOrderRefunded(e.target.checked)}
            />
            Passer la sous-commande au statut « Remboursée »
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Valider le remboursement
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
