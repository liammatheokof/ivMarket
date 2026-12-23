# Analyse complète du projet — BabiSource / ivMarket

> **Date :** 23 décembre 2026 · **Branche analysée :** `arena/e9d45c01-ivmarket` (commit `5cb4757` de `main`, seul commit de l'historique : « Remove backend-go folder and Go files »)
> **Méthode :** inspection du code source + exécution réelle (`lint`, `test`, `build`, `npm audit`) + vérification Supabase en lecture seule via le connecteur (aucune migration appliquée, aucune donnée modifiée).
> **Dépôt :** `liammatheokof/ivMarket`

---

## 0. Verdict en bref

**BabiSource est un prototype avancé, fonctionnellement très complet, mais pas encore prêt pour la production.**

| Dimension | Note indicative | Justification courte |
|---|---|---|
| Couverture fonctionnelle | **8,5 / 10** | Les 4 surfaces existent et sont riches : boutique publique, back-office, portail fournisseur, portail livreur. |
| Architecture code | **6,5 / 10** | Backend bien modularisé par domaine, mais fichiers géants côté frontend et `storefront.ts`, seed de ~1 560 lignes dans `store.ts`. |
| Sécurité (code) | **7 / 10** | Auth JWT + RBAC + scrypt + Zod + anti-injection CSV sont réels ; pas de helmet/CSP, secrets de session éphémères par défaut, rate-limit en mémoire. |
| Base de données / production | **3 / 10** | **Bloquant :** le projet Supabase connecté est **vide (0 table, 0 migration)** ; l'application tourne aujourd'hui à 100 % sur `data/store.json`. |
| Build / déploiement | **3 / 10** | **Bloquant :** `npm run build` échoue (`react-is` manquant) et `npm install` simple échoue (conflit de peers). |
| Tests | **6 / 10** | 7/7 scénarios métier passent, mais ce sont des tests unitaires purs (moteur métier) : aucun test HTTP, frontend ou base réelle. |
| Documentation | **5 / 10** | `PROMPT_MASTER.md` (1 920 lignes) est une excellente spécification, mais `PHASE_0_AUDIT.md` est obsolète et l'OpenAPI ne couvre que ~la moitié des endpoints. |

**Les 2 bloquants P0 avant toute ouverture publique :**
1. 🔴 **Build cassé** — ajouter `react-is` (peer de `recharts`) et résoudre le conflit `esbuild`/Vite ; choisir **un seul** gestionnaire (npm *ou* bun — les deux lockfiles coexistent).
2. 🔴 **Supabase non déployé** — le projet connecté `eMarketIvoire` (`qrrphnqyiiuvebsostei`, eu-west-1, PG 17, créé le 23/12/2026) ne contient **aucune table**. Exécuter les migrations `001 → 005` dans l'ordre, configurer les variables d'environnement, puis vérifier `GET /api/v1/health` (`supabaseActive: true`).

---

## 1. Identité du produit

- **Nom produit :** BabiSource — « Centre d'opérations et moteur de dropshipping multi-fournisseurs pour la Côte d'Ivoire » (`index.html`, `metadata.json`). Le nom du projet Supabase connecté est `eMarketIvoire`.
- **Proposition métier :** une seule fiche produit publique, plusieurs fournisseurs privés par produit ; vendeurs traditionnels **sans compte numérique** (confirmation par téléphone/WhatsApp assisté), paiement à la livraison ou Mobile Money (Wave, Orange Money, MTN MoMo, Moov Money), équilibre tout en **FCFA entiers** (`XOF`, fuseau `Africa/Abidjan`) pour éviter les erreurs d'arrondi.
- **Détail d'hygiène :** `package.json` s'appelle toujours `react-example` v0.0.0 (résidu du template Google AI Studio) ; `metadata.json` déclare une capacité Gemini (`MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`) alors que `@google/genai` n'est **utilisé nulle part** dans le code (0 occurrence).

## 2. Cartographie du dépôt (~35 000 lignes de texte, 88 fichiers applicatifs)

```
ivMarket/
├── server.ts               # Entrée Express (101 l.) : API + sert le SPA (dev Vite middleware / prod dist/)
├── server/
│   ├── routes/             # 14 routeurs par domaine (~6 430 l.) + Extras montés dans catalog/finance/orders
│   ├── engine.ts           # Moteur métier (597 l.) : scoring d'attribution, doublons, stale, WhatsApp, KPI
│   ├── store.ts            # Persistance (1 763 l.) : seed (~1 560 l. !) + cache mémoire + file d'écriture
│   ├── supabase.ts         # Pont Supabase (924 l.) : health, sync full-state, RPC atomiques, Storage
│   ├── middleware/auth.ts  # Auth staff : JWT Supabase + token local HMAC + RBAC (407 l.)
│   └── lib/                # audit/CSV, customerAuth, staffUsers, reviews, env
├── shared/types.ts         # Modèle de domaine unique (786 l.) : entités, statuts, machine à états, labels FR
├── src/
│   ├── App.tsx             # Aiguillage des 4 surfaces selon l'URL (pas de react-router)
│   ├── views/              # 10 vues (Dashboard, Catalog, Orders, Finance, Suppliers, Logistics, Settings, 2 portails, Marketplace)
│   ├── components/         # 32 composants (17 marketplace/boutique, catalog, orders, finance, settings…)
│   └── lib/                # api.ts (back-office), storefrontApi.ts (boutique), supabase.ts (client navigateur)
├── supabase/migrations/    # 001 → 005 (1 635 l. SQL)
├── data/                   # store.json (seed démo, 61 Ko) + customers.json — ⚠️ versionnés dans Git
├── tests/scenarios.test.ts # 7 scénarios métier (664 l.)
└── docs/                   # PROMPT_MASTER (spec), PHASE_0_AUDIT (daté, obsolète), PRODUCTION_DEPLOYMENT, openapi.yaml
```

**Plus gros fichiers (dette de modularité) :** `server/store.ts` 1 763 l., `server/routes/storefront.ts` 1 546 l., `src/views/CatalogView.tsx` 1 473 l., `CheckoutView.tsx` 1 146 l., `OrdersView.tsx` 1 057 l., `FinanceView.tsx` 948 l., `server/supabase.ts` 924 l., `portals.ts` 833 l.

## 3. Architecture technique

### 3.1 Frontend — React 19 + Vite 8 + Tailwind CSS v4 + TypeScript

- **4 surfaces, routage manuel** (`history.pushState` + `popstate`, aucun `react-router`) : `/` boutique publique, `/webmaster` back-office, `/fournisseur` portail fournisseur, `/livreur` portail livreur. `src/App.tsx` décide la surface, vérifie la session staff, puis aiguille selon le rôle effectif (`SUPPLIER`/`COURIER` → portails isolés, sinon back-office complet).
- **État :** pas de librairie d'état ; le back-office recharge le **payload `bootstrap` complet** (tout le `DatabaseState`) après chaque mutation via `onRefresh`. Simple et cohérent à cette échelle, mais ne passera pas à l'échelle (voir §10).
- **Token staff en mémoire JS uniquement** (jamais `localStorage` — bon réflexe sécurité, `src/lib/api.ts:215`), session Supabase persistée côté navigateur quand Supabase Auth est actif. Le panier/thème/commune de la boutique sont en `localStorage` (non sensible).
- **Animations :** `motion` (respecte `prefers-reduced-motion` via `MotionConfig`), graphiques `recharts` (uniquement le Dashboard), icônes `lucide-react`, import/export `xlsx`.
- **Images :** 8 visuels produits/hero dans `src/assets/images/` (~4,7 Mo, 500–730 Ko pièce, non optimisés à la source) + compression WebP côté client avant envoi (`src/lib/imageOptimizer.ts`, max 1200 px / 3 Mo).

### 3.2 Backend — Express 4 + `tsx`, un seul processus

`server.ts` (101 lignes, très propre) monte 11 routeurs sous `/api/v1` : `storefront`, `auth`, `system`, `suppliers`, `catalog` (+`catalogExtras`), `orders` (+`ordersExtras`), `logistics`, `finance` (+`financeExtras`), `settings`, `users`, `portals` — soit **77 handlers** au total. En développement, Vite est monté en `middlewareMode` (API + SPA sur le port 3000) ; en production, Express sert `dist/` et le fallback SPA. En-têtes présents : `x-powered-by` désactivé, `nosniff`, `Referrer-Policy` (pas de helmet/CSP/HSTS — voir §6).

### 3.3 Couche données — double mode (le point le plus délicat de l'architecture)

1. **Mode local (actuel) :** tout l'état vit dans un cache mémoire (`cachedState`) persisté en JSON dans `data/store.json` à chaque transaction. `withTransaction()` sérialise les écritures via une file Promise, prend un `structuredClone` de secours (rollback en cas d'erreur) et écrit via fichier temporaire + rename atomique. Correct pour un mono-instance mono-processus.
2. **Mode Supabase (cible) :** au démarrage, `refreshSupabaseBridge()` teste la connexion ; si le schéma est présent et non vide, l'état est chargé depuis PostgreSQL, puis **chaque transaction re-synchronise tout l'état** (`syncStateToSupabase` upsert toutes les collections). Les opérations critiques de sous-commandes tentent en plus les **RPC SQL atomiques** `assign/confirm/reject/cancel/deliver_suborder_atomic` (mode `SELECT … FOR UPDATE`, migration 003) quand Supabase est actif.

