-- =============================================================================
-- BabiSource — Migration 002 : Authentification, RBAC granulaire & RLS strict
-- À exécuter APRÈS 001_babisource_schema.sql dans Supabase > SQL Editor.
-- Remplace la politique temporaire babisource_dev_all par des politiques strictes
-- isolant les fournisseurs, livreurs, clients et rôles métiers.
-- =============================================================================

-- 1. Colonnes d'appartenance (isolation client / fournisseur / livreur)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS portal_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. Tables RBAC
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.roles (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_staff BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.permissions (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_code TEXT NOT NULL REFERENCES public.roles(code) ON DELETE CASCADE,
  permission_code TEXT NOT NULL REFERENCES public.permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL REFERENCES public.roles(code) ON DELETE CASCADE,
  supplier_id TEXT NULL REFERENCES public.suppliers(id) ON DELETE SET NULL,
  courier_id TEXT NULL REFERENCES public.couriers(id) ON DELETE SET NULL,
  assigned_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role_code)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON public.user_roles (user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role_code ON public.user_roles (role_code);
CREATE INDEX IF NOT EXISTS idx_orders_customer_user_id ON public.orders (customer_user_id);

-- 3. Données de référence : 10 rôles & permissions granulaires
INSERT INTO public.roles (code, label, description, is_staff) VALUES
  ('SUPER_ADMIN', 'Super Administrateur', 'Accès intégral et gestion des paramètres/rôles.', TRUE),
  ('ADMIN', 'Administrateur', 'Gestion opérationnelle complète hors secrets système.', TRUE),
  ('CATALOG_MANAGER', 'Responsable Catalogue', 'Fiches produits, catégories, offres fournisseurs et stocks.', TRUE),
  ('ORDER_OPERATOR', 'Opérateur Commandes', 'Confirmation, attribution et suivi fournisseurs/WhatsApp.', TRUE),
  ('FINANCE_MANAGER', 'Responsable Finance', 'Encaissements COD/MoMo, reversements, dépenses et exports.', TRUE),
  ('LOGISTICS_MANAGER', 'Responsable Logistique', 'Livreurs, zones Abidjan, collectes et livraisons.', TRUE),
  ('CUSTOMER_SUPPORT', 'Support Client', 'Suivi commandes, litiges et retours.', TRUE),
  ('SUPPLIER', 'Fournisseur (Portail optionnel)', 'Accès strictement isolé à ses offres et sous-commandes.', FALSE),
  ('COURIER', 'Livreur partenaire', 'Accès strictement isolé à ses courses assignées.', FALSE),
  ('CUSTOMER', 'Client boutique', 'Accès strictement isolé à ses propres commandes.', FALSE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.permissions (code, label) VALUES
  ('suppliers', 'Gérer les fournisseurs'),
  ('catalog', 'Gérer le catalogue et les offres'),
  ('inventory', 'Vérifier et actualiser les stocks'),
  ('orders', 'Gérer et attribuer les commandes'),
  ('logistics', 'Gérer les livreurs et zones'),
  ('finance', 'Gérer encaissements, règlements et dépenses'),
  ('settings', 'Gérer les paramètres et rôles'),
  ('audit', 'Consulter le journal d’audit')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_code, permission_code) VALUES
  ('SUPER_ADMIN', 'suppliers'), ('SUPER_ADMIN', 'catalog'), ('SUPER_ADMIN', 'inventory'),
  ('SUPER_ADMIN', 'orders'), ('SUPER_ADMIN', 'logistics'), ('SUPER_ADMIN', 'finance'),
  ('SUPER_ADMIN', 'settings'), ('SUPER_ADMIN', 'audit'),
  ('ADMIN', 'suppliers'), ('ADMIN', 'catalog'), ('ADMIN', 'inventory'),
  ('ADMIN', 'orders'), ('ADMIN', 'logistics'), ('ADMIN', 'finance'), ('ADMIN', 'audit'),
  ('CATALOG_MANAGER', 'catalog'), ('CATALOG_MANAGER', 'inventory'), ('CATALOG_MANAGER', 'suppliers'),
  ('ORDER_OPERATOR', 'orders'), ('ORDER_OPERATOR', 'inventory'),
  ('FINANCE_MANAGER', 'finance'), ('FINANCE_MANAGER', 'audit'),
  ('LOGISTICS_MANAGER', 'logistics'), ('LOGISTICS_MANAGER', 'orders'),
  ('CUSTOMER_SUPPORT', 'orders')
ON CONFLICT DO NOTHING;

-- 4. Fonctions helper SECURITY DEFINER (évite la récursion RLS)
CREATE OR REPLACE FUNCTION public.has_role(target_role TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = auth.uid() AND ur.role_code = target_role
  );
$$;

CREATE OR REPLACE FUNCTION public.has_permission(target_perm TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.role_permissions rp ON rp.role_code = ur.role_code
    WHERE ur.user_id = auth.uid() AND rp.permission_code = target_perm
  );
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.roles r ON r.code = ur.role_code
    WHERE ur.user_id = auth.uid() AND r.is_staff = TRUE
  );
$$;

-- Rôle effectif de l'utilisateur connecté (priorité alignée sur server/middleware/auth.ts).
-- Utilisée par les politiques des migrations 004 (SAV/finance) et 005 (portails) :
-- sans cette définition, la création de ces politiques échoue (« function does not exist »).
CREATE OR REPLACE FUNCTION public.current_staff_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ur.role_code
  FROM public.user_roles ur
  WHERE ur.user_id = auth.uid()
  ORDER BY CASE ur.role_code
    WHEN 'SUPER_ADMIN' THEN 0
    WHEN 'ADMIN' THEN 1
    WHEN 'FINANCE_MANAGER' THEN 2
    WHEN 'CATALOG_MANAGER' THEN 3
    WHEN 'LOGISTICS_MANAGER' THEN 4
    WHEN 'ORDER_OPERATOR' THEN 5
    WHEN 'CUSTOMER_SUPPORT' THEN 6
    WHEN 'SUPPLIER' THEN 7
    WHEN 'COURIER' THEN 8
    WHEN 'CUSTOMER' THEN 9
    ELSE 10
  END
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.user_supplier_id()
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

CREATE OR REPLACE FUNCTION public.user_courier_id()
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

-- 5. Trigger automatique de création de profil (le 1er inscrit devient SUPER_ADMIN)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_staff INT;
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
  )
  ON CONFLICT (id) DO NOTHING;

  SELECT COUNT(*) INTO existing_staff
  FROM public.user_roles
  WHERE role_code = 'SUPER_ADMIN';

  IF existing_staff = 0 THEN
    INSERT INTO public.user_roles (user_id, role_code)
    VALUES (NEW.id, 'SUPER_ADMIN')
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.user_roles (user_id, role_code)
    VALUES (NEW.id, 'CUSTOMER')
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 6. Activation RLS sur les tables RBAC & suppression des politiques dev permissives
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'categories','suppliers','products','supplier_products','inventory_events',
    'delivery_zones','couriers','orders','supplier_orders','payments',
    'supplier_settlements','expenses','financial_ledger','communication_logs',
    'audit_logs','app_settings'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS babisource_dev_all ON public.%I;', tbl);
  END LOOP;
