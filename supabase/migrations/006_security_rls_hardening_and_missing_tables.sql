-- =============================================================================
-- BabiSource — Migration 006 : Durcissement sécurité, RLS strict, stockage privé
-- justificatifs, masquage OTP SQL et tables manquantes (idempotent).
--
-- À exécuter APRÈS 001, 002, 003, 004 et 005 dans Supabase > SQL Editor.
-- IMPORTANT : non destructif — aucune table ni donnée existante n'est supprimée.
-- NE PAS exécuter automatiquement sur une base distante de production sans
-- validation préalable et sauvegarde.
-- =============================================================================

-- =============================================================================
-- 1. SOURCE UNIQUE DE VÉRITÉ POUR L'ISOLATION FOURNISSEUR / LIVREUR (P0-RLS-01, P1-RLS-03)
--    Les fonctions current_supplier_id() / current_courier_id() lisent désormais
--    exclusivement public.user_roles (et non plus public.profiles, modifiable par
--    l'utilisateur lui-même).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.current_supplier_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ur.supplier_id
  FROM public.user_roles ur
  WHERE ur.user_id = auth.uid() AND ur.role_code = 'SUPPLIER'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_courier_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ur.courier_id
  FROM public.user_roles ur
  WHERE ur.user_id = auth.uid() AND ur.role_code = 'COURIER'
  LIMIT 1;
$$;

-- Trigger empêchant un utilisateur non-admin de modifier ses colonnes sensibles dans public.profiles
CREATE OR REPLACE FUNCTION public.protect_profiles_sensitive_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(current_setting('role', TRUE), '') NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND NOT public.has_role('SUPER_ADMIN') THEN
    IF NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
       OR NEW.courier_id IS DISTINCT FROM OLD.courier_id THEN
      RAISE EXCEPTION 'Modification des attributs sensibles du profil interdite.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profiles_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_protect_profiles_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profiles_sensitive_columns();

-- Durcissement explicite de la politique self-update profiles (défense en profondeur)
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
CREATE POLICY profiles_self_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- =============================================================================
-- 2. PROTECTION DES COLONNES SENSIBLES DE supplier_products POUR LE PORTAIL (P0-RLS-01)
--    Un compte SUPPLIER ne peut actualiser que sa disponibilité déclarée ;
--    il ne peut jamais modifier prix d'achat, stock vérifié/réservé, ni propriétaire.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.protect_supplier_offer_columns_for_portal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(current_setting('role', TRUE), '') NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND public.current_staff_role() = 'SUPPLIER' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
       OR NEW.product_id IS DISTINCT FROM OLD.product_id
       OR NEW.supplier_reference IS DISTINCT FROM OLD.supplier_reference
       OR NEW.purchase_price_xof IS DISTINCT FROM OLD.purchase_price_xof
       OR NEW.suggested_retail_price_xof IS DISTINCT FROM OLD.suggested_retail_price_xof
       OR NEW.verified_qty IS DISTINCT FROM OLD.verified_qty
       OR NEW.reserved_qty IS DISTINCT FROM OLD.reserved_qty
       OR NEW.preparation_delay_hours IS DISTINCT FROM OLD.preparation_delay_hours
       OR NEW.delivery_coverage IS DISTINCT FROM OLD.delivery_coverage
       OR NEW.priority IS DISTINCT FROM OLD.priority
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Un fournisseur ne peut modifier que son stock déclaré et son statut de disponibilité.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_supplier_offer_columns ON public.supplier_products;
CREATE TRIGGER trg_protect_supplier_offer_columns
  BEFORE UPDATE ON public.supplier_products
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_supplier_offer_columns_for_portal();

-- =============================================================================
-- 3. DURCISSEMENT FINANCE : payments & financial_ledger (P0-RLS-02)
--    - Suppression physique interdite sur payments (sauf service_role).
--    - Écritures payments et financial_ledger réservées à la permission finance.
--    - Grand livre et journal d'audit strictement append-only côté API.
-- =============================================================================

DROP POLICY IF EXISTS payments_finance_all ON public.payments;

DROP POLICY IF EXISTS payments_read_scoped ON public.payments;
CREATE POLICY payments_read_scoped ON public.payments
  FOR SELECT TO authenticated
  USING (public.has_permission('finance') OR public.has_permission('orders'));

DROP POLICY IF EXISTS payments_insert_finance ON public.payments;
CREATE POLICY payments_insert_finance ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS payments_update_finance ON public.payments;
CREATE POLICY payments_update_finance ON public.payments
  FOR UPDATE TO authenticated
  USING (public.has_permission('finance'))
  WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS ledger_insert_finance ON public.financial_ledger;
DROP POLICY IF EXISTS ledger_insert_finance_only ON public.financial_ledger;
CREATE POLICY ledger_insert_finance_only ON public.financial_ledger
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('finance'));

