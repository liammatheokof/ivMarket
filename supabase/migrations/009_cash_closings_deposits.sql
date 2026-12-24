-- =============================================================================
-- BabiSource — Migration 009 : clôtures de caisse (Z) et dépôts bancaires (C3)
--
-- Objectif : fermer la boucle du cash.
--   * `cash_closings` : une clôture par livreur et par journée métier, avec
--     attendu, comptage, écart motivé, double validation et verrouillage.
--   * `bank_deposits` : dépôt bancaire des remises d'une journée ; le montant
--     doit égaler la somme des clôtures approuvées déposées.
--
-- À exécuter APRÈS 001 → 008.
-- IMPORTANT : idempotent et NON destructif — aucune donnée n'est supprimée.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Clôtures de caisse journalières
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cash_closings (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  courier_id TEXT NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  courier_name TEXT NOT NULL,
  business_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PENDING_VALIDATION', 'VALIDATED', 'APPROVED')),
  expected_xof INTEGER NOT NULL CHECK (expected_xof >= 0),
  counted_xof INTEGER NOT NULL CHECK (counted_xof >= 0),
  variance_xof INTEGER NOT NULL,
  variance_reason TEXT NOT NULL DEFAULT '',
  collected_on_date_xof INTEGER NOT NULL DEFAULT 0,
  movement_ids TEXT[] NOT NULL DEFAULT '{}',
  prepared_by TEXT NOT NULL,
  prepared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_by TEXT,
  submitted_at TIMESTAMPTZ,
  validated_by TEXT,
  validated_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  signed_slip_url TEXT,
  bank_deposit_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Un écart non nul doit toujours être expliqué.
  CONSTRAINT cash_closings_variance_reason_check
    CHECK (variance_xof = 0 OR length(btrim(variance_reason)) >= 5)
);

COMMENT ON TABLE public.cash_closings IS
  'Clôtures de caisse journalières (Z) : attendu, comptage, écart motivé, double validation, verrouillage.';
COMMENT ON COLUMN public.cash_closings.variance_xof IS
  'counted_xof - expected_xof : négatif = manquant, positif = excédent.';

-- Une seule clôture par livreur et par journée : c'est la clé du Z.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_closings_courier_date
  ON public.cash_closings(courier_id, business_date);

CREATE INDEX IF NOT EXISTS idx_cash_closings_date
  ON public.cash_closings(business_date DESC);

CREATE INDEX IF NOT EXISTS idx_cash_closings_status
  ON public.cash_closings(status, business_date DESC);

-- -----------------------------------------------------------------------------
-- 2. Dépôts bancaires
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bank_deposits (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  business_date DATE NOT NULL,
  amount_xof INTEGER NOT NULL CHECK (amount_xof > 0),
  bank_account TEXT NOT NULL,
  slip_reference TEXT NOT NULL,
  closing_ids TEXT[] NOT NULL DEFAULT '{}',
  deposited_by TEXT NOT NULL,
  deposited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.bank_deposits IS
  'Dépôts bancaires des espèces remises : montant = somme des clôtures approuvées déposées.';

CREATE INDEX IF NOT EXISTS idx_bank_deposits_date
  ON public.bank_deposits(business_date DESC);

-- Rattachement (clé étrangère ajoutée après la création des deux tables).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cash_closings_bank_deposit_fk'
  ) THEN
    ALTER TABLE public.cash_closings
      ADD CONSTRAINT cash_closings_bank_deposit_fk
      FOREIGN KEY (bank_deposit_id) REFERENCES public.bank_deposits(id) ON DELETE SET NULL;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. RLS : staff en lecture, finance en écriture, livreur sur ses clôtures
-- -----------------------------------------------------------------------------
ALTER TABLE public.cash_closings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_deposits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cash_closings_read_staff ON public.cash_closings;
CREATE POLICY cash_closings_read_staff ON public.cash_closings
  FOR SELECT USING (
    public.is_staff() OR courier_id = public.current_courier_id()
  );

DROP POLICY IF EXISTS cash_closings_write_finance ON public.cash_closings;
CREATE POLICY cash_closings_write_finance ON public.cash_closings
  FOR ALL USING (public.has_permission('finance'))
  WITH CHECK (public.has_permission('finance'));

-- Une clôture verrouillée est immuable : le verrou protège la journée.
DROP POLICY IF EXISTS cash_closings_no_update_when_locked ON public.cash_closings;
CREATE POLICY cash_closings_no_update_when_locked ON public.cash_closings
  AS RESTRICTIVE FOR UPDATE
  USING (locked_at IS NULL)
  WITH CHECK (true);

DROP POLICY IF EXISTS bank_deposits_read_finance ON public.bank_deposits;
CREATE POLICY bank_deposits_read_finance ON public.bank_deposits
  FOR SELECT USING (public.has_permission('finance') OR public.is_staff());

DROP POLICY IF EXISTS bank_deposits_write_finance ON public.bank_deposits;
CREATE POLICY bank_deposits_write_finance ON public.bank_deposits
  FOR INSERT WITH CHECK (public.has_permission('finance'));

-- -----------------------------------------------------------------------------
-- 4. Contrôle rapide après exécution
-- -----------------------------------------------------------------------------
-- SELECT business_date, count(*), sum(counted_xof) AS remis, sum(variance_xof) AS ecart
-- FROM public.cash_closings GROUP BY business_date ORDER BY business_date DESC;
-- SELECT business_date, sum(amount_xof) AS depots FROM public.bank_deposits GROUP BY 1;
