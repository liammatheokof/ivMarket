# Paiements — espèces à la livraison uniquement

> **Décision produit (24/12/2026, chantier C0) :** la plateforme encaisse **exclusivement
> en espèces, à la livraison** (cash on delivery). Aucun Mobile Money (Wave, Orange Money,
> MTN MoMo, Moov Money), aucune carte, aucun agrégateur, aucun prépaiement.

Ce document décrit la règle, sa mise en œuvre technique et la conduite à tenir pour les
données historiques.

---

## 1. Règle métier

1. **Un seul moyen de paiement** : `COD` (espèces à la livraison). Il est le seul proposé au
   checkout, le seul accepté par l'API, le seul activable dans les paramètres.
2. **Aucun frais de passerelle** : le champ `mobileMoneyFeePct` n'existe plus. Les éventuels
   frais de caisse (manipulation, remise, écart) relèvent du module de trésorerie.
3. **Le prix client est ferme** : sous-total + livraison, en FCFA entiers, sans frais caché.
4. **L'encaissement appartient au livreur** à la remise du colis, contre code de confirmation
   à 4 chiffres et reçu. La plateforme ne débite jamais un client à distance.
5. **Les remboursements se font en espèces**, plafonnés au montant réellement encaissé.

Conséquence opérationnelle : le risque principal n'est pas la fraude au paiement mais la
**détention de cash** (voir chantiers C1 à C5 du backlog : caisse livreur, remise, clôture Z,
écarts).

---

## 2. Mise en œuvre technique

| Couche | Règle | Où |
|---|---|---|
| Modèle | `CashCollection` (ex-`PaymentRecord`), `PaymentMethod = 'COD'` | `shared/types.ts` |
| Migration de données | `migrateCashCollections()` (collectorName → receivedBy + courierId) | `server/store.ts` |
| Migration SQL | `007_cash_collections_domain.sql` | `supabase/migrations/` |
| Lecture historique | `PaymentMethodCode = PaymentMethod \| LegacyPaymentMethod` | `shared/types.ts` |
| Moyens actifs | `ACTIVE_PAYMENT_METHODS = ['COD']`, `isActivePaymentMethod()` | `shared/types.ts` |
| Normalisation | réglages et fournisseurs forcés en cash au chargement | `server/store.ts` (`enforceCashOnlyPolicy`) |
| Checkout boutique | schéma Zod `z.enum(['COD'])` | `server/routes/storefront.ts` |
| Commande back-office | schéma Zod `z.enum(['COD'])` | `server/routes/orders.ts` |
| Paramètres | un seul moyen activable, plus de frais Mobile Money | `server/routes/settings.ts` |
| Remboursements | `COD` uniquement | `server/routes/financeExtras.ts` |
| Rapprochement | `COD` (bordereau de caisse) ou `BANK` (dépôt) | `server/routes/financeExtras.ts` |
| Interface | un seul choix au checkout, sélecteurs limités, libellés « espèces » | `src/components/marketplace/*`, `src/views/*` |

Les états existants (`data/store.json`, lignes Supabase) sont normalisés à chaque chargement :
`settings.enabledPaymentMethods = ['COD']`, `mobileMoneyFeePct` supprimé, `supplier.paymentMethods = ['COD']`.

---

## 2-bis. Vocabulaire du domaine : `CashCollection` (C0-bis)

Le type `PaymentRecord` est renommé **`CashCollection`** : la plateforme ne gère pas des
« paiements » (concept de passerelle) mais des **encaissements en caisse**.

| Avant | Après | Sens |
|---|---|---|
| `PaymentRecord` | **`CashCollection`** | Encaissement en espèces d'une commande |
| `collectorName: string` (texte libre : « À assigner », « Wave CI », un nom…) | **`courierId: string \| null`** | Livreur en charge de l'encaissement (clé vers `couriers`) |
| idem | **`receivedBy: string \| null`** | Personne ayant physiquement reçu les espèces (livreur ou caissier) ; `null` = rien encaissé |
| `POST /payments/:id/collect` body `collectorName` | **`receivedBy`** (+ `courierId` optionnel) | `collectorName` reste accepté en alias déprécié pour les clients existants |

