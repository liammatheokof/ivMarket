# IMPLEMENTATION MASTER PLAN — IV Market / BabiSource

> **Date d'audit :** 24 décembre 2026  
> **Référentiel :** [`docs/MAJ.md`](./MAJ.md) (Prompt Master — Enterprise Upgrade)  
> **Historique comparé :** [`docs/ANALYSE_COMPLETE_2026-12-23.md`](./ANALYSE_COMPLETE_2026-12-23.md) et [`docs/PHASE_0_AUDIT.md`](./PHASE_0_AUDIT.md)  
> **Méthode :** inspection directe du code source réel, des migrations SQL `001 → 005`, de `package.json`, de `.github/workflows/ci.yml`, `bun audit` et tests unitaires rapides (`payments`, `spreadsheet`, `openapi`). Aucune opération destructive ni migration distante exécutée.

---

## 1. État initial du projet (comparatif vs audits précédents)

### Améliorations déjà vérifiées depuis le 23/12/2026
- `package.json` nettoyé : `name: "babisource"` (`1.0.0`), `react-is` ajouté, `helmet` intégré dans `server.ts` (en production avec CSP adaptée).
- Build frontend opérationnel (`vite build` + `tsc --noEmit` sans erreur).
- Audit dépendances `bun audit` : **0 vulnérabilité** sur 306 paquets.
- Modularisation backend amorcée : `server/seed.ts` extrait de `server/store.ts` (223 lignes), `server/scheduler.ts` ajouté, `server/lib/payments/` créé (interface + adaptateur `SANDBOX`).
- Code-splitting frontend actif dans `src/App.tsx` via `React.lazy` sur les 11 vues et `AuthGate`.
- CMS Boutique enrichi (`src/views/CmsView.tsx`, Hero Studio, Catégories & images, Collections de produits avec liaison produits publiés).
- Tests unitaires rapides exécutés et verts : `tests/payments.test.ts`, `tests/spreadsheet.test.ts`, `tests/openapi.test.ts` (15/15).

### Constat global
Le socle fonctionnel couvre les 4 surfaces (boutique publique, back-office webmaster, portail fournisseur, portail livreur), mais **11 anomalies P0 vérifiées** bloquent la mise en production sécurisée (paiements/webhooks, élévation de privilèges Auth/RLS, exposition publique de justificatifs, fuite du code OTP, persistance Supabase incomplète et désalignement CI/lockfile).

---

## 2. Architecture existante

| Couche | État vérifié dans le dépôt | Volume / Fichiers clés |
|---|---|---|
| **Frontend** | React 19, Vite 8, TypeScript strict, Tailwind CSS v4, `motion`, `recharts`, `lucide-react` | `src/App.tsx` (387 l.), 11 vues (`CmsView.tsx` 2 921 l., `CatalogView.tsx` 1 532 l., `OrdersView.tsx` 1 277 l., `FinanceView.tsx` 1 061 l., `LogisticsView.tsx` 851 l., `SettingsView.tsx` 849 l., `MarketplaceView.tsx` 839 l., `SuppliersView.tsx` 748 l., `DashboardView.tsx` 619 l., `CourierPortalView.tsx` 553 l., `SupplierPortalView.tsx` 485 l.) |
| **Backend API** | Node.js / Express 4 (`tsx server.ts`), Zod 4, Helmet 9, `express.json` | `server.ts` (197 l.), 15 fichiers routeurs dans `server/routes/` (82 définitions de routes), `server/engine.ts` (658 l.), `server/store.ts` (223 l.), `server/supabase.ts` (1 024 l.) |
| **Auth & Sécurité** | Double mode : JWT Supabase + tokens HMAC locaux (`bs1.*` staff, `cust1.*` clients), mots de passe `scrypt` + `timingSafeEqual` | `server/middleware/auth.ts` (408 l.), `server/lib/customerAuth.ts` (340 l.), `server/lib/staffUsers.ts` (178 l.), `server/lib/env.ts` (30 l.) |
| **Paiements** | Contrat abstrait + adaptateur `SANDBOX` uniquement (opérateurs live non configurés) | `server/lib/payments/types.ts`, `sandbox.ts`, `index.ts`, `server/routes/payments.ts` |
| **Persistance** | Fallback local `data/*.json` actif par défaut ; pont Supabase optionnel (`supabaseActive=false` dans le runtime actuel) | `data/store.json`, `data/customers.json`, `data/staff_users.json`, `data/reviews.json`, `data/newsletter.json`, 5 migrations SQL (`001` → `005`) |
| **Modèle partagé** | Types, labels FR, machine à états, permissions RBAC, config CMS | `shared/types.ts` (1 349 l.) |
| **CI / Tests** | GitHub Actions (`ci.yml`) + 6 fichiers de tests (`node:test`) | `.github/workflows/ci.yml`, `tests/*.test.ts`, `docs/openapi.yaml` |