END $$;

-- 7. Politiques RLS strictes

-- RBAC tables
DROP POLICY IF EXISTS profiles_self_or_admin ON public.profiles;
CREATE POLICY profiles_self_or_admin ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.has_role('SUPER_ADMIN') OR public.has_role('ADMIN'));

DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
CREATE POLICY profiles_self_update ON public.profiles
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS roles_read_auth ON public.roles;
CREATE POLICY roles_read_auth ON public.roles FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS permissions_read_staff ON public.permissions;
CREATE POLICY permissions_read_staff ON public.permissions FOR SELECT USING (public.is_staff());

DROP POLICY IF EXISTS role_perms_read_staff ON public.role_permissions;
CREATE POLICY role_perms_read_staff ON public.role_permissions FOR SELECT USING (public.is_staff());

DROP POLICY IF EXISTS user_roles_self_or_admin ON public.user_roles;
CREATE POLICY user_roles_self_or_admin ON public.user_roles
  FOR SELECT USING (user_id = auth.uid() OR public.has_role('SUPER_ADMIN'));

DROP POLICY IF EXISTS user_roles_admin_manage ON public.user_roles;
CREATE POLICY user_roles_admin_manage ON public.user_roles
  FOR ALL USING (public.has_role('SUPER_ADMIN')) WITH CHECK (public.has_role('SUPER_ADMIN'));

