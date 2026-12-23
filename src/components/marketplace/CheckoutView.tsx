import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  Home,
  Loader2,
  Minus,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { PAYMENT_METHOD_LABELS, formatXOF, type PaymentMethod } from '../../../shared/types.ts';
import {
  DELIVERY_SLOT_OPTIONS,
  StorefrontApiError,
  storefrontApi,
  validateIvoryCoastPhone,
  type CartItem,
  type DeliverySlot,
  type StorefrontCartQuote,
  type StorefrontCustomer,
  type StorefrontOrderReceipt,
  type StorefrontZone,
} from '../../lib/storefrontApi.ts';

type CheckoutStep = 1 | 2 | 3;

const QUICK_CASH_AMOUNTS = [5000, 10000, 15000, 20000, 25000, 50000, 100000];

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function CheckoutView({
  items,
  zones,
  paymentMethods,
  customer,
  selectedCommune,
  shippingRule,
  onSelectCommune,
  onUpdateQty,
  onRemoveItem,
  onSyncPrices,
  onRequireAuth,
  onBack,
  onOrderSuccess,
  onTrackOrder,
}: {
  items: CartItem[];
  zones: StorefrontZone[];
  paymentMethods: PaymentMethod[];
  customer: StorefrontCustomer | null;
  selectedCommune: string;
  shippingRule: 'PER_SUBORDER' | 'GROUPED_FLAT';
  onSelectCommune: (commune: string) => void;
  onUpdateQty: (productId: string, variantLabel: string, qty: number) => void;
  onRemoveItem: (productId: string, variantLabel: string) => void;
  onSyncPrices: (quote: StorefrontCartQuote) => void;
  onRequireAuth: (mode: 'login' | 'register') => void;
  onBack: () => void;
  onOrderSuccess: (receipt: StorefrontOrderReceipt) => void;
  onTrackOrder: (ref: string, phone: string) => void;
}) {
  const orderedMethods = useMemo(() => {
    const list = [...paymentMethods];
    // Priorité explicite au paiement en espèces à la livraison (COD)
    list.sort((a, b) => (a === 'COD' ? -1 : b === 'COD' ? 1 : 0));
    return list.length > 0 ? list : (['COD'] as PaymentMethod[]);
  }, [paymentMethods]);

  const [step, setStep] = useState<CheckoutStep>(1);
  const [customerName, setCustomerName] = useState(customer?.fullName || '');
  const [customerPhone, setCustomerPhone] = useState(customer?.phone || '+225 ');
  const [guestEmail, setGuestEmail] = useState('');
  const [commune, setCommune] = useState(
    selectedCommune || customer?.commune || zones[0]?.commune || 'Cocody'
  );
  const [addressLandmark, setAddressLandmark] = useState(customer?.defaultAddressLandmark || '');
  const [deliverySlot, setDeliverySlot] = useState<DeliverySlot>('ASAP');
  const [notes, setNotes] = useState('');

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    orderedMethods.includes('COD') ? 'COD' : orderedMethods[0]
  );
  const [cashMode, setCashMode] = useState<'EXACT' | 'CHANGE'>('EXACT');
  const [cashTenderedInput, setCashTenderedInput] = useState('');
  const [acceptDeliveryTerms, setAcceptDeliveryTerms] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<StorefrontOrderReceipt | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [quote, setQuote] = useState<StorefrontCartQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  useEffect(() => {
    if (selectedCommune && selectedCommune !== commune) {
      setCommune(selectedCommune);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCommune]);

  const itemsSignature = useMemo(
    () =>
      items
        .map((i) => `${i.productId}:${i.variantLabel}:${i.quantity}:${i.unitPriceXof}`)
        .join('|'),
    [items]
  );

  useEffect(() => {
    if (items.length === 0 || receipt) return;
    let cancelled = false;
    setQuoting(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await storefrontApi.getCartQuote({
          commune,
          items: items.map((i) => ({
            productId: i.productId,
            variantLabel: i.variantLabel,
            quantity: i.quantity,
            clientUnitPriceXof: i.unitPriceXof,
          })),
        });
        if (!cancelled) {
          setQuote(res);
          if (res.hasPriceChanges) {
            onSyncPrices(res);
          }
        }
      } catch {
        // Fallback local calculé si le devis momentané échoue
      } finally {
        if (!cancelled) setQuoting(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commune, itemsSignature, receipt]);

  const selectedZone = zones.find((z) => z.commune === commune) || zones[0];
  const fallbackSubtotal = items.reduce((s, i) => s + i.unitPriceXof * i.quantity, 0);
  const fallbackFee = selectedZone
    ? shippingRule === 'PER_SUBORDER'
      ? selectedZone.customerFeeXof * items.length
      : selectedZone.customerFeeXof
    : 2000;

  const subtotal = quote ? quote.subtotalXof : fallbackSubtotal;
  const deliveryFee = quote ? quote.deliveryFeeXof : fallbackFee;
  const total = quote ? quote.totalXof : fallbackSubtotal + fallbackFee;
  const parcelCount = quote ? quote.parcelCount : items.length;
  const hasBlockingIssues = quote?.hasBlockingIssues || false;

  const parsedCashTendered =
    paymentMethod === 'COD' && cashMode === 'CHANGE'
      ? Number(cashTenderedInput.replace(/[^\d]/g, '')) || 0
      : null;

  const changeDueXof =
    parsedCashTendered !== null && parsedCashTendered >= total ? parsedCashTendered - total : null;

  const slotLabel =
    DELIVERY_SLOT_OPTIONS.find((s) => s.value === deliverySlot)?.label || 'Dès que possible';

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setFormError(null);
  };

  const validateStep1 = (): boolean => {
    const errs: Record<string, string> = {};
    if (customerName.trim().length < 2) {
      errs.customerName = 'Saisissez votre nom complet (2 caractères minimum).';
    }
    const phoneCheck = validateIvoryCoastPhone(customerPhone);
    if (!phoneCheck.valid) {
      errs.customerPhone = 'Numéro ivoirien à 10 chiffres attendu (ex : 07 01 02 03 04).';
    }
    if (!commune || !zones.some((z) => z.commune === commune)) {
      errs.commune = 'Sélectionnez une commune desservie à Abidjan.';
    }
    if (addressLandmark.trim().length < 8) {
      errs.addressLandmark = 'Précisez votre quartier et un repère connu (8 caractères minimum).';
    }
    setFieldErrors(errs);
    setFormError(Object.keys(errs).length > 0 ? 'Vérifiez les champs de livraison en rouge.' : null);
    return Object.keys(errs).length === 0;
  };

  const validateStep2 = (): boolean => {
    const errs: Record<string, string> = {};
    if (!orderedMethods.includes(paymentMethod)) {
      errs.paymentMethod = 'Sélectionnez un mode de paiement valide.';
    }
    if (paymentMethod === 'COD' && cashMode === 'CHANGE') {
      if (!parsedCashTendered || parsedCashTendered < total) {
        errs.cashTenderedXof = `Indiquez au moins ${formatXOF(total)} ou choisissez « Montant exact ».`;
      } else if (parsedCashTendered > 2_000_000) {
        errs.cashTenderedXof = 'Montant trop élevé pour le rendu de monnaie.';
      }
    }
    setFieldErrors(errs);
    setFormError(Object.keys(errs).length > 0 ? 'Corrigez le mode de paiement avant de continuer.' : null);
    return Object.keys(errs).length === 0;
  };

  const handleNextStep = () => {
    if (step === 1 && validateStep1()) {
      setStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (step === 2 && validateStep2()) {
      setStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSubmitOrder = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (hasBlockingIssues) {
      setFormError('Un article de votre panier n’est plus disponible. Retirez-le pour continuer.');
      return;
    }
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    if (!validateStep2()) {
      setStep(2);
      return;
    }
    if (!acceptDeliveryTerms) {
      setFieldErrors({
        acceptDeliveryTerms: 'Confirmez vos coordonnées et votre disponibilité avant de valider.',
      });
      setFormError('Cochez la confirmation de disponibilité pour finaliser la commande.');
      return;
    }

    const normalizedPhone = validateIvoryCoastPhone(customerPhone).normalized || customerPhone;

    setSubmitting(true);
    try {
      const res = await storefrontApi.placeOrder({
        idempotencyKey: idempotencyKeyRef.current,
        customerName: customerName.trim(),
        customerPhone: normalizedPhone,
        ...(guestEmail.trim() ? { guestEmail: guestEmail.trim() } : {}),
        commune,
        addressLandmark: addressLandmark.trim(),
        deliverySlot,
        paymentMethod,
        cashTenderedXof: paymentMethod === 'COD' && cashMode === 'CHANGE' ? parsedCashTendered : null,
        notes: notes.trim(),
        acceptDeliveryTerms: true,
        items: items.map((i) => ({
          productId: i.productId,
          variantLabel: i.variantLabel,
          quantity: i.quantity,
        })),
      });
      setReceipt(res);
      onOrderSuccess(res);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof StorefrontApiError) {
        setFieldErrors(err.fieldErrors);
        setFormError(err.message);
        if (err.fieldErrors.customerName || err.fieldErrors.customerPhone || err.fieldErrors.commune || err.fieldErrors.addressLandmark) {
          setStep(1);
        } else if (err.fieldErrors.paymentMethod || err.fieldErrors.cashTenderedXof) {
          setStep(2);
        }
      } else {
        setFormError((err as Error).message || 'Impossible de valider votre commande.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard errors inside restricted iframes
    }
  };

  if (receipt) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="bg-white dark:bg-neutral-900 print:bg-white border border-slate-200 dark:border-neutral-800 print:border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-neutral-100 print:text-slate-900">
                Commande confirmée et transmise
              </h1>
              <p className="text-sm text-slate-600 dark:text-neutral-400 print:text-slate-600 mt-1">
                Référence{' '}
                <span className="font-mono font-semibold text-slate-900 dark:text-neutral-100 print:text-slate-900">
                  {receipt.reference}
                </span>{' '}
                · Nous vérifions la disponibilité avec nos partenaires avant le départ du livreur.
              </p>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-neutral-950 print:bg-slate-50 border border-slate-200 dark:border-neutral-800 print:border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-slate-500 dark:text-neutral-400">Code de confirmation à remettre au livreur</p>
              <div className="flex items-center gap-2 mt-1">
                <p className="font-mono text-2xl font-bold text-slate-900 dark:text-neutral-100 print:text-slate-900 tracking-wider">
                  {receipt.deliveryConfirmationCode}
                </p>
                <button
                  type="button"
                  onClick={() => handleCopyCode(receipt.deliveryConfirmationCode)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 print:hidden"
                >
                  {copiedCode ? <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedCode ? 'Copié' : 'Copier'}
                </button>
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-slate-500 dark:text-neutral-400">Livraison à domicile</p>
              <p className="font-medium text-slate-900 dark:text-neutral-100 print:text-slate-900">
                {receipt.commune} · {receipt.deliverySlotLabel || 'Dès que possible'}
              </p>
              {receipt.addressLandmark && (
                <p className="text-slate-600 dark:text-neutral-300">{receipt.addressLandmark}</p>
              )}
              {receipt.estimatedDelayLabel && (
                <p className="text-slate-500 dark:text-neutral-400">Délai estimé : {receipt.estimatedDelayLabel}</p>
              )}
            </div>
          </div>

          <div className="bg-slate-50/70 dark:bg-neutral-950/70 print:bg-slate-50 border border-slate-200 dark:border-neutral-800 print:border-slate-200 rounded-lg px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="text-slate-500 dark:text-neutral-400">Paiement : </span>
              <span className="font-semibold text-slate-900 dark:text-neutral-100 print:text-slate-900">
                {PAYMENT_METHOD_LABELS[receipt.paymentMethod]}
              </span>
              {receipt.paymentMethod === 'COD' &&
                typeof receipt.cashTenderedXof === 'number' &&
                typeof receipt.changeDueXof === 'number' && (
                  <p className="text-slate-600 dark:text-neutral-300 mt-0.5">
                    Billet prévu : <span className="font-mono font-tabular">{formatXOF(receipt.cashTenderedXof)}</span> ·
                    Monnaie à prévoir :{' '}
                    <span className="font-mono font-tabular font-semibold text-slate-900 dark:text-neutral-100">
                      {formatXOF(receipt.changeDueXof)}
                    </span>
                  </p>
                )}
            </div>
            <span className="text-slate-500 dark:text-neutral-400">
              {receipt.parcelCount} colis · Contact {receipt.customerPhoneMasked || 'enregistré'}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-neutral-800 text-sm">
            {receipt.items.map((item, idx) => (
              <div key={idx} className="py-2.5 flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-slate-900 dark:text-neutral-100 print:text-slate-900">{item.productName}</p>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    {item.variantLabel} · Qté {item.quantity}
                  </p>
                </div>
                <span className="font-mono font-tabular font-medium text-slate-900 dark:text-neutral-100 print:text-slate-900">
                  {formatXOF(item.lineTotalXof)}
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-200 dark:border-neutral-800 pt-4 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600 dark:text-neutral-400">
              <span>Sous-total articles</span>
              <span className="font-mono font-tabular">{formatXOF(receipt.subtotalXof)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-neutral-400">
              <span>Livraison à domicile ({receipt.commune})</span>
              <span className="font-mono font-tabular">{formatXOF(receipt.deliveryFeeChargedXof)}</span>
            </div>
            <div className="flex justify-between font-bold text-slate-900 dark:text-neutral-100 print:text-slate-900 text-base pt-2 border-t border-slate-100 dark:border-neutral-800">
              <span>Total à régler</span>
              <span className="font-mono font-tabular">{formatXOF(receipt.totalCustomerXof)}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2 print:hidden">
            <button
              type="button"
              onClick={() => onTrackOrder(receipt.reference, customerPhone)}
              className="flex-1 py-2.5 px-4 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500"
            >
              Suivre ma commande
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-md border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-sm font-medium text-slate-800 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800"
            >
              <Printer className="w-4 h-4" />
              Imprimer
            </button>
            <button
              type="button"
              onClick={onBack}
              className="py-2.5 px-4 rounded-md border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-sm font-medium text-slate-800 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800"
            >
              Boutique
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-xl p-8 space-y-3">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-neutral-100">Votre panier est vide</h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400">
            Ajoutez au moins un article du catalogue pour lancer une commande.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-2 px-5 py-2.5 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500"
          >
            Explorer le catalogue
          </button>
        </div>
      </div>
    );
  }

  const stepsMeta: Array<{ id: CheckoutStep; label: string }> = [
    { id: 1, label: 'Livraison' },
    { id: 2, label: 'Paiement' },
    { id: 3, label: 'Validation' },
  ];

  return (
    <div className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 w-fit"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Retour au catalogue
        </button>

        {/* Barre de progression sobre 3 étapes */}
        <nav aria-label="Étapes de commande" className="flex items-center gap-2 sm:gap-3">
          {stepsMeta.map((s, idx) => {
            const isDone = step > s.id;
            const isCurrent = step === s.id;
            return (
              <div key={s.id} className="flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  disabled={s.id > step}
                  onClick={() => s.id < step && setStep(s.id)}
                  className={`inline-flex items-center gap-2 text-xs font-medium transition-colors ${
                    isCurrent
                      ? 'text-slate-900 dark:text-neutral-100'
                      : isDone
                        ? 'text-teal-800 dark:text-teal-400 hover:underline'
                        : 'text-slate-400 dark:text-neutral-600 cursor-default'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[11px] font-mono ${
                      isCurrent
                        ? 'bg-slate-900 dark:bg-teal-600 text-white'
                        : isDone
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-200 dark:bg-neutral-800 text-slate-600 dark:text-neutral-400'
                    }`}
                  >
                    {isDone ? <Check className="w-3 h-3" /> : s.id}
                  </span>
                  <span>{s.label}</span>
                </button>
                {idx < stepsMeta.length - 1 && <span className="w-5 h-px bg-slate-300 dark:bg-neutral-700" />}
              </div>
            );
          })}
        </nav>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-neutral-100 tracking-tight">
          {step === 1 && 'Livraison à domicile (Abidjan)'}
          {step === 2 && 'Mode de paiement'}
          {step === 3 && 'Vérifiez et confirmez votre commande'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
          {customer ? (
            <>
              Connecté en tant que <strong className="text-slate-800 dark:text-neutral-200">{customer.fullName}</strong> ({customer.email}). Chaque article est confirmé avec nos partenaires avant départ du livreur.
            </>
          ) : (
            <>
              Commande rapide sans compte obligatoire — vous pourrez suivre vos colis avec votre référence et votre téléphone.{' '}
              <button
                type="button"
                onClick={() => onRequireAuth('login')}
                className="text-teal-800 dark:text-teal-400 font-medium hover:underline"
              >
                Déjà client ? Se connecter
              </button>
            </>
          )}
        </p>
      </div>

      {hasBlockingIssues && (
        <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-800 dark:text-red-300 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700 dark:text-red-400" />
          <span>
            Un article de votre panier n’est plus disponible. Retirez-le dans le récapitulatif à droite pour poursuivre la validation.
          </span>
        </div>
      )}

      <form onSubmit={handleSubmitOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start" noValidate>
        {/* Colonne principale : tunnel 3 étapes */}
        <div className="lg:col-span-7 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-6">
          {/* ÉTAPE 1 : LIVRAISON À DOMICILE */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100 dark:border-neutral-800">
                <Home className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">1. Coordonnées & adresse de livraison</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                  Nom complet *
                  <input
                    aria-invalid={Boolean(fieldErrors.customerName)}
                    aria-describedby={fieldErrors.customerName ? 'err-cname' : undefined}
                    type="text"
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      clearFieldError('customerName');
                    }}
                    placeholder="Ex : Aïssata Koné"
                    className={`mt-1 w-full rounded-md border px-3 py-2.5 text-sm text-slate-900 dark:text-neutral-100 bg-white dark:bg-neutral-950 placeholder:text-slate-400 dark:placeholder:text-neutral-500 ${
                      fieldErrors.customerName ? 'border-red-500 bg-red-50/40 dark:bg-red-950/30 aria-invalid' : 'border-slate-300 dark:border-neutral-700'
                    }`}
                  />
                  {fieldErrors.customerName && (
                    <span id="err-cname" role="alert">{fieldErrors.customerName}</span>
                  )}
                </label>

                <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                  Téléphone (Appel / WhatsApp) *
                  <input
                    aria-invalid={Boolean(fieldErrors.customerPhone)}
                    aria-describedby={fieldErrors.customerPhone ? 'err-cphone' : undefined}
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => {
                      setCustomerPhone(e.target.value);
                      clearFieldError('customerPhone');
                    }}
                    placeholder="+225 07 01 02 03 04"
                    className={`mt-1 w-full rounded-md border px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-neutral-100 bg-white dark:bg-neutral-950 placeholder:text-slate-400 dark:placeholder:text-neutral-500 ${
                      fieldErrors.customerPhone ? 'border-red-500 bg-red-50/40 dark:bg-red-950/30 aria-invalid' : 'border-slate-300 dark:border-neutral-700'
                    }`}
                  />
                  {fieldErrors.customerPhone ? (
                    <span id="err-cphone" role="alert">{fieldErrors.customerPhone}</span>
                  ) : (
                    <span className="block text-[11px] text-slate-400 dark:text-neutral-500 mt-1">
                      10 chiffres (01, 05, 07, 21, 25 ou 27)
                    </span>
                  )}
                </label>
              </div>

              {!customer && (
                <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                  E-mail (optionnel — pour reçu et suivi)
                  <input
                    aria-invalid={Boolean(fieldErrors.guestEmail)}
                    aria-describedby={fieldErrors.guestEmail ? 'err-gemail' : undefined}
                    type="email"
                    value={guestEmail}
                    onChange={(e) => {
                      setGuestEmail(e.target.value);
                      clearFieldError('guestEmail');
                    }}
                    placeholder="Ex : nom@exemple.ci"
                    className={`mt-1 w-full rounded-md border px-3 py-2.5 text-sm text-slate-900 dark:text-neutral-100 bg-white dark:bg-neutral-950 placeholder:text-slate-400 dark:placeholder:text-neutral-500 ${
                      fieldErrors.guestEmail ? 'border-red-500 bg-red-50/40 dark:bg-red-950/30 aria-invalid' : 'border-slate-300 dark:border-neutral-700'
                    }`}
                  />
                  {fieldErrors.guestEmail && (
                    <span id="err-gemail" role="alert">{fieldErrors.guestEmail}</span>
                  )}
                </label>
              )}

              <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                Commune de livraison (Abidjan) *
                <select
                  value={commune}
                  aria-invalid={Boolean(fieldErrors.commune)}
                  aria-describedby={fieldErrors.commune ? 'err-commune' : undefined}
                  onChange={(e) => {
                    setCommune(e.target.value);
                    onSelectCommune(e.target.value);
                    clearFieldError('commune');
                  }}
                  className={`mt-1 w-full rounded-md border bg-white dark:bg-neutral-950 px-3 py-2.5 text-sm text-slate-900 dark:text-neutral-100 ${
                    fieldErrors.commune ? 'border-red-500 bg-red-50/40 dark:bg-red-950/30 aria-invalid' : 'border-slate-300 dark:border-neutral-700'
                  }`}
                >
                  {zones.map((z) => (
                    <option key={z.id} value={z.commune}>
                      {z.commune} — {formatXOF(z.customerFeeXof)} ({z.estimatedDelayLabel})
                    </option>
                  ))}
                </select>
                {fieldErrors.commune && (
                  <span id="err-commune" role="alert">{fieldErrors.commune}</span>
                )}
              </label>

              <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                Quartier, adresse et repère connu *
                <input
                    aria-invalid={Boolean(fieldErrors.addressLandmark)}
                    aria-describedby={fieldErrors.addressLandmark ? 'err-addr' : undefined}
                  type="text"
                  value={addressLandmark}
                  onChange={(e) => {
                    setAddressLandmark(e.target.value);
                    clearFieldError('addressLandmark');
                  }}
                  placeholder="Ex : Angré 8e tranche, face à la pharmacie des Perles, portail noir"
                  className={`mt-1 w-full rounded-md border px-3 py-2.5 text-sm text-slate-900 dark:text-neutral-100 bg-white dark:bg-neutral-950 placeholder:text-slate-400 dark:placeholder:text-neutral-500 ${
                    fieldErrors.addressLandmark ? 'border-red-500 bg-red-50/40 dark:bg-red-950/30 aria-invalid' : 'border-slate-300 dark:border-neutral-700'
                  }`}
                />
                {fieldErrors.addressLandmark && (
                  <span id="err-addr" role="alert">{fieldErrors.addressLandmark}</span>
                )}
              </label>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700 dark:text-neutral-300">Créneau souhaité</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DELIVERY_SLOT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDeliverySlot(opt.value)}
                      className={`p-3 rounded-md border text-left transition-colors ${
                        deliverySlot === opt.value
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-teal-600 dark:bg-teal-600'
                          : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-slate-800 dark:text-neutral-200 hover:border-slate-500 dark:hover:border-neutral-500'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{opt.label}</span>
                      <span
                        className={`block text-[11px] mt-0.5 ${
                          deliverySlot === opt.value ? 'text-white/80' : 'text-slate-500 dark:text-neutral-400'
                        }`}
                      >
                        {opt.detail}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                Instructions pour le livreur (optionnel)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Étage, numéro de porte, personne à prévenir..."
                  className="mt-1 w-full rounded-md border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500"
                />
              </label>

              {formError && (
                <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  disabled={hasBlockingIssues}
                  onClick={handleNextStep}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-50"
                >
                  Choisir le paiement
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* ÉTAPE 2 : PAIEMENT (ESPÈCES À LA LIVRAISON PRIORITAIRE) */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100 dark:border-neutral-800">
                <Banknote className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">2. Mode de paiement</h2>
              </div>

              <div className="space-y-2.5">
                {orderedMethods.map((m) => {
                  const selected = paymentMethod === m;
                  const isCod = m === 'COD';
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m);
                        clearFieldError('paymentMethod');
                        clearFieldError('cashTenderedXof');
                      }}
                      className={`w-full p-4 rounded-md border text-left transition-colors flex items-start justify-between gap-3 ${
                        selected
                          ? 'border-slate-900 dark:border-teal-500 bg-slate-50 dark:bg-teal-950/30'
                          : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 hover:border-slate-500 dark:hover:border-neutral-500'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
                          {PAYMENT_METHOD_LABELS[m]}
                          {isCod && (
                            <span className="ml-2 text-[11px] font-medium text-teal-800 dark:text-teal-400">
                              Recommandé
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-neutral-400 mt-0.5">
                          {isCod
                            ? 'Payez en espèces directement au livreur après vérification de votre colis.'
                            : 'Aucun débit immédiat : les instructions vous sont transmises après confirmation de stock.'}
                        </p>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-full border shrink-0 mt-1 flex items-center justify-center ${
                          selected
                            ? 'border-slate-900 bg-slate-900 dark:border-teal-500 dark:bg-teal-500'
                            : 'border-slate-400 dark:border-neutral-600'
                        }`}
                      >
                        {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Module monnaie pour paiement en espèces */}
              {paymentMethod === 'COD' && (
                <div className="bg-slate-50 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-neutral-100">
                      Préparation de la monnaie (optionnel)
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-neutral-400 mt-0.5">
                      Indiquez avec quel billet vous paierez {formatXOF(total)} afin que le livreur prévoie la monnaie.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCashMode('EXACT');
                        setCashTenderedInput('');
                        clearFieldError('cashTenderedXof');
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                        cashMode === 'EXACT'
                          ? 'bg-slate-900 dark:bg-teal-600 text-white border-slate-900 dark:border-teal-600'
                          : 'bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-300 border-slate-300 dark:border-neutral-700 hover:border-slate-500'
                      }`}
                    >
                      J’ai le montant exact
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCashMode('CHANGE');
                        clearFieldError('cashTenderedXof');
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                        cashMode === 'CHANGE'
                          ? 'bg-slate-900 dark:bg-teal-600 text-white border-slate-900 dark:border-teal-600'
                          : 'bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-300 border-slate-300 dark:border-neutral-700 hover:border-slate-500'
                      }`}
                    >
                      J’aurai besoin de monnaie
                    </button>
                  </div>

                  {cashMode === 'CHANGE' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {QUICK_CASH_AMOUNTS.filter((amt) => amt >= total)
                          .slice(0, 4)
                          .map((amt) => (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => {
                                setCashTenderedInput(String(amt));
                                clearFieldError('cashTenderedXof');
                              }}
                              className={`px-2.5 py-1 rounded border text-xs font-mono font-tabular ${
                                parsedCashTendered === amt
                                  ? 'border-teal-700 dark:border-teal-500 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-300 font-semibold'
                                  : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-300 hover:border-slate-500'
                              }`}
                            >
                              {formatXOF(amt)}
                            </button>
                          ))}
                      </div>

                      <label className="block text-xs font-medium text-slate-700 dark:text-neutral-300">
                        Billet ou montant remis (FCFA)
                        <input
                          type="number"
                          inputMode="numeric"
                          min={total}
                          step={500}
                          value={cashTenderedInput}
                          onChange={(e) => {
                            setCashTenderedInput(e.target.value);
                            clearFieldError('cashTenderedXof');
                          }}
                          placeholder={`Minimum ${total}`}
                          className={`mt-1 w-full sm:w-56 rounded-md border bg-white dark:bg-neutral-900 px-3 py-2 text-sm font-mono font-tabular text-slate-900 dark:text-neutral-100 ${
                            fieldErrors.cashTenderedXof ? 'border-red-500' : 'border-slate-300 dark:border-neutral-700'
                          }`}
                        />
                        {fieldErrors.cashTenderedXof && (
                          <span className="block text-[11px] text-red-700 dark:text-red-400 mt-1">
                            {fieldErrors.cashTenderedXof}
                          </span>
                        )}
                      </label>

                      {changeDueXof !== null && (
                        <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                          Monnaie à prévoir par le livreur :{' '}
                          <span className="font-mono font-tabular font-bold">{formatXOF(changeDueXof)}</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {formError && (
                <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-md border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-medium text-slate-800 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Modifier la livraison
                </button>
                <button
                  type="button"
                  disabled={hasBlockingIssues}
                  onClick={handleNextStep}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-50"
                >
                  Vérifier la commande
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* ÉTAPE 3 : RÉCAPITULATIF & VALIDATION FINALE */}
          {step === 3 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100 dark:border-neutral-800">
                <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">3. Validation finale</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-neutral-100">Livraison à domicile</span>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="text-teal-800 dark:text-teal-400 hover:underline font-medium"
                    >
                      Modifier
                    </button>
                  </div>
                  <p className="text-slate-900 dark:text-neutral-100 font-medium">{customerName}</p>
                  <p className="font-mono text-slate-600 dark:text-neutral-400">
                    {validateIvoryCoastPhone(customerPhone).normalized || customerPhone}
                  </p>
                  <p className="text-slate-600 dark:text-neutral-400">
                    {commune} — {addressLandmark}
                  </p>
                  <p className="text-slate-500 dark:text-neutral-500">Créneau : {slotLabel}</p>
                  {notes.trim() && <p className="text-slate-500 dark:text-neutral-500 italic">Note : {notes.trim()}</p>}
                </div>

                <div className="p-4 rounded-lg bg-slate-50 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-neutral-100">Paiement</span>
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="text-teal-800 dark:text-teal-400 hover:underline font-medium"
                    >
                      Modifier
                    </button>
                  </div>
                  <p className="text-slate-900 dark:text-neutral-100 font-medium">{PAYMENT_METHOD_LABELS[paymentMethod]}</p>
                  {paymentMethod === 'COD' ? (
                    <p className="text-slate-600 dark:text-neutral-400">
                      {cashMode === 'CHANGE' && parsedCashTendered && changeDueXof !== null
                        ? `Billet prévu : ${formatXOF(parsedCashTendered)} (monnaie : ${formatXOF(changeDueXof)})`
                        : 'Montant exact prévu à la remise du colis'}
                    </p>
                  ) : (
                    <p className="text-slate-600 dark:text-neutral-400">
                      Instructions envoyées après confirmation de disponibilité.
                    </p>
                  )}
                  <p className="text-slate-500 dark:text-neutral-500">
                    {parcelCount} colis · Délai estimé {selectedZone?.estimatedDelayLabel || '24 h'}
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-3 p-4 rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 cursor-pointer hover:border-slate-400 dark:hover:border-neutral-600">
                <input
                  type="checkbox"
                  checked={acceptDeliveryTerms}
                  onChange={(e) => {
                    setAcceptDeliveryTerms(e.target.checked);
                    clearFieldError('acceptDeliveryTerms');
                  }}
                  className="mt-0.5 w-4 h-4 accent-slate-900 dark:accent-teal-500 rounded"
                />
                <span className="text-xs text-slate-700 dark:text-neutral-300 leading-relaxed">
                  Je confirme que mon numéro de téléphone et mon adresse à <strong className="text-slate-900 dark:text-neutral-100">{commune}</strong> sont exacts, et je serai joignable pour confirmer la disponibilité et réceptionner le colis.
                </span>
              </label>
              {fieldErrors.acceptDeliveryTerms && (
                <p className="text-[11px] text-red-700 dark:text-red-400">{fieldErrors.acceptDeliveryTerms}</p>
              )}

              {formError && (
                <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs font-medium text-slate-800 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Retour
                </button>
                <button
                  type="submit"
                  disabled={submitting || quoting || hasBlockingIssues}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting
                    ? 'Validation en cours...'
                    : `Valider la commande · ${formatXOF(total)}`}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Colonne récapitulatif dynamique */}
        <aside className="lg:col-span-5 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-5 lg:sticky lg:top-24">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
              Votre panier ({items.reduce((s, i) => s + i.quantity, 0)})
            </h2>
            {quoting && <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 dark:text-teal-400" />}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-neutral-800 text-sm max-h-72 overflow-y-auto pr-1">
            {items.map((item) => {
              const qLine = quote?.lines.find(
                (l) => l.productId === item.productId && l.variantLabel === item.variantLabel
              );
              const isBlocked =
                qLine?.status === 'UNAVAILABLE' ||
                qLine?.status === 'OUT_OF_STOCK' ||
                qLine?.status === 'INVALID_VARIANT';
              const unitPrice = qLine ? qLine.unitPriceXof : item.unitPriceXof;

              return (
                <div key={`${item.productId}::${item.variantLabel}`} className="py-3 space-y-2">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-neutral-100 truncate">{item.name}</p>
                      <p className="text-xs text-slate-500 dark:text-neutral-400">{item.variantLabel}</p>
                    </div>
                    <span
                      className={`font-mono font-tabular shrink-0 ${
                        isBlocked ? 'text-slate-400 dark:text-neutral-500 line-through' : 'text-slate-900 dark:text-neutral-100'
                      }`}
                    >
                      {formatXOF(unitPrice * item.quantity)}
                    </span>
                  </div>

                  {qLine?.message && (
                    <p className={`text-[11px] ${isBlocked ? 'text-red-700 dark:text-red-400 font-medium' : 'text-amber-700 dark:text-amber-400'}`}>
                      {qLine.message}
                    </p>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center border border-slate-200 dark:border-neutral-700 rounded bg-slate-50 dark:bg-neutral-950">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.productId, item.variantLabel, item.quantity - 1)}
                        className="p-1 text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white"
                        aria-label="Diminuer la quantité"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono font-tabular text-xs w-6 text-center text-slate-900 dark:text-neutral-100">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={item.quantity >= 20}
                        onClick={() => onUpdateQty(item.productId, item.variantLabel, item.quantity + 1)}
                        className="p-1 text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-40"
                        aria-label="Augmenter la quantité"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.productId, item.variantLabel)}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-neutral-500 hover:text-red-700 dark:hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                      Retirer
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-slate-200 dark:border-neutral-800 pt-4 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600 dark:text-neutral-400">
              <span>Sous-total articles</span>
              <span className="font-mono font-tabular text-slate-900 dark:text-neutral-100">{formatXOF(subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-neutral-400">
              <span>
                Livraison ({commune}
                {shippingRule === 'PER_SUBORDER' && parcelCount > 1 ? ` × ${parcelCount}` : ''})
              </span>
              <span className="font-mono font-tabular text-slate-900 dark:text-neutral-100">{formatXOF(deliveryFee)}</span>
            </div>
            {shippingRule === 'PER_SUBORDER' && parcelCount > 1 && (
              <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                Calculé sur {parcelCount} colis distincts pour une transparence totale sur les trajets.
              </p>
            )}
            <div className="flex justify-between font-bold text-slate-900 dark:text-neutral-100 text-base pt-2 border-t border-slate-100 dark:border-neutral-800">
              <span>Total à payer</span>
              <span className="font-mono font-tabular">{formatXOF(total)}</span>
            </div>
            {paymentMethod === 'COD' && changeDueXof !== null && (
              <div className="flex justify-between text-xs text-emerald-800 dark:text-emerald-400 pt-1">
                <span>Monnaie à prévoir (sur {formatXOF(parsedCashTendered!)})</span>
                <span className="font-mono font-tabular font-semibold">{formatXOF(changeDueXof)}</span>
              </div>
            )}
          </div>
        </aside>
      </form>
    </div>
  );
}
