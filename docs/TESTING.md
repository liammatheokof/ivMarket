# Tests

```bash
npm test   # 22 tests, ~0,5 s
```

## Suite actuelle

| Fichier | Contenu |
|---|---|
| `tests/scenarios.test.ts` (7) | Scénarios métier de bout en bout : fournisseur MANUAL sans compte, non-fuite du prix d'achat, bascule fournisseur en cas de rupture, commande → 3 sous-commandes, COD + anti-double règlement, sécurité/RBAC/CSV, retours/litiges/remboursements |
| `tests/spreadsheet.test.ts` (8) | Parseur/sérialiseur CSV maison + roundtrip XLSX (`read-excel-file`/`write-excel-file`) |
| `tests/openapi.test.ts` (3) | Anti-dérive : la spec OpenAPI couvre les routes réelles |
| `tests/payments.test.ts` (4) | Adaptateur Sandbox : initiation sans faux succès, refus des montants non entiers, rejet des webhooks non signés, confirmation signée + payload invalide |

## Couverture par exigence de la spec (§23)

- **Unitaires** : prix/remises via snapshots, commissions et soldes (scénarios
  COD/règlements), transitions de statut (machine à états), idempotence
  (webhooks, checkout), anti-double règlement.
- **Intégration** : authentification/autorisations couvertes par le scénario
  sécurité ; RLS vérifiée en SQL lors du déploiement Supabase.
- **E2E navigateur** : non automatisé — parcours à valider manuellement
  (checkout invité → confirmation fournisseur → livraison COD → règlement),
  voir checklist `PRODUCTION_DEPLOYMENT.md`.

## Limites connues

- Pas de tests HTTP bout-en-bout sur un serveur démarré (les scénarios appellent
  `engine.ts` directement).
- Pas de tests frontend (Vitest/Testing Library) ni E2E Playwright à ce jour.
- La CI (`.github/workflows/ci.yml`) exécute : `npm ci`, `lint`, `test`, `build`,
  puis `npm audit --audit-level=high`.
