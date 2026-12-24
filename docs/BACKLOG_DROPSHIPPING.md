# Chantiers — plateforme de dropshipping **100 % espèces** (BabiSource / ivMarket)

> **Décision produit actée :** aucun Mobile Money, aucune carte, aucun agrégateur.
> **Tout encaissement se fait en espèces à la livraison (COD).** Ce document remplace la version
> précédente du backlog (qui prévoyait Wave/Orange/MTN/Moov).
>
> **Date :** 24 décembre 2026 · **Branche :** `arena/c653cd01-ivmarket`
> **Méthode :** audit du code réel + application exécutée (`lint` 0 erreur, `npm test` 41/41, `build` OK)
> + inspection **lecture seule** du projet Supabase `eMarketIvoire` (25 tables, RLS 25/25,
> migrations 001→005 appliquées, 006 non appliquée, 0 ligne métier).

---

## 0. Ce que « cash only » change dans la stratégie

En Mobile Money, le risque est technique (webhooks, signatures). **En espèces, le risque est physique
et humain** : un livreur détient la trésorerie de l'entreprise dans sa poche. La plateforme doit donc
devenir un **système de caisse** avant d'être une boutique.

| Sujet | Version « avec Mobile Money » | Version **espèces uniquement** |
|---|---|---|
| Cœur technique | Passerelles de paiement, webhooks, idempotence | **Caisse livreur, remises, clôtures, écarts, journal de trésorerie** |
| Risque n°1 | Fraude au paiement | **Détournement / perte de cash, refus de livraison, écart de caisse** |
| Rôle clé | Intégrateur paiement | **Livreur + caissier + superviseur** |
| Fréquence de contrôle | Temps réel (webhook) | **Quotidienne (Z de caisse) + réconciliation bancaire** |
| Fonction à construire | `PaymentProvider` réels | **`CashLedger` : comptes, mouvements, plafonds, remises** |

**Conséquence :** on **supprime** la couche paiement externe (C0) et on **investit** l'effort économisé
(~16 j) dans la caisse et la logistique (vagues 1 et 2).

---

## 1. La boucle cible d'un dropshipping cash

```
 Boutique ──► Commande ──► Pré-confirmation (SMS/WhatsApp/appel)  ← anti-refus
                  │                        │
                  ▼                        ▼
         Attribution fournisseur ──► PO transmis (feed/API/WhatsApp)
                  │                        │
                  ▼                        ▼
          Fournisseur prépare ──► Ramassage livreur (bordereau)
                  │                        │
                  ▼                        ▼
          Livraison + ENCAISSEMENT ESPÈCES + code 4 chiffres + reçu
                  │                        │
                  ▼                        ▼
     Caisse livreur (solde, plafond) ──► Remise caisse centrale (Z)
                  │                        │
                  ▼                        ▼
        Banque / trésorerie ──► Paiement fournisseur (bordereau signé)
                  │                        │
                  ▼                        ▼
             Grand livre ◄── Écarts, pertes, retours, remboursements
```

**Les 3 maillons aujourd'hui cassés :**
1. le livreur encaisse mais **ne saisit pas** le cash → une autre personne le fait à sa place ;
2. personne ne suit **combien de cash un livreur détient** (aucune caisse par livreur) ;
3. la remise et la clôture journalière **n'existent pas** (le champ `remittedAt` est posé en un clic).

---

## 2. État des lieux cash (vérifié dans le code)

