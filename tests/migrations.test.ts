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