-- Catégories & Zones : lecture publique des éléments actifs uniquement
DROP POLICY IF EXISTS categories_public_read ON public.categories;
CREATE POLICY categories_public_read ON public.categories
  FOR SELECT USING (is_active = TRUE OR public.is_staff());

DROP POLICY IF EXISTS categories_staff_write ON public.categories;
CREATE POLICY categories_staff_write ON public.categories
  FOR ALL USING (public.has_permission('catalog')) WITH CHECK (public.has_permission('catalog'));

DROP POLICY IF EXISTS zones_public_read ON public.delivery_zones;
CREATE POLICY zones_public_read ON public.delivery_zones
  FOR SELECT USING (is_active = TRUE OR public.is_staff());

DROP POLICY IF EXISTS zones_logistics_write ON public.delivery_zones;
CREATE POLICY zones_logistics_write ON public.delivery_zones
  FOR ALL USING (public.has_permission('logistics')) WITH CHECK (public.has_permission('logistics'));

-- Produits publics : jamais de prix d'achat ici (séparés dans supplier_products)
DROP POLICY IF EXISTS products_public_read ON public.products;
CREATE POLICY products_public_read ON public.products
  FOR SELECT USING (publication_status = 'PUBLISHED' OR public.is_staff() OR public.has_role('SUPPLIER'));

DROP POLICY IF EXISTS products_catalog_write ON public.products;
CREATE POLICY products_catalog_write ON public.products
  FOR ALL USING (public.has_permission('catalog')) WITH CHECK (public.has_permission('catalog'));

-- Fournisseurs : strictement invisible au public et aux concurrents
DROP POLICY IF EXISTS suppliers_read_scoped ON public.suppliers;
CREATE POLICY suppliers_read_scoped ON public.suppliers
  FOR SELECT USING (public.is_staff() OR id = public.user_supplier_id());

DROP POLICY IF EXISTS suppliers_write_staff ON public.suppliers;
CREATE POLICY suppliers_write_staff ON public.suppliers
  FOR ALL USING (public.has_permission('suppliers')) WITH CHECK (public.has_permission('suppliers'));

