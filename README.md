# ivMarket (BabiSource) — Marketplace multi-fournisseurs pour la Côte d'Ivoire

Plateforme e-commerce multi-fournisseurs complète : boutique publique, back-office
administrateur, portail fournisseur et portail livreur. **Paiement en espèces à la
livraison uniquement** (aucun Mobile Money, aucune carte — voir
[docs/PAIEMENTS.md](docs/PAIEMENTS.md)) et **caisse livreur temps réel** (solde par
livreur, plafond de cash transporté, remises et écarts — voir
[docs/CAISSE.md](docs/CAISSE.md)), montants en FCFA entiers.

## Démarrage rapide

```bash
npm install
npm run dev        # API + SPA sur http://localhost:3000
```

Scripts disponibles :

| Script | Description |
|---|---|
| `npm run dev` | Serveur Express + Vite middleware (port 3000) |
| `npm run build` | Build de production Vite dans `dist/` |
| `npm start` | Sert le build de production (`NODE_ENV=production` exigé, voir `.env.example`) |
| `npm run lint` | Vérification TypeScript (`tsc --noEmit`, `strict: true`) |
| `npm test` | Tests métier + cash only + caisse livreur + clôture Z + écarts de caisse + drift OpenAPI (127 tests) |
| `npm run preview` | Prévisualisation du build |

## Surfaces applicatives

- `/` — boutique publique : catalogue filtrable, fiche produit, panier persistant,
  checkout invité, suivi de commande, compte client, avis produits.
- `/webmaster` — back-office : dashboard KPI, fournisseurs, catalogue, commandes
  (sous-commandes multi-fournisseurs), logistique, finance, paramétrage RBAC.
- `/fournisseur` — portail fournisseur : KPIs, offres, confirmations, règlements.
- `/livreur` — portail livreur mobile-first : missions, statuts, preuves de livraison.

## Architecture

Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
[docs/DATABASE.md](docs/DATABASE.md), [docs/API.md](docs/API.md),
[docs/SECURITY.md](docs/SECURITY.md), [docs/TESTING.md](docs/TESTING.md) et
[docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md).

## Configuration

Copier `.env.example` vers `.env`. Variables principales :

- `APP_ENV` / `NODE_ENV` / `PORT`
- `SESSION_SECRET`, `CUSTOMER_SESSION_SECRET` — **obligatoires en production**
- `ADMIN_PASSCODE` — secours local (optionnel)
- `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
- `PAYMENTS_LEGACY`, `PAYMENTS_SANDBOX`, `SANDBOX_WEBHOOK_SECRET` — **mode historique archivé**,
  uniquement pour rejouer d'anciens flux de paiement (désactivé par défaut ; les espèces sont
  le seul moyen d'encaissement)

En production, le serveur **refuse de démarrer** sans secrets de session
(`assertProductionSecrets`) et applique Helmet/CSP.

## Base de données

Double mode : stockage JSON local (développement/démo) ou Supabase PostgreSQL
(source de vérité cible). Migrations `supabase/migrations/001 → 012` à appliquer
dans l'ordre ; état de santé sur `GET /api/v1/health` (`supabaseActive: true`).

## Tests

```bash
npm test
```

127 tests : 7 scénarios métier de bout en bout (attribution, sous-commandes, COD, RBAC, SAV),
10 tests **cash only** (verrouillage de la décision espèces : modèle, seed, normalisation,
checkout, routes archivées, migration `CashCollection`), 8 tests spreadsheet, 6 tests HTTP, 4 tests preuves de livraison,
3 tests E2E boutique, 3 tests OpenAPI (anti-dérive), 3 tests d'authentification, 6 tests
paiements historiques (Sandbox en mode `PAYMENTS_LEGACY`), **10 tests de caisse livreur** (`tests/cash-register.test.ts`), **11 tests d'encaissement
à la livraison** (`tests/delivery-collection.test.ts`), **12 tests de reçus client** (`tests/receipts.test.ts`), **11 tests de garde-fous caisse** (`tests/courier-safeguards.test.ts`), **14 tests de clôture de caisse**
(`tests/cash-closing.test.ts` : Z, écarts, verrouillage, dépôt bancaire, CSV), **12 tests d'écarts et retenues**
(`tests/cash-variance.test.ts` : constat, explication, décision, imputation, sanction graduée, KPI, parcours HTTP) et 7 tests de migrations.
