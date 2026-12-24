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

## 8. Encaissement à la livraison (C2)

Le portail livreur ne confirme plus une livraison « à vide » : `POST
/portals/courier/suborders/:id/deliver` porte l'encaissement.

| Champ | Sens |
|---|---|
| `cashReceivedXof` | Espèces remises par le client |
| `changeGivenXof` | Monnaie rendue ; le livreur conserve le **net** |
| `cashRefused` + `refusalReason` | Client qui ne paie pas : livraison possible, encaissement non soldé, motif obligatoire |
| `confirmationCode` | Code à 4 chiffres remis au client (inchangé) |

Règles appliquées :

- **le cash est dû à la livraison qui solde la commande** : sur une commande
  multi-colis, seul le dernier colis à livrer déclenche l'encaissement (sinon le
  client paierait plusieurs fois) ;
- montant reçu < dû → `400` avec le manque exact ; seule une déclaration de
  refus (motif ≥ 5 caractères) permet de livrer sans encaisser ;
- monnaie rendue > trop-perçu → `400` ;
- espèces reçues sur une livraison sans cash dû → `400` ;
- en cas de succès, dans la même transaction : `CashCollection` mise à jour
  (`receivedBy` = livreur, `courierId`, `varianceXof`, `COLLECTED`/`PARTIAL`),
  mouvement `COLLECT` dans le grand livre, écriture `CUSTOMER_PAYMENT` au journal
  financier, note d'historique et audit.

La réponse renvoie `cash` (dû, reçu, rendu, net, statut, solde après, dépassement
de plafond) et un `receipt` (numéro `CASH-xxx`, montant, monnaie, reçu par, date)
— base du reçu client de C4.

Côté livreur, l'écran « Confirmer livraison » affiche le montant dû, pré-remplit
les espèces reçues, calcule la monnaie et bloque la validation tant que les
montants ne sont pas cohérents ; un bandeau « Espèces que je détiens » rappelle
le solde, l'ancienneté et le plafond.

## 9. Clôture de caisse journalière (Z) et dépôt bancaire (C3)

Le Z est la pièce qui ferme la journée : pour un livreur et une date métier, on
fige ce qui était attendu, on saisit ce qui a été compté, et la caisse doit
tomber à zéro — sans jamais réécrire l'historique.

### 9.1 Cycle de vie

```
OPEN ──submit──▶ PENDING_VALIDATION ──validate──▶ VALIDATED ──approve──▶ APPROVED
                                                     │                      │
                                             (écart nul) ──────────────────┘
```

| Statut | Qui agit | Ce qui est écrit |
| --- | --- | --- |
| `OPEN` | Caissier (`cash/closings`) | `expectedXof` = solde du grand livre au moment de la préparation, `countedXof`, `varianceXof`, `collectedOnDateXof` |
| `PENDING_VALIDATION` | Livreur atteste le comptage | `submittedBy`/`submittedAt`, `varianceReason` (obligatoire si écart) |
| `VALIDATED` | Caissier valide la remise | mouvements `REMIT`, `ADJUST` pour l'écart, encaissements `REMITTED`, `signedSlipUrl` optionnel |
| `APPROVED` | Superviseur si écart, **automatique si écart nul** | `approvedBy`/`approvedAt`, `lockedAt` → journée verrouillée |

Références : `ZC-AAAA-NNNN` pour la clôture, `REMISE-<ref Z>` pour la remise
globale, `ECART-<ref Z>` pour l'ajustement d'écart, `DEP-AAAAMMJJ-NN` pour le
dépôt.

### 9.2 Garde-fous

- **un seul Z par (livreur, journée)** → `409` : une journée ne se clôture pas
  deux fois ;
- **rien à clôturer sans espèces détenues** (solde ≤ 0) → `400` ;
- **écart sans motif ≥ 5 caractères** refusé à la soumission comme à la
  validation : sans motif, pas de clôture ;
- **attendu recalculé à la validation** : si le livreur a encaissé entre la
  préparation et la remise, c'est le solde réel qui est soldé, et le nouveau
  motif doit accompagner le nouvel écart ;