-- Offres fournisseurs (prix d'achat privés !) : isolées par fournisseur
DROP POLICY IF EXISTS offers_read_scoped ON public.supplier_products;
CREATE POLICY offers_read_scoped ON public.supplier_products
  FOR SELECT USING (public.is_staff() OR supplier_id = public.user_supplier_id());

DROP POLICY IF EXISTS offers_write_staff ON public.supplier_products;
CREATE POLICY offers_write_staff ON public.supplier_products
  FOR ALL USING (public.has_permission('catalog') OR public.has_permission('inventory'))
  WITH CHECK (public.has_permission('catalog') OR public.has_permission('inventory'));

-- Événements de stock : append-only pour traçabilité
DROP POLICY IF EXISTS inventory_events_read ON public.inventory_events;
CREATE POLICY inventory_events_read ON public.inventory_events
  FOR SELECT USING (public.is_staff() OR supplier_id = public.user_supplier_id());

DROP POLICY IF EXISTS inventory_events_insert ON public.inventory_events;
CREATE POLICY inventory_events_insert ON public.inventory_events
  FOR INSERT WITH CHECK (public.has_permission('inventory') OR public.has_permission('orders'));

-- Livreurs
DROP POLICY IF EXISTS couriers_read_scoped ON public.couriers;
CREATE POLICY couriers_read_scoped ON public.couriers
  FOR SELECT USING (public.is_staff() OR id = public.user_courier_id());

DROP POLICY IF EXISTS couriers_write_logistics ON public.couriers;
CREATE POLICY couriers_write_logistics ON public.couriers
  FOR ALL USING (public.has_permission('logistics')) WITH CHECK (public.has_permission('logistics'));

-- Commandes clients : isolées par customer_user_id
DROP POLICY IF EXISTS orders_read_scoped ON public.orders;
CREATE POLICY orders_read_scoped ON public.orders
  FOR SELECT USING (public.is_staff() OR customer_user_id = auth.uid());

DROP POLICY IF EXISTS orders_write_staff ON public.orders;
CREATE POLICY orders_write_staff ON public.orders
  FOR ALL USING (public.has_permission('orders')) WITH CHECK (public.has_permission('orders'));

-- Sous-commandes fournisseurs : isolées par supplier_id / courier_id
DROP POLICY IF EXISTS suborders_read_scoped ON public.supplier_orders;
CREATE POLICY suborders_read_scoped ON public.supplier_orders
  FOR SELECT USING (
    public.is_staff()
    OR assigned_supplier_id = public.user_supplier_id()
    OR courier_id = public.user_courier_id()
  );

DROP POLICY IF EXISTS suborders_write_staff ON public.supplier_orders;
CREATE POLICY suborders_write_staff ON public.supplier_orders
  FOR ALL USING (public.has_permission('orders') OR public.has_permission('logistics'))
  WITH CHECK (public.has_permission('orders') OR public.has_permission('logistics'));

-- Finance : STRICTEMENT staff Finance / Admin (pas d'accès fournisseur aux autres ni client)
DROP POLICY IF EXISTS payments_finance_all ON public.payments;
CREATE POLICY payments_finance_all ON public.payments
  FOR ALL USING (public.has_permission('finance') OR public.has_permission('orders'))
  WITH CHECK (public.has_permission('finance') OR public.has_permission('orders'));

DROP POLICY IF EXISTS settlements_read_scoped ON public.supplier_settlements;
CREATE POLICY settlements_read_scoped ON public.supplier_settlements
  FOR SELECT USING (public.has_permission('finance') OR supplier_id = public.user_supplier_id());

DROP POLICY IF EXISTS settlements_write_finance ON public.supplier_settlements;
CREATE POLICY settlements_write_finance ON public.supplier_settlements
  FOR INSERT WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS settlements_update_finance ON public.supplier_settlements;
CREATE POLICY settlements_update_finance ON public.supplier_settlements
  FOR UPDATE USING (public.has_permission('finance')) WITH CHECK (public.has_permission('finance'));

DROP POLICY IF EXISTS expenses_finance_all ON public.expenses;
CREATE POLICY expenses_finance_all ON public.expenses
  FOR ALL USING (public.has_permission('finance')) WITH CHECK (public.has_permission('finance'));

-- Grand livre & Journal d'audit : IMMUABLES (INSERT uniquement, jamais UPDATE/DELETE)
DROP POLICY IF EXISTS ledger_read_finance ON public.financial_ledger;
CREATE POLICY ledger_read_finance ON public.financial_ledger
  FOR SELECT USING (public.has_permission('finance'));

DROP POLICY IF EXISTS ledger_insert_finance ON public.financial_ledger;
CREATE POLICY ledger_insert_finance ON public.financial_ledger
  FOR INSERT WITH CHECK (public.has_permission('finance') OR public.has_permission('orders'));

DROP POLICY IF EXISTS comm_logs_read_staff ON public.communication_logs;
CREATE POLICY comm_logs_read_staff ON public.communication_logs
  FOR SELECT USING (public.is_staff() OR supplier_id = public.user_supplier_id());

DROP POLICY IF EXISTS comm_logs_insert_staff ON public.communication_logs;
CREATE POLICY comm_logs_insert_staff ON public.communication_logs
  FOR INSERT WITH CHECK (public.has_permission('orders') OR public.has_permission('suppliers'));

DROP POLICY IF EXISTS audit_logs_read ON public.audit_logs;
CREATE POLICY audit_logs_read ON public.audit_logs
  FOR SELECT USING (public.has_permission('audit'));

DROP POLICY IF EXISTS audit_logs_insert ON public.audit_logs;
CREATE POLICY audit_logs_insert ON public.audit_logs
  FOR INSERT WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS settings_read_staff ON public.app_settings;
CREATE POLICY settings_read_staff ON public.app_settings
  FOR SELECT USING (public.is_staff());

DROP POLICY IF EXISTS settings_write_admin ON public.app_settings;
CREATE POLICY settings_write_admin ON public.app_settings
  FOR ALL USING (public.has_permission('settings')) WITH CHECK (public.has_permission('settings'));