⚠️ **Limites :** la synchronisation full-state à chaque écriture est O(n) et expose à des conflits en multi-instance ; les caches d'idempotence boutique, de rate-limit login et le verrou d'écriture sont **en mémoire** (mono-instance obligatoire). Le mode « production sans données de démo » existe (`createEmptyProductionState` si `APP_ENV=production`), bien vu.

### 3.4 Moteur métier (`server/engine.ts`) — le cœur de valeur

- **Attribution fournisseur scorée sur 100 pts** (`rankSupplierCandidates`) : fraîcheur du stock vérifié (35), fiabilité historique du fournisseur (25), priorité commerciale P1/P2/P3 (15), délai de préparation (10), marge plafonnée (10), couverture de commune (5). Disqualification explicite (fournisseur inactif, offre en rupture/pause, déjà refusé, quantité insuffisante).
- **Fraîcheur des stocks :** péremption automatique (`TO_CONFIRM` après `stockValidityHours`, `isOfferStale`, endpoint `sweep-stale`).
- **Détection de doublons produits** avant création (score de similarité + champs matchés).
- **Templates WhatsApp assisté** (confirmation de commande, contrôle de stock, prêt pour collecte, avis de règlement) générés en texte + lien `wa.me`, journalisés dans `communications`.
- **Rollup de statut** commande ← sous-commandes et **KPIs dashboard** complets (GMV, marge brute/nette, COD attendu/encaissé/remis, soldes fournisseurs dus/payés…).

## 4. Modèle de domaine (`shared/types.ts`, 786 lignes)

