# API

Préfixe : `/api/v1`. Spécification complète : [`docs/openapi.yaml`](openapi.yaml)
(les tests `tests/openapi.test.ts` détectent toute dérive entre le code et la spec).

## Format de réponse

Succès : données JSON directes avec codes 200/201. Erreur normalisée :

```json
{ "error": "Message en français", "code": "VALIDATION_ERROR (optionnel)" }
```

Aucune stack trace ni secret en production.

## Principaux groupes de routes

### Storefront (boutique publique)
`GET /storefront/home` · `GET /storefront/catalog` · `GET /storefront/products/:slug` ·
`GET /storefront/delivery-quote` · `POST /storefront/orders` (idempotent) ·
`POST /storefront/track` · auth client (inscription, connexion, compte, mot de passe) ·
avis · newsletter. Rate-limit sur les routes sensibles (429 au-delà du quota).

### Auth staff
`POST /auth/login` · `POST /auth/setup-admin` · `GET /auth/me` · déconnexion.
Anti-brute-force : 10 tentatives / 5 min / IP.

### Catalogue & fournisseurs
CRUD produits, marques, variantes, offres fournisseurs ; détection de doublons ;
import/export CSV/XLSX ; actions groupées.

### Commandes
`POST /orders` (création + sous-commandes + paiement) ·
`GET /orders/suborders/:id/candidates` (moteur d'attribution expliqué) ·
transitions de statut contrôlées par la machine à états · SAV (retours, litiges,
remboursements).

### Paiements
`POST /payments/webhooks/:provider` — webhook signé (HMAC), corps brut requis,
idempotent, vérifie référence + montant attendu ; 501 si l'opérateur n'est pas
configuré (adaptateurs réels Wave/OM/MoMo/Moov à brancher).
`GET /payments/providers` — diagnostic des adaptateurs disponibles (permission finance).

### Logistique
Livreurs, zones/communes d'Abidjan, frais, missions, changement de statut,
preuve de livraison (code/photo), échecs motivés.

### Finance
Encaissements COD, règlements fournisseurs (anti-double), dépenses, grand livre,
remboursements, réconciliation, exports.

### Administration
Dashboard KPIs, utilisateurs/rôles, journal d'audit, paramètres, statut et
synchronisation Supabase (`useRealRoleOnly`), réinitialisation démo protégée.

### Portails
`/portals/supplier/*` — offres et confirmations du fournisseur (isolation stricte).
`/portals/courier/*` — missions du livreur.

## Sécurité transversale

Chaque endpoint : validation Zod, authentification, autorisation RBAC
(`requirePermission`), vérification de propriété, gestion d'erreurs centralisée,
journal d'audit des actions sensibles.