CREATE OR REPLACE FUNCTION public.prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(current_setting('role', TRUE), '') IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Table en ajout seul : modification ou suppression interdite.'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_financial_ledger_append_only ON public.financial_ledger;
CREATE TRIGGER trg_financial_ledger_append_only
  BEFORE UPDATE OR DELETE ON public.financial_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- =============================================================================
-- 4. RESTRICTION DES DROITS EXECUTE SUR LES FONCTIONS SECURITY DEFINER (P0-RLS-02)
-- =============================================================================

REVOKE ALL ON FUNCTION public.has_role(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_permission(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_staff_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_supplier_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_courier_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_supplier_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_courier_id() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.has_role(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_permission(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_staff_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.user_supplier_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.user_courier_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_supplier_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_courier_id() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.protect_profiles_sensitive_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_supplier_offer_columns_for_portal() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_append_only_mutation() FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 5. BOOTSTRAP SÉCURISÉ DE handle_new_user() (P1-DB-02)
--    Ne promeut JAMAIS automatiquement le premier inscrit en SUPER_ADMIN.
--    Le premier SUPER_ADMIN doit être nommé explicitement via SQL Editor / service_role.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role_code)
  VALUES (NEW.id, 'CUSTOMER')
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 6. MASQUAGE DU CODE DE CONFIRMATION DANS deliver_suborder_atomic (P0-SEC-01)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.deliver_suborder_atomic(
  p_sub_order_id TEXT,
  p_confirmation_code TEXT,
  p_actor TEXT,
  p_role TEXT,
  p_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.supplier_orders%ROWTYPE;
  v_offer public.supplier_products%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_prev_status TEXT;
  v_hist_entry JSONB;
  v_order_status TEXT;
BEGIN
  SELECT * INTO v_sub FROM public.supplier_orders WHERE id = p_sub_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sous-commande introuvable.' USING ERRCODE = 'P0002';
  END IF;

  IF p_confirmation_code IS NOT NULL
     AND btrim(p_confirmation_code) <> ''
     AND btrim(p_confirmation_code) <> v_sub.delivery_confirmation_code THEN
    RAISE EXCEPTION 'Code de confirmation incorrect.' USING ERRCODE = 'P0001';
  END IF;

  IF v_sub.stock_reserved AND v_sub.assigned_offer_id IS NOT NULL THEN
    SELECT * INTO v_offer FROM public.supplier_products WHERE id = v_sub.assigned_offer_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.supplier_products
      SET reserved_qty = GREATEST(0, reserved_qty - v_sub.quantity),
          declared_qty = GREATEST(0, declared_qty - v_sub.quantity),
          verified_qty = GREATEST(0, verified_qty - v_sub.quantity),
          updated_at = v_now
      WHERE id = v_offer.id;
    END IF;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_sub.order_id;
  IF FOUND AND NOT EXISTS (
    SELECT 1 FROM public.financial_ledger
    WHERE entry_type = 'LOGISTICS_COST' AND reference = 'LOG-' || v_sub.reference
  ) THEN
    INSERT INTO public.financial_ledger (id, direction, entry_type, amount_xof, reference, order_id, supplier_id, description, actor, created_at)
    VALUES (
      'led-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12),
      'OUTFLOW',
      'LOGISTICS_COST',
      v_sub.pickup_fee_allocated_xof,
      'LOG-' || v_sub.reference,
      v_sub.order_id,
      NULL,
      'Coût course livreur (' || v_sub.reference || ') — ' || v_order.commune,
      COALESCE(p_actor, 'Système'),
      v_now
    );
  END IF;

  v_prev_status := v_sub.status;
  v_hist_entry := jsonb_build_object(
    'id', 'h-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10),
    'fromStatus', v_prev_status,
    'toStatus', 'DELIVERED',
    'actor', COALESCE(p_actor, 'Système'),
    'role', COALESCE(p_role, 'LOGISTICS_MANAGER'),
    'note', COALESCE(NULLIF(p_note, ''), 'Livraison confirmée.'),
    'createdAt', v_now
  );

  UPDATE public.supplier_orders
  SET stock_reserved = FALSE,
      status = 'DELIVERED',
      delivered_at = v_now,
      history = COALESCE(history, '[]'::jsonb) || jsonb_build_array(v_hist_entry),
      updated_at = v_now
  WHERE id = v_sub.id;

  v_order_status := public.recompute_order_overall_status_sql(v_sub.order_id);

  RETURN jsonb_build_object('ok', TRUE, 'subOrderId', v_sub.id, 'orderStatus', v_order_status);
END;
$$;

REVOKE ALL ON FUNCTION public.deliver_suborder_atomic(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 7. BUCKET PRIVÉ SUPABASE STORAGE POUR LES JUSTIFICATIFS (P0-STOR-01)
--    Aucun accès public. Les portails passent par l'API serveur (service_role).
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'private-proofs',
  'private-proofs',
  FALSE,
  3145728,
  ARRAY['image/webp', 'image/avif', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS private_proofs_staff_read ON storage.objects;
CREATE POLICY private_proofs_staff_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'private-proofs'
    AND (
      public.has_permission('orders')
      OR public.has_permission('finance')
      OR public.current_staff_role() IN ('SUPER_ADMIN', 'ADMIN', 'LOGISTICS_MANAGER', 'CUSTOMER_SUPPORT')
    )
  );

DROP POLICY IF EXISTS private_proofs_staff_insert ON storage.objects;
CREATE POLICY private_proofs_staff_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'private-proofs'
    AND (
      public.has_permission('orders')
      OR public.current_staff_role() IN ('SUPER_ADMIN', 'ADMIN', 'LOGISTICS_MANAGER', 'CUSTOMER_SUPPORT')
    )
  );

-- =============================================================================
-- 8. TABLES MANQUANTES POUR LA PERSISTANCE COMPLÈTE (P0-DB-01)
-- =============================================================================

-- 8a. Journal idempotent des événements webhook de paiement
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  amount_xof INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'XOF',
  outcome TEXT NOT NULL CHECK (
    outcome IN (
      'CONFIRMED',
      'DUPLICATE',
      'REJECTED_AMOUNT',
      'REJECTED_CURRENCY',
      'UNKNOWN_REF',
      'IGNORED_STATUS'
    )
  ),
  note TEXT NOT NULL DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_reference ON public.webhook_events (reference);
CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at ON public.webhook_events (received_at DESC);

-- 8b. Comptes clients boutique (les secrets salt/password_hash ne sont jamais exposés par Data API)
CREATE TABLE IF NOT EXISTS public.customers (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  commune TEXT NOT NULL DEFAULT 'Cocody',
  default_address_landmark TEXT NOT NULL DEFAULT '',
  avatar_data_url TEXT,
  notification_prefs JSONB NOT NULL DEFAULT '{}'::jsonb,
  notifications_read_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  token_version INTEGER NOT NULL DEFAULT 1,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (phone);

-- 8c. Avis produits
CREATE TABLE IF NOT EXISTS public.product_reviews (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  author_display_name TEXT NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  verified_purchase BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_product ON public.product_reviews (product_id);

-- 8d. Inscriptions newsletter
CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
  email TEXT PRIMARY KEY,
  interest TEXT NOT NULL DEFAULT 'general',
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8e. Registre distribué des sessions révoquées (jti)
CREATE TABLE IF NOT EXISTS public.revoked_sessions (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_sessions_expires_at ON public.revoked_sessions (expires_at);

-- Activation RLS sur les nouvelles tables
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_sessions ENABLE ROW LEVEL SECURITY;

-- Politiques RLS : accès strictement cloisonné (écritures par service_role backend uniquement)
DROP POLICY IF EXISTS webhook_events_finance_read ON public.webhook_events;
CREATE POLICY webhook_events_finance_read ON public.webhook_events
  FOR SELECT TO authenticated
  USING (public.has_permission('finance') OR public.has_permission('audit'));

-- customers : aucune lecture directe publique/client (les hash/salt restent côté serveur service_role)
DROP POLICY IF EXISTS customers_admin_read ON public.customers;
CREATE POLICY customers_admin_read ON public.customers
  FOR SELECT TO authenticated
  USING (FALSE);

-- product_reviews : lecture publique uniquement ; écriture via API serveur (service_role)
DROP POLICY IF EXISTS product_reviews_public_read ON public.product_reviews;
CREATE POLICY product_reviews_public_read ON public.product_reviews
  FOR SELECT USING (TRUE);

-- newsletter_subscribers : lecture réservée au staff ; écriture via API serveur
DROP POLICY IF EXISTS newsletter_staff_read ON public.newsletter_subscribers;
CREATE POLICY newsletter_staff_read ON public.newsletter_subscribers
  FOR SELECT TO authenticated
  USING (public.is_staff());

-- revoked_sessions : exclusivement service_role (aucune politique pour anon/authenticated)

-- Fin de la migration 006
