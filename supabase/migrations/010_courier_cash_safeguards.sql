-- =============================================================================
-- BabiSource — Migration 010 : garde-fous de caisse livreur (C1-bis)
--
-- Objectif : empêcher qu'un livreur se promène avec plus d'espèces que son
-- contrat ne l'autorise, et automatiser la sanction.
--   * `float_xof`        : fonds de caisse permanent (monnaie), hors recette.
--   * `suspended_at`     : suspension — plus aucune nouvelle course à encaisser.
--   * `suspension_mode`  : `AUTO_LIMIT` (déclenchée par le plafond, levée dès
--                          que le solde repasse dessous) ou `MANUAL` (décision
--                          humaine, levée uniquement sur action explicite).
--
-- À exécuter APRÈS 001 → 009.
-- IMPORTANT : idempotent et NON destructif — aucune donnée n'est supprimée.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Fonds de caisse et état de suspension
-- -----------------------------------------------------------------------------
ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS float_xof INTEGER NOT NULL DEFAULT 5000;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'couriers_float_xof_check'
  ) THEN
    ALTER TABLE public.couriers
      ADD CONSTRAINT couriers_float_xof_check CHECK (float_xof >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.couriers.float_xof IS
  'Fonds de caisse permanent (monnaie) — n''entre pas dans le grand livre cash_movements.';

ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspension_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS suspension_mode TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'couriers_suspension_mode_check'
  ) THEN
    ALTER TABLE public.couriers
      ADD CONSTRAINT couriers_suspension_mode_check
      CHECK (suspension_mode IS NULL OR suspension_mode IN ('AUTO_LIMIT', 'MANUAL'));
  END IF;
END $$;

-- Une ligne suspendue doit toujours savoir pourquoi.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'couriers_suspension_reason_check'
  ) THEN
    ALTER TABLE public.couriers
      ADD CONSTRAINT couriers_suspension_reason_check
      CHECK (suspended_at IS NULL OR suspension_mode IS NOT NULL);
  END IF;
END $$;

COMMENT ON COLUMN public.couriers.suspended_at IS
  'Suspension : plus aucune affectation de course à encaisser (C1-bis).';
COMMENT ON COLUMN public.couriers.suspension_mode IS
  'AUTO_LIMIT = plafond de caisse dépassé (levée auto), MANUAL = sanction humaine.';

CREATE INDEX IF NOT EXISTS idx_couriers_suspended
  ON public.couriers(suspended_at)
  WHERE suspended_at IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Cohérence caisse ↔ suspension
--
-- Le contrôle de plafond est fait par l'application (server/lib/cashRegister.ts)
-- dans la même transaction que l'encaissement. La vue ci-dessous sert de
-- contrôle de gestion : tout livreur suspendu doit avoir un solde hors plafond
-- s'il est en suspension automatique.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.courier_cash_safeguards AS
SELECT
  c.id AS courier_id,
  c.name AS courier_name,
  COALESCE(SUM(m.amount_xof), 0)::INTEGER AS balance_xof,
  c.cash_limit_xof,
  c.float_xof,
  (COALESCE(SUM(m.amount_xof), 0) + c.float_xof)::INTEGER AS cash_in_hands_xof,
  CASE
    WHEN c.cash_limit_xof > 0
      THEN GREATEST(0, c.cash_limit_xof - COALESCE(SUM(m.amount_xof), 0))
    ELSE NULL
  END::INTEGER AS capacity_xof,
  c.suspended_at,
  c.suspension_mode,
  c.suspension_reason,
  (c.cash_limit_xof > 0 AND COALESCE(SUM(m.amount_xof), 0) > c.cash_limit_xof) AS is_over_limit
FROM public.couriers c
LEFT JOIN public.cash_movements m ON m.courier_id = c.id
GROUP BY c.id, c.name, c.cash_limit_xof, c.float_xof, c.suspended_at,
         c.suspension_mode, c.suspension_reason;

COMMENT ON VIEW public.courier_cash_safeguards IS
  'Solde, fonds de caisse, capacité restante et suspension par livreur (C1-bis).';

-- -----------------------------------------------------------------------------
-- 3. Contrôle rapide après exécution
-- -----------------------------------------------------------------------------
-- SELECT courier_name, balance_xof, cash_limit_xof, capacity_xof, suspension_mode
-- FROM public.courier_cash_safeguards ORDER BY balance_xof DESC;
