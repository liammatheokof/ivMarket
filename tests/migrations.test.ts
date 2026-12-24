import test from 'node:test';
import assert from 'node:assert/strict';
import { getMigrationSql } from '../server/supabase.ts';

test('migration 006 is loadable, non-destructive, and enforces critical RLS/security hardening', () => {
  const sql = getMigrationSql('006');
  assert.ok(sql.length > 1000, 'Expected migration 006 SQL content to be populated');

  // Non-destructive guarantees
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i);

  // Inter-tenant escape fix: current_supplier_id / current_courier_id read user_roles only
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.current_supplier_id\(\)[\s\S]*?FROM public\.user_roles/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.current_courier_id\(\)[\s\S]*?FROM public\.user_roles/);
  assert.match(sql, /CREATE TRIGGER trg_protect_profiles_sensitive_columns/);
  assert.match(sql, /CREATE TRIGGER trg_protect_supplier_offer_columns/);

  // Payments & ledger hardening
  assert.match(sql, /DROP POLICY IF EXISTS payments_finance_all ON public\.payments;/);
  assert.match(sql, /CREATE POLICY ledger_insert_finance_only ON public\.financial_ledger/);
  assert.match(sql, /CREATE TRIGGER trg_financial_ledger_append_only/);
  assert.match(sql, /CREATE TRIGGER trg_audit_logs_append_only/);

  // SECURITY DEFINER execution lockdown
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.has_role\(TEXT\) FROM PUBLIC, anon;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.has_permission\(TEXT\) FROM PUBLIC, anon;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.current_supplier_id\(\) FROM PUBLIC, anon;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.current_courier_id\(\) FROM PUBLIC, anon;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.handle_new_user\(\) FROM PUBLIC, anon, authenticated;/);

  // No automatic SUPER_ADMIN promotion in handle_new_user()
  const handleNewUserBlock = sql.match(/CREATE OR REPLACE FUNCTION public\.handle_new_user\(\)[\s\S]*?\$\$;/);
  assert.ok(handleNewUserBlock, 'Expected handle_new_user definition in 006');
  assert.doesNotMatch(handleNewUserBlock[0], /SUPER_ADMIN/);

  // Confirmation code masked in deliver_suborder_atomic
  assert.match(sql, /RAISE EXCEPTION 'Code de confirmation incorrect\.'/);
  assert.doesNotMatch(sql, /attendu\s*:\s*%/i);

  // Private storage bucket for proofs
  assert.match(sql, /'private-proofs'[\s\S]*?FALSE/);

  // Missing tables required by P0-5
  for (const tbl of [
    'webhook_events',
    'customers',
    'product_reviews',
    'newsletter_subscribers',
    'revoked_sessions',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`));
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY;`));
  }
});

test('migration 007 — bascule du domaine caisse (collector_name → received_by + courier_id)', () => {
  const sql = getMigrationSql('007');
  assert.ok(sql.length > 400, 'Expected migration 007 SQL content to be populated');

  // Non destructive
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);

  // Renommage gardé par un test d'existence (idempotent)
  assert.match(sql, /information_schema\.columns[\s\S]*?column_name = 'collector_name'/);
  assert.match(sql, /RENAME COLUMN collector_name TO received_by/);

  // Nouvelle colonne livreur + rattachement historique + index
  assert.match(sql, /ADD COLUMN IF NOT EXISTS courier_id TEXT REFERENCES public\.couriers\(id\) ON DELETE SET NULL/);
  assert.match(sql, /SET courier_id = c\.id[\s\S]*?FROM public\.couriers c/);
  assert.match(sql, /idx_payments_courier_id/);

  // Les libellés génériques ne doivent pas devenir des encaisseurs
  assert.match(sql, /lower\(btrim\(collector_name\)\) IN \('', 'à assigner', 'non assigné', 'non assigne'\)/);
  assert.match(sql, /ALTER COLUMN received_by DROP NOT NULL/);
});

test('migration 008 — caisse livreur : grand livre signé + plafond, non destructif', () => {
  const sql = getMigrationSql('008');
  assert.ok(sql.length > 1000, 'Expected migration 008 SQL content to be populated');

  // Non destructif et rejouable
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.cash_movements/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS cash_limit_xof INTEGER NOT NULL DEFAULT 100000/);

  // Grand livre signé, types contrôlés
  assert.match(sql, /type TEXT NOT NULL CHECK \(type IN \('COLLECT', 'REMIT', 'ADJUST'\)\)/);
  assert.match(sql, /amount_xof INTEGER NOT NULL CHECK \(amount_xof <> 0\)/);
  assert.match(sql, /payment_id TEXT REFERENCES public\.payments\(id\) ON DELETE SET NULL/);

  // Idempotence de la reprise : un seul COLLECT / REMIT par encaissement
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_movements_payment_type/);

  // RLS : staff en lecture, finance en écriture, livreur sur sa caisse
  assert.match(sql, /ALTER TABLE public\.cash_movements ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /CREATE POLICY cash_movements_read_staff ON public\.cash_movements/);
  assert.match(sql, /courier_id = public\.current_courier_id\(\)/);
  assert.match(sql, /CREATE POLICY cash_movements_write_finance ON public\.cash_movements/);

  // Grand livre immuable : correction par ADJUST, jamais par réécriture
  assert.match(sql, /FOR UPDATE USING \(false\) WITH CHECK \(false\)/);
  assert.match(sql, /FOR DELETE USING \(false\)/);

  // Reprise historique des encaissements existants
  assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.match(sql, /'cm-' \|\| p\.id \|\| '-collect'/);
  assert.match(sql, /'cm-' \|\| p\.id \|\| '-remit'/);
});