- **validation impossible sans soumission** du livreur → `409` ;
- **journée verrouillée** (`lockedAt`) : plus aucune clôture possible ce jour-là,
  et les écritures d'encaissement/remise/ajustement sont refusées ;
- **dépôt bancaire contrôlé** : le montant déposé doit égaler exactement la somme
  des clôtures approuvées non déposées, sinon `400` ; sans clôture approuvée,
  `400` aussi.

### 9.3 Cohérence comptable

La clôture ne « corrige » jamais un encaissement : elle le solde. Le compté est
réparti FIFO sur les encaissements détenus (`applyRemittance`), et l'écart
devient un mouvement `ADJUST` typé (`SHORTAGE` si manquant, `OVERAGE` si
excédent) avec son motif. Après validation, le solde du livreur est **exactement
zéro** : la caisse est soldée, l'écart est visible et attribuable.

### 9.4 API (droits `finance` pour écrire, `finance`/`logistics` pour lire)

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/cash/closings?date=&courierId=` | Liste + totaux attendu/compté/écart |
| `POST` | `/cash/closings` | Préparer le Z (attendu figé, comptage) |
| `POST` | `/cash/closings/:id/submit` | Attestation du livreur (motif si écart) |
| `POST` | `/cash/closings/:id/validate` | Remise + `ADJUST`, bordereau signé optionnel |
| `POST` | `/cash/closings/:id/approve` | Accord superviseur, verrouillage |
| `POST` | `/cash/deposits` | Dépôt bancaire des remises du jour |
| `GET` | `/cash/z-report?date=` | Rapport Z (clôtures, dépôts, totaux) |
| `GET` | `/cash/closings/export?date=` | Export CSV du Z (séparateur `;`) |

### 9.5 Interface

Onglet Logistique › Caisse, carte « Clôtures de caisse (Z) » : sélecteur de date,
totaux de la journée (attendu, compté, écart, déposé), tableau des clôtures avec
badges de statut, motif d'écart, et boutons contextuels (Valider / Approuver
l'écart). Trois modales : préparation (comptage + motif, soumission immédiate),
validation (remise + motif recalculé) et dépôt bancaire (compte, bordereau).

### 9.6 Tests

`tests/cash-closing.test.ts` (14 tests) couvre le cycle complet, les garde-fous
(unicité, motif obligatoire, attendu recalculé, double validation), le dépôt au
montant exact, le rapport Z/CSV, le verrouillage de journée et un parcours HTTP
de bout en bout. `tests/migrations.test.ts` vérifie la migration 009 (non
destructive, index unique livreur/journée, contrainte de motif).

### 9.7 Données et migration

Nouvelles tables Supabase (migration `009_cash_closings_deposits.sql`) :
`cash_closings` (contrainte `variance_xof = 0 OR motif ≥ 5` et index unique
`(courier_id, business_date)`) et `bank_deposits`. En local, l'état vit dans
`data/store.json` (`cashClosings`, `bankDeposits`), sans dépendance à Supabase.

## 10. Plafond, fonds de caisse et suspension (C1-bis)

Le plafond existait comme **alerte** ; il devient une **règle bloquante**.

### 10.1 Fonds de caisse (`floatXof`)

Monnaie confiée au livreur pour rendre la monnaie. Ce n'est **pas** de la recette :

- il n'entre pas dans `cashMovements` (le solde à remettre reste inchangé) ;
- il s'ajoute au contraire au solde pour donner les **espèces physiquement en poche** :
  `cashInHandsXof = balanceXof + floatXof` ;
- la **capacité restante** est `plafond − balanceXof` (`∞` si plafond `0`).

Par défaut 5 000 FCFA ; éditable avec le plafond
(`PATCH /couriers/:id/cash-limit`), visible dans la caisse et sur le portail livreur.

### 10.2 Affectation bloquée

Toute affectation d'une course à encaisser passe par `assertCourierCanTakeCash` :

| Situation | Résultat |
| --- | --- |
| livreur inactif | `400` |
| livreur suspendu et course avec cash | `409` (une livraison déjà payée reste possible) |
| `balance + COD de la commande > plafond` | `409` avec solde, plafond et capacité restante |

Le contrôle est fait dans la même transaction que la transition de sous-commande, donc
avant que la course ne soit réellement confiée au livreur.

### 10.3 Suspension

| Mode | Déclencheur | Levée |
| --- | --- | --- |
| `AUTO_LIMIT` | encaissement (ou ajustement) qui porte le solde au-dessus du plafond | automatique dès que le solde repasse dessous (remise, clôture, ajustement) |
| `MANUAL` | `POST /couriers/:id/suspend` avec motif ≥ 5 caractères | `POST /couriers/:id/resume`, refusée tant que le solde dépasse le plafond |

La suspension est une mesure **de caisse** : elle bloque les nouvelles courses à encaisser,
pas les livraisons déjà en cours ni les livraisons déjà payées. L'état, le motif et le mode
sont exposés partout (caisse, liste des livreurs, portail livreur).

### 10.4 Reprise de données

`migrateCourierSafeguards` tourne au chargement de l'état : tout livreur dont la caisse
dépasse déjà le plafond est suspendu en `AUTO_LIMIT` (idempotent, la date de suspension ne
bouge plus ensuite). Un état produit avant la règle reste donc cohérent sans intervention.

### 10.5 Données

Migration `010_courier_cash_safeguards.sql` : `couriers.float_xof` (défaut 5 000, ≥ 0),
`suspended_at`, `suspension_reason`, `suspension_mode` (`AUTO_LIMIT`/`MANUAL`), index partiel
sur les suspendus et vue `courier_cash_safeguards` (solde, fonds, capacité, dépassement).

## 11. Reçu client numéroté (C4)

Chaque encaissement en espèces produit un reçu. Le reçu est émis **dans la
transaction de l'encaissement** : il ne peut pas exister d'espèces encaissées sans
preuve client.

### 11.1 Identité du reçu

| Champ | Rôle |
| --- | --- |
| `number` | `REC-AAAA-NNNNNN`, séquentiel par exercice, unique |
| `sequence` | rang dans la chaîne d'empreintes |
| `hash` / `previousHash` | chaîne SHA-256 : modifier un reçu casse la suite |
| `verificationCode` | 8 caractères (début + fin de l'empreinte), dictables au téléphone |
| `amountPaidXof` / `changeGivenXof` | espèces réellement encaissées et monnaie rendue |
| `status` | `ISSUED` ou `VOID` — **jamais de suppression** |

Un encaissement donne **un seul** reçu : un ré-appel renvoie le reçu existant
(`created: false`). Le rattrapage est possible via `POST /receipts` sur une
commande déjà encaissée avant l'introduction des reçus.

### 11.2 Vérification

`GET /receipts/:number/verify` recalcule l'empreinte, vérifie le lien avec le
prédécesseur **et** l'intégrité de toute la chaîne. Une falsification produit
`hashIntact: false` et `chainValid: false` avec le reçu fautif dans le motif.

`GET /public/receipts/:number` (sans authentification) renvoie la vue publique :
téléphone masqué (`+225 07 ** ** 44`), pas d'adresse, montant encaissé, statut et
motif d'annulation éventuel. C'est la cible du QR.

### 11.3 Impression et QR

- `GET /public/receipts/:number/print` et `GET /receipts/:number/print` servent un
  **HTML autonome** (`@page size: 58mm auto`, largeur `58mm`) : impression
  thermique depuis le portail livreur, ou depuis le téléphone du client.
- Le QR est généré **côté serveur en SVG inline** (`server/lib/qr.ts`,
  `qrcode-generator`) : aucune API externe, aucun appel réseau à l'impression.
- Le ticket porte : plateforme, numéro, date, commande, client, commune, encaissé
  par, lignes d'articles, sous-total, livraison, total, espèces reçues, monnaie,
  QR, code de vérification, URL et empreinte tronquée.

### 11.4 Annulation

`POST /receipts/:number/void` (droit `finance`) exige un motif ≥ 5 caractères :
le reçu passe en `VOID`, garde son empreinte et son rang, et reste interrogeable
pendant toute la durée de conservation. La migration 011 ajoute un trigger qui
interdit la suppression et la réécriture des champs scellés (numéro, empreintes,
montants, date).

### 11.5 Tests

`tests/receipts.test.ts` (12 tests) : numérotation par exercice, unicité par
encaissement, chaîne (scellement, rupture détectée), vérification par code court,
annulation motivée sans suppression, masquage du téléphone, rendu 58 mm + QR +
échappement HTML, parcours HTTP livraison → reçu → public → annulation.

## 12. Écarts, pertes et retenues (C5)

Le Z dit ce qui manque ; C5 dit ce qu'on en fait. Un écart constaté n'est jamais
« corrigé » : il devient un **dossier d'écart** à instruire.

### 12.1 Cycle de vie

```
OPEN ──explain (≥ 10 car.)──▶ EXPLAINED ──decide──▶ RESOLVED
 │                               │                    │
 └──────────── échéance 7 jours ─┴─ retard signalé    ├─ DEDUCTION  (retenue)
                                                       ├─ REFUND     (le livreur rapporte)
                                                       └─ WRITE_OFF  (perte assumée)
