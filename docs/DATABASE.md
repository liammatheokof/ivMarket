# Base de données

## Mode de fonctionnement

- **Développement / démo** : état en mémoire persisté dans `data/store.json`
  (écriture atomique fichier temporaire + rename, rollback par clone). Régénéré
  au premier démarrage ; **jamais** versionné dans Git.
- **Production** : Supabase PostgreSQL, source de vérité. Au démarrage,
  `refreshSupabaseBridge()` teste la connexion ; les opérations critiques passent
  par des RPC atomiques (`SELECT … FOR UPDATE`).

## Migrations (ordre imposé)

| # | Fichier | Contenu |
|---|---|---|
| 001 | `001_babisource_schema.sql` | 16 tables cœur + RLS (politique transitoire de dev) |
| 002 | `002_auth_rbac_rls.sql` | profiles/roles/permissions/user_roles, helpers `has_role()`, `current_staff_role()`, suppression de la politique permissive, RLS par rôle |
| 003 | `003_catalog_brands_variants_atomic_rpc.sql` | brands, product_variants, bucket Storage `product-media`, 5 RPC atomiques |
| 004 | `004_aftersales_refunds_reconciliation.sql` | refunds, reconciliations, colonnes SAV/preuves |
| 005 | `005_portals_rls_isolation.sql` | `current_supplier_id()`/`current_courier_id()`, isolation stricte des portails |
| 006 | `006_security_rls_hardening_and_missing_tables.sql` | Durcissement RLS, triggers append-only, tables manquantes (customers, reviews, newsletter, sessions révoquées…) |
| 007 | `007_cash_collections_domain.sql` | Domaine caisse : `payments.collector_name` → `received_by`, ajout de `courier_id`, rattachement des livreurs, index de caisse |
| 008 | `008_courier_cash_register.sql` | Caisse livreur : table `cash_movements` (grand livre signé COLLECT/REMIT/ADJUST), `couriers.cash_limit_xof`, RLS + immuabilité, reprise des encaissements |

État vérifié le 24/12/2026 sur le projet `eMarketIvoire` (qrrphnqyiiuvebsostei) :
25 tables (26 avec `cash_movements` après la migration 008), RLS active sur 25/25,
migrations **001 → 005 appliquées** (006, 007 et 008 restant à appliquer), 0 ligne métier
(base prête mais vide).

## Entités principales

- **Identité** : profiles, user_roles, role_permissions, user_addresses
- **Fournisseurs** : suppliers (+documents, catégories autorisées, zones)
- **Catalogue** : categories, brands, products, product_variants, product_images, supplier_offers
- **Stock** : inventory events (utilisateur, motif, quantités avant/après), alertes
- **Commandes** : orders, order_items, supplier_suborders (+ historique, preuves, retours, litiges)
- **Caisse** : `payments` (encaissements espèces — entité `CashCollection` : `received_by`, `courier_id`, `variance_xof`), `cash_movements` (grand livre du cash détenu par les livreurs, montants signés — voir `docs/CAISSE.md`), refunds, reconciliations
- **Finance** : supplier_settlements, expenses, financial_ledger_entries
- **Logistique** : delivery_zones, couriers
- **Communication** : communications (WhatsApp assisté, journalisé)
- **Administration** : audit_logs, app_settings

## Règles de conception

- UUID pour les identifiants, clés étrangères, contraintes CHECK, index sur les
  champs interrogés, timestamps partout.
- Montants **XOF entiers** ; cohérence financière contrôlée par les RPC.
- RLS **jamais désactivée** ; la migration 001 seule (politique ouverte) ne doit
  jamais être déployée sans 002.
- Snapshots immuables des prix à la confirmation ; suppression logique pour les
  données métier sensibles.

## Application des migrations

Voir `docs/PRODUCTION_DEPLOYMENT.md` (ordre, vérifications post-migration,
`GET /api/v1/health` → `supabaseActive: true`).