> **Total mesuré (code principal + migrations) :** ~26 713 lignes.

---

## 3. Cartographie fonctionnelle

| Domaine | État réel | Remarques |
|---|---|---|
| **Boutique publique & CMS** | Opérationnel (local) | Catalogue publié sans prix d'achat, recherche/filtres, panier, checkout, suivi, avis, newsletter, CMS complet (Hero, Catégories, Collections liées aux produits). |
| **Back-office SuperAdmin** | Opérationnel (local) | Dashboard KPI, Priority Cards, CRM fournisseurs, catalogue multi-offres, stocks & péremption, commandes multi-fournisseurs, failover, logistique Abidjan, finance, audit, RBAC local. |
| **Portail Fournisseur (`DIGITAL_PORTAL`)** | Opérationnel (local) | Isolation serveur par `req.auth.supplierId` sur offres, sous-commandes et règlements. Faille RLS côté Supabase (`P0-RLS-01`). |
| **Portail Livreur (`COURIER`)** | Opérationnel (local) | Isolation serveur par `req.auth.courierId`, preuve de livraison (code + photo), signalement d'échec. Stockage photo public (`P0-STOR-01`). |
| **Paiements Mobile Money** | Partiel (Sandbox) | Aucun opérateur réel connecté (clés officielles absentes). Webhook cassé sur payload JSON (`P0-PAY-01`) et Sandbox non bloqué en prod (`P0-PAY-02`). |
| **SAV / Remboursements / Rapprochement** | Opérationnel (local) | APIs complètes dans `ordersExtras.ts` et `financeExtras.ts`, mais **non persistées dans Supabase** (`P0-DB-01`). |
| **Persistance PostgreSQL / Supabase** | Incomplet | `refunds`, `reconciliations`, `customers`, `staff_users`, `reviews`, `newsletter`, `brands` (lecture), colonnes `004` manquants dans `server/supabase.ts`. |

---

## 4. Registre des anomalies vérifiées

### P0 — Bloquant sécurité, données, paiements ou production

