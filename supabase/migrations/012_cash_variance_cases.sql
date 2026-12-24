-- =============================================================================
-- BabiSource — Migration 012 : écarts, pertes et retenues de caisse (C5)
--
-- Un écart de clôture (C3) devient un dossier à instruire :
--   OPEN (constat) → EXPLAINED (explication du livreur) → RESOLVED (décision).
--
-- Trois issues, avec imputation comptable :
--   * DEDUCTION  : créance sur le livreur, prélevée au prochain règlement ;
--   * REFUND     : le livreur rapporte les espèces manquantes ;
--   * WRITE_OFF  : perte assumée (écriture SHORTAGE).
--
-- À exécuter APRÈS 001 → 011.
-- IMPORTANT : idempotent et NON destructif — aucune donnée n'est supprimée.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.cash_variance_cases (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  courier_id TEXT NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  courier_name TEXT NOT NULL,
  closing_id TEXT REFERENCES public.cash_closings(id) ON DELETE SET NULL,
  closing_reference TEXT,
  movement_id TEXT,
  business_date DATE NOT NULL,
  -- signé : négatif = manquant, positif = excédent
  amount_xof INTEGER NOT NULL CHECK (amount_xof <> 0),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'EXPLAINED', 'RESOLVED')),
  detected_by TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at TIMESTAMPTZ NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  explained_by TEXT,
  explained_at TIMESTAMPTZ,
  decision TEXT CHECK (decision IS NULL OR decision IN ('DEDUCTION', 'REFUND', 'WRITE_OFF')),
  decision_xof INTEGER NOT NULL DEFAULT 0 CHECK (decision_xof >= 0),
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  decision_note TEXT NOT NULL DEFAULT '',
  ledger_reference TEXT,
  deduction_pending BOOLEAN NOT NULL DEFAULT false,
  deduction_settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.cash_variance_cases IS
  'Dossiers d''écart de caisse : constat, explication, décision (retenue/remboursement/abandon).';

-- Un dossier par clôture, et une décision n'excède jamais l'écart.
CREATE UNIQUE INDEX IF NOT EXISTS uq_variance_cases_closing
  ON public.cash_variance_cases(closing_id)
  WHERE closing_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_variance_cases_status
  ON public.cash_variance_cases(status, due_at);

CREATE INDEX IF NOT EXISTS idx_variance_cases_courier
  ON public.cash_variance_cases(courier_id, detected_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'variance_cases_decision_amount_check'
  ) THEN
    ALTER TABLE public.cash_variance_cases
      ADD CONSTRAINT variance_cases_decision_amount_check
      CHECK (decision_xof <= abs(amount_xof));
  END IF;
END $$;

-- Un dossier instruit a toujours une décision et un auteur ; une explication a
-- toujours un auteur. Ces trois règles empêchent les états « fantômes ».
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'variance_cases_resolved_check'
  ) THEN
    ALTER TABLE public.cash_variance_cases
      ADD CONSTRAINT variance_cases_resolved_check
      CHECK (
        status <> 'RESOLVED'
        OR (decision IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'variance_cases_explained_check'
  ) THEN
    ALTER TABLE public.cash_variance_cases
      ADD CONSTRAINT variance_cases_explained_check
      CHECK (
        status = 'OPEN'
        OR (length(btrim(explanation)) >= 10 AND explained_by IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'variance_cases_overage_deduction_check'
  ) THEN
    ALTER TABLE public.cash_variance_cases
      ADD CONSTRAINT variance_cases_overage_deduction_check
      CHECK (NOT (amount_xof > 0 AND decision = 'DEDUCTION'));
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- RLS : lecture staff + livreur concerné, écriture finance
-- -----------------------------------------------------------------------------
ALTER TABLE public.cash_variance_cases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS variance_cases_read_staff ON public.cash_variance_cases;
CREATE POLICY variance_cases_read_staff ON public.cash_variance_cases
  FOR SELECT USING (
    public.is_staff() OR courier_id = public.current_courier_id()
  );

DROP POLICY IF EXISTS variance_cases_write_finance ON public.cash_variance_cases;
CREATE POLICY variance_cases_write_finance ON public.cash_variance_cases
  FOR ALL USING (public.has_permission('finance'))
  WITH CHECK (public.has_permission('finance'));

-- -----------------------------------------------------------------------------
-- KPI : taux d'écart par livreur rapporté aux espèces remises
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.courier_variance_kpis AS
WITH remitted AS (
  SELECT courier_id, SUM(counted_xof)::BIGINT AS remitted_xof
  FROM public.cash_closings
  WHERE status IN ('VALIDATED', 'APPROVED')
  GROUP BY courier_id
)
SELECT
  v.courier_id,
  max(v.courier_name) AS courier_name,
  count(*)::INTEGER AS cases,
  SUM(abs(v.amount_xof))::INTEGER AS variance_xof,
  COALESCE(max(r.remitted_xof), 0)::BIGINT AS remitted_xof,
  CASE
    WHEN COALESCE(max(r.remitted_xof), 0) > 0
      THEN ROUND(SUM(abs(v.amount_xof))::NUMERIC * 100 / max(r.remitted_xof), 2)
    ELSE 0
  END AS variance_rate_pct,
  count(*) FILTER (WHERE v.status <> 'RESOLVED' AND now() > v.due_at)::INTEGER AS overdue_cases,
  SUM(CASE WHEN v.deduction_pending THEN v.decision_xof ELSE 0 END)::INTEGER AS pending_deductions_xof
FROM public.cash_variance_cases v
LEFT JOIN remitted r ON r.courier_id = v.courier_id
GROUP BY v.courier_id;

COMMENT ON VIEW public.courier_variance_kpis IS
  'KPI écarts par livreur : nombre, montant, taux sur les remises, retards, retenues en attente.';

-- -----------------------------------------------------------------------------
-- Contrôle rapide après exécution
-- -----------------------------------------------------------------------------
-- SELECT * FROM public.courier_variance_kpis ORDER BY variance_xof DESC;
-- SELECT reference, status, amount_xof, due_at FROM public.cash_variance_cases
-- WHERE status <> 'RESOLVED' AND now() > due_at;
