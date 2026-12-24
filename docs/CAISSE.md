# Caisse livreur — espèces détenues, remises, écarts (chantier C1)

> Référence produit du module « Caisse » (onglet **Logistique › Caisse**).
> Domaine d'encaissement : `docs/PAIEMENTS.md`. Schéma : `docs/DATABASE.md`.

## 1. Le problème résolu

Avant C1, un encaissement passait directement de « espèces reçues » à « REMITTED »
(remis au bureau), avec `markRemitted: true` par défaut : la trésorerie affichée
supposait que l'argent avait déjà quitté le livreur. Impossible de répondre à
trois questions simples :

1. Combien d'espèces ce livreur détient-il **là, maintenant** ?
2. Depuis combien de temps garde-t-il l'argent du dernier client ?
3. Qui a reçu, qui a remis, et où est l'écart éventuel ?

Depuis C1, le cash est suivi par un **grand livre signé** : le solde d'un livreur
n'est plus un état déduit d'un statut de paiement, mais la somme de ses mouvements.

## 2. Modèle : `CashMovement`

| Champ | Sens |
|---|---|
| `courierId` | Livreur dont la caisse est mouvementée |
| `type` | `COLLECT` (entrée), `REMIT` (sortie vers le bureau), `ADJUST` (correction motivée) |
| `amountXof` | **Signé** : positif = entrée, négatif = sortie. Jamais `0` |
| `paymentId` | Encaissement d'origine (`null` pour une remise globale ou un ajustement) |
| `orderReference` / `reference` | Commande et référence du reçu / bordereau de remise |
| `note` | Motif (obligatoire pour un ajustement) |
| `actor` | Personne du back-office ayant enregistré le mouvement |
| `occurredAt` | Date métier du mouvement |

**Solde d'un livreur = Σ `amountXof`.** Aucun solde n'est stocké en base : une
colonne de solde dénormalisée dériverait dès le premier écart.

Règles :

- un encaissement génère **un seul** `COLLECT` (corrigé sur place si le montant
  change avant remise, jamais empilé) ;
- une remise génère **un `REMIT` par encaissement soldé** (FIFO, du plus ancien au
  plus récent) plus, si besoin, un `REMIT` non rattaché pour l'appoint ;
- un écart ne réécrit jamais l'historique : il produit un `ADJUST` motivé
  (grand livre append-only, `UPDATE`/`DELETE` interdits par RLS).

## 3. Calculs exposés (`server/lib/cashRegister.ts`)

Pour chaque livreur : solde, cumul encaissé, cumul remis, ajustements, plafond,
dépassement (`overLimitXof`), date du **plus ancien encaissement encore détenu**,
ancienneté en heures (`heldHours`), ancienneté > seuil (`isStale`), nombre
d'encaissements non remis, dernier mouvement.

Totaux : cash en circulation, encaissé, remis, ajustements, nombre de livreurs
au-dessus du plafond et nombre de caisses « trop vieilles ».

Paramètres :

| Paramètre | Défaut | Où |
|---|---|---|
| Plafond de cash par livreur | 100 000 FCFA (`0` = illimité) | `couriers.cashLimitXof` |
| Seuil d'alerte « cash détenu » | 24 h | `settings.cashHeldAlertHours` |

## 4. API

| Méthode | Route | Droit | Rôle |
|---|---|---|---|
| `GET` | `/api/v1/cash/overview` | `finance` ou `logistics` | Vue complète (positions + derniers mouvements) |
| `GET` | `/api/v1/cash/movements?courierId&type&limit` | `finance` ou `logistics` | Journal filtré + solde du livreur |
| `POST` | `/api/v1/cash/remittances` | `finance` | Remise d'espèces (`courierId`, `amountXof?`, `reference`, `note?`) |
| `POST` | `/api/v1/cash/adjustments` | `finance` | Écart motivé (`amountXof` signé non nul, `reason` ≥ 5 car.) |
| `PATCH` | `/api/v1/couriers/:id/cash-limit` | `logistics` | Plafond (`0` = illimité) |
| `PATCH` | `/api/v1/cash/settings` | `finance` | Seuil d'alerte (1 → 720 h) |

Réponses de refus explicites :

- remise sans espèces détenues → `400` « … ne détient aucune espèce à remettre. »
- remise > solde → `400` « Remise supérieure au solde détenu (X FCFA). Corrigez le
  montant ou passez un ajustement de caisse. »
- ajustement rendant la caisse négative → `400` « … la caisse de X deviendrait
  négative (solde Y FCFA). »

`POST /payments/:id/collect` laisse désormais le cash **dans** la caisse du
livreur (`markRemitted: false` par défaut). Il faut soit cocher explicitement
« le livreur a remis les espèces », soit passer par une remise de caisse.

## 5. Interface

**Logistique › Caisse** :

- 4 indicateurs : cash en circulation, remis au bureau, plafonds dépassés, caisses
  au-delà du seuil ;
- tableau par livreur : solde, jauge de plafond, ancienneté du plus ancien billet,
  badges d'état, actions **Remise / Ajuster / Plafond** ;
- journal des 12 derniers mouvements (type, référence, montant signé, auteur).

**Cloche d'alertes** : deux alertes supplémentaires — « N livreur(s) au-dessus du
plafond de caisse » (critique) et « N caisse(s) livreur > 24 h » (avertissement),
qui ouvrent directement l'onglet Caisse.

**Dashboard** : la tuile « Trésorerie réellement encaissée » affiche désormais le
cash encore en circulation (`metrics.cashInTransitXof`) à côté du COD à encaisser.

## 6. Reprise historique et migration

- `migrateCashMovements` (au chargement, idempotent) : tout encaissement
  `receivedBy` renseigné et `collectedAmountXof > 0` obtient son `COLLECT` ; s'il
  est `REMITTED`, son `REMIT` également.
- `supabase/migrations/008_courier_cash_register.sql` : table `cash_movements`,
  colonne `couriers.cash_limit_xof`, index, RLS (staff en lecture, finance en
  écriture, livreur sur sa seule caisse, `UPDATE`/`DELETE` interdits), reprise
  SQL des encaissements existants (`ON CONFLICT DO NOTHING`).
- La synchronisation Supabase échoue avec un message explicite si la migration
  008 n'est pas appliquée.

## 7. Tests

`tests/cash-register.test.ts` (10 tests) : reprise historique et idempotence,
calculs de solde / plafond / ancienneté, non-duplication des mouvements, remise
HTTP (solde, marquage FIFO, refus si caisse vide ou montant trop élevé),
ajustement motivé, plafond. `tests/migrations.test.ts` vérifie en plus la
migration 008 (non destructive, grand livre signé, RLS, immuabilité).

## 8. Hors périmètre (chantiers suivants)

- C2 : encaissement au moment de la livraison (portail livreur — aujourd'hui le
  cash n'y est pas capturé).
- C3 : remise avec bordereau signé + clôture de caisse (Z) quotidienne.
- C4 : reçu client imprimable / WhatsApp.
- C5 : écarts et retenues (barème, imputation sur la paie du livreur).
