# ivMarket (BabiSource) — Marketplace multi-fournisseurs pour la Côte d'Ivoire

Plateforme e-commerce multi-fournisseurs complète : boutique publique, back-office
administrateur, portail fournisseur et portail livreur, avec paiement à la livraison
et Mobile Money (Wave, Orange Money, MTN MoMo, Moov Money), montants en FCFA entiers.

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
| `npm test` | Tests métier + paiements + drift OpenAPI (22 tests) |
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
- `PAYMENTS_SANDBOX`, `SANDBOX_WEBHOOK_SECRET` — adaptateur de paiement Sandbox

En production, le serveur **refuse de démarrer** sans secrets de session
(`assertProductionSecrets`) et applique Helmet/CSP.

## Base de données

Double mode : stockage JSON local (développement/démo) ou Supabase PostgreSQL
(source de vérité cible). Migrations `supabase/migrations/001 → 005` à appliquer
dans l'ordre ; état de santé sur `GET /api/v1/health` (`supabaseActive: true`).

## Tests

```bash
npm test
```

22 tests : 7 scénarios métier de bout en bout (attribution, sous-commandes, COD,
RBAC, SAV), 8 tests spreadsheet, 4 tests OpenAPI (anti-dérive), 4 tests paiements
(adaptateur Sandbox : initiation, signature de webhook, idempotence, montants).