| Élément | État | Preuve |
|---|---|---|
| Encaissement COD prévu au checkout | ✅ | `storefront.ts:1043` (`collectedAmountXof: 0`) |
| Montant remis par le client / rendu de monnaie saisis | ✅ | `cashTenderedXof`, `changeDueXof` (checkout) |
| Saisie de l'encaissement | ⚠️ **manuelle, par la finance** | `POST /payments/:id/collect` (`finance.ts:13`) |
| Encaissement déclenché par la livraison | ❌ | Le livreur valide code + preuve (`portals.ts:573`) mais **ne déclare pas le cash** |
| Caisse par livreur (solde, plafond, mouvements) | ✅ | Grand livre `cashMovements` + plafond + alertes (C1) |
| Remise / clôture de caisse (Z, bordereau, banque) | ✅ | Clôture journalière par livreur : attendu figé, comptage, écart motivé, double validation, verrouillage, dépôt bancaire contrôlé, export Z (C3, `server/lib/cashClosing.ts`) |
| Écart de caisse, manquant, retenue | ⚠️ partiel | `varianceXof` existe (`shared/types.ts:381`) mais aucun workflow |
| Reçu client / preuve d'encaissement | ❌ | 0 occurrence d'`invoice` ; preuve = photo de livraison |
| Rapprochement | ⚠️ partiel | `ReconciliationRecord`, providers `PaymentMethod \| 'BANK'` (`shared/types.ts:411`) — import de relevé seulement |
| Paiement fournisseur | ⚠️ partiel | `SupplierSettlement` + double validation, **pas de bordereau ni de sortie de caisse tracée** |
| Remboursement cash | ⚠️ partiel | `RefundRecord` enregistré, **aucune sortie de caisse** correspondante |
| Suivi trésorerie (caisse centrale / banque) | ❌ | Le grand livre agrège tout, sans comptes de trésorerie |

---

## 3. Les chantiers

Efforts indicatifs (1 développeur senior). Chaque chantier indique **ce qui existe déjà** pour éviter
de reconstruire.

### 🌊 Vague 0 — Simplifier le produit (1 semaine) · indispensable avant tout le reste

#### **C0 · Sortir Mobile Money et les passerelles du produit** — ✅ **FAIT le 24/12/2026**

> **Implémenté** (voir `docs/PAIEMENTS.md`) :
> `PaymentMethod = 'COD'` + `PaymentMethodCode` pour la lecture historique ;
> `ACTIVE_PAYMENT_METHODS` / `isActivePaymentMethod` ; normalisation de tout état chargé
> (`enforceCashOnlyPolicy`) ; checkout boutique et back-office en `z.enum(['COD'])` ;
> réglages verrouillés (plus de `mobileMoneyFeePct`, un seul moyen activable) ;
> remboursements et rapprochements limités à `COD`/`BANK` ; seed 100 % espèces ;
> passerelles et webhooks archivés derrière `PAYMENTS_LEGACY=1` (404 par défaut) ;
> interfaces nettoyées (checkout, réglages, finance, fournisseurs, SAV, fiche produit, footer) ;
> **7 tests dédiés** `tests/cash-only.test.ts` ; documentation `docs/PAIEMENTS.md`.
> Aucune migration SQL nécessaire : la colonne `payment_method` est un `TEXT` sans contrainte
> et `payment_methods` a déjà pour défaut `["COD"]` (migration 001).
> Reste de C0 : le renommage de domaine (ci-dessous, C0-bis).

##### Détail initial du chantier
- **Objectif :** un seul moyen de paiement, partout : `CASH_ON_DELIVERY`.
- **À faire :**
  1. `PaymentMethod` → `'COD'` uniquement (+ option `CASH_PICKUP` en point relais plus tard) ;
  2. retirer WAVE/ORANGE_MONEY/MTN_MOMO/MOOV_MONEY de `AppSettings.enabledPaymentMethods`, du seed, des écrans Finance/Settings/CMS et des libellés ;
  3. **archiver** l'abstraction `PaymentProvider`/Sandbox et les routes webhooks (les garder derrière un flag `PAYMENTS_LEGACY=1` le temps de la migration des données historiques) ;
  4. migration SQL de compatibilité : les anciens enregistrements `WAVE`… restent lisibles, mais ne sont plus sélectionnables ;
  5. supprimer `mobileMoneyFeePct` (remplacé par les frais de caisse, C3).
- **Critères :** le checkout ne propose qu'« Espèces à la livraison » ; aucun écran ne mentionne Wave/Orange/MTN/Moov ; `npm test` passe ; aucune régression sur les commandes historiques.
- **Pourquoi c'est prioritaire :** chaque écran qui propose un paiement impossible est une perte de conversion et une source de confusion pour les opérateurs.

#### **C0-bis · Renommer et clarifier le domaine** — ✅ **FAIT le 24/12/2026**