**Migration des données existantes** (`migrateCashCollections`, `server/store.ts`) :
appliquée à chaque chargement d'état (JSON local ou Supabase), de façon idempotente :
`collectorName` → `receivedBy` (les libellés « À assigner »/« Non assigné »/vide deviennent
`null`), puis `courierId` déduit par correspondance exacte avec le nom d'un livreur.

**Migration SQL** : `supabase/migrations/007_cash_collections_domain.sql`
(`collector_name` → `received_by`, ajout de `courier_id`, rattachement historique, index).
Non destructive et rejouable.

Interface : la colonne « Encaisseur » devient « Reçu par », la modale d'encaissement propose
le **livreur en charge** (optionnel) en plus du nom de la personne ayant reçu les espèces.

Depuis le chantier C2, l'encaissement est saisi **par le livreur au moment de la
livraison** (montant reçu, monnaie rendue, ou refus de paiement motivé) : plus de
double saisie, et le cash entre immédiatement dans sa caisse (voir `docs/CAISSE.md`).

Depuis le chantier C1 (voir `docs/CAISSE.md`), un encaissement ne vaut plus remise :
`markRemitted` est à **false** par défaut, le cash reste dans la caisse du livreur
jusqu'à une remise explicite (Logistique › Caisse).

---

## 3. Données historiques (Mobile Money)

Les enregistrements créés avant la décision restent **lisibles** :

- `PaymentRecord.method`, `RefundRecord.method`, `Order.paymentMethod`,
  `SupplierSettlement.paymentMethod` et `ReconciliationRecord.provider` acceptent les codes
  historiques (`WAVE`, `ORANGE_MONEY`, `MTN_MOMO`, `MOOV_MONEY`) ;
- les libellés correspondants sont suffixés « (historique) » dans l'interface ;
- **aucune écriture nouvelle** ne peut utiliser ces codes : les schémas de validation les refusent.

Aucune migration destructrice n'est nécessaire. Une migration SQL de confort (facultative) peut
documenter ces codes dans un commentaire de colonne — voir `supabase/migrations/`.

---

## 4. Passerelles archivées (`PAYMENTS_LEGACY`)

L'ancienne abstraction `PaymentProvider` / `SandboxPaymentProvider` et les routes
`/api/v1/payments/providers` et `/api/v1/payments/webhooks/:provider` ne sont **plus montées**.

Elles ne le sont que si `PAYMENTS_LEGACY=1` **et**, pour Sandbox, `SANDBOX_WEBHOOK_SECRET`
est défini — hors production exclusivement. Ce mode sert au diagnostic (rejeu d'un webhook
historique), jamais à encaisser.

Par défaut :

```
GET  /api/v1/payments/providers        → 404 (route non montée)
POST /api/v1/payments/webhooks/SANDBOX → 404 (route non montée)
getPaymentProvider('SANDBOX')          → null
listPaymentProviders()                 → tout en UNAVAILABLE
```

Test de non-régression : `tests/cash-only.test.ts`.

---

## 5. Ce qui remplace Mobile Money côté produit

| Besoin initialement couvert par Mobile Money | Réponse cash |
|---|---|
| Paiement à distance | Supprimé : tout se règle à la livraison |
| Réduction du risque de refus | Pré-confirmation SMS/WhatsApp (chantier C7) + OTP (C10) |
| Encaissement traçable | Caisse livreur + reçu + clôture Z (C1 à C4) |
| Réconciliation financière | Bordereau de caisse + dépôt bancaire (C3) |
| Remboursement client | Sortie de caisse tracée avec reçu (C18) |
| Frais de transaction | Aucun : seul le coût logistique compte dans la marge |

---

## 6. Vérifier la règle

```bash
npm test          # inclut tests/cash-only.test.ts (7 tests dédiés)
npm run lint      # aucun type Mobile Money actif ne peut être réintroduit sans erreur
```

Tout retour en arrière (réintroduction d'un moyen de paiement) doit être une **décision produit
explicite**, documentée ici et couverte par de nouveaux tests.
