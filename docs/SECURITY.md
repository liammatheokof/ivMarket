# Sécurité

## Authentification

- **Staff** : Supabase Auth (JWT) prioritaire ; secours local avec hash **scrypt**
  + salt (`timingSafeEqual`). Tokens HMAC `bs1.*`, TTL 12 h, jamais stockés dans
  `localStorage`. Comptes staff locaux séparés pour les rôles non-admin.
- **Clients boutique** : système distinct (`customerAuth.ts`), scrypt, token
  `cust1.*` 7 j, secrets indépendants, fichier `data/customers.json` hors Git.
- **Fail-fast** : `assertProductionSecrets()` refuse de démarrer en production
  sans `SESSION_SECRET` et `CUSTOMER_SESSION_SECRET`.

## Autorisation (RBAC)

9 rôles (`SUPER_ADMIN`, `ADMIN`, `CATALOG_MANAGER`, `ORDER_OPERATOR`,
`FINANCE_MANAGER`, `LOGISTICS_MANAGER`, `CUSTOMER_SUPPORT`, `SUPPLIER`,
`COURIER`) avec matrice de permissions dans `shared/types.ts`. Contrôle
**côté serveur** sur chaque endpoint (`requirePermission`, `requireBackOfficeAuth`),
contrôle de propriété des ressources, portails bloqués (403) sur le bootstrap.
Mode `activeDemoRole` réservé au SUPER_ADMIN et désactivable en production.

## En-têtes & transport

- **Helmet en production** : CSP stricte (`default-src 'self'`, connect-src
  `*.supabase.co`, `object-src 'none'`, `frame-ancestors 'self'`), HSTS,
  `X-Frame-Options: SAMEORIGIN`, `nosniff`, `Referrer-Policy`.
- Dév : CSP désactivée uniquement pour HMR Vite.

## Données & secrets

- `.env` jamais commité (`.gitignore` : `.env*` sauf `.env.example`).
- `data/*.json` hors Git (données clients/admin/état).
- `SUPABASE_SERVICE_ROLE_KEY` serveur uniquement, jamais dans le bundle navigateur.
- Prix d'achat (`purchasePriceXof`) strictement privé : jamais exposé côté boutique
  (couvert par un test).

## Entrées & fichiers

- Validation **Zod** systématique côté serveur.
- Anti-injection de formules CSV (`escapeCsvCell`, testé).
- Images : compression client + contrôle de taille/type, bucket Storage dédié.
- `xlsx` (SheetJS, vulnérable) remplacé par `read-excel-file`/`write-excel-file` —
  `npm audit` : 0 vulnérabilité.

## Encaissement en espèces

- Aucune donnée de paiement (PAN, jeton d'opérateur) n'est stockée : la plateforme
  n'encaisse pas à distance.
- Risque principal : **détention de cash** par les livreurs → caisse par livreur,
  plafond de cash transporté, clôture quotidienne et double validation (chantiers
  C1 à C3, voir `docs/BACKLOG_DROPSHIPPING.md`).
- Les passerelles de paiement historiques sont archivées derrière `PAYMENTS_LEGACY=1`
  et ne sont jamais montées en exploitation ; Sandbox reste interdit en production.
- Reçus et preuves de livraison sont conservés hors répertoire public et servis par
  une route authentifiée (`/api/v1/proofs/:filename`).

## Limites connues & parades

- Rate-limit et idempotence **en mémoire** : mono-instance obligatoire
  (documenté) ; pour scaler, migrer vers Postgres/Redis.
- `ADMIN_PASSCODE` : secours uniquement, à définir fort ou à retirer en prod.
- Paiement : **espèces uniquement** — aucune intégration Mobile Money/carte n'existe
  ni n'est prévue ; le mode `PAYMENTS_LEGACY=1` sert uniquement au diagnostic.