test('migration 009 — clôtures de caisse (Z) et dépôts bancaires, non destructive', () => {
  const sql = getMigrationSql('009');
  assert.ok(sql.length > 1000, 'Expected migration 009 SQL content to be populated');

  // Non destructif et rejouable
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.cash_closings/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.bank_deposits/);

  // Un seul Z par (livreur, journée) : la clé de non-répétition
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_closings_courier_date/);
  assert.match(sql, /ON public\.cash_closings\(courier_id, business_date\)/);

  // Statuts contrôlés et écart toujours motivé
  assert.match(sql, /CHECK \(status IN \('OPEN', 'PENDING_VALIDATION', 'VALIDATED', 'APPROVED'\)\)/);
  assert.match(sql, /CHECK \(variance_xof = 0 OR length\(btrim\(variance_reason\)\) >= 5\)/);

  // Dépôt : montant strictement positif, clôtures rattachées
  assert.match(sql, /amount_xof INTEGER NOT NULL CHECK \(amount_xof > 0\)/);
  assert.match(sql, /closing_ids TEXT\[\]/);

  // RLS : lecture staff/livreur concerné, écriture finance, journée verrouillée immuable
  assert.match(sql, /ALTER TABLE public\.cash_closings ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /ALTER TABLE public\.bank_deposits ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /courier_id = public\.current_courier_id\(\)/);
  assert.match(sql, /CREATE POLICY cash_closings_write_finance ON public\.cash_closings/);
  assert.match(sql, /CREATE POLICY cash_closings_no_update_when_locked ON public\.cash_closings[\s\S]*?USING \(locked_at IS NULL\)/);
});

test('migration 010 — garde-fous caisse livreur (fonds de caisse + suspension)', () => {
  const sql = getMigrationSql('010');
  assert.ok(sql.length > 1000, 'Expected migration 010 SQL content to be populated');

  // Non destructif et rejouable
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS float_xof INTEGER NOT NULL DEFAULT 5000/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS suspension_mode TEXT/);

  // Intégrité : pas de fonds négatif, pas de statut de suspension inventé
  assert.match(sql, /ADD CONSTRAINT couriers_float_xof_check CHECK \(float_xof >= 0\)/);
  assert.match(sql, /CHECK \(suspension_mode IS NULL OR suspension_mode IN \('AUTO_LIMIT', 'MANUAL'\)\)/);

  // Vue de contrôle : capacité restante calculée côté base
  assert.match(sql, /CREATE OR REPLACE VIEW public\.courier_cash_safeguards/);
  assert.match(sql, /capacity_xof/);
  assert.match(sql, /is_over_limit/);
});

test('migration 011 — reçus numérotés, chaînés et immuables', () => {
  const sql = getMigrationSql('011');
  assert.ok(sql.length > 1000, 'Expected migration 011 SQL content to be populated');

  // Non destructif et rejouable
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.receipts/);

  // Un encaissement = un reçu, numérotation et séquence uniques
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_payment/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_sequence/);
  assert.match(sql, /number TEXT NOT NULL UNIQUE/);

  // Chaîne d'empreintes + annulation motivée
  assert.match(sql, /hash TEXT NOT NULL/);
  assert.match(sql, /previous_hash TEXT NOT NULL/);
  assert.match(sql, /CHECK \(status <> 'VOID' OR length\(btrim\(void_reason\)\) >= 5\)/);

  // Journal immuable : pas de suppression, champs scellés protégés par trigger
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.prevent_receipt_rewrite\(\)/);
  assert.match(sql, /CREATE TRIGGER trg_receipts_immutable/);
  assert.match(sql, /RAISE EXCEPTION 'Un reçu ne peut pas être supprimé/);
  assert.match(sql, /CREATE POLICY receipts_no_delete ON public\.receipts[\s\S]*?USING \(false\)/);
});

test('migration 012 — dossiers d’écart de caisse (constat, décision, retenue)', () => {
  const sql = getMigrationSql('012');
  assert.ok(sql.length > 1000, 'Expected migration 012 SQL content to be populated');

  // Non destructif et rejouable
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.cash_variance_cases/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_variance_cases_closing/);

  // Statuts et décisions contrôlés, décision bornée par l'écart
  assert.match(sql, /CHECK \(status IN \('OPEN', 'EXPLAINED', 'RESOLVED'\)\)/);
  assert.match(sql, /CHECK \(decision IS NULL OR decision IN \('DEDUCTION', 'REFUND', 'WRITE_OFF'\)\)/);
  assert.match(sql, /ADD CONSTRAINT variance_cases_decision_amount_check[\s\S]*?CHECK \(decision_xof <= abs\(amount_xof\)\)/);

  // Pas d'état fantôme : instruit ⇒ décision + auteur, expliqué ⇒ explication ≥ 10
  assert.match(sql, /ADD CONSTRAINT variance_cases_resolved_check/);
  assert.match(sql, /ADD CONSTRAINT variance_cases_explained_check/);
  assert.match(sql, /CHECK \(NOT \(amount_xof > 0 AND decision = 'DEDUCTION'\)\)/);

  // KPI par livreur (taux rapporté aux remises) et RLS
  assert.match(sql, /CREATE OR REPLACE VIEW public\.courier_variance_kpis/);
  assert.match(sql, /variance_rate_pct/);
  assert.match(sql, /ALTER TABLE public\.cash_variance_cases ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /CREATE POLICY variance_cases_write_finance/);
});
