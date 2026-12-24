-- =============================================================================
-- BabiSource — Migration 011 : reçus d'encaissement numérotés et chaînés (C4)
--
-- Chaque encaissement en espèces produit un reçu :
--   * `number`           : `REC-AAAA-NNNNNN`, unique (numérotation légale) ;
--   * `sequence`         : rang dans la chaîne d'empreintes ;
--   * `hash` / `previous_hash` : chaîne SHA-256 — modifier un reçu casse la suite ;
--   * `verification_code`: code court dicté au client ;
--   * annulation par `status = 'VOID'` + motif : le reçu n'est jamais supprimé.
--
-- À exécuter APRÈS 001 → 010.
-- IMPORTANT : idempotent et NON destructif — aucune donnée n'est supprimée.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.receipts (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_reference TEXT NOT NULL,
  payment_id TEXT REFERENCES public.payments(id) ON DELETE SET NULL,
  courier_id TEXT REFERENCES public.couriers(id) ON DELETE SET NULL,
  received_by TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  commune TEXT NOT NULL DEFAULT '',
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal_xof INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_xof >= 0),
  delivery_fee_xof INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_xof >= 0),
  discount_xof INTEGER NOT NULL DEFAULT 0 CHECK (discount_xof >= 0),
  total_xof INTEGER NOT NULL CHECK (total_xof >= 0),
  amount_paid_xof INTEGER NOT NULL CHECK (amount_paid_xof >= 0),
  change_given_xof INTEGER NOT NULL DEFAULT 0 CHECK (change_given_xof >= 0),
  payment_method TEXT NOT NULL DEFAULT 'COD',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  issued_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'VOID')),
  voided_at TIMESTAMPTZ,
  void_reason TEXT NOT NULL DEFAULT '',
  verification_code TEXT NOT NULL,
  hash TEXT NOT NULL,
  previous_hash TEXT NOT NULL
);

COMMENT ON TABLE public.receipts IS
  'Reçus d''encaissement : numérotation séquentielle, chaîne SHA-256, annulation sans suppression.';
COMMENT ON COLUMN public.receipts.previous_hash IS
  'Empreinte du reçu précédent (64 zéros pour le premier) — rend toute réécriture détectable.';

-- Un encaissement = un reçu.
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_payment
  ON public.receipts(payment_id)
  WHERE payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_sequence ON public.receipts(sequence);
CREATE INDEX IF NOT EXISTS idx_receipts_issued_at ON public.receipts(issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_courier ON public.receipts(courier_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_code ON public.receipts(verification_code);

-- Un reçu annulé doit dire pourquoi.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'receipts_void_reason_check'
  ) THEN
    ALTER TABLE public.receipts
      ADD CONSTRAINT receipts_void_reason_check
      CHECK (status <> 'VOID' OR length(btrim(void_reason)) >= 5);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Immuabilité : seul le passage ISSUED → VOID est autorisé.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_receipt_rewrite()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Un reçu ne peut pas être supprimé (journal immuable).';
  END IF;

  IF OLD.status = 'VOID' AND NEW.status <> 'VOID' THEN
    RAISE EXCEPTION 'Un reçu annulé ne peut pas être réémis (émettez un nouveau reçu).';
  END IF;

  IF (NEW.number, NEW.sequence, NEW.hash, NEW.previous_hash, NEW.amount_paid_xof,
      NEW.total_xof, NEW.issued_at, NEW.order_id, NEW.payment_id)
     IS DISTINCT FROM
     (OLD.number, OLD.sequence, OLD.hash, OLD.previous_hash, OLD.amount_paid_xof,
      OLD.total_xof, OLD.issued_at, OLD.order_id, OLD.payment_id)
  THEN
    RAISE EXCEPTION 'Champs immuables d''un reçu modifiés : utilisez une annulation motivée.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_receipts_immutable ON public.receipts;
CREATE TRIGGER trg_receipts_immutable
  BEFORE UPDATE OR DELETE ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_receipt_rewrite();

-- -----------------------------------------------------------------------------
-- RLS : lecture staff + livreur concerné + client (par numéro, via l'API),
-- écriture finance uniquement.
-- -----------------------------------------------------------------------------
ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS receipts_read_staff ON public.receipts;
CREATE POLICY receipts_read_staff ON public.receipts
  FOR SELECT USING (
    public.is_staff() OR courier_id = public.current_courier_id()
  );

DROP POLICY IF EXISTS receipts_insert_finance ON public.receipts;
CREATE POLICY receipts_insert_finance ON public.receipts
  FOR INSERT WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS receipts_update_finance ON public.receipts;
CREATE POLICY receipts_update_finance ON public.receipts
  FOR UPDATE USING (public.has_permission('finance'))
  WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS receipts_no_delete ON public.receipts;
CREATE POLICY receipts_no_delete ON public.receipts
  AS RESTRICTIVE FOR DELETE USING (false);

-- -----------------------------------------------------------------------------
-- Contrôle rapide après exécution
-- -----------------------------------------------------------------------------
-- SELECT count(*), min(number), max(number), sum(amount_paid_xof)
-- FROM public.receipts WHERE status = 'ISSUED';
-- SELECT number, status, void_reason FROM public.receipts WHERE status = 'VOID';