Solide et lisible : 9 rôles, 3 modes fournisseur (`MANUAL`, `WHATSAPP_ASSISTED`, `DIGITAL_PORTAL`), **machine à états de sous-commande à 18 statuts** (`ALLOWED_SUBORDER_TRANSITIONS`), montants **toujours entiers en FCFA**, snapshots immuables (prix public et **prix d'achat figé** à la confirmation). Point de conformité vérifié : le prix d'achat fournisseur (`purchasePriceXof`, commenté « STRICTEMENT PRIVÉ ») **n'apparaît jamais** dans les réponses boutique (`storefront.ts`) — le scénario de test n°2 le couvre.

Entités : `Category`, `Brand`, `Supplier` (+notes), `Product` (+variantes, conformité cosmétique lot/péremption), `SupplierOffer`, `InventoryEvent`, `DeliveryZone`, `Courier`, `Order`/`OrderItem`, `SupplierSubOrder` (preuve de livraison, échecs, retours, litiges), `PaymentRecord`, `RefundRecord`, `ReconciliationRecord`, `SupplierSettlement`, `ExpenseRecord`, `FinancialLedgerEntry`, `CommunicationLog`, `AuditLog`, `AppSettings`.

## 5. Base de données & Supabase

### 5.1 Migrations versionnées (scripts prêts, ordre imposé documenté)

| # | Fichier | Contenu |
|---|---|---|
| 001 | `001_babisource_schema.sql` (354 l.) | 16 tables cœur + RLS activée mais politique **`babisource_dev_all USING (true)` permissive** (acceptable uniquement comme étape 1) |
| 002 | `002_auth_rbac_rls.sql` (399 l.) | `profiles/roles/permissions/user_roles/role_permissions`, helpers `has_role()/has_permission()/is_staff()`, **supprime `babisource_dev_all`** (l. 228) et pose des RLS par rôle |
| 003 | `003_…_atomic_rpc.sql` (726 l.) | `brands`, `product_variants`, bucket Storage `product-media`, 5 RPC atomiques `FOR UPDATE` |
| 004 | `004_aftersales_….sql` (70 l.) | `refunds`, `reconciliations`, colonnes SAV/preuves |
| 005 | `005_portals_rls_isolation.sql` (86 l.) | `current_supplier_id()/current_courier_id()`, isolation stricte des portails |

### 5.2 État réel du projet Supabase connecté (vérifié le 23/12/2026)

- Projet **`eMarketIvoire`** — réf. `qrrphnqyiiuvebsostei`, région eu-west-1, PostgreSQL 17, statut `ACTIVE_HEALTHY`, créé le 23/12/2026.
- **`list_migrations` : 0 migration · tables publiques : 0.** Les migrations 001→005 n'ont **jamais été appliquées** sur ce projet. Conséquence : `supabaseActive=false`, l'application fonctionne exclusivement sur le fallback JSON local.
- ⚠️ **Écart de référence :** `docs/PHASE_0_AUDIT.md` cite un autre projet (`dfhvunlunxvdleixcyoi.supabase.co`, déjà « 0/16 tables » le 22/12). Il faut trancher : soit c'est l'ancien projet abandonné, soit le nouveau `qrrphn…` doit recevoir les migrations. Dans tous les cas, **aucun `.env` n'existe dans le dépôt** (seul `.env.example`, 5 variables, et il manque `APP_ENV`/`NODE_ENV`/`PORT` cités par le guide de déploiement).

## 6. Authentification, RBAC & sécurité

**Trois systèmes d'auth staff coexistent** (`server/middleware/auth.ts`) :
1. **Supabase Auth (JWT)** : vérification via `sb.auth.getUser()`, rôle lu dans `public.user_roles` (priorité SUPER_ADMIN → … → COURIER), rattachement fournisseur/livreur via `profiles`. Non actif tant que Supabase n'est pas déployé/configuré.
2. **Admin local de secours** : mot de passe du compte créé dans `data/auth.json` (hash **scrypt** + salt, comparaison `timingSafeEqual`) **ou** passcode unique `ADMIN_PASSCODE` (accès SUPER_ADMIN quel que soit l'e-mail fourni — à réserver à un secret fort et temporaire). Token HMAC `bs1.…`, TTL 12 h.
3. **Comptes staff locaux** (`server/lib/staffUsers.ts`, scrypt également) pour les rôles non-admin en mode local.

En parallèle, l'**auth client boutique** est séparée (`server/lib/customerAuth.ts` : scrypt, token HMAC `cust1.…` 7 j, fichier `data/customers.json`, secrets distincts — bien).

**RBAC : 9 rôles** (`SUPER_ADMIN`, `ADMIN`, `CATALOG_MANAGER`, `ORDER_OPERATOR`, `FINANCE_MANAGER`, `LOGISTICS_MANAGER`, `CUSTOMER_SUPPORT`, `SUPPLIER`, `COURIER`) avec matrice de permissions en dur dans `shared/types.ts` (`hasPermission`), gardes `requireAuth`/`requirePermission`/`requireAnyPermission`/`requireBackOfficeAuth` sur (quasi) toutes les routes sensibles, routes « système » (`settings`, `users`, `supabase/*`, `demo/reset`) en `useRealRoleOnly`. Le mécanisme `activeDemoRole` permet au SUPER_ADMIN de **simuler** un rôle (preview) — utile en démo, à garder désactivé/innocenté en production.

**Points forts vérifiés :** validation **Zod** systématique des entrées, scrypt partout, anti-brute-force login (10 tentatives / 5 min / IP), anti-injection de formules CSV (`escapeCsvCell`, testé), anti-double règlement fournisseur, idempotence des commandes boutique, contrôle d'images par signature binaire évoqué/documenté, journalisation d'audit des actions sensibles, prix d'achat jamais exposé au public, portails bloqués (403) sur le bootstrap back-office.

**Risques restants :**
- 🔴 `SESSION_SECRET` / `CUSTOMER_SESSION_SECRET` **absents ⇒ secret aléatoire par démarrage** : redémarrage = déconnexion de tout le monde (et en multi-instance, tokens invalides selon l'instance). Le guide prod l'exige, mais rien ne l'impose au boot.
- 🟠 `data/store.json`, `data/customers.json` (et futur `data/auth.json`) **versionnés dans Git** et non ignorés par `.gitignore` : risque de fuite si des données réelles y sont écrites un jour.
- 🟠 Pas de **helmet/CSP/HSTS/X-Frame-Options**, pas de rate-limit sur les routes publiques (tracking de commande, inscription, newsletter), rate-limit en mémoire non partagé.
- 🟡 Migration 001 seule = RLS grande ouverte : ne jamais la laisser seule déployée (002 supprime la politique permissive).
- 🟡 Dépendance **`xlsx` (SheetJS) : 1 vulnérabilité haute** (`npm audit` : prototype pollution) — elle sert à **parser des fichiers importés** côté client : risque réel sur fichiers non fiables.

## 7. Couverture fonctionnelle par surface

- **`/webmaster` — Back-office :** Dashboard KPI + graphiques · Fournisseurs (CRM 3 modes, notes datées, documents statutaires) · Catalogue (produits/offres/marques/variantes, anti-doublons, import/export CSV/XLSX, actions groupées, médias avec autorisation commerciale, conformité cosmétique) · Commandes (split multi-fournisseurs, attribution manuel/priorité/score, failover après refus, WhatsApp assisté, preuve de livraison par code, échecs motivés, retours/litiges) · Logistique (livreurs, zones/communes d'Abidjan, frais) · Finance (COD encaissé/remis, frais Mobile Money, règlements fournisseurs anti-double, dépenses, grand livre, remboursements, réconciliation, export CSV) · Paramètres (RBAC utilisateurs, journal d'audit, statut/sync Supabase, reset démo protégé).
- **`/` — Boutique publique :** accueil (arrivages, catégories, features) · catalogue filtrable/triable · fiche produit (variantes, avis clients) · panier persistant · devis livraison par commune · checkout **invité sans compte** ou avec compte optionnel · suivi de commande (réf. + téléphone) · SAV client (retour/litige) · compte client (commandes, profil, mot de passe, notifications, avatar) · newsletter · mode sombre.
- **`/fournisseur` — Portail :** KPIs, ses offres et quantités, réponse aux demandes de confirmation (accepter/refuser), ses règlements (lecture).
- **`/livreur` — Portail mobile-first :** livraisons à collecter/en cours, changement de statut, livraison avec preuve (code/photo), échecs de livraison tarifés.

## 8. Tests & qualité — résultats réellement exécutés le 23/12/2026

| Contrôle | Commande | Résultat |
|---|---|---|
| Types | `npm run lint` (`tsc --noEmit`) | ✅ **passe** (mais `tsconfig` sans `strict:true`, `skipLibCheck` — filet relâché) |
| Tests | `npm test` (`tsx --test tests/scenarios.test.ts`) | ✅ **7/7 passent** en ~0,6 s : ① fournisseur MANUAL sans compte ② multi-offres sans fuite de prix d'achat ③ rupture → bascule fournisseur B ④ commande → 3 sous-commandes ⑤ COD + anti-double règlement ⑥ sécurité/RBAC/CSV ⑦ retours/litiges/remboursements |
| Build | `npm run build` | ❌ **échoue** : Rolldown ne résout pas `react-is` (peer de `recharts`) — voir §9 |
| Audit deps | `npm audit` | 🟠 **1 vulnérabilité haute** (`xlsx`/SheetJS) |

Limites de la suite : tests **unitaires purs** sur `engine.ts`/`types.ts`/`audit.ts` (aucun appel HTTP, aucun test frontend, aucune base réelle, pas de couverture mesurée, pas de CI — aucun `.github/workflows`, ni ESLint/Prettier, ni Dockerfile). Le build a d'ailleurs produit un bundle provisoire de **1,85 Mo JS (gzip 521 Ko) en un seul chunk** : aucun code-splitting (toutes les vues importées statiquement dans `App.tsx`), d'où l'alerte Vite > 500 Ko.

## 9. Dépendances & build

- 🔴 `npm install` (sans option) **échoue** : conflit de peers `esbuild` (Vite 8.4/réseau actuel vs `@vitejs/plugin-react`/`@tailwindcss/vite`). Il a fallu `--legacy-peer-deps` pour installer — incompatible avec un déploiement CI standard.
- 🔴 `react-is` manquant ⇒ `recharts` casse le build prod (le dev fonctionne car Vite pré-bundle différemment). Correctif : l'ajouter en dépendance directe.
- 🟡 **Double lockfile** `package-lock.json` **et** `bun.lock` : choisir npm ou bun, supprimer l'autre.
- 🟡 Dépendances mortes : `@google/genai` (0 usage), `autoprefixer` (redondant avec Tailwind v4). `express@4.21`, `zod@4`, `motion`, `react@19`, `vite@8` : stack à jour.
- 🟡 Plugin Vite artisanal qui recopie `src/assets` dans `dist/src/assets` (contournement AI Studio) : à conserver tant que des URLs `/src/assets/…` sont émises, sinon migrer ces images vers `public/` ou le Storage.

## 10. Scalabilité & performance

- **Bootstrap monolithique :** le back-office télécharge tout l'état à chaque rechargement ; acceptable pour une démo (seed : 3 catégories, 6 fournisseurs, 7 produits, 10 offres, 10 zones, 4 livreurs, 5 commandes), pas pour 10 000 commandes. Cible : endpoints paginés/filtrés par domaine.
- **Mono instance forcée** (cache mémoire + file d'écriture + rate-limit/idempotence en RAM + sync full-state). Documenter « 1 instance » ou migrer ces mécanismes vers Postgres/Redis.
- **Seed dans le code serveur :** `createSeedState()` fait ~1 560 lignes dans `store.ts` (chargé en production pour construire l'état vide) : extraire en `seed.ts`/JSON de démo hors du chemin prod.
- Routage manuel + `App.tsx`/vues géantes : la boutique et le back-office partagent le même bundle initial.

## 11. Documentation — ce qui est fiable et ce qui ne l'est plus

- ✅ `docs/PRODUCTION_DEPLOYMENT.md` : guide de mise en prod cohérent (ordre des migrations, checklist sécurité, sauvegardes, santé `/api/v1/health`).
- ✅ `docs/PROMPT_MASTER.md` (1 920 l.) : spécification métier exhaustive — mais elle impose un **backend Golang** (§20) abandonné au seul commit (« Remove backend-go ») : l'Express actuel est le backend réel, à assumer dans la spec.
- ❌ `docs/PHASE_0_AUDIT.md` (22/12) : **obsolète** — il annonce boutique publique, portails et tests « non démarrés » alors qu'ils sont implémentés ; ne pas s'y fier pour l'état courant.
- ❌ `docs/openapi.yaml` : 36 chemins documentés contre **77 handlers réels** (boutique, portails, marques/variantes, SAV, refunds, réconciliations absents). À régénérer ou à maintenir en CI.
- 🧹 `public/assets/aistudio/Paste_…` : **2 copies identiques** de `PROMPT_MASTER.md` (même md5) servies publiquement (48 Ko ×2) — à supprimer.

## 12. Registre des risques principaux

| # | Risque | Gravité | Probabilité | Parade |
|---|---|---|---|---|
| R1 | Build prod impossible (`react-is`, conflit peers) | 🔴 Critique | Certaine | Fix deps + CI qui build à chaque PR |
| R2 | Supabase vide → données JSON non sauvegardées, perte si conteneur éphémère | 🔴 Critique | Certaine | Migrations 001→005 + volume persistant + backups PITR |
| R3 | Secrets de session aléatoires au boot | 🟠 Élevée | Certaine sans `.env` | Exiger `SESSION_SECRET`/`CUSTOMER_SESSION_SECRET` en prod (fail-fast) |
| R4 | `data/*.json` versionnés (comptes clients dans Git) | 🟠 Élevée | Moyenne | `.gitignore` + sortir les données du dépôt, rotation si données réelles déjà commitées |
| R5 | Sync full-state + caches RAM en multi-instance | 🟠 Élevée | Si scaling horizontal | Rester mono-instance documenté, ou RPC/Postgres partout |
| R6 | `xlsx` vulnérable sur import de fichier non fiable | 🟠 Élevée | Moyenne | Remplacer par ExcelJS ou parser serveur sandboxé |
| R7 | 001 déployée sans 002 = RLS ouverte | 🟡 Moyenne | Faible si procédure suivie | Déployer 001→005 en une session, vérifier les policies |
| R8 | Aucun anti-CSP/helmet, pas de rate-limit public | 🟡 Moyenne | Moyenne | helmet + rate-limit routes publiques |
| R9 | Historique Git = 1 seul commit (traçabilité nulle) | 🟡 Moyenne | — | Commits atomiques à partir de maintenant |

## 13. Roadmap recommandée (priorisée)

**P0 — Débloquer la production (jours)**
1. Corriger les dépendances : ajouter `react-is`, aligner `esbuild`/Vite (ou `--legacy-peer-deps` assumé en CI), un seul lockfile, retirer `@google/genai`/`autoprefixer`. Valider : `npm run lint && npm test && npm run build` verts en CI propre.
2. Déployer Supabase (`qrrphnqyiiuvebsostei` ou trancher l'ancien projet) : migrations 001→005 dans l'ordre, bucket `product-media`, clés `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY`/`SUPABASE_SERVICE_ROLE_KEY`, redirection Auth.
3. Configurer l'hôte de production : `APP_ENV=production`, `NODE_ENV=production`, `SESSION_SECRET` + `CUSTOMER_SESSION_SECRET` (≥ 64 hex), **`ADMIN_PASSCODE` fort ou supprimé** au profit d'un vrai compte Supabase SUPER_ADMIN, vérifier que `demo/reset` répond 403/404 et que `/api/v1/health` affiche `supabaseActive: true`.
4. Sortir `data/` de Git (ignore + volume persistant), sauvegardes Supabase quotidiennes + PITR, test de restauration.

**P1 — Durcir (2–4 semaines)**
5. CI GitHub Actions (install propre + lint + tests + build), `strict: true` TypeScript progressif, ESLint/Prettier.
6. Remplacer `xlsx` ; ajouter `helmet` (CSP adaptée au SPA) ; rate-limit sur routes publiques ; fail-fast si secrets absents en prod.
7. Code-splitting : `React.lazy` sur les vues/portails, entrées séparées boutique/back-office.
8. Régénérer `openapi.yaml` (77 endpoints) ; mettre à jour ou archiver `PHASE_0_AUDIT.md` ; supprimer les doublons `public/assets/aistudio/` ; renommer le package `babisource`.

**P2 — Passer à l'échelle (trimestre)**
9. Extraire le seed de `store.ts` ; paginer le bootstrap ; généraliser les RPC atomiques et abandonner la sync full-state ; jobs planifiés (`sweep-stale` quotidien via cron externe documenté).
10. Tests d'intégration HTTP + E2E boutique (commande invité bout-en-bout) ; monitoring (logs structurés, alertes sur `/health`) ; CDN/compression Brotli au reverse-proxy ; PWA boutique (Phase 7+ de la spec).

## 14. Checklist pré-production (résumé exécutable)

- [ ] `npm run build` vert depuis un clone propre (deps fixées, lockfile unique)
- [ ] Migrations Supabase 001→005 appliquées dans l'ordre ; `supabaseActive: true` sur `/api/v1/health`
- [ ] Variables : `APP_ENV=production`, `SESSION_SECRET`, `CUSTOMER_SESSION_SECRET`, clés Supabase ; aucun secret commité
- [ ] Comptes SUPER_ADMIN/ADMIN forts dans Supabase Auth ; `ADMIN_PASSCODE` fort ou retiré
- [ ] Comptes `SUPPLIER`/`COURIER` testés : 403 sur `/bootstrap`, `/dashboard`, `/suborders/:id/candidates`
- [ ] `data/*.json` hors Git ; volume persistant ou Supabase seul en source de vérité
- [ ] `npm test` (7/7) + parcours manuel boutique invité → confirmation fournisseur → livraison COD → règlement
- [ ] HTTPS + sauvegardes activées ; cron quotidien `sweep-stale`

---

### Annexe — chiffres clés vérifiés

- **Code :** ~35 000 lignes (TS/TSX/SQL/MD), `src/views` 7 266 l., `src/components` 9 534 l., `server/routes` 6 430 l., `shared/types.ts` 786 l., migrations 1 635 l.
- **API :** 77 handlers `/api/v1/*` (+ boutique `/api/v1/storefront/*` incluse), OpenAPI documentant 36 chemins.
- **Données de démo (`data/store.json`) :** 3 catégories, 6 marques, 6 fournisseurs, 7 produits, 10 offres, 10 zones, 4 livreurs, 5 commandes / 7 sous-commandes, 5 paiements, 1 règlement, 2 dépenses, 8 écritures de grand livre.
- **Exécutions du 23/12/2026 :** `tsc --noEmit` ✅ · `tsx --test` 7/7 ✅ · `vite build` ❌ (`react-is`) · `npm audit` : 1 haute (`xlsx`).
- **Supabase (connecteur, lecture seule) :** projet `eMarketIvoire`/`qrrphnqyiiuvebsostei`, 0 migration, 0 table publique.

---

## Addendum — P0 appliqué le 23/12/2026 (même jour)

### ✅ Fait et vérifié

1. **Build réparé** : ajout de `react-is` (peer de `recharts`), retrait des dépendances mortes (`@google/genai`, `autoprefixer`, `esbuild` direct qui créait le conflit de peers), suppression du double lockfile (`bun.lock` retiré, npm seul). `npm install` passe désormais **sans `--legacy-peer-deps`**, et `npm run lint && npm test && npm run build` sont verts (7/7 tests, build Vite OK). Package renommé `babisource` v1.0.0.
2. **Supabase déployé** sur le projet `eMarketIvoire` (`qrrphnqyiiuvebsostei`) : migrations **001 → 005 appliquées dans l'ordre** via le connecteur (historique `list_migrations` : 5 versions du 23/12/2026). Vérifié par SQL : **25 tables**, RLS activée sur 25/25, **51 politiques, 0 politique permissive restante**, 10 rôles / 8 permissions / 25 `role_permissions`, bucket Storage `product-media` (public, 4 Mo), 5 RPC atomiques `FOR UPDATE` + helpers présents.
   - 🐛 **Bug corrigé au passage** : `current_staff_role()` était utilisée par les migrations 004/005 mais **définie nulle part** — elles auraient échoué. Fonction ajoutée à la migration 002 (même priorité de rôles que `server/middleware/auth.ts`).
3. **Secrets & données** : démarrage production **bloqué proprement** si `SESSION_SECRET`/`CUSTOMER_SESSION_SECRET` sont absents (`assertProductionSecrets`, testé : exit 1 avec message explicite) ; `.env.example` complété (`APP_ENV`, `NODE_ENV`, `PORT`, projet Supabase) ; `data/*.json` sortis de Git (ignorés + désindexés — régénérés au premier démarrage) ; capacité Gemini fantôme retirée de `metadata.json` ; nom de fichier 003 corrigé dans le guide de déploiement ; `allowedHosts` Vite pour les prévisualisations.
4. **Tests de fumée serveur** : `/auth/setup-admin` → 201 SUPER_ADMIN ; mode production démarre sur `dist/` servi par Express, `/api/v1/health` = `production`, catalogue vide attendu (état production neuf) ; le `store.json` de démo local a été restauré à l'identique après test.

### ⚠️ Limite de vérification (environnement sandbox)

Depuis **ce** sandbox, l'accès sortant vers `*.supabase.co` est bloqué (allowlist réseau : GitHub/npm/PyPI uniquement) — le serveur d'ici ne peut donc pas joindre l'API REST Supabase (timeouts du `/supabase/status`, `supabaseActive=false`). Le schéma, lui, est **vérifié directement en SQL** via le connecteur. Sur l'hébergeur réel (VPS/Render/etc.), la connexion REST aboutira ; il restera à cliquer « Initialiser Supabase » (ou `POST /api/v1/supabase/sync` en super-admin) pour brancher le bridge sur les données, puis contrôler `supabaseActive: true` sur `/api/v1/health`.

### ⏳ Reste en P1 (non bloquant, inchangé)

Remplacer `xlsx` (1 vulnérabilité haute restante à l'audit), code-splitting du bundle (1,85 Mo), CI GitHub Actions, `strict: true` TypeScript, helmet/CSP, régénération OpenAPI, nettoyage des copies `public/assets/aistudio/`.

---

## Addendum P1 — appliqué le 23/12/2026 (2e passe)

### ✅ `xlsx` (SheetJS) remplacé — audit à zéro vulnérabilité

Les deux usages (catalogue `ImportExportModal`, rapprochement `ReconciliationPanel`) migrent vers **`read-excel-file` / `write-excel-file`** (chargés paresseusement, builds *universal-single-thread* sans Web Worker), complétés par un parseur/sérialiseur CSV maison testé (`src/lib/spreadsheet.ts`, 8 tests). Roundtrip .xlsx vérifié en Node (écriture → relecture identique). `ExcelJS` a été écarté : il réintroduisait 2 vulnérabilités hautes via `unzipper`.
**Résultat : `npm audit` = 0 vulnérabilité** (contre 1 haute avant). Contrepartie assumée : l'ancien format `.xls` n'est plus lu (message explicite dans l'UI) ; `.xlsx` et `.csv` restent supportés des deux côtés.

### ✅ Code-splitting : entrée 1 855 Ko → 58 Ko

Toutes les vues passent en `React.lazy` (boutique, 7 vues back-office, 2 portails, `AuthGate`, `ImportExportModal`), le client Supabase n'est plus chargé que sur l'espace admin, et les vendors stables sont isolés (`vendor-react`, `vendor-supabase`). Résultat mesuré au build :

| Chunk | Avant (P0) | Après (P1) |
|---|---|---|
| Entrée `index` | 1 854 Ko (gzip 521 Ko), warning > 500 Ko | **58 Ko (gzip 17 Ko)**, warning disparu |
| `vendor-react` | — (dans l'entrée) | 430 Ko (gzip 129 Ko), cache longue durée |
| Boutique `MarketplaceView` | — | 234 Ko (gzip 43 Ko), à la demande |
| Dashboard + recharts | — | 452 Ko (gzip 128 Ko), à la demande |
| Excel (lecture/écriture) | dans l'entrée | ~55 + 62 Ko, chargés seulement lors d'un import/export .xlsx |

Premier chargement boutique estimé : ~205 Ko gzip contre 521 Ko avant (**−61 %**).

### ✅ CI GitHub Actions (`.github/workflows/ci.yml`)

Sur push (`main`, `arena/**`) et pull requests : Node 22, `npm ci` (lockfile strict), `lint`, `test` (15 tests), `build`, puis `npm audit --audit-level=high` en porte bloquante.

### ✅ helmet / CSP en production

`helmet` est appliqué **en production uniquement** (en dev, CSP désactivée pour ne pas casser HMR/prévisualisations Vite ; `nosniff` + `Referrer-Policy` conservés). CSP sur mesure vérifiée par `curl` : `default-src 'self'`, polices Google Fonts, `img-src data: blob: https:` (images produits), `connect-src https://*.supabase.co wss://…`, `object-src 'none'`, `frame-ancestors 'self'` + HSTS + `X-Frame-Options: SAMEORIGIN`.

### ✅ Nettoyage

Les 2 copies publiques redondantes de `PROMPT_MASTER.md` sous `public/assets/aistudio/` (servies en l'état, 48 Ko ×2) sont supprimées du dépôt.

### ⏳ Reste en P1 (différé volontairement)

TypeScript en mode `strict` (changement invasif, à traiter en passe dédiée), régénération OpenAPI (36 chemins documentés vs 77 réels), découpage interne de la boutique (`CheckoutView` 1 146 l. dans le chunk Marketplace), optimisation des images sources `src/assets` (4,7 Mo).

---

## Addendum — clôture des différés P1, appliqué le 23/12/2026 (3e passe)

### ✅ TypeScript `strict` activé — zéro erreur sur tout le dépôt

`tsconfig.json` passe en `"strict": true` avec `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noUnusedLocals` et `noUnusedParameters` (2 symboles inutilisés corrigés). Probes préalables un par un : ces flags passaient sans correction massive ; `exactOptionalPropertyTypes` (19 erreurs), `noUncheckedIndexedAccess` (122 erreurs) et `noPropertyAccessFromIndexSignature` (174 erreurs) restent volontairement désactivés.

### ✅ Images sources optimisées : 4,7 Mo → 300 Ko (−94 %)

Les 8 visuels de `src/assets/images/` sont convertis en **WebP** (qualité 78, hero 1376×768, produits 900 px max) via ImageMagick/libwebp ; les JPG sont retirés du dépôt et les références du seed (`server/store.ts`) et du hero boutique pointent sur les `.webp`. Le plugin Vite `copy-unbundled-src-assets` les copie toujours dans `dist/src/assets/images/` en production.
**Migration des états existants** : un état persisté avant cette passe référence encore les anciens `.jpg` — `server.ts` sert désormais le `.webp` de même nom pour toute URL `/src/assets/images/*.jpg` connue (vérifié par curl : catalogue local intégralement en 200 `image/webp`, aucun reseed requis).

### ✅ Découpage interne de la boutique : chunk Marketplace 234 Ko → 60 Ko

Les 7 sous-vues (`StorefrontCatalogView`, `ProductDetailView`, `CartDrawer`, `CheckoutView`, `OrderTrackingView`, `CustomerAuthView`, `CustomerAccountView`) passent en `React.lazy`/`Suspense` dans `MarketplaceView.tsx` ; le panier (`CartDrawer`) n'est monté que s'il est ouvert. L'accueil, l'en-tête et le pied de page restent dans le chunk principal (60 Ko, gzip 14 Ko). Le tunnel de commande (48 Ko), le compte client (33 Ko) et le détail produit (32 Ko) se chargent à la demande.

### ✅ OpenAPI régénéré : 36 → 76 chemins, 80 opérations

`docs/openapi.yaml` (v1.1.0) documente l'intégralité de l'API réelle : back-office, portails fournisseur/livreur, marques/variantes/imports catalogue, SAV, refunds, réconciliations, et toute la boutique (`/storefront/*`, avec schéma `customerBearerAuth` distinct du Bearer staff). Paramètres de chemin déclarés, `operationId` uniques, réponses d'erreur partagées (`BadRequest`/`Unauthorized`/`Forbidden`/`NotFound`), export CSV en `text/csv`. Spécification **validée** (parse YAML + `openapi-spec-validator`, OpenAPI 3.1).
**Anti-dérive** : `tests/openapi.test.ts` compare en CI les opérations documentées aux handlers réellement déclarés dans `server/routes/*.ts` (montages de `server.ts` pris en compte) — tout nouvel endpoint non documenté fait échouer la suite (18 tests au total, lint `strict` inclus).

### ⏳ Hors périmètre de cette passe

Persistance incrémentale Supabase (remplacer la synchronisation full-state par transaction — chantier P2), flags TypeScript plus restrictifs listés ci-dessus, `DashboardView`/`recharts` (~452 Ko à la demande, inchangé).

---

## Addendum P2 — 1re passe (23/12/2026)

### ✅ Seed extrait de `store.ts`

`createSeedState()` (~1 550 lignes) déplacé dans `server/seed.ts` ; `server/store.ts` ne fait plus que la persistance (re-export conservé pour compatibilité : `import { createSeedState } from './store.ts'` fonctionne toujours). `store.ts` passe de 1 763 à ~215 lignes ; le seed n'est plus chargé dans le chemin critique du serveur de production.

### ✅ Persistance Supabase incrémentale

`syncStateToSupabase(state, previousState?)` : la construction des steps est extraite dans `buildSyncSteps(state)`, chaque step porte désormais la clé de collection source (`key`). Seules les collections réellement modifiées (diff JSON avec l'état d'avant transaction) sont upsertées — les tables `brands`/`product_variants` normalisées suivent le même filtre. `withTransaction` ne déclenche la sync que si l'état a changé. La sync full-state O(n) à chaque écriture est supprimée ; le mode reste mono-instance (caches RAM).

### ✅ Vérifications

- `npm run lint` (strict) ✅ · `npm test` 22/22 ✅ · `npm run build` ✅ · `npm audit` 0 vulnérabilité.
- Dashboard/recharts : déjà isolé en chunk lazy (`DashboardView-*.js` 427 Ko chargé à la demande), rien à faire.

### ⏳ Reste en P2 (non traité)

Pagination/filtrage du bootstrap back-office (endpoints par domaine), généralisation des RPC atomiques, jobs planifiés `sweep-stale` via cron, tests d'intégration HTTP + E2E, monitoring.

---

## Addendum P2 — 2e passe (23/12/2026)

### ✅ Jobs planifiés : sweep-stale quotidien intégré

Nouveau module `server/scheduler.ts` : planificateur interne minimaliste (un `setInterval` par job, `.unref()` pour ne pas bloquer l'arrêt). `runStaleSweepJob()` réutilise exactement la logique de l'endpoint `/inventory/sweep-stale` (passe en `TO_CONFIRM` les offres périmées + journal d'audit `STALE_STOCK_SWEEP`, acteur « Scheduler »). Démarré dans `server.ts` après l'écoute ; intervalle configurable via `SWEEP_STALE_INTERVAL_MS` (défaut : 24 h). Idempotent, adapté au fonctionnement mono-instance documenté ; l'endpoint manuel reste disponible pour un cron externe.

### ✅ Monitoring : logs structurés JSON

Middleware de logging dans `server.ts` : une ligne JSON par requête API (`{ level, ts, method, path, status, ms }`), niveau `warn` pour les 4xx, `error` pour les 5xx — greppable et parsable par un agrégateur (jq, Loki, CloudWatch…). Désactivable avec `LOG_REQUESTS=0`. `GET /api/v1/health` reste le point de sonde (statut `ok`, `supabaseActive`).

### ✅ Tests d'intégration HTTP (smoke) — 28 tests au total

Nouveau `tests/http.test.ts` (6 tests) : démarre le vrai serveur Express (tsx, port 3997, `LOG_REQUESTS=0`) et vérifie bout-en-bout :
1. `/api/v1/health` → 200 avec `currency: 'XOF'`
2. `/api/v1/storefront/catalog` → catalogue public
3. `/dashboard` sans session → 401
4. `/bootstrap` sans session → pas de fuite (401/403/404)
5. `/inventory/sweep-stale` sans session → 401
6. `/` → index HTML du SPA

Intégrés au script `npm test` (28 tests : 22 existants + 6 HTTP) et donc à la CI GitHub Actions qui l'appelle. Hooks `before`/`after` avec attente de readiness et kill propre.

### 📝 Évaluation pagination du bootstrap (differé, décision argumentée)

Le bootstrap (`systemRouter.get('/bootstrap')`) renvoie tout l'état enrichi et toutes les vues back-office en dépendent (rechargement complet après chaque mutation, voir §3.1). Le paginer exige de refondre en parallèle la couche d'état du front (10 vues, ~7 300 l.) — chantier incompatible avec une passe incrémentale sûr. Différé volontairement tant que le volume de données reste faible (démo : 5 commandes) ; la persistance Supabase incrémentale de la 1re passe P2 a déjà supprimé le coût serveur O(n) à chaque écriture, qui était la moitié urgente du problème.

### ✅ Vérifications

`npm run lint` ✅ · `npm test` **28/28** ✅ · `npm run build` ✅ · `npm audit` 0 vulnérabilité.

---

## Addendum P2 — 3e passe (23/12/2026)

### ✅ E2E boutique : commande invité bout-en-bout via l'API réelle

Nouveau `tests/e2e-storefront.test.ts` (3 tests) : démarre le serveur Express réel (port 3996) et rejoue le parcours client complet :

1. **Catalogue public** → sélection d'un produit publié (gestion des variantes : label pris dans le catalogue si le produit en a).
2. **Checkout invité COD** (`POST /storefront/orders`, sans compte) → reçu **201** avec référence `CMD-2026-…` et total client positif.
3. **Suivi de commande** (`POST /storefront/orders/track`, référence + téléphone) → statut et colis présents ; **aucune fuite** de `purchasePrice`/`assignedSupplierId` dans la réponse.
4. **Cas d'erreur** : produit inexistant → 400 avec message explicite ; suivi avec mauvais numéro → 404 (pas de divulgation de commande).

Suite complète : **31 tests** (22 unitaires/métier + 6 HTTP smoke + 3 E2E), intégrés à `npm test` donc à la CI GitHub Actions.

### ✅ Vérifications

`npm run lint` (strict) ✅ · `npm test` **31/31** ✅ · `npm run build` ✅ · `npm audit` 0 vulnérabilité.

---

## Addendum — Conformité PROMPT_MASTER §21 (gestion des erreurs UI), 23/12/2026

### ✅ Error boundaries React + page 404

Conformément au §21 (« Aucune page ne doit produire une interface cassée lorsqu'une API échoue ») :

1. **`src/components/ErrorBoundary.tsx` (nouveau)** — classe `ErrorBoundary` réutilisable (`getDerivedStateFromError` + `componentDidCatch` avec journalisation console) et `NotFoundView` (écran 404 avec retour boutique). Écran de secours autonome, sombre/clair, avec « Réessayer » (reset de l'état) et « Recharger la page ».

2. **Branché sur les 4 surfaces** dans `App.tsx` : boutique publique, portail fournisseur, portail livreur, contenu back-office (`Vue back-office`) — une erreur de rendu d'une vue lazy affiche désormais l'écran de secours au lieu d'un écran blanc.

3. **Page 404 boutique** dans `MarketplaceView.tsx` : une fiche produit dont le produit n'est plus publié/connu (`route === 'product'` sans `selectedProduct`) affiche le `NotFoundView` au lieu d'un contenu vide.

4. **Vérification navigateur headless** (serveur réel port 3777) : accueil rendu complet (hero, sections, panier), navigation catalogue → fiche produit fonctionnelle, aucune erreur console hormis le `favicon.ico` manquant (préexistant) — ni crash, ni écran blanc.

Les états de chargement (skeletons, `LoadingFallback`, `RouteFallback`) et la gestion d'erreur API (`error` + bouton « Réessayer » dans App.tsx, notifications Toast) étaient déjà en place ; le 403 back-office (AuthGate) existait également.

### ✅ Vérifications

`npm run lint` (strict) ✅ · `npm test` **31/31** ✅ · `npm run build` ✅ · navigation réelle vérifiée en navigateur headless ✅.

---

## Addendum — Conformité PROMPT_MASTER §20 & §22, 23/12/2026

### ✅ §20 Analytics — indicateurs complétés

`DashboardMetrics` étendu (`shared/types.ts`) et calculé dans `computeDashboardMetrics` (`server/engine.ts`) — formules documentées :

| Indicateur | Formule |
|---|---|
| Panier moyen | GMV commandé ÷ commandes non annulées |
| Taux d'annulation | annulées ÷ total commandes de la période |
| Taux de livraison | sous-commandes livrées+ ÷ attribuées non annulées |
| Taux de remboursement | remboursé ÷ GMV commandé |
| Clients actifs | téléphones distincts ayant commandé (période) |
| Retours & litiges | sous-commandes RETURN_* / DISPUTE_* en cours |
| Produits populaires | top 5 par unités vendues (revenue inclus) |
| Part par catégorie | ventes catégorie ÷ ventes totales (%) |

**UI** : nouvelle section « Performance commerciale & clients » dans `DashboardView` (6 KPI + tableau des produits populaires, seuils d'alerte couleur). Existaient déjà : GMV, encaissé, marge, filtres de dates, graphique 7 jours, tableau par catégorie, exports CSV/XLSX (Finance).

### ✅ §22 Accessibilité WCAG 2.2 AA — audit et correctifs

**Audit** (greps systématiques + navigateur headless) — déjà conforme : `lang="fr"`, focus-visible teal 2 px (clair/sombre), `prefers-reduced-motion` via `MotionConfig`, modales `role="dialog"` + `aria-modal`, `aria-label` sur les boutons icônes (panier, thème, notifications), `alt` produits, `aria-live` sur les toasts, images `loading="lazy"`, code-splitting.

**Correctifs appliqués** :
1. **Skip-link** « Aller au contenu principal » (`sr-only` → visible au focus) + `<main id="contenu-principal">` — `MarketplaceView`.
2. **Erreurs de formulaire checkout accessibles** : les 5 champs (nom, téléphone, e-mail, commune, adresse) ont désormais `aria-invalid` + `aria-describedby` lié au message d'erreur (`role="alert"`, ids `err-*`) — annoncés par les lecteurs d'écran.
3. `scope="col"` sur les tableaux du dashboard.

**Vérifié en navigateur headless** : skip-link présent et fonctionnel, landmark main, `lang="fr"`, aucun ajout d'erreur console.

### ✅ Vérifications

`npm run lint` (strict) ✅ · `npm test` **31/31** ✅ · `npm run build` ✅.

---

## Addendum — Phase 7 Finalisation (PROMPT_MASTER), 23/12/2026

### ✅ Variables d'environnement vérifiées et complétées

Inventaire croisé : toutes les variables lues dans le code (`process.env.*`) sont désormais présentes dans `.env.example` — ajout de `PAYMENTS_SANDBOX`, `SANDBOX_WEBHOOK_SECRET`, `SWEEP_STALE_INTERVAL_MS` (optionnel), `LOG_REQUESTS` (optionnel). `.env` ignoré de Git (vérifié `git check-ignore`), seuls `data/*.json` et `.env*` exclus (`!.env.example` conservé).

### ✅ Sécurité production testée réellement

1. **Fail-fast vérifié** : `NODE_ENV=production` sans secrets → le serveur **refuse de démarrer** avec message explicite (`assertProductionSecrets`).
2. **Démarrage production avec secrets** : `/api/v1/health` → `{"status":"ok","environment":"production",...}`.
3. **En-têtes vérifiés par curl en production** : `Content-Security-Policy` complète (default-src 'self', connect-src Supabase, object-src 'none', frame-ancestors 'self'), `Strict-Transport-Security`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`.
4. **`POST /api/v1/demo/reset` en production** → 401 (bloqué).
5. Migrations `supabase/migrations/001→005` présentes et ordre documenté ; RLS + 0 politique permissive vérifiés en passe P0.

### ✅ Documentation de déploiement mise à jour

`docs/PRODUCTION_DEPLOYMENT.md` : variables récentes documentées (Sandbox, scheduler, logs), section surveillance réécrite (logs JSON structurés, sweep automatique via scheduler interne ou cron externe), checklist mise à jour (**31 tests** : 22 métier + 6 smoke HTTP + 3 E2E, ports 3996/3997).

### ✅ Build final & checklist §28

| Critère | État |
|---|---|
| Interface (routes, responsive, formulaires, états, error boundaries, 404) | ✅ (passes §21/§22) |
| Backend (API fonctionnelles, Zod, RBAC, helmet/CSP, transactions atomiques, RPC) | ✅ |
| Base de données (migrations 001→005, RLS, contraintes, Storage) | ✅ déployées sur `eMarketIvoire` |
| Métier (catalogue, panier, checkout invité, multi-fournisseur, COD, SAV) | ✅ testés E2E |
| Qualité (lint strict, 31/31 tests, build, 0 vulnérabilité npm, CI) | ✅ |

**Commandes de validation finale :** `npm run lint && npm test && npm run build && npm audit`.

**Reste à l'hébergeur (hors dépôt) :** HTTPS + reverse proxy (Brotli), sauvegardes Supabase + PITR, secrets de production, premier compte SUPER_ADMIN Supabase, vérifier `supabaseActive: true` après branchement réseau.

---

## Addendum — Accès back-office `/webmaster` (users & mots de passe), 23/12/2026

### ✅ URL back-office

L'URL du back-office est déjà **`/webmaster`** (surface admin isolée de la boutique `/`) : détection dans `src/App.tsx:readInitialSurface()` (`/webmaster`, `/webmaster/*`, plus les portails `/fournisseur`, `/livreur`). **Ajout** : lien discret « Espace équipe » dans le pied de page boutique (`StorefrontFooter`) pointant vers `/webmaster` — l'accès effectif reste contrôlé par l'authentification (l'écran `/webmaster` affiche le `AuthGate` sans session).

### 🔐 Gestion des accès (users & mots de passe) — 3 modes cumulables

**Mode 1 — Admin local (démarrage, sans Supabase)**
1. Premier accès à `/webmaster` → écran « Configuration initiale » : email + nom + mot de passe (≥ 8 car.).
2. `POST /auth/setup-admin` crée le SUPER_ADMIN dans `data/auth.json` — hash **scrypt + salt**, comparaison `timingSafeEqual`. Le formulaire se verrouille après création (`claimFirstAdmin`).
3. Connexions suivantes : `POST /auth/login` (email + mot de passe), anti-brute-force 10 tent./5 min/IP, token HMAC `bs1.` TTL 12 h en mémoire JS (jamais localStorage).
4. Variante : `ADMIN_PASSCODE` dans `.env` donne un accès par mot de passe unique (à réserver au démarrage/temporaire).

**Mode 2 — Comptes staff locaux (RBAC complet)**
- Dans `/webmaster → Paramètres → Utilisateurs & RBAC`, le SUPER_ADMIN crée des comptes pour chaque rôle (`ADMIN`, `CATALOG_MANAGER`, `ORDER_OPERATOR`, `FINANCE_MANAGER`, `LOGISTICS_MANAGER`, `CUSTOMER_SUPPORT`, et comptes portails `SUPPLIER`/`COURIER` rattachés à un fournisseur/livreur).
- Stockés dans `data/staff_users.json` (scrypt + salt), mot de passe saisi une fois à la création et communiqué de façon sécurisée à l'agent.
- Chaque rôle n'a accès qu'à ses permissions (`hasPermission`, matrice dans `shared/types.ts`) ; les portails sont isolés (403 sur le bootstrap back-office).

**Mode 3 — Supabase Auth (recommandé en production)**
- Une fois les migrations 001→005 appliquées et les variables Supabase configurées, l'onglet **Supabase Auth** apparaît dans le `AuthGate`.
- Créer l'utilisateur dans Supabase Auth, puis dans la table `user_roles` lui attribuer un rôle ; le pont serveur (`server/middleware/auth.ts`) vérifie le JWT et lit le rôle (priorité SUPER_ADMIN → … → COURIER).
- RLS PostgreSQL applique les mêmes règles côté base — double barrière.

**Recommandation production** : Mode 3 (Supabase Auth) + désactiver `ADMIN_PASSCODE` ; garder le Mode 1 uniquement comme secours documenté. Les secrets (`data/auth.json`, `staff_users.json`) sont hors Git.

### ✅ Vérifications

`npm run lint` ✅ · `npm test` **31/31** ✅ · `npm run build` ✅.