| ID | Domaine | Anomalie vérifiée | Fichiers & lignes exactes | Correctif attendu |
|---|---|---|---|---|
| **P0-PAY-01** | Paiements / Webhook | `express.json({ limit: '5mb' })` est monté globalement avant `paymentsRouter`. Sur `POST /api/v1/payments/webhooks/:provider` en JSON, `raw()` est ignoré et `rawBody` devient `"[object Object]"`, invalidant toute vérification HMAC. | `server.ts:25`, `server.ts:109`, `server/routes/payments.ts:19-36` | Monter la route webhook (ou capturer `req.rawBody` via `verify`) **avant** `express.json()` global ; ajouter un test HTTP d'intégration JSON signé. |
| **P0-PAY-02** | Paiements / Prod | `PAYMENTS_SANDBOX` est actif par défaut même en production (`!== 'false'`), avec un secret codé en dur `'sandbox-dev-secret-change-me'`. `sandbox.ts` ne vérifie que `APP_ENV === 'production'` (ignore `NODE_ENV`). | `server/lib/payments/index.ts:15-16`, `server/lib/payments/sandbox.ts:42` | Désactiver `SANDBOX` par défaut dès que `isProductionMode()` est vrai ; supprimer tout secret fallback en dur ; refuser de démarrer Sandbox sans `SANDBOX_WEBHOOK_SECRET` explicite. |
| **P0-PAY-03** | Paiements / Finance | La confirmation webhook met `payment.status = 'COLLECTED'` sans créer d'écriture `financial_ledger`, sans recalculer/transitionner les sous-commandes, sans vérifier la devise, sans horodatage anti-rejeu ni persistance durable des `eventId` traités. | `server/routes/payments.ts:47-76` | Ajouter journalisation durable des événements webhook (idempotence + anti-rejeu), écriture `financial_ledger`, mise à jour `subOrders`/`order`, et contrôle strict devise `XOF` + montant entier. |
| **P0-AUTH-01** | Auth / RBAC | Dans `verifySupabaseBearerToken`, `resolvedRole` est initialisé à `'ORDER_OPERATOR'`. Si un utilisateur Supabase valide n'a **aucune ligne** dans `user_roles` (`roleRows.length === 0`, sans erreur), il reçoit les droits `ORDER_OPERATOR`. | `server/middleware/auth.ts:240-279` | Refuser l'accès (`return null`) dès que `roleRows` est vide ou ne contient aucun rôle autorisé ; ne jamais attribuer de rôle staff par défaut. |
| **P0-AUTH-02** | Auth / Sessions | (a) `ADMIN_PASSCODE` accepte n'importe quel email. (b) `POST /auth/logout` ne révoque aucun token HMAC. (c) Désactiver un utilisateur staff (`isActive: false`) ou changer le mot de passe client ne révoque pas les tokens déjà émis (`bs1.*` / `cust1.*`). | `server/middleware/auth.ts:147-157, 199-232`, `server/routes/auth.ts:125`, `server/lib/staffUsers.ts:141`, `server/lib/customerAuth.ts:223-253` | Ajouter un contrôle de `tokenVersion` / révocation serveur (sessions) et vérifier `isActive` côté `verifyLocalSessionToken` ; restreindre ou journaliser explicitement l'email admin env. |
| **P0-RLS-01** | Supabase / RLS | **Élévation inter-tenant :** `profiles_self_update` autorise tout utilisateur à modifier toutes les colonnes de sa ligne `public.profiles`, où la migration `005` stocke `supplier_id` et `courier_id` lus par `current_supplier_id()`/`current_courier_id()`. Un fournisseur ou livreur peut usurper un concurrent via Data API. De plus, `supplier_offers_portal_update` laisse modifier `purchase_price_xof`, `verified_qty`, `reserved_qty`, `is_active`. | `supabase/migrations/002_auth_rbac_rls.sql:268-270`, `supabase/migrations/005_portals_rls_isolation.sql:5-7, 17-35, 51-61` | Nouvelle migration `006` : lire `supplier_id`/`courier_id` depuis `public.user_roles` uniquement, restreindre `profiles` update via trigger/grants colonnes (bloquer `is_active`, `supplier_id`, `courier_id`), et limiter les colonnes modifiables par un `SUPPLIER` sur `supplier_products` via RPC ou trigger. |
| **P0-RLS-02** | Supabase / RLS | `payments_finance_all` accorde `FOR ALL` (dont `DELETE`) au rôle disposant de `orders`, et `ledger_insert_finance` autorise `orders` à écrire dans `financial_ledger`. Les fonctions `SECURITY DEFINER` de `002` ne font pas `REVOKE EXECUTE ... FROM PUBLIC, anon`. | `supabase/migrations/002_auth_rbac_rls.sql:101-197, 376-379, 402-404` | Restreindre `payments` (`DELETE` interdit, écriture réservée finance/service_role), `financial_ledger` (append-only `service_role`/`finance`), et exécuter `REVOKE ALL ... FROM PUBLIC, anon` sur tous les helpers `SECURITY DEFINER`. |
| **P0-STOR-01** | Stockage / Vie privée | Les preuves de livraison (`proofs/*`) sont téléversées dans le bucket **public** `product-media` via `getPublicUrl()`. En fallback local, elles sont écrites dans `public/uploads/proofs/` servi publiquement sans authentification. | `server/supabase.ts:135-159`, `server.ts:112`, `server/routes/ordersExtras.ts:23, 74, 245`, `server/routes/portals.ts:21, 645` | Créer un bucket privé `private-proofs` (URL signées temporaires) + dossier local hors `public/` (`data/private_uploads/proofs/`) servi uniquement par route API authentifiée et autorisée par rôle/ressource. |
| **P0-SEC-01** | Logistique / Sécurité | Le code de confirmation de livraison (`deliveryConfirmationCode`) est **renvoyé en clair** dans le message d'erreur lors d'une saisie incorrecte. | `server/routes/ordersExtras.ts:258`, `supabase/migrations/003_catalog_brands_variants_atomic_rpc.sql:653` | Remplacer par un message générique (`Code de confirmation incorrect.`) côté API et dans la migration SQL `006`. |
| **P0-DB-01** | Persistance Supabase | `EXPECTED_TABLES`, `buildSyncSteps`, `syncStateToSupabase` et `loadStateFromSupabase` ne persistent pas `refunds`, `reconciliations`, `customerAccounts`, `reviews`, `newsletter`, les colonnes `004` (`delivery_attempts`, `delivery_failure_history`, `proof_of_delivery`, `return_info`, `dispute_info`, `reconciled_at`, `reconciliation_ref`), et renvoient `brands: []`. Les suppressions ne sont pas propagées (`if (step.rows.length === 0) continue;`). | `server/supabase.ts:58-75, 311-633, 652, 703-1024` | Étendre `EXPECTED_TABLES`, mappers sync/load et créer les tables manquantes en migration `006` (sans perte de données) ; préparer la transition vers des opérations SQL ciblées. |
| **P0-CI-01** | DevOps / CI | `.github/workflows/ci.yml` exécute `npm ci` et `npm audit --audit-level=high`, alors que le dépôt contient uniquement `bun.lock` (aucun `package-lock.json`). | `.github/workflows/ci.yml:32-45` | Aligner la CI sur `bun` (`oven-sh/setup-bun`, `bun install --frozen-lockfile`, `bun audit`) ou figer un lockfile unique validé. |

