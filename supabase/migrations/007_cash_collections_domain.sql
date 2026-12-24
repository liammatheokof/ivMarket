-- =============================================================================
-- 007 — DOMAINE CAISSE (C0-bis) : PaymentRecord → CashCollection
--
-- La plateforme n'encaisse qu'en espèces à la livraison (docs/PAIEMENTS.md).
-- Le vocabulaire de la base suit désormais la réalité métier :
--   collector_name (texte libre, mélangeant livreur / passerelle / "à assigner")
--     → received_by  (qui a physiquement reçu les espèces, NULL = rien encaissé)
--     + courier_id   (livreur en charge, base de la future caisse livreur C1)
--
-- Migration NON DESTRUCTIVE : aucune table supprimée, aucune ligne effacée.
-- Idempotente : peut être rejouée sans erreur (colonnes testées avant usage).
-- =============================================================================

BEGIN;

-- 1. Colonne livreur (clé étrangère souple : un livreur peut être supprimé)
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS courier_id TEXT REFERENCES public.couriers(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'collector_name'
  ) THEN
    -- 2. Les libellés génériques ne désignent personne : ils deviennent NULL.
    --    (la colonne d'origine est NOT NULL DEFAULT '', on la neutralise d'abord)
    UPDATE public.payments
       SET collector_name = NULL
     WHERE lower(btrim(collector_name)) IN ('', 'à assigner', 'non assigné', 'non assigne');

    ALTER TABLE public.payments ALTER COLUMN collector_name DROP NOT NULL;
    ALTER TABLE public.payments ALTER COLUMN collector_name DROP DEFAULT;

    -- 3. Renommage vers le vocabulaire caisse.
    ALTER TABLE public.payments RENAME COLUMN collector_name TO received_by;
  END IF;
END $$;

-- 4. Une ligne non encaissée n'a pas d'encaisseur : la colonne devient nullable.
ALTER TABLE public.payments ALTER COLUMN received_by DROP NOT NULL;
ALTER TABLE public.payments ALTER COLUMN received_by DROP DEFAULT;

-- 5. Rattachement des enregistrements historiques nommant explicitement un livreur.
UPDATE public.payments p
   SET courier_id = c.id
  FROM public.couriers c
 WHERE p.courier_id IS NULL
   AND p.received_by IS NOT NULL
   AND lower(btrim(p.received_by)) = lower(btrim(c.name));

-- 6. Index utiles à la caisse livreur (solde, historique, remises)
CREATE INDEX IF NOT EXISTS idx_payments_courier_id ON public.payments(courier_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_received_by ON public.payments(received_by);

COMMENT ON COLUMN public.payments.received_by IS
  'Personne ayant physiquement reçu les espèces (livreur ou caissier). NULL = rien encaissé.';
COMMENT ON COLUMN public.payments.courier_id IS
  'Livreur en charge de l''encaissement ; base de la caisse livreur (plafond, remise, clôture Z).';

COMMIT;
