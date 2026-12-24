-- =============================================================================
-- BabiSource — Migration 008 : caisse livreur temps réel (chantier C1)
--
-- Objectif : tracer le cash physique détenu par chaque livreur.
--   * `couriers.cash_limit_xof`  : plafond d'espèces transportées (0 = illimité)
--   * `cash_movements`           : grand livre signé des mouvements de caisse
--                                  (COLLECT / REMIT / ADJUST)
--
-- Le solde d'un livreur = SUM(amount_xof) de ses mouvements. Aucune colonne de
-- solde n'est stockée : elle serait dénormalisée donc fausse en cas d'écart.
--
-- À exécuter APRÈS 001 → 007.
-- IMPORTANT : idempotent et NON destructif — aucune donnée n'est supprimée.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Plafond de cash par livreur
-- -----------------------------------------------------------------------------
ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS cash_limit_xof INTEGER NOT NULL DEFAULT 100000;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'couriers_cash_limit_xof_check'
  ) THEN
    ALTER TABLE public.couriers
      ADD CONSTRAINT couriers_cash_limit_xof_check CHECK (cash_limit_xof >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.couriers.cash_limit_xof IS
  'Plafond d''espèces que le livreur peut détenir avant remise obligatoire (FCFA, 0 = illimité).';

-- -----------------------------------------------------------------------------
-- 2. Grand livre de caisse livreur
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cash_movements (
  id TEXT PRIMARY KEY,
  courier_id TEXT NOT NULL REFERENCES public.couriers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('COLLECT', 'REMIT', 'ADJUST')),
  -- Montant SIGNÉ : > 0 entrée dans la caisse du livreur, < 0 sortie.
  amount_xof INTEGER NOT NULL CHECK (amount_xof <> 0),
  payment_id TEXT REFERENCES public.payments(id) ON DELETE SET NULL,
  order_reference TEXT,
  reference TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.cash_movements IS
  'Grand livre du cash physique : solde livreur = SUM(amount_xof). Écriture append-only.';
COMMENT ON COLUMN public.cash_movements.amount_xof IS
  'Montant signé en FCFA : positif = espèces entrées, négatif = espèces sorties.';

-- Un encaissement ne génère qu'un COLLECT et qu'un REMIT (reprise idempotente).
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_movements_payment_type
  ON public.cash_movements(payment_id, type)
  WHERE payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_movements_courier
  ON public.cash_movements(courier_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_cash_movements_type
  ON public.cash_movements(type, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- 3. RLS : staff en lecture, finance en écriture, livreur sur sa propre caisse
-- -----------------------------------------------------------------------------
ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cash_movements_read_staff ON public.cash_movements;
CREATE POLICY cash_movements_read_staff ON public.cash_movements
  FOR SELECT USING (
    public.is_staff() OR courier_id = public.current_courier_id()
  );

DROP POLICY IF EXISTS cash_movements_write_finance ON public.cash_movements;
CREATE POLICY cash_movements_write_finance ON public.cash_movements
  FOR INSERT WITH CHECK (public.has_permission('finance') OR public.has_permission('orders'));

-- Grand livre immuable : pas de UPDATE/DELETE (correction = mouvement ADJUST
-- compensatoire, jamais une réécriture de l'historique).
DROP POLICY IF EXISTS cash_movements_no_update ON public.cash_movements;
CREATE POLICY cash_movements_no_update ON public.cash_movements
  FOR UPDATE USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS cash_movements_no_delete ON public.cash_movements;
CREATE POLICY cash_movements_no_delete ON public.cash_movements
  FOR DELETE USING (false);

-- -----------------------------------------------------------------------------
-- 4. Reprise de l'historique (encaissements déjà remis / encore détenus)
-- -----------------------------------------------------------------------------
INSERT INTO public.cash_movements (
  id, courier_id, type, amount_xof, payment_id, order_reference,
  reference, note, actor, occurred_at, created_at
)
SELECT
  'cm-' || p.id || '-collect',
  p.courier_id,
  'COLLECT',
  p.collected_amount_xof,
  p.id,
  p.order_reference,
  p.reference,
  'Reprise historique de l''encaissement (migration 008).',
  COALESCE(p.verified_by, 'Système'),
  COALESCE(p.collected_at, p.created_at, now()),
  COALESCE(p.collected_at, p.created_at, now())
FROM public.payments p
WHERE p.courier_id IS NOT NULL
  AND p.received_by IS NOT NULL
  AND p.collected_amount_xof > 0
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.cash_movements (
  id, courier_id, type, amount_xof, payment_id, order_reference,
  reference, note, actor, occurred_at, created_at
)
SELECT
  'cm-' || p.id || '-remit',
  p.courier_id,
  'REMIT',
  -p.collected_amount_xof,
  p.id,
  p.order_reference,
  'REMISE-' || p.reference,
  'Reprise historique de la remise au bureau (migration 008).',
  COALESCE(p.verified_by, 'Système'),
  p.remitted_at,
  p.remitted_at
FROM public.payments p
WHERE p.courier_id IS NOT NULL
  AND p.received_by IS NOT NULL
  AND p.collected_amount_xof > 0
  AND p.status = 'REMITTED'
  AND p.remitted_at IS NOT NULL
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Contrôle rapide après exécution
-- -----------------------------------------------------------------------------
-- SELECT c.name, SUM(m.amount_xof) AS solde_xof
-- FROM public.cash_movements m JOIN public.couriers c ON c.id = m.courier_id
-- GROUP BY c.name ORDER BY solde_xof DESC;