### P1 — Fiabilité et cohérence métier

| ID | Domaine | Anomalie vérifiée | Fichiers concernés | Correctif attendu |
|---|---|---|---|---|
| **P1-RBAC-01** | RBAC / API | `GET /api/v1/payments/providers` exige `finance:view` ; le rôle `ADMIN` possède `finance:read`, ce qui provoque un `403`. | `server/routes/payments.ts:94`, `shared/types.ts:1243` | Harmoniser sur `finance:read` (et aligner la matrice `002` SQL ↔ `shared/types.ts`). |
| **P1-RLS-03** | Schéma SQL | Triple source de vérité pour l'association utilisateur ↔ fournisseur/livreur (`user_roles`, `suppliers.portal_user_id`/`couriers.user_id`, `profiles`). | `supabase/migrations/002`, `005` | Centraliser sur `public.user_roles` comme unique source d'autorisation. |
| **P1-SEC-02** | Auth / Proxy | `app.set('trust proxy', ...)` absent : le rate-limiting basé sur `req.ip` regroupe tous les utilisateurs derrière un reverse proxy. | `server.ts`, `server/middleware/auth.ts:58-76` | Configurer `trust proxy` de manière explicite et documenter un rate-limit partagé (multi-instances). |
| **P1-SEC-03** | Upload client | `validateAvatarDataUrl` vérifie uniquement une regex base64 sans inspection de signature binaire (magic bytes). | `server/lib/customerAuth.ts:51, 90-107` | Réutiliser un helper partagé de validation MIME + signature binaire (`sniffImageType`). |
| **P1-PAY-04** | Paiements | L'interface `PaymentProvider` n'expose pas encore `refundPayment()`. Les adaptateurs Wave, Orange Money, MTN MoMo, Moov Money et Carte sont à créer (en état `UNAVAILABLE` sans clés officielles). | `server/lib/payments/types.ts`, `server/lib/payments/index.ts` | Étendre le contrat + ajouter les adaptateurs isolés documentés (aucune URL ni clé inventée). |
| **P1-DB-02** | Auth SQL | `handle_new_user()` promeut le 1er inscrit Supabase en `SUPER_ADMIN` si `user_roles` est vide : risqué si l'inscription publique est ouverte avant le bootstrap initial. | `supabase/migrations/002_auth_rbac_rls.sql:200-233` | Verrouiller le bootstrap initial ou documenter l'exécution préalable du compte admin. |
| **P1-API-01** | OpenAPI | Contrôle continu des 82 routes Express vs `docs/openapi.yaml` (156 entrées chemin/méthode détectées). | `docs/openapi.yaml`, `tests/openapi.test.ts` | Maintenir la parité complète et étendre `tests/openapi.test.ts`. |