> **Implémenté** (voir `docs/PAIEMENTS.md` §2-bis) :
> `PaymentRecord` → **`CashCollection`** ; `collectorName` → **`courierId`** (livreur en charge)
> + **`receivedBy`** (qui a physiquement reçu les espèces, `null` = rien encaissé) ;
> migration de données idempotente au chargement (`migrateCashCollections`) ;
> migration SQL `007_cash_collections_domain.sql` (`collector_name` → `received_by`,
> ajout `courier_id`, rattachement historique, index) ;
> endpoint `POST /payments/:id/collect` en `receivedBy` + `courierId` (alias déprécié accepté) ;
> interface Finance : colonne « Reçu par », sélection du livreur dans la modale ;
> **3 tests dédiés** en plus des 7 tests cash only.
>
> Libellés FR alignés : « Reçu par », « Non encaissé », « Espèces à la livraison ».

---

### 🌊 Vague 1 — Le socle cash (3–4 semaines) · **le vrai moteur de la plateforme**

#### **C1 · Caisse livreur temps réel** — ✅ **FAIT le 24/12/2026**

> **Implémenté** (référence produit : `docs/CAISSE.md`) :
> - grand livre `cashMovements` : `COLLECT` / `REMIT` / `ADJUST`, montants **signés**, solde
>   livreur = Σ mouvements (jamais éditable) — pas d'entité de solde dénormalisée ;
> - `Courier.cashLimitXof` (plafond transporté, 0 = illimité) + seuil global
>   `settings.cashHeldAlertHours` (24 h) ;
> - API `/cash/overview`, `/cash/movements`, `/cash/remittances`, `/cash/adjustments`,
>   `PATCH /couriers/:id/cash-limit`, `PATCH /cash/settings` ;
> - remise ventilée FIFO par encaissement (un `REMIT` par encaissement soldé), ajustement
>   motivé obligatoire, caisse jamais négative ;
> - onglet **Logistique › Caisse** (soldes, jauge de plafond, ancienneté, remise/ajustement/plafond,
>   journal des mouvements), 2 alertes dans la cloche, KPI `cashInTransitXof` au dashboard ;
> - `markRemitted` passe à **false** par défaut : un encaissement laisse le cash dans la caisse
>   du livreur jusqu'à remise explicite ;
> - reprise historique idempotente (`migrateCashMovements`) + migration
>   `008_courier_cash_register.sql` ;
> - **10 tests dédiés** `tests/cash-register.test.ts` + 1 test de migration.
>
#### **C1-bis · Garde-fous de caisse (plafond, fonds de caisse, suspension)** — ✅ **FAIT le 24/12/2026**

> **Implémenté** (voir `docs/CAISSE.md` §10) :
> - **blocage automatique de l'affectation** : une course dont le COD ferait dépasser le
>   plafond du livreur est refusée (`409`, message avec solde, plafond et capacité restante),
>   idem pour un livreur inactif (`400`) ;
> - **`floatXof`** : fonds de caisse (monnaie) par livreur, hors grand livre et hors solde à
>   remettre ; exposé dans la caisse (`cashInHandsXof`, `capacityXof`) et éditable avec le plafond ;
> - **suspension de compte** : automatique dès que le solde dépasse le plafond (`AUTO_LIMIT`),
>   levée automatiquement par une remise qui repasse dessous ; suspension manuelle motivée
>   (`MANUAL`) via `POST /couriers/:id/suspend`, levée par `POST /couriers/:id/resume`
>   (refusée tant que le solde reste au-dessus du plafond) ;
> - UI Logistique › Livreurs : colonne « Caisse détenue » (jauge, fonds, capacité), badge
>   « Suspendu », boutons Suspendre/Réactiver ; onglet Caisse : badge et actions, modale
>   plafond + fonds de caisse ; portail livreur : fonds de caisse et bandeau de suspension ;
> - migration `010_courier_cash_safeguards.sql` (`float_xof`, `suspended_at`,
>   `suspension_reason`, `suspension_mode`, vue `courier_cash_safeguards`) ;
> - **11 tests dédiés** `tests/courier-safeguards.test.ts` + 1 test de migration.

##### Détail initial du chantier
- **Objectif :** savoir à tout instant combien d'espèces chaque livreur détient et depuis quand.
- **Réutiliser :** `CashCollection` (`courierId`, `receivedBy`, `varianceXof`), `engine.ts` (KPI COD déjà calculés l. 484).
- **Critères :** solde livreur = Σ mouvements (test) ; l'ancienneté du cash est visible et alertée > 24 h.

#### **C2 · Encaissement intégré à la livraison (une seule action)** — ✅ **FAIT le 24/12/2026**