```

Le dossier est ouvert **automatiquement** à la validation d'une clôture non
équilibrée (C3), avec le motif de clôture comme explication initiale si celui-ci
fait au moins 10 caractères. Référence `EC-AAAA-NNNN`.

### 12.2 Décisions et imputation comptable

| Décision | Effet caisse | Écriture au grand livre |
| --- | --- | --- |
| `DEDUCTION` | aucune (créance sur le livreur) | `COURIER_PENALTY` (entrée), créance à prélever au règlement |
| `REFUND` | rentrée `ADJUST` positif dans la caisse du livreur | `COURIER_PENALTY` (entrée) |
| `WRITE_OFF` | aucune | `SHORTAGE` (sortie) — la perte est assumée |

Règles : décision ≤ \|écart\|, motif ≥ 5 caractères, explication obligatoire
avant décision, un excédent ne peut pas être retenu, une décision ne se rejoue pas.
`POST /cash/variance-cases/:id/settle` marque la retenue comme prélevée (elle est
consommée par le règlement du livreur, module de paie à venir).

### 12.3 Sanction graduée

À partir de **2 écarts en 30 jours**, le livreur est suspendu (motif explicite).
La levée reste une décision humaine (`POST /couriers/:id/resume`), conditionnée
au solde sous plafond — la sanction ne s'auto-annule pas.

### 12.4 KPI exposés

`GET /cash/variance-cases` et `GET /cash/overview` renvoient : nombre de dossiers
par statut, total des écarts, manquants/excédents, abandons, récupérations,
**retenues en attente**, **taux d'écart par livreur** (rapporté aux espèces
remises) et **écarts en retard** (> 7 jours).

### 12.5 API

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/cash/variance-cases?status=&courierId=` | Dossiers + KPI |
| `POST` | `/cash/variance-cases/:id/explain` | Explication du livreur |
| `POST` | `/cash/variance-cases/:id/decide` | Décision (retenue/remboursement/abandon) |
| `POST` | `/cash/variance-cases/:id/settle` | Retenue prélevée au règlement |

### 12.6 Données

Migration `012_cash_variance_cases.sql` : unicité par clôture, décision ≤ \|écart\|,
états cohérents (instruit ⇒ décision + auteur, expliqué ⇒ explication ≥ 10),
interdiction de retenue sur excédent, vue `courier_variance_kpis` (taux, retards,
retenues). En local, l'état vit dans `data/store.json` (`varianceCases`).

## 13. Hors périmètre (chantiers suivants)

- Module de paie livreur consommant les retenues (reste de C5 côté règlements/C8).
- C9 : envoi automatique du reçu et de l'écart par SMS/WhatsApp.