### P2 — Performance, modularité et évolutivité

| ID | Domaine | Constat vérifié | Fichiers concernés |
|---|---|---|---|
| **P2-MOD-01** | Modularité | Fichiers volumineux à scinder progressivement : `CmsView.tsx` (2 921 l.), `seed.ts` (1 556 l.), `storefront.ts` (1 548 l.), `CatalogView.tsx` (1 532 l.), `shared/types.ts` (1 348 l.), `OrdersView.tsx` (1 277 l.), `FinanceView.tsx` (1 061 l.), `supabase.ts` (1 024 l.), `LogisticsView.tsx` (851 l.), `SettingsView.tsx` (849 l.), `MarketplaceView.tsx` (839 l.), `portals.ts` (833 l.). | Voir §2 |
| **P2-SCALE-01** | Scalabilité | `withTransaction()` s'appuie sur une file mémoire mono-processus + diff `JSON.stringify` global ; `scheduler.ts` utilise un `setInterval` interne sans verrou distribué. | `server/store.ts:177-207`, `server/scheduler.ts` |
| **P2-STATE-01** | Frontend | Rechargement global `GET /api/v1/bootstrap` après chaque mutation au lieu de requêtes/invalidations ciblées. | `src/App.tsx`, `src/lib/api.ts` |
| **P2-CODE-01** | Duplication | `sniffImageType` est dupliqué entre `server/routes/ordersExtras.ts`, `server/routes/portals.ts` et `catalogExtras.ts`. | `server/routes/*.ts` |

### P3 — Nouvelles fonctionnalités & enrichissement commercial

- Intégrations live Wave, Orange Money, MTN MoMo, Moov Money, Carte (dès fourniture des credentials officiels).
- Programme de fidélité, coupons/promotions avancés, relances paniers abandonnés.
- Parcours B2B (comptes entreprise, tarifs dégressifs, devis, factures, commandes récurrentes).
- Géolocalisation GPS livreur avec consentement explicite + optimisation de tournées.
- Centre de notifications unifié asynchrone (in-app, e-mail, WhatsApp Business, SMS) avec retry/backoff.
- Suite E2E Playwright multi-rôles complète + analytics avancés avec formules métier documentées.

---

## 5. Fonctionnalités manquantes par rapport à la cible (`docs/MAJ.md`)

- Stockage privé signé pour justificatifs (`private-proofs`, documents fournisseurs, pièces finance).
- Révocation de sessions côté serveur (staff + clients) et gestion d'appareils / MFA admin & finance.
- Persistance PostgreSQL complète des clients, avis, newsletter, remboursements, rapprochements, événements webhook et notifications.
- Contrats d'adaptateurs `WAVE`, `ORANGE_MONEY`, `MTN_MOMO`, `MOOV_MONEY`, `CARD` + `refundPayment`.
- Tests automatisés RLS multi-rôles sur base PostgreSQL dédiée.

---

## 6. Dépendances entre tâches