> **Implémenté** (voir `docs/CAISSE.md` §8) :
> `POST /portals/courier/suborders/:id/deliver` accepte désormais
> `cashReceivedXof`, `changeGivenXof`, `cashRefused`, `refusalReason` et, dans la même
> transaction : mise à jour de `CashCollection` (`receivedBy` = livreur, `courierId`,
> `varianceXof`, `COLLECTED`/`PARTIAL`), mouvement `COLLECT`, écriture
> `CUSTOMER_PAYMENT`, note d'historique et audit ; la réponse renvoie `cash` + `receipt`.
>
> - règle métier : **le cash est dû à la livraison qui solde la commande** (commande
>   multi-colis → seul le dernier colis encaisse) ;
> - montant reçu < dû → refus (`400`) sauf déclaration de refus motivée (≥ 5 car.) ;
>   monnaie rendue plafonnée au trop-perçu ; espèces reçues sans cash dû → `400` ;
> - portail livreur : bandeau « Espèces que je détiens » (solde, ancienneté, plafond),
>   section d'encaissement dans la modale de livraison, reçu affiché en notification.
> - **11 tests dédiés** `tests/delivery-collection.test.ts`.

##### Détail initial du chantier
- **Objectif :** celui qui prend l'argent est celui qui le déclare.
- **Impact :** supprime la double saisie et la principale fuite de trésorerie.

