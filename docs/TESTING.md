# Tests

```bash
npm test   # 127 tests, ~27 s (serveurs réels sur ports 3996-3998)
```

## Suite actuelle

| Fichier | Contenu |
|---|---|
| `tests/scenarios.test.ts` (7) | Scénarios métier de bout en bout : fournisseur MANUAL sans compte, non-fuite du prix d'achat, bascule fournisseur en cas de rupture, commande → 3 sous-commandes, COD + anti-double règlement, sécurité/RBAC/CSV, retours/litiges/remboursements |
| `tests/spreadsheet.test.ts` (8) | Parseur/sérialiseur CSV maison + roundtrip XLSX (`read-excel-file`/`write-excel-file`) |
| `tests/openapi.test.ts` (3) | Anti-dérive : la spec OpenAPI couvre les routes réelles |
| `tests/delivery-collection.test.ts` (11) | Encaissement à la livraison : montant dû sur une commande multi-colis, encaissement complet (caisse + journal + reçu), refus pour montant insuffisant, refus de paiement motivé, monnaie rendue plafonnée, route portail livreur |
| `tests/receipts.test.ts` (12) | **Reçus client (C4)** : numérotation `REC-AAAA-NNNNNN` par exercice, unicité par encaissement, chaîne SHA-256 (scellement + rupture détectée), vérification par code court, annulation motivée sans suppression, masquage du téléphone, rendu 58 mm avec QR SVG et échappement HTML, parcours HTTP livraison → reçu → vérification publique → annulation |
| `tests/courier-safeguards.test.ts` (11) | **Garde-fous caisse (C1-bis)** : fonds de caisse hors solde, capacité = plafond − recette, affectation refusée (plafond, inactif, suspendu), suspension automatique au dépassement, levée par remise, suspension manuelle tenace, réactivation conditionnée au solde, routes HTTP et transitions de sous-commande |
| `tests/cash-variance.test.ts` (12) | **Écarts et retenues (C5)** : dossier ouvert à la clôture non équilibrée, écart nul sans dossier, idempotence par clôture, explication trop courte refusée, décision impossible avant explication, abandon (`SHORTAGE`), retenue (`COURIER_PENALTY` + créance), remboursement (rentrée `ADJUST`), plafonnement à l'écart et refus sur excédent, décision non rejouable, KPI (taux, retards 7 j), sanction graduée à 2 écarts / 30 j, parcours HTTP complet |
| `tests/cash-closing.test.ts` (14) | Clôture de caisse (Z) : préparation, unicité par livreur/journée, écart sans motif refusé, validation qui solde la caisse, `ADJUST` + accord superviseur, attendu recalculé, double validation refusée, dépôt bancaire au montant exact, rapport Z + CSV, parcours HTTP complet |
| `tests/cash-register.test.ts` (10) | Caisse livreur : reprise historique idempotente, solde = Σ mouvements, plafond, ancienneté > 24 h, remise FIFO, ajustement motivé, caisse jamais négative |
| `tests/cash-only.test.ts` (10) | **Décision espèces uniquement** : modèle (`ACTIVE_PAYMENT_METHODS`), seed sans Mobile Money, normalisation au chargement, catalogue à un seul moyen, commande Mobile Money refusée (400), routes de paiement archivées (404), passerelles indisponibles sans `PAYMENTS_LEGACY`, migration `CashCollection` (`collectorName` → `receivedBy` + `courierId`, idempotence) |
| `tests/payments.test.ts` (6) | Mode **historique** `PAYMENTS_LEGACY=1` : Sandbox sans faux succès, montants non entiers refusés, webhooks non signés rejetés, idempotence, RBAC `/providers` |
| `tests/http.test.ts` (6) | Intégration HTTP sur serveur réel : santé, catalogue, RBAC (401/403), SPA |
| `tests/e2e-storefront.test.ts` (3) | E2E boutique : commande invité COD, reçu, suivi, absence de fuite de prix d'achat |
| `tests/auth.test.ts` (3) | Auth staff, OTP, révocation de session |
| `tests/proofs.test.ts` (4) | Justificatifs privés : validation, stockage hors public, isolation par rôle, route HTTP |
| `tests/migrations.test.ts` (7) | Migrations 006 (RLS durcie), 007 (domaine caisse), 008 (caisse livreur), 009 (clôtures + dépôts), 010 (garde-fous caisse), 011 (reçus chaînés et immuables) et 012 (dossiers d'écart : états contraints, décision bornée, KPI, RLS) : chargeables, non destructives, rejouables |

## Couverture par exigence de la spec (§23)

- **Unitaires** : prix/remises via snapshots, commissions et soldes (scénarios
  COD/règlements), transitions de statut (machine à états), idempotence
  (webhooks, checkout), anti-double règlement.
- **Intégration** : authentification/autorisations couvertes par le scénario
  sécurité ; RLS vérifiée en SQL lors du déploiement Supabase.
- **Paiements** : l'encaissement est **100 % espèces** ; les tests paiements couvrent uniquement le mode historique archivé (`PAYMENTS_LEGACY=1`). Voir `docs/PAIEMENTS.md`.
- **E2E navigateur** : non automatisé — parcours à valider manuellement
  (checkout invité → confirmation fournisseur → livraison COD → règlement),
  voir checklist `PRODUCTION_DEPLOYMENT.md`.

## Limites connues

- Les tests HTTP/E2E démarrent un vrai serveur (`node --import tsx server.ts`) sur
  les ports 3996-3998 et s'arrêtent proprement en fin de fichier.
- Pas de tests frontend (Vitest/Testing Library) ni E2E Playwright à ce jour.
- La CI (`.github/workflows/ci.yml`) exécute : `npm ci`, `lint`, `test`, `build`,
  puis `npm audit --audit-level=high`.