1. **Lot P0-1 (Paiements & Webhooks + Secrets)** doit précéder toute intégration opérateur live (`P1-PAY-04`).
2. **Lot P0-2 (Auth, Sessions & OTP)** + **Lot P0-3 (Stockage privé justificatifs)** sont prérequis à la mise en ligne des portails `SUPPLIER` / `COURIER`.
3. **Lot P0-4 (Migration SQL `006` : durcissement RLS, `SECURITY DEFINER`, tables manquantes)** précède **Lot P0-5 (Persistance Supabase complète dans `server/supabase.ts`)**.
4. **Lot P0-6 (CI alignée `bun` + tests d'intégration HTTP webhook/auth/proofs)** verrouille les corrections avant toute Phase 2–3.
5. **Phase 3 (Gestion d'état frontend ciblée)** s'appuie sur la stabilité des contrats API de la Phase 1–2.

---

## 7. Critères d'acceptation (Phase 1 — Lots P0)

- Un webhook JSON signé validement vers `/api/v1/payments/webhooks/sandbox` est vérifié sur son corps brut, confirmé de façon idempotente, journalisé dans `financial_ledger`, et refusé (`400`/`409`) si la signature ou le montant est invalide.
- En mode production (`NODE_ENV=production` ou `APP_ENV=production`), `SANDBOX` est indisponible par défaut et aucun secret fallback n'est accepté.
- Un utilisateur Supabase sans rôle dans `user_roles` est rejeté (`401`/`403`) — jamais promu `ORDER_OPERATOR`.
- Un code de livraison erroné ne révèle jamais le code attendu dans la réponse API ou SQL.
- Aucune preuve de livraison n'est accessible via `/uploads/proofs/*` sans authentification et vérification de propriété/rôle.
- La migration `006` supprime l'élévation inter-tenant sur `profiles` et verrouille les colonnes sensibles `supplier_products`, `payments`, `financial_ledger` et les droits `EXECUTE`.
- `server/supabase.ts` mappe `refunds`, `reconciliations`, `brands` et toutes les colonnes `004`.
- `tsc --noEmit`, `vite build`, et les tests unitaires/intégration passent à 100 %.

---

## 8. Plan de tests

| Niveau | Cibles prioritaires | Outils |
|---|---|---|
| **Unitaire** | Adaptateurs paiement, scoring attribution, machine à états, FCFA entiers, CSV/Excel, permissions RBAC, validation magic-bytes | `tsx --test` (`node:test`) |
| **Intégration HTTP** | Webhook JSON brut signé/invalide/rejeu, refus Sandbox en prod, rejet utilisateur sans rôle, accès preuve privée authentifié/refusé, non-divulgation code OTP | `tsx --test` + serveur éphémère |
| **Base / RLS** | Isolation `SUPPLIER` A vs B, `COURIER` A vs B, `CUSTOMER` A vs B, blocage `UPDATE profiles.supplier_id`, blocage `DELETE payments`, append-only `financial_ledger` | Supabase / PG test isolé |
| **E2E** | Parcours complet boutique → checkout → attribution → livraison → preuve → encaissement → règlement → retour → remboursement | Playwright (Phase 14) |

---

## 9. Roadmap d'exécution par lots (séquentielle)

- [x] **Phase 0 — Audit initial & baseline** : `docs/MAJ.md` + `docs/IMPLEMENTATION_MASTER_PLAN.md` créés sur la base du code réel.
- [x] **Lot P0-1 — Sécurité Paiements & Webhooks** (`P0-PAY-01`, `P0-PAY-02`, `P0-PAY-03`, `P1-RBAC-01`) — validé le 24/12/2026.
- [x] **Lot P0-2 — Auth, Révocation & Code OTP** (`P0-AUTH-01`, `P0-AUTH-02`, `P0-SEC-01`, `P1-SEC-02`, `P1-SEC-03`) — validé le 24/12/2026.
- [x] **Lot P0-3 — Stockage privé des justificatifs** (`P0-STOR-01`, helper `sniffImageType` unifié `P2-CODE-01`) — validé le 24/12/2026.
- [x] **Lot P0-4 — Migration SQL `006` durcissement RLS & tables manquantes** (`P0-RLS-01`, `P0-RLS-02`, `P1-RLS-03`, `P1-DB-02`) — validé le 24/12/2026 (fichier créé localement, **non appliqué sur base distante**).
- [ ] **Lot P0-5 — Persistance Supabase complète** (`P0-DB-01`).
- [ ] **Lot P0-6 — Alignement CI & tests d'intégration P0** (`P0-CI-01`).
- [ ] **Phase 2 — Transactions PostgreSQL ciblées & tests RLS multi-rôles**.
- [ ] **Phase 3 — Frontend & gestion d'état ciblée (sans rechargement bootstrap global)**.
- [ ] **Phases 4 → 7 — Catalogue avancé, Fournisseurs, Commandes/Logistique, Finance grand livre**.
- [ ] **Phases 8 → 10 — Marketing/Fidélité/B2B, Notifications asynchrones, Analytics**.
- [ ] **Phases 11 → 15 — Parité OpenAPI, Design System WCAG, Performance/Scalabilité, E2E Playwright, Production**.

---

## 10. Checklist de suivi des lots

| Lot | Statut | Déclencheur / Validation |
|---|---|---|
| Phase 0 (`docs/MAJ.md` + `IMPLEMENTATION_MASTER_PLAN.md`) | ✅ Terminé | Audits croisés + `bun audit` + 15 tests unitaires vérifiés |
| Lot P0-1 (Paiements & Webhooks) | ✅ Terminé | `tsc --noEmit` OK, `vite build` OK, `tests/payments.test.ts` 6/6 (dont HTTP brut JSON, idempotence, prod fail-closed, RBAC `finance:read`) |
| Lot P0-2 (Auth, Sessions, OTP) | ✅ Terminé | `tsc --noEmit` OK, `vite build` OK, `tests/auth.test.ts` + `tests/payments.test.ts` 9/9 |
| Lot P0-3 (Stockage privé justificatifs) | ✅ Terminé | `tsc --noEmit` OK, `vite build` OK, `tests/proofs.test.ts` + `auth` + `payments` 13/13 |
| Lot P0-4 (Migration SQL `006` RLS) | ✅ Terminé | `tsc --noEmit` OK, `vite build` OK, 14/14 tests (`--test-concurrency=1`, dont `migrations.test.ts`). Non appliquée à distance |
| Lot P0-5 (Persistance Supabase complète) | ⏳ Prêt à démarrer | Prochaine étape recommandée |
| Lot P0-6 (CI `bun` + Tests P0) | ⏳ En attente | Après P0-5 |

### Journal Lot P0-1
- **Fichiers modifiés** : `shared/types.ts` (`PaymentWebhookEventRecord`, `webhookEvents`), `server/store.ts` (init sûre de `webhookEvents`), `server/lib/payments/types.ts`, `server/lib/payments/sandbox.ts`, `server/lib/payments/index.ts`, `server/routes/payments.ts`, `server.ts`, `tests/payments.test.ts`.
- **Correctifs vérifiés** : route webhook brute montée avant `express.json()` ; `SANDBOX` bloqué en production (`NODE_ENV`/`APP_ENV`) et sans `SANDBOX_WEBHOOK_SECRET` (aucun secret en dur) ; validation stricte devise `XOF`, montant entier et fenêtre anti-rejeu `x-sandbox-timestamp` (±5 min) ; déduplication durable sur `eventId` ; écriture grand livre `CUSTOMER_PAYMENT` + `PAYMENT_FEE`, transition `PAYMENT_PENDING → PAYMENT_CONFIRMED` et journal d'audit ; `GET /api/v1/payments/providers` aligné sur `finance:read`.
- **Limites restantes (externes)** : les adaptateurs live (`WAVE`, `ORANGE_MONEY`, `MTN_MOMO`, `MOOV_MONEY`, `CARD`) restent volontairement `UNAVAILABLE` en attente de credentials officiels ; la persistance SQL de `webhookEvents` sera traitée dans les lots **P0-4 / P0-5**.

### Journal Lot P0-2
- **Fichiers créés/modifiés** : `server/lib/sessionRevocation.ts` (registre persistant `jti`), `server/lib/imageValidation.ts` (signature binaire partagée), `server/lib/staffUsers.ts` (`tokenVersion` + `getStaffSessionState`), `server/lib/customerAuth.ts` (magic bytes avatars + `tokenVersion` + révocation logout), `server/middleware/auth.ts` (suppression du rôle par défaut `ORDER_OPERATOR` sur `user_roles` vide, lecture `supplier_id`/`courier_id` depuis `user_roles`, contrôle `profiles.is_active`, contrôle `ADMIN_EMAIL` avec `ADMIN_PASSCODE`, révocation `jti` + `tokenVersion`), `server/routes/auth.ts`, `server/routes/storefront.ts`, `server/routes/orders.ts`, `server/routes/ordersExtras.ts`, `server.ts` (`trust proxy`), `tests/auth.test.ts`, `package.json`.
- **Correctifs vérifiés** : aucun rôle staff accordé par défaut sur compte Supabase sans rôle ; révocation immédiate des tokens staff et clients au logout, à la désactivation d'un compte staff, au changement de rôle ou de mot de passe ; `ADMIN_PASSCODE` limité à `ADMIN_EMAIL` (ou email vide) ; avatars validés sur leur signature binaire ; code OTP de livraison retiré des messages d'erreur API (`orders.ts` et `ordersExtras.ts`).
- **Reste côté SQL** : le masquage du code dans `deliver_suborder_atomic` (`003`) sera appliqué dans la migration `006` (**Lot P0-4**).

### Journal Lot P0-3
- **Fichiers créés/modifiés** : `server/lib/proofStorage.ts` (stockage privé `data/private_uploads/proofs/`, validation stricte nom de fichier + confinement `path.sep`, signature binaire, contrôle d'accès par rôle/ressource), `server/routes/proofs.ts` (`GET /api/v1/proofs/:filename` authentifié avec en-têtes `private, no-store` et `nosniff`), `server/supabase.ts` (bucket privé `private-proofs`, suppression `getPublicUrl`, ajout `downloadProofMediaFromSupabase` et `createProofSignedUrl`), `server/routes/ordersExtras.ts`, `server/routes/portals.ts`, `server/routes/catalogExtras.ts` (`sniffImageType` unifié), `server.ts` (montage `/api/v1/proofs` + blocage explicite `/uploads/proofs` en `403`), `src/lib/api.ts` (`fetchProofBlob`), `src/components/PrivateProofThumbnail.tsx` (aperçu authentifié en modal), `src/views/OrdersView.tsx`, `tests/proofs.test.ts`, `package.json`.
- **Correctifs vérifiés** : plus aucun justificatif stocké dans `public/uploads/proofs/` ni dans le bucket public `product-media` ; les accès non authentifiés sont rejetés (`401`), l'accès direct `/uploads/proofs/*` est bloqué (`403`), les livreurs et fournisseurs sont strictement isolés à leurs propres ressources (et les fournisseurs n'ont pas accès à la photo de remise finale client) ; `sniffImageType` est désormais centralisé.
- **Reste côté SQL** : création/policies du bucket privé `private-proofs` dans la migration `006` (**Lot P0-4**).

### Journal Lot P0-4
- **Fichiers créés/modifiés** : `supabase/migrations/006_security_rls_hardening_and_missing_tables.sql` (idempotente et non destructive), `server/supabase.ts` (`getMigrationSql('006')`), `server/routes/system.ts` (`GET /api/v1/supabase/sql?file=006`), `src/lib/api.ts`, `src/views/SettingsView.tsx` (bouton copier `006`), `tests/migrations.test.ts`, `package.json` (`--test-concurrency=1` pour éviter les conflits d'écriture concurrente sur `data/store.json`).
- **Correctifs préparés dans la migration `006`** : `current_supplier_id()` et `current_courier_id()` lisent exclusivement `public.user_roles` ; triggers de protection des colonnes sensibles sur `profiles` (`is_active`, `email`, `supplier_id`, `courier_id`) et `supplier_products` (prix d'achat, stock vérifié/réservé, propriétaire interdits aux comptes `SUPPLIER`) ; suppression physique de `payments` interdite et écritures `payments`/`financial_ledger` réservées à `finance` ; triggers append-only sur `financial_ledger` et `audit_logs` ; `REVOKE ALL ... FROM PUBLIC, anon` sur les helpers `SECURITY DEFINER` ; suppression de l'auto-promotion `SUPER_ADMIN` dans `handle_new_user()` ; masquage du code de confirmation dans `deliver_suborder_atomic` ; bucket privé `private-proofs` (`public = FALSE`) ; création des tables manquantes `webhook_events`, `customers`, `product_reviews`, `newsletter_subscribers` et `revoked_sessions` avec RLS activé.
- **Statut distant** : **non exécutée** sur une base Supabase distante (à valider et exécuter après sauvegarde lors de la mise en place PostgreSQL).
- **Correction connexe** : suppression d'un enregistrement de test `evt-mismatch` laissé dans `data/store.json` par une exécution parallèle antérieure ; suite `test` passée en exécution séquentielle (`--test-concurrency=1`).