#### **C3 · Remise & clôture de caisse (Z journalier)** — 5–7 j — ✅ **livré**
> - clôture `CashClosing` par (livreur, journée) : `OPEN` → `PENDING_VALIDATION` →
>   `VALIDATED` → `APPROVED`, attendu = solde du grand livre, écart motivé
>   obligatoire, verrouillage de la journée (`lockedAt`) ;
> - validation caissier : remise FIFO (`applyRemittance`), écart consigné en
>   `ADJUST` (`SHORTAGE`/`OVERAGE`), caisse soldée à zéro ; bordereau signé
>   optionnel en stockage privé ; accord superviseur automatique si écart nul ;
> - `BankDeposit` : montant strictement égal à la somme des clôtures approuvées
>   non déposées ; rapport Z (`GET /cash/z-report`) et export CSV `;` ;
> - UI Logistique › Caisse : carte « Clôtures de caisse (Z) » + 3 modales
>   (préparation, validation, dépôt) ;
> - migration Supabase `009_cash_closings_deposits.sql` (contrainte SQL : écart
>   non nul ⇒ motif ≥ 5 caractères, index unique livreur/journée) ;
> - **14 tests dédiés** `tests/cash-closing.test.ts` (cycle complet, garde-fous,
>   dépôt, CSV, parcours HTTP).
>
> **Reste hors C3 :** génération PDF du bordereau (le CSV/HTML suffit aujourd'hui)
> et le barème de retenue des écarts → C5.

##### Détail initial du chantier
- **À construire :** `CashClosing` (par livreur et par jour) : total attendu, total remis, écart, motif obligatoire si écart, **double validation** (livreur → caissier → superviseur), bordereau PDF, photo du bordereau signé, remise en banque (`BankDeposit`), verrouillage de la journée.
- **Réutiliser :** `ReconciliationPreview/Confirm` (`financeExtras.ts`) et le modèle `ReconciliationRecord` — le rapprochement devient **interne (caisse)** puis **bancaire**.
- **Critères :** une journée ne peut pas être clôturée deux fois ; la somme des remises = dépôts bancaires du jour ; un écart bloque la clôture sans motif ; Z exportable CSV/PDF.

#### **C4 · Reçu client et preuve d'encaissement** — 2–3 j — ✅ **livré**

> **Implémenté** (voir `docs/CAISSE.md` §11) :
> - reçu **`REC-AAAA-NNNNNN`** émis dans la transaction de l'encaissement : jamais
>   d'espèces encaissées sans preuve client ; un encaissement = un reçu (idempotent) ;
> - **journal immuable** : chaîne SHA-256 (`hash` + `previousHash`), vérification de
>   la chaîne complète, annulation motivée en `VOID` (aucune suppression) ;
> - **QR de vérification** autonome (SVG inline, aucune API externe) + code court à
>   8 caractères dictable au téléphone ;
> - **page imprimable 58 mm** (HTML autonome, `@page size: 58mm auto`) servie par
>   l'API : impression thermique depuis le portail livreur, ou depuis le téléphone
>   du client via la page publique ;
> - vue publique masquée (téléphone `+225 07 ** ** 44`, pas d'adresse) ;
> - UI : portail livreur « Mes derniers reçus » (imprimer), Finance › Encaissements
>   (numéro de reçu, impression, annulation motivée) ;
> - migration `011_receipts.sql` (unicité paiement/séquence, trigger d'immuabilité,
>   annulation sans suppression) ;
> - **12 tests dédiés** `tests/receipts.test.ts` + 1 test de migration.
>
> **Reste hors C4 :** envoi automatique SMS/WhatsApp du lien (dépend de C9) et
> mentions fiscales définitives (TVA) à arbitrer avec le comptable.

##### Détail initial du chantier
- **À faire :** reçu numéroté (mentions légales ivoiriennes, TVA plus tard), QR de vérification, envoi SMS/WhatsApp, impression thermique 58 mm depuis le portail livreur, journal immuable (hash chaîné).
- **Critères :** chaque livraison COD produit un reçu unique et vérifiable ; un reçu rejoué après 2 ans est retrouvable.

#### **C5 · Écarts, pertes et litiges de caisse** — 3–4 j — ✅ **livré**

> **Implémenté** (voir `docs/CAISSE.md` §12) :
> - **dossier d'écart** `EC-AAAA-NNNN` ouvert automatiquement à la validation d'une
>   clôture non équilibrée : `OPEN` (constat) → `EXPLAINED` (explication ≥ 10
>   caractères) → `RESOLVED` (décision), échéance **7 jours** ;
> - **trois décisions** bornées par l'écart : `DEDUCTION` (retenue, créance à
>   prélever au règlement), `REFUND` (le livreur rapporte, rentrée de caisse
>   tracée), `WRITE_OFF` (perte assumée) ; un excédent ne peut pas être retenu ;
> - **imputation comptable** : `SHORTAGE` (sortie) pour un abandon,
>   `COURIER_PENALTY` (entrée) pour une récupération ;
> - **sanction graduée** : 2 écarts en 30 jours suspendent le livreur (levée
>   explicite après instruction) ;
> - **KPI** : taux d'écart par livreur rapporté aux espèces remises, dossiers à
>   instruire, retards > 7 j, retenues en attente — exposés dans `/cash/overview`
>   et l'onglet Caisse ;
> - UI Logistique › Caisse : carte « Écarts de caisse » (KPI, tableau, modales
>   expliquer/décider, bouton « Retenue prélevée ») ;
> - migration `012_cash_variance_cases.sql` (contraintes d'état, unicité par
>   clôture, vue `courier_variance_kpis`, RLS) ;
> - **12 tests dédiés** `tests/cash-variance.test.ts` + 1 test de migration.
>
> **Reste hors C5 :** le module de paie livreur qui consomme les retenues
> (C8 côté règlements) et la notification SMS de l'écart (C9).

##### Détail initial du chantier
- **À faire :** workflow manquant/excédent (constat → explication → décision : retenue sur commission, remboursement, abandon), imputation comptable (`SHORTAGE`/`LOSS`), historique par livreur, sanction graduée, blocage automatique après N écarts.
- **Critères :** aucun écart ne reste « ouvert » > 7 j ; le taux d'écart par livreur est un KPI affiché ; une retenue se répercute dans le règlement du livreur.

---

### 🌊 Vague 2 — La chaîne dropshipping (4–5 semaines)

#### **C6 · Connecteur fournisseur automatisé** — 10–12 j
- **Objectif :** le catalogue et le stock se mettent à jour sans humain, la commande part sans clic.
- **À faire :**
  1. **ingestion planifiée** : feed CSV/XLSX/API par fournisseur (URL + credentials + fréquence), mapping de colonnes, dry-run, rapport d'erreurs, mode `STOCK_ONLY` ;
  2. **webhook entrant** signé `POST /supplier-hooks/:token` (stock, prix, rupture, confirmation) ;
  3. **bon de commande automatique** (PDF/CSV) transmis par e-mail, **WhatsApp Cloud API** ou API partenaire, avec accusé de réception ;
  4. **API fournisseur** scopée (ses offres, ses sous-commandes, ses règlements) ;
  5. **token d'accès par fournisseur** révocable, quota, journal d'audit.
- **Réutiliser :** `POST /catalog/import` (`catalogExtras.ts:533`), `UPDATE_STOCK_ONLY`, `detectDuplicates`, `rankSupplierCandidates`.
- **Critères :** un feed met à jour 500 offres sans intervention ; une commande confirmée génère un PO et une trace de transmission < 60 s ; une réponse webhook fait avancer le statut sans opérateur.

#### **C7 · Confirmation, SLA et anti-survente** — 5–7 j
- **À faire :**
  - **pré-confirmation systématique** (SMS/WhatsApp/appel) avant assignation : réduit les refus de 30–50 % ;
  - réservation **douce** du stock dès la commande (TTL 30–120 min), conversion en ferme à la confirmation, libération automatique ;
  - relances à T+15/T+45 min, **bascule automatique** vers le fournisseur suivant à T+2 h ;
  - centre de confirmation : file d'appels, scripts, codes de disposition, performance par agent.
- **Critères :** 2 commandes simultanées sur 1 unité → jamais 2 confirmations ; un fournisseur muet est remplacé sans opérateur ; taux de confirmation mesuré par agent et par fournisseur.

#### **C8 · Paiement fournisseur adapté au cash** — 4–5 j
- **Objectif :** payer le fournisseur **après** encaissement, sans avance non maîtrisée.
- **À faire :** cycle de règlement (quotidien/hebdo), **bordereau signé** (PDF + signature/photo), sortie de caisse tracée (`CashMovement EXPENSE` / `BankTransfer`), double validation maker/checker, avances plafonnées avec suivi de remboursement, retenue des retours, relevé fournisseur self-service.
- **Réutiliser :** `SupplierSettlement` (déjà double-validé), soldes dus/payés déjà calculés.
- **Critères :** aucun paiement sans bordereau ni sortie de trésorerie ; le solde fournisseur est juste après retours ; le fournisseur voit son relevé en ligne.

#### **C9 · Notifications transactionnelles** — 4–5 j
- **À faire :** SMS (Termii/Orange SMS), **WhatsApp Cloud API** (templates approuvés), e-mail transactionnel ; événements : commande reçue, confirmée, en route, livrée, refusée, reçu, remboursement, OTP ; file de retry ; journal `communicationLogs` avec statut d'envoi.
- **Corriger au passage :** ajouter **`customerId` sur `Order`** (aujourd'hui le rattachement passe par un marqueur texte `Compte : email` dans `notes`, `storefront.ts:683`).
- **Critères :** 100 % des transitions notifient le client sans action humaine ; un client non connecté est notifié ; aucune commande rattachée par `notes`.

#### **C10 · Anti-fraude COD et fiabilité** — 4–5 j
- **À faire :** OTP téléphone (seuil de montant), normalisation/validation des numéros ivoiriens, scoring de risque (historique d'annulation, panier atypique, adresse incomplète, heure de commande), liste noire téléphone/adresse, **plafond cash par commande et par zone**, double appel pour les gros paniers, suivi du taux de refus par livreur/commune/fournisseur.
- **Critères :** commande > seuil sans OTP non assignable ; numéro blacklisté refusé avec message clair ; taux de refus exposé par segment.

---

### 🌊 Vague 3 — Logistique & conversion (4–6 semaines)

#### **C11 · Transporteurs, suivi public et ramassage** — 8–10 j
- Modèle `Shipment` (transporteur, n° de suivi, étiquette, statut), intégrations (Yango Delivery, Gozem, DHL CI, ou API interne), **ramassage multi-fournisseurs** (tournée optimisée : 1 livreur, N points de collecte), page publique de suivi, preuve géolocalisée, tarifs au poids/zone.

#### **C12 · PWA livreur offline-first** — 5–7 j
- Service worker + IndexedDB : liste de courses, preuves, encaissements saisis **hors réseau**, synchronisation à la reconnexion avec résolution de conflits, mode économie de batterie, scan QR de colis, impression Bluetooth.

#### **C13 · Conversion boutique** — 10–12 j
- **Code promo & paliers** (aujourd'hui `discountXof: 0` en dur, `storefront.ts:1026`), livraison offerte au seuil, bundles ;
- **relance panier abandonné** (panier serveur + J+1), wishlist, alertes baisse de prix ;
- **avis avec photos**, Q&A produit, preuve sociale (« X livrés cette semaine ») ;
- **recherche serveur + pagination + facettes** (aujourd'hui tout le catalogue est envoyé et filtré côté client) ;
- **SEO/SSR** : prérendu des fiches, `sitemap.xml`, `robots.txt`, JSON-LD, Open Graph dynamique ;
- **analytics** : GA4 + Meta CAPI + TikTok Events côté serveur, UTM, marge par canal.

---

### 🌊 Vague 4 — Scale, conformité et modernité (en continu)

#### **C14 · Passer en multi-instance** — 12–16 j
- Supabase comme **seule** source de vérité (fin du JSON), écritures SQL ciblées (fin de la synchro full-state `supabase.ts:671`), rate-limit et idempotence en Postgres/Redis, **file de jobs durable** (BullMQ) pour feeds, notifications, relances, clôtures, et workers séparés.

#### **C15 · Observabilité & exploitation** — 3–5 j
- Sentry back+front, métriques Prometheus, alertes (5xx, webhooks en échec, **caisse non clôturée**, commande bloquée > 24 h, file en retard), uptime externe, runbooks, page de statut.

#### **C16 · Conformité, facturation et fiscalité** — 5–7 j
- Facture/reçu séquentiel conforme (mentions CI), TVA 18 % par produit/service, export comptable SYSCOHADA/CSV, journal de caisse, **PV de clôture**, archivage légal des pièces.

#### **C17 · Sécurité & accès** — 4–6 j
- 2FA staff (TOTP), sessions révocables par appareil, expiration des jetons clients, chiffrement des PII, consentement cookies/analytics, droit d'accès/suppression (loi ivoirienne 2013-450 / ARTCI), **journal d'audit inaltérable** (surtout pour les mouvements de caisse), test d'intrusion avant ouverture.

#### **C18 · SAV, retours et remboursements cash** — 5–6 j
- Ticketing avec SLA, motifs normalisés, **retour = entrée de caisse négative tracée**, remboursement cash depuis la caisse centrale avec reçu, réintégration stock, CSAT, base de connaissances.

#### **C19 · Extensions métier (multi-fonctionnel)** — au choix, après lancement
- **Point relais / retrait en boutique** (`CASH_PICKUP`), **B2B/wholesale** (tarifs dégressifs, encours client, paiement à 30 j pour clients vérifiés), **abonnement/réassort**, **fidélité et parrainage**, **multi-entrepôt/multi-ville**, **portail fournisseur self-service avec KYC**, **app mobile livreur native**.

---

## 4. « Moderne et multifonctionnelle » : les 12 capacités à viser

| # | Capacité | Pourquoi c'est « moderne » | Chantier |
|---|---|---|---|
| 1 | **Temps réel** (Supabase Realtime) | statuts, caisses et stocks à jour sans rafraîchir | C1, C14 |
| 2 | **Offline-first** | un livreur à Abidjan perd le réseau ; la caisse doit fonctionner quand même | C12 |
| 3 | **API publique + webhooks signés** | brancher fournisseurs, partenaires, revendeurs | C6 |
| 4 | **Automatisation** (jobs, règles, SLA) | 80 % des commandes sans humain | C6, C7, C14 |
| 5 | **Notifications multicanales** | SMS + WhatsApp + e-mail, pas seulement l'écran du site | C9 |
| 6 | **Pilotage par KPI** | marge, taux de refus, écart de caisse, DSO fournisseur | C15 |
| 7 | **RBAC fin + 2FA + audit inaltérable** | plusieurs équipes, plusieurs villes, caisse sensible | C17 |
| 8 | **Multi-tenant / multi-site** | ouvrir une 2ᵉ ville sans dupliquer la plateforme | C19 |
| 9 | **Design system + accessibilité WCAG AA** | cohérence, vitesse de dev, image pro | C13 |
| 10 | **PWA installable + performance** | mobile-first, LCP < 2,5 s en 3G | C12, C13 |
| 11 | **Observabilité produit** | funnel, abandon, recherche sans résultat, erreurs front | C13, C15 |
| 12 | **Conformité et fiscalité** | factures, TVA, archivage légal : indispensable pour grandir | C16 |

---

## 5. Plan 90 jours

| Sprint | Chantiers | Résultat concret |
|---|---|---|
| **S1** (2 sem.) | **C0 + C0-bis + C1** | produit simplifié (cash only) et **caisse livreur visible en temps réel** |
| **S2** (2 sem.) | **C2 + C3 ✅** | le livreur encaisse et déclare en une action ; **clôture Z et remise bancaire** |
| **S3** (2 sem.) | **C7 + C9 + C10** | pré-confirmation, relances, anti-survente, **notifications client** |
| **S4** (3 sem.) | **C6 + C8** | boucle fournisseur automatisée et **paiement fournisseur avec bordereau** |
| **S5** (2 sem.) | **C4 + C5 + C16** | reçus, écarts de caisse, **facturation conforme** |
| **S6+** | **C11, C12, C13** puis **C14, C15, C17** | ramassage/tracking, PWA, conversion, puis scale et sécurité |

> **Ne pas sauter C1–C3.** Sans caisse et clôture, ouvrir une campagne publicitaire revient à
> financer un flux d'espèces que personne ne contrôle.

---

## 6. Quick wins (< 1 jour, cette semaine)

1. **Rendre impossible la livraison sans déclaration de cash** (formulaire obligatoire) — 2 h.
2. ~~Aligner la saisie finance sur le livreur~~ : **fait** en C0-bis (`courierId` + `receivedBy`).
3. **Bandeau « cash en main »** par livreur dans le dashboard (données déjà là).
4. **Bloquer la double remise** (`REMITTED` déjà protégé côté finance — étendre à toute la caisse).
5. **Ne plus proposer Mobile Money au checkout** : un seul choix, aucun utilisateur perdu.
6. **Alerte « commande COD > 48 h sans livraison »** (créance dormante).
7. **Ajouter `customerId` sur les commandes** et arrêter le marqueur dans `notes`.
8. **`robots.txt` + `sitemap.xml`** générés depuis le catalogue.

---

## 7. KPI du modèle cash (à afficher dans le dashboard)

| KPI | Définition | Cible |
|---|---|---|
| **Taux d'encaissement** | cash encaissé / cash attendu sur les commandes livrées | > 99 % |
| **Écart de caisse** | \|remis − attendu\| / attendu | < 0,5 % |
| **Cash en main moyen** | solde moyen des caisses livreurs | < 50 000 FCFA / livreur |
| **Ancienneté du cash** | délai livraison → remise | < 24 h |
| **Taux de refus COD** | refus / commandes livrées tentées | < 15 % |
| **Délai de paiement fournisseur** | livraison → règlement | < 72 h |
| **Commandes bloquées** | > 24 h sans mouvement | ≈ 0 |
| **Marge nette par commande** | après coût produit, livraison, frais, pertes | > 25 % |

---

## 8. Les 6 erreurs qui coulent une plateforme cash

1. **Séparer l'encaissement de la livraison** (deux saisies, deux personnes) → l'argent disparaît entre les deux.
2. **Ne pas plafonner le cash transporté** → un livreur détient des millions après 3 jours.
3. **Confondre « collecté » et « remis »** → fausse trésorerie. Traité en C1 (`markRemitted: false` par défaut, remise explicite).
4. **Ne pas clôturer tous les jours** → impossible de retrouver la fuite après 1 semaine.
5. **Payer les fournisseurs avant l'encaissement** → trésorerie négative au premier refus massif.
6. **Croire que le COD supprime la fraude** → elle change juste de forme (faux « client absent », adresse inventée, sur-encaissement).

---

## 9. Ce qu'il faut arrêter / nettoyer (dette directement liée)

| Sujet | Constat | Action |
|---|---|---|
| Passerelles de paiement inutilisées | `server/lib/payments/*`, routes webhooks, `PAYMENTS_SANDBOX` | archiver derrière un flag (C0) |
| `mobileMoneyFeePct` | frais Mobile Money dans les réglages | supprimer, remplacer par frais de caisse |
| Double saisie du cash | finance vs livreur | fusionner (C2) |
| Rattachement client ↔ commande | marqueur texte dans `notes` | `customerId` (C9) |
| Synchro full-state Supabase | à chaque transaction (`supabase.ts:671`) | écritures ciblées (C14) |
| Base vide | 25 tables, 0 ligne, 006 non appliquée | C0-déploiement : 006 + données de départ + Storage + backups |
| Fichiers géants | `CmsView.tsx` 2 921 l., `CatalogView.tsx` 1 532 l., `storefront.ts` 1 550 l. | découper au fil des chantiers |
