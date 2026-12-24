# Architecture

## Vue d'ensemble

Application full-stack mono-processus : Express sert l'API `/api/v1/*` et le SPA React.

```
ivMarket/
├── server.ts               # Entrée : Express, Helmet/CSP, montage des routeurs, Vite dev / dist/ prod
├── server/
│   ├── routes/             # 15 routeurs par domaine métier (77+ handlers)
│   ├── engine.ts           # Moteur métier : scoring d'attribution, rollup statuts, KPIs, WhatsApp
│   ├── store.ts            # Persistance : cache mémoire + écriture atomique JSON, pont Supabase
│   ├── supabase.ts         # Pont Supabase : sync, RPC atomiques, Storage
│   ├── middleware/auth.ts  # Auth staff (JWT Supabase + local HMAC), RBAC, rate-limit
│   └── lib/
│       ├── payments/       # Abstraction PaymentProvider + adaptateur Sandbox (HMAC)
│       ├── customerAuth.ts # Auth clients boutique (scrypt + token HMAC 7 j)
│       ├── staffUsers.ts   # Comptes staff locaux (scrypt)
│       └── audit.ts        # Journal d'audit + anti-injection CSV
├── shared/types.ts         # Modèle de domaine unique (entités, machine à états, RBAC)
├── src/
│   ├── App.tsx             # Aiguillage des 4 surfaces (routage manuel)
│   ├── views/              # 10 vues, chargées en React.lazy (code-splitting)
│   ├── components/         # Composants par domaine (marketplace, catalog, finance…)
│   └── lib/                # api.ts, storefrontApi.ts, supabase.ts, spreadsheet.ts
├── supabase/migrations/    # 001 → 005 (schéma, RBAC/RLS, RPC atomiques, SAV, portails)
└── tests/                  # Scénarios métier, paiements, spreadsheet, drift OpenAPI
```

## Domaines métier

Authentication · Users · Customers · Suppliers · Products/Catalog · Inventory ·
Cart · Checkout · Orders (sous-commandes) · Payments · Logistics/Deliveries ·
Returns/Refunds · Finance (commissions, règlements, grand livre) · Notifications ·
Analytics · Administration/AuditLogs · Settings.

## Couches

1. **UI** — vues React typées, états IDLE/LOADING/EMPTY/ERROR gérés.
2. **État frontend** — bootstrap typé + rafraîchissement après mutation ; panier
   invité en `localStorage` (non sensible).
3. **Services API** — `src/lib/api.ts` (back-office) et `storefrontApi.ts`.
4. **Contrôleurs** — routeurs Express modulaires sous `/api/v1`.
5. **Services métier** — `engine.ts` (jamais dans les composants ni les routes).
6. **Données** — `store.ts` : transaction sérialisée, clone + rollback, rename atomique.
7. **Base** — Supabase PostgreSQL avec RLS sur toutes les tables, RPC `FOR UPDATE`
   pour les opérations concurrentes (attribution, confirmation, annulation, livraison).

## Paiements — espèces à la livraison (§14 de la spec)

**Décision produit :** encaissement **exclusivement en espèces à la livraison** (COD).
Aucun Mobile Money, aucune carte, aucun agrégateur, aucun prépaiement
(voir [PAIEMENTS.md](PAIEMENTS.md)) et suivi du cash détenu par les livreurs
via un grand livre signé (voir [CAISSE.md](CAISSE.md)).

- `PaymentMethod` ne contient que `COD` ; les codes historiques
  (`WAVE`, `ORANGE_MONEY`, `MTN_MOMO`, `MOOV_MONEY`) restent lisibles via
  `PaymentMethodCode` mais ne peuvent plus être écrits.
- `enforceCashOnlyPolicy()` (`server/store.ts`) normalise tout état chargé
  (JSON local ou Supabase) : un seul moyen actif, aucun frais de passerelle.
- L'ancienne abstraction `PaymentProvider` / `SandboxPaymentProvider` est
  **archivée** : elle n'est montée que si `PAYMENTS_LEGACY=1` (diagnostic),
  sinon `/api/v1/payments/*` renvoie 404.
- L'encaissement est un acte du livreur à la livraison (code à 4 chiffres +
  reçu) ; la maîtrise du cash (caisse livreur, remise, clôture Z, écarts)
  constitue le cœur du domaine trésorerie (chantiers C1 à C5).
- L'entité `CashCollection` (ex-`PaymentRecord`) porte `courierId` (livreur en
  charge) et `receivedBy` (qui a physiquement reçu les espèces), prérequis de la
  caisse livreur. Migration SQL : `007_cash_collections_domain.sql`.
- La caisse livreur (C1) est un **grand livre signé** `CashMovement`
  (`COLLECT`/`REMIT`/`ADJUST`) : le solde d'un livreur est la somme de ses
  mouvements, jamais une colonne stockée. Calculs dans
  `server/lib/cashRegister.ts`, routes dans `server/routes/cash.ts`, interface
  Logistique › Caisse. Référence : `docs/CAISSE.md`.

## Décisions clés

- **FCFA entiers** partout : aucun arrondi flottant.
- **Snapshots immuables** des prix (public + achat) à la confirmation de sous-commande.
- **Machine à états** `ALLOWED_SUBORDER_TRANSITIONS` partagée front/back.
- **Mono-instance** assumée et documentée (caches/idempotence en mémoire) ;
  le passage multi-instance impose de migrer ces mécanismes vers Postgres/Redis.
- **Code-splitting** : entrée ~58 Ko gzip, vues lazy, vendors isolés.
