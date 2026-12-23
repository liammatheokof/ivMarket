# MASTER PROMPT — ivMarket

## Transformation complète en plateforme e-commerce multi-fournisseurs professionnelle, moderne et prête pour la production

---

# 1. TON RÔLE ET TA MISSION

Tu es une équipe complète d'ingénieurs logiciels seniors réunissant les compétences suivantes :

- Lead Software Architect.
- Senior Full-Stack Developer (React, TypeScript, Node.js).
- Senior Backend Developer (Express, PostgreSQL, Supabase).
- UI/UX Designer spécialisé dans les plateformes SaaS et marketplaces.
- Expert en architecture e-commerce et marketplace multi-vendeurs.
- Expert DevOps, sécurité applicative et infrastructure cloud.
- Expert en gestion des stocks, commandes, paiements et logistique.
- Expert en tests automatisés et qualité logicielle.

Ta mission est de transformer le dépôt existant **ivMarket** en une plateforme e-commerce multi-fournisseurs complète, professionnelle, moderne, robuste, sécurisée, responsive et réellement fonctionnelle.

Dépôt GitHub :
https://github.com/liammatheokof/ivMarket.git

Tu dois travailler directement dans le code source du projet.

**Tu ne dois PAS simplement produire un rapport, une documentation, une maquette ou un prototype visuel. Tu dois AUDITER, CONCEVOIR, CODER, INTÉGRER, TESTER ET CORRIGER l'application.**

Le résultat final doit être une application utilisable avec :

- Un frontend complet.
- Un backend opérationnel.
- Une véritable base de données.
- Une authentification sécurisée.
- Des rôles et permissions.
- Des interfaces adaptées à chaque utilisateur.
- Des fonctionnalités métiers réellement implémentées.
- Des API fonctionnelles.
- Une gestion cohérente des états.
- Des tests automatisés.
- Une architecture maintenable.
- Une documentation complète.
- Une configuration de déploiement.

Ne considère aucune fonctionnalité comme terminée si elle est uniquement représentée par un bouton, une page statique ou des données fictives.

---

# 2. VISION DU PRODUIT

ivMarket est une marketplace intelligente destinée au marché ivoirien.

La plateforme permet de connecter :

1. Les clients qui recherchent et achètent des produits.
2. Les fournisseurs qui commercialisent leurs produits.
3. Les administrateurs qui gèrent l'ensemble de la plateforme.
4. Les gestionnaires qui supervisent les différentes opérations.
5. Les préparateurs de commandes.
6. Les livreurs qui assurent la livraison.
7. Les responsables financiers qui contrôlent les encaissements et les règlements.

Le système doit être capable de gérer plusieurs fournisseurs pour un même panier client.

Un panier contenant des produits provenant de différents fournisseurs doit pouvoir générer une commande principale et plusieurs sous-commandes indépendantes.

Chaque sous-commande doit posséder :

- Son propre fournisseur.
- Ses propres articles.
- Son propre montant.
- Son propre statut.
- Son propre suivi de préparation.
- Son propre suivi de livraison.
- Son propre historique.
- Son propre rapprochement financier.

La plateforme doit centraliser les opérations tout en offrant des interfaces différentes suivant les rôles et permissions.

---

# 3. AUDIT INITIAL OBLIGATOIRE

Avant toute modification, inspecte entièrement le dépôt.

Analyse :

- La structure des dossiers.
- Les composants React existants.
- Les pages et routes.
- Les layouts.
- Les hooks.
- Les contextes.
- Les services frontend.
- Les stores.
- Les API Express.
- Les middlewares.
- Les contrôleurs.
- Les services backend.
- Les modèles de données.
- Les migrations Supabase.
- Les règles RLS.
- Les fonctions SQL.
- Les tests.
- Les variables d'environnement.
- Les configurations de build et de déploiement.

Repère notamment :

- Les fonctionnalités déjà opérationnelles.
- Les fonctionnalités partiellement implémentées.
- Les composants incomplets.
- Les boutons sans action.
- Les pages utilisant des données fictives.
- Les appels API manquants.
- Les incohérences entre frontend et backend.
- Les problèmes de persistance.
- Les problèmes de sécurité.
- Les problèmes de concurrence.
- Les erreurs TypeScript.
- Les erreurs de validation.
- Les éventuelles régressions.

Points techniques à examiner avec une attention particulière :

1. La persistance des données dans `server/store.ts`.
2. La synchronisation avec Supabase.
3. Le système d'authentification client dans `server/lib/customerAuth.ts`.
4. La gestion des sessions.
5. L'idempotence des commandes.
6. La gestion des paiements.
7. Les autorisations et les politiques RLS.
8. La gestion des stocks.
9. La séparation commandes et sous-commandes.

Ne supprime jamais une fonctionnalité existante sans avoir compris son utilité.

Ne recommence pas l'application de zéro si son architecture actuelle peut être améliorée.

Établis une cartographie technique et un plan d'exécution, puis passe immédiatement à l'implémentation.

---

# 4. ARCHITECTURE TECHNIQUE CIBLE

Conserve prioritairement les technologies déjà utilisées dans le projet.

## Frontend

- React 19.
- TypeScript strict.
- Vite.
- Tailwind CSS.
- Motion pour les animations.
- Lucide React pour les icônes.
- Recharts pour les graphiques.
- React Router pour la navigation si nécessaire.
- TanStack Query pour les données serveur.
- Zustand pour les états globaux côté client si pertinent.
- React Hook Form pour les formulaires si pertinent.
- Zod pour les validations partagées.

## Backend

- Node.js.
- Express.
- TypeScript.
- Architecture modulaire.
- API REST versionnée.
- Services métier séparés des contrôleurs.
- Middlewares d'authentification et d'autorisation.
- Validation Zod.
- Gestion centralisée des erreurs.
- Journalisation structurée.

## Base de données

Utiliser Supabase avec PostgreSQL comme source de vérité.

Exploiter :

- Supabase Auth.
- PostgreSQL.
- Row Level Security.
- Supabase Storage.
- SQL migrations.
- Database functions.
- Transactions SQL via fonctions RPC lorsque nécessaire.
- Index et contraintes.
- Triggers lorsque justifiés.

Ne pas utiliser un fichier JSON local comme source de vérité en production.

Éviter les systèmes de synchronisation globale de toutes les tables après chaque modification.

Les opérations critiques doivent être atomiques.

## Architecture générale

Adopter une architecture par domaines métiers :

- Authentication
- Users
- Customers
- Suppliers
- Products
- Categories
- Catalog
- Inventory
- Pricing
- Cart
- Checkout
- Orders
- Payments
- Logistics
- Deliveries
- Returns
- Refunds
- Finance
- Commissions
- Notifications
- Analytics
- Administration
- AuditLogs
- Settings

Respecter la séparation entre :

- UI.
- État frontend.
- Services API.
- Contrôleurs.
- Services métier.
- Couche de données.
- Base de données.

Ne pas mélanger toute la logique métier dans les composants React ou dans des routes Express géantes.

---

# 5. DESIGN SYSTEM ET IDENTITÉ VISUELLE

Créer une expérience visuelle haut de gamme inspirée des meilleures marketplaces et applications SaaS modernes.

L'interface doit être élégante, intuitive, rapide et professionnelle.

## Identité visuelle

Nom : ivMarket.

Positionnement : marketplace ivoirienne moderne et intelligente.

Style :

- Premium.
- Minimaliste.
- Moderne.
- Professionnel.
- Aéré.
- Accessible.
- Mobile-first.

Créer une palette cohérente avec :

- Une couleur principale distinctive.
- Une couleur secondaire.
- Des couleurs de succès, avertissement et erreur.
- Des surfaces neutres.
- Des contrastes accessibles.

Centraliser les couleurs et variables dans un design system.

Ne pas disperser les couleurs hexadécimales dans tous les composants.

## Composants globaux

Créer et standardiser :

- Button.
- IconButton.
- Input.
- SearchInput.
- Select.
- Combobox.
- Checkbox.
- RadioGroup.
- Switch.
- Textarea.
- DatePicker.
- Modal.
- Drawer.
- Popover.
- Tooltip.
- Dropdown.
- Tabs.
- Badge.
- Avatar.
- Breadcrumb.
- Pagination.
- DataTable.
- Skeleton.
- Toast.
- Alert.
- EmptyState.
- ErrorState.
- LoadingState.
- ConfirmationDialog.
- FileUploader.
- ImageUploader.
- StatusTimeline.
- StatisticCard.
- ChartCard.
- FilterBar.

Tous les composants doivent être réutilisables et typés.

## Responsive design

Optimiser toutes les interfaces pour :

- Smartphone.
- Tablette.
- Ordinateur portable.
- Écran desktop.
- Grand écran.

Ne pas simplement réduire les dimensions du desktop.

Prévoir des comportements spécifiques pour mobile :

- Navigation adaptée.
- Menus accessibles.
- Tables transformées en cartes lorsque nécessaire.
- Boutons faciles à utiliser.
- Formulaires adaptés au tactile.
- Filtres dans des panneaux mobiles.
- Panier utilisable sur smartphone.

## Animations

Utiliser Motion avec modération :

- Transitions de pages.
- Ouverture des modales.
- Notifications.
- Menus.
- Cartes interactives.
- Chargement.
- Micro-interactions.

Prendre en compte `prefers-reduced-motion`.

---

# 6. LES ESPACES DE L'APPLICATION

Créer une navigation cohérente et indépendante selon les profils.

## A. BOUTIQUE PUBLIQUE — CLIENT

Routes principales :

- `/`
- `/catalogue`
- `/categorie/:slug`
- `/produit/:slug`
- `/recherche`
- `/panier`
- `/checkout`
- `/commande/:id`
- `/suivi/:id`
- `/connexion`
- `/inscription`
- `/mot-de-passe-oublie`
- `/mon-compte`
- `/mes-commandes`
- `/mes-favoris`
- `/mes-adresses`
- `/mes-retours`

### Page d'accueil

Créer une véritable page d'accueil commerciale comprenant :

- Header professionnel.
- Logo.
- Barre de recherche intelligente.
- Navigation catégories.
- Compte utilisateur.
- Favoris.
- Panier.
- Bannière principale.
- Catégories populaires.
- Produits vedettes.
- Nouveautés.
- Promotions.
- Meilleures ventes.
- Produits recommandés.
- Produits par fournisseurs.
- Arguments de confiance.
- Modes de paiement.
- Informations de livraison.
- Footer complet.

Les données doivent provenir de l'API.

Ne pas afficher des produits fictifs en production.

### Catalogue

Fonctionnalités :

- Affichage en grille.
- Affichage en liste.
- Recherche.
- Autocomplétion.
- Catégories.
- Sous-catégories.
- Filtres par prix.
- Filtres par fournisseur si pertinents.
- Filtres par disponibilité.
- Filtres par promotion.
- Tri par popularité.
- Tri par prix.
- Tri par nouveauté.
- Pagination.
- État vide.
- Chargement progressif.
- Conservation des filtres dans l'URL.

### Fiche produit

Afficher :

- Galerie de photos.
- Nom du produit.
- Référence.
- Description.
- Caractéristiques.
- Prix de vente.
- Prix promotionnel.
- Disponibilité.
- Quantité disponible selon les règles d'exposition définies.
- Variantes.
- Options.
- Quantité sélectionnable.
- Informations de livraison.
- Produits similaires.
- Produits associés.
- Fournisseur ou marque lorsque pertinent.
- Avis clients.
- Notes.
- Bouton ajouter au panier.
- Bouton acheter maintenant.
- Bouton favoris.

Tous les boutons doivent être fonctionnels.

### Panier

Fonctionnalités :

- Ajouter un produit.
- Supprimer un produit.
- Modifier une quantité.
- Vérifier les disponibilités.
- Actualiser les prix.
- Détecter les ruptures.
- Afficher les promotions.
- Afficher les frais applicables.
- Calculer le total.
- Regrouper visuellement les articles par fournisseur.
- Conserver le panier pour l'utilisateur connecté.
- Gérer le panier invité.
- Fusionner les paniers après connexion.

Les prix doivent toujours être recalculés et validés côté serveur.

### Checkout

Créer un parcours d'achat moderne et sécurisé.

Étapes :

1. Identification du client.
2. Sélection ou création d'adresse.
3. Vérification de la zone de livraison.
4. Choix du mode de livraison.
5. Vérification du panier.
6. Application d'un coupon.
7. Récapitulatif des montants.
8. Sélection du moyen de paiement.
9. Validation.
10. Création de la commande.
11. Confirmation.

Prévoir une page récapitulative avant validation définitive.

Ne jamais faire confiance aux totaux fournis par le navigateur.

### Espace client

Créer un tableau de bord personnel comprenant :

- Informations personnelles.
- Historique des commandes.
- Détails des commandes.
- Suivi des livraisons.
- Favoris.
- Adresses.
- Retours.
- Réclamations.
- Notifications.
- Sécurité.
- Déconnexion.

Permettre au client de modifier ses informations et de changer son mot de passe via un mécanisme sécurisé.

---

# 7. PORTAIL FOURNISSEUR

Route principale : `/fournisseur`

Créer un véritable portail professionnel pour les fournisseurs.

## Dashboard fournisseur

Afficher :

- Nombre de produits.
- Offres actives.
- Stock disponible.
- Commandes reçues.
- Commandes à confirmer.
- Commandes en préparation.
- Chiffre d'affaires.
- Montants en attente.
- Montants réglés.
- Produits les plus vendus.
- Évolution des ventes.
- Alertes de stock.
- Notifications.

Chaque indicateur doit être calculé à partir des données réelles autorisées au fournisseur.

## Gestion du catalogue fournisseur

Fonctionnalités :

- Créer une offre.
- Modifier une offre.
- Archiver une offre.
- Activer ou désactiver une offre.
- Définir un prix d'achat.
- Définir un prix proposé.
- Définir un stock.
- Définir une quantité minimale.
- Définir un délai de préparation.
- Définir les variantes.
- Ajouter des images.
- Mettre à jour les stocks.
- Importer un catalogue CSV/XLSX.
- Exporter ses offres.

Le fournisseur ne doit jamais accéder aux offres ou prix confidentiels des autres fournisseurs.

## Gestion des commandes

Créer une interface de traitement des commandes avec :

- Liste des commandes.
- Filtres.
- Recherche.
- Détail d'une commande.
- Confirmation.
- Refus avec motif.
- Quantités confirmées.
- Quantités indisponibles.
- Préparation.
- Prêt à expédier.
- Transmission au service logistique.
- Historique des changements.

Chaque modification doit être contrôlée par le backend.

## Gestion financière fournisseur

Afficher :

- Chiffre d'affaires.
- Commissions.
- Retenues.
- Montants dus.
- Montants réglés.
- Historique des paiements.
- Références de transaction.
- Extraits financiers.
- Exports.

Permettre au fournisseur de consulter uniquement ses propres données.

---

# 8. PORTAIL LIVREUR

Route : `/livreur`

Créer une interface optimisée pour une utilisation mobile.

## Dashboard

- Livraisons du jour.
- Livraisons en attente.
- Livraisons en cours.
- Livraisons terminées.
- Livraisons échouées.
- Revenus éventuels.
- Notifications.

## Gestion des missions

Le livreur doit pouvoir :

- Voir les missions qui lui sont attribuées.
- Consulter les détails d'une mission.
- Consulter l'adresse.
- Consulter le contact du destinataire selon les permissions.
- Accepter une mission.
- Refuser une mission avec motif.
- Démarrer une livraison.
- Confirmer la collecte.
- Confirmer l'arrivée.
- Confirmer la livraison.
- Déclarer un échec.
- Joindre une preuve.
- Ajouter un commentaire.
- Consulter son historique.

## Statuts

Prévoir une machine à états contrôlée :

- ASSIGNED
- ACCEPTED
- PICKED_UP
- IN_TRANSIT
- DELIVERED
- FAILED
- RETURNED
- CANCELLED

Les transitions interdites doivent être refusées par le backend.

La confirmation de livraison doit pouvoir inclure un code OTP ou une preuve selon la configuration.

Ne jamais permettre à un livreur de modifier directement le statut financier d'une commande.

---

# 9. BACK-OFFICE ADMINISTRATEUR

Route principale : `/webmaster`

C'est le centre de contrôle de la plateforme.

Créer un dashboard administratif professionnel avec navigation latérale, header, profil, notifications et gestion des permissions.

## Dashboard général

Afficher des statistiques réelles :

- Chiffre d'affaires.
- Nombre de commandes.
- Nombre de clients.
- Nombre de fournisseurs.
- Nombre de produits.
- Commandes en attente.
- Livraisons en cours.
- Paiements en attente.
- Remboursements.
- Revenus nets.
- Commissions.
- Évolution quotidienne.
- Répartition par catégorie.
- Performance fournisseurs.
- Performance logistique.

Ajouter :

- Filtres de dates.
- Comparaison de périodes.
- Graphiques.
- Tableaux.
- Alertes.
- Activité récente.

Les indicateurs doivent avoir des définitions comptables claires et ne pas additionner plusieurs fois les sous-commandes.

## Gestion utilisateurs

CRUD complet :

- Création.
- Consultation.
- Modification.
- Activation.
- Désactivation.
- Blocage.
- Réinitialisation sécurisée.
- Attribution de rôles.
- Historique.
- Recherche.
- Pagination.
- Filtres.
- Export.

## Gestion fournisseurs

- Création.
- Validation des demandes.
- Documents.
- Informations légales.
- Contacts.
- Catégories autorisées.
- Zones couvertes.
- Statut.
- Évaluation.
- Performance.
- Historique.
- Contrats.
- Suspendre un fournisseur.
- Réactiver un fournisseur.

## Gestion produits

- Catalogue général.
- Catégories.
- Sous-catégories.
- Marques.
- Attributs.
- Variantes.
- Images.
- Offres fournisseurs.
- Prix de vente.
- Prix d'achat.
- Marges.
- Statuts de publication.
- Promotions.
- Import.
- Export.
- Modération.

Ne jamais exposer les prix d'achat ou marges internes à un utilisateur non autorisé.

## Gestion commandes

- Commandes principales.
- Sous-commandes.
- Détails.
- Fournisseurs concernés.
- Articles.
- Paiements.
- Historique.
- Livraison.
- Annulation.
- Litiges.
- Retours.
- Remboursements.
- Notes internes.

Créer des filtres par statut, date, fournisseur, client et moyen de paiement.

## Gestion des stocks

- Stocks par fournisseur.
- Stocks réservés.
- Stocks disponibles.
- Stocks vendus.
- Seuils d'alerte.
- Ruptures.
- Inventaires.
- Ajustements.
- Mouvements.
- Historique.
- Export.

Toute modification de stock doit enregistrer l'utilisateur responsable, la date, le motif et les quantités avant/après.

## Gestion des promotions

- Coupons.
- Codes promotionnels.
- Remises fixes.
- Remises en pourcentage.
- Conditions minimales.
- Dates de validité.
- Limites d'utilisation.
- Utilisation par client.
- Produits concernés.
- Catégories concernées.
- Promotions globales.

## Gestion logistique

- Zones de livraison.
- Communes.
- Quartiers.
- Tarification.
- Délais estimés.
- Livreurs.
- Affectations.
- Expéditions.
- Incidents.
- Retours.
- Statistiques.

Permettre à l'administration de configurer les tarifs et zones sans modifier le code.

## Gestion financière

Créer un vrai module de finance :

- Encaissements.
- Paiements.
- Transactions.
- Commissions.
- Créances.
- Dettes fournisseurs.
- Règlements.
- Remboursements.
- Annulations.
- Litiges financiers.
- Rapports.
- Exports.
- Journal financier.

Chaque transaction doit posséder une référence unique et être traçable.

Prévoir une séparation claire entre :

- Montant payé par le client.
- Frais de livraison.
- Commission de la plateforme.
- Montant dû au fournisseur.
- Montant réglé.
- Montant remboursé.

Ne jamais calculer les états financiers à partir de simples valeurs affichées dans le frontend.

## Paramétrage plateforme

Créer une interface permettant de gérer :

- Informations de la plateforme.
- Identité visuelle.
- Devise.
- Fuseau horaire.
- Moyens de paiement.
- Zones de livraison.
- Frais.
- Commissions.
- Règles de stock.
- Notifications.
- Règles de retour.
- Paramètres de sécurité.
- Gestion des rôles.
- Configuration opérationnelle.

---

# 10. GESTION DES RÔLES ET PERMISSIONS

Mettre en place un système RBAC robuste.

Rôles à prendre en charge :

- SUPER_ADMIN
- ADMIN
- CATALOG_MANAGER
- ORDER_MANAGER
- FINANCE_MANAGER
- LOGISTICS_MANAGER
- SUPPORT_AGENT
- SUPPLIER
- DELIVERY_AGENT
- CUSTOMER

Chaque rôle possède des permissions précises.

Ne pas se contenter de masquer les boutons dans le frontend.

Chaque endpoint doit vérifier les permissions côté serveur.

Créer une matrice des autorisations.

Exemples :

- Un fournisseur consulte uniquement ses offres et sous-commandes.
- Un livreur consulte uniquement ses missions.
- Un client consulte uniquement ses commandes.
- Le responsable financier consulte les données financières autorisées.
- Le gestionnaire catalogue ne peut pas modifier les paramètres financiers.
- Le super administrateur possède les droits de gestion globale.

Prévoir un contrôle supplémentaire de propriété des ressources.

---

# 11. MODÉLISATION DE LA BASE DE DONNÉES

Auditer les tables existantes et harmoniser le modèle sans perdre les données.

Prévoir au minimum les entités suivantes :

### Identité et utilisateurs

- profiles
- user_roles
- role_permissions
- user_addresses
- user_sessions

### Fournisseurs

- suppliers
- supplier_documents
- supplier_categories
- supplier_service_zones
- supplier_settings

### Catalogue

- categories
- brands
- products
- product_variants
- product_images
- product_attributes
- supplier_offers

### Stock

- inventories
- inventory_reservations
- inventory_movements
- stock_alerts

### Commandes

- carts
- cart_items
- orders
- order_items
- supplier_orders
- supplier_order_items
- order_status_history
- order_notes

### Paiements

- payment_methods
- payment_transactions
- payment_webhooks
- refunds
- refund_items
- payment_reconciliations

### Finances

- commissions
- supplier_balances
- supplier_payouts
- financial_transactions
- financial_ledger_entries

### Logistique

- delivery_zones
- delivery_pricing
- delivery_agents
- deliveries
- delivery_assignments
- delivery_status_history
- delivery_proofs

### Marketing

- coupons
- promotions
- coupon_usages
- favorites
- product_reviews

### Communication

- notifications
- notification_preferences
- notification_templates
- support_tickets
- support_messages

### Administration

- audit_logs
- platform_settings
- activity_logs

Cette liste est une cible fonctionnelle, pas une obligation de créer des doublons. Réutilise et adapte les tables déjà existantes.

## Règles de conception

- UUID comme identifiants lorsque pertinent.
- Clés étrangères.
- Contraintes CHECK.
- Index sur les champs fréquemment interrogés.
- Unicité des références.
- Timestamps.
- Suppression logique pour les données métier sensibles lorsque nécessaire.
- Historique des changements.
- Contraintes de cohérence financière.
- Policies RLS.
- Transactions pour les opérations critiques.

Créer les migrations SQL versionnées.

Ne jamais désactiver RLS pour simplifier le développement.

---

# 12. WORKFLOW MÉTIER DES COMMANDES

Implémenter une véritable machine à états.

Commande principale :

- DRAFT
- PENDING_PAYMENT
- PAID
- PROCESSING
- PARTIALLY_SHIPPED
- SHIPPED
- PARTIALLY_DELIVERED
- DELIVERED
- CANCELLED
- PARTIALLY_REFUNDED
- REFUNDED
- DISPUTED

Sous-commande :

- PENDING_SUPPLIER_CONFIRMATION
- CONFIRMED
- PARTIALLY_CONFIRMED
- REJECTED
- PREPARING
- READY_FOR_PICKUP
- PICKED_UP
- IN_TRANSIT
- DELIVERED
- CANCELLED
- RETURN_REQUESTED
- RETURNED
- REFUNDED

Ces statuts doivent être adaptés au modèle métier existant.

Mettre en place :

- Transitions autorisées.
- Contrôle des rôles.
- Contrôle des conditions.
- Historique automatique.
- Notifications.
- Événements métier.
- Protection contre les modifications concurrentes.

Exemple de flux :

Client → Checkout → Paiement → Commande principale → Attribution des fournisseurs → Confirmation → Préparation → Collecte → Livraison → Clôture financière.

Un fournisseur qui refuse un article ne doit pas faire échouer silencieusement toute la commande.

Prévoir des politiques de remplacement, réallocation ou remboursement configurables.

---

# 13. MOTEUR INTELLIGENT D'ATTRIBUTION DES FOURNISSEURS

Conserver et améliorer l'algorithme de sélection existant.

Critères à prendre en compte :

- Stock vérifié.
- Fraîcheur des stocks.
- Fiabilité du fournisseur.
- Historique des commandes.
- Taux de confirmation.
- Taux d'annulation.
- Temps de préparation.
- Couverture géographique.
- Marge.
- Priorité commerciale.

Les coefficients doivent être configurables par l'administration.

Ne pas inventer des performances fournisseurs.

Le moteur doit :

- Filtrer les fournisseurs éligibles.
- Exclure les offres suspendues.
- Vérifier la disponibilité.
- Calculer un score.
- Classer les fournisseurs.
- Enregistrer la décision.
- Proposer une solution alternative en cas de refus.
- Protéger les réservations de stock contre les concurrences.

Prévoir un mode d'explication du résultat pour l'administrateur.

---

# 14. SYSTÈME DE PAIEMENT

Préparer une architecture de paiements modulaire.

Moyens de paiement à intégrer selon les contrats et identifiants réellement disponibles :

- Wave.
- Orange Money.
- MTN Mobile Money.
- Moov Money.
- Carte bancaire si une passerelle compatible est configurée.
- Paiement à la livraison si autorisé par l'administration.

Créer une abstraction commune :

PaymentProvider

Fonctions attendues :

- initializePayment()
- verifyPayment()
- processWebhook()
- getPaymentStatus()
- requestRefund()
- verifyWebhookSignature()
- reconcileTransaction()

Chaque fournisseur de paiement doit avoir son propre adaptateur.

## Sécurité des paiements

- Ne jamais faire confiance à la redirection navigateur pour confirmer un paiement.
- Vérifier les signatures des webhooks.
- Vérifier les montants.
- Vérifier les références.
- Garantir l'idempotence.
- Journaliser les événements.
- Éviter les paiements dupliqués.
- Ne jamais stocker de données sensibles de carte bancaire.
- Distinguer un paiement initié d'un paiement confirmé.
- Prévoir les paiements échoués, expirés, annulés et remboursés.

En l'absence de clés API réelles, créer un adaptateur Sandbox clairement identifié.

Ne jamais afficher un faux succès de paiement.

Ne jamais simuler une intégration opérateur en production.

---

# 15. GESTION DE L'ÉTAT FRONTEND

Mettre en place une architecture cohérente de gestion des états.

Distinguer trois catégories :

## A. État serveur

Utiliser TanStack Query ou une solution équivalente pour :

- Produits.
- Catégories.
- Fournisseurs.
- Stocks.
- Commandes.
- Paiements.
- Livraisons.
- Utilisateurs.
- Dashboards.
- Notifications.
- Paramètres.

Prévoir :

- Cache.
- Invalidations.
- Refetch.
- Pagination.
- Retry contrôlé.
- Synchronisation.
- Optimistic updates uniquement lorsque sûrs.
- Gestion des erreurs.
- Annulation des requêtes.
- Gestion des données périmées.

## B. État global client

Utiliser Zustand ou une solution adaptée pour :

- Panier temporaire.
- Menu mobile.
- Préférences d'interface.
- Filtres persistants si pertinent.
- État de session non sensible.
- Préférences d'affichage.

Ne jamais considérer un état frontend comme source de vérité pour les prix, rôles, permissions ou stocks.

## C. État local des composants

Utiliser useState et useReducer pour :

- Modales.
- Menus.
- Formulaires temporaires.
- Onglets.
- Accordéons.
- Dialogues.
- Sélections locales.
- États d'interface.

## D. États obligatoires de chaque écran

Chaque page et fonctionnalité doit gérer :

1. IDLE.
2. LOADING.
3. SUCCESS.
4. EMPTY.
5. ERROR.
6. VALIDATION_ERROR.
7. SUBMITTING.
8. DISABLED.
9. UNAUTHORIZED.
10. NOT_FOUND.

Les opérations sensibles doivent également prévoir :

- Confirmation.
- Échec.
- Nouvelle tentative.
- Annulation.
- Conflit.
- Expiration.

## E. Synchronisation

Lorsqu'une commande est confirmée :

- Actualiser les données pertinentes.
- Mettre à jour le tableau de bord.
- Actualiser le suivi.
- Mettre à jour les notifications.
- Ne pas afficher de données incohérentes.

Mettre en place une stratégie de synchronisation par événements ou invalidation de cache.

Utiliser Supabase Realtime uniquement pour les cas où le temps réel apporte un réel avantage.

---

# 16. API BACKEND

Créer des API REST documentées et versionnées.

Préfixe proposé :

`/api/v1`

Exemples :

### Authentification

- POST /auth/register
- POST /auth/login
- POST /auth/logout
- POST /auth/refresh
- POST /auth/forgot-password
- POST /auth/reset-password
- GET /auth/me

### Produits

- GET /products
- GET /products/:id
- POST /products
- PATCH /products/:id
- DELETE /products/:id

### Catalogue

- GET /categories
- GET /brands
- GET /catalog/search

### Fournisseurs

- GET /suppliers
- GET /suppliers/:id
- POST /suppliers
- PATCH /suppliers/:id

### Offres

- GET /supplier-offers
- POST /supplier-offers
- PATCH /supplier-offers/:id
- DELETE /supplier-offers/:id

### Stocks

- GET /inventory
- POST /inventory/adjustments
- GET /inventory/movements

### Panier

- GET /cart
- POST /cart/items
- PATCH /cart/items/:id
- DELETE /cart/items/:id

### Commandes

- POST /checkout
- POST /orders
- GET /orders
- GET /orders/:id
- POST /orders/:id/cancel
- GET /supplier-orders
- PATCH /supplier-orders/:id/status

### Paiements

- POST /payments/initialize
- GET /payments/:id
- POST /payments/:id/verify
- POST /payments/webhooks/:provider
- POST /payments/:id/refund

### Livraisons

- GET /deliveries
- POST /deliveries/assign
- PATCH /deliveries/:id/status
- POST /deliveries/:id/proof

### Clients

- GET /customers/me
- PATCH /customers/me
- GET /customers/me/orders
- GET /customers/me/addresses

### Notifications

- GET /notifications
- PATCH /notifications/:id/read
- PATCH /notifications/read-all

### Administration

- GET /admin/dashboard
- GET /admin/users
- GET /admin/analytics
- GET /admin/finance
- GET /admin/settings

Adapte les routes à l'existant et ne duplique pas les endpoints.

Pour chaque endpoint :

- Validation.
- Authentification.
- Autorisation.
- Vérification de propriété.
- Gestion des erreurs.
- Typage.
- Documentation.
- Tests.

Définir un format de réponse uniforme.

Exemple :

{
"success": true,
"data": {},
"message": "Opération réussie"
}

En cas d'erreur :

{
"success": false,
"error": {
"code": "VALIDATION_ERROR",
"message": "Les données fournies sont invalides",
"details": []
}
}

Ne jamais exposer de stack trace ou de secret en production.

---

# 17. SÉCURITÉ ET FIABILITÉ

Mettre en place une sécurité adaptée à une application commerciale manipulant des données personnelles et financières.

Exigences :

- Authentification sécurisée.
- Gestion correcte des sessions.
- Secrets persistants obligatoires en production.
- Rate limiting distribué si plusieurs instances.
- Protection brute-force.
- Validation serveur.
- Protection contre les injections.
- Contrôle d'accès.
- Vérification de propriété des ressources.
- CORS strict.
- Helmet.
- Gestion des cookies sécurisés lorsque nécessaire.
- Protection CSRF selon le mode d'authentification.
- Protection contre les uploads malveillants.
- Restrictions de types et de tailles des fichiers.
- Contrôle des extensions et du contenu.
- Signed URLs pour les fichiers privés.
- Journal d'audit.
- Journalisation sans informations sensibles.
- Vérification des dépendances.

Utiliser Supabase Auth plutôt que maintenir plusieurs systèmes d'identité indépendants, après migration contrôlée des utilisateurs existants.

Les secrets Supabase Service Role et clés privées ne doivent jamais être exposés dans le bundle frontend.

## Concurrence et transactions

Les opérations suivantes doivent être atomiques :

- Validation d'une commande.
- Réservation du stock.
- Déduction du stock.
- Application d'un coupon limité.
- Création des sous-commandes.
- Enregistrement d'un paiement.
- Confirmation d'un webhook.
- Remboursement.
- Règlement fournisseur.

Mettre en place une véritable idempotence persistée en base avec des contraintes uniques.

Prévoir les conflits et les tentatives concurrentes.

Ne jamais traiter une mise à jour critique uniquement avec une Map JavaScript en mémoire.

---

# 18. LOGISTIQUE ET SPÉCIFICITÉS IVOIRIENNES

Adapter l'application à la Côte d'Ivoire.

Paramètres par défaut :

- Devise : XOF.
- Fuseau horaire : Africa/Abidjan.
- Langue principale : français.
- Pays principal : Côte d'Ivoire.
- Format téléphonique : indicatif +225.
- Dates localisées en français.

Prévoir la gestion de :

- Abidjan.
- Cocody.
- Yopougon.
- Marcory.
- Treichville.
- Plateau.
- Koumassi.
- Port-Bouët.
- Bingerville.
- Anyama.
- Abobo.
- Adjamé.
- Autres communes configurables.
- Autres villes du pays.

Les zones doivent être configurables depuis le back-office.

Ne pas figer les tarifs de livraison dans le frontend.

Créer un moteur de calcul des frais reposant sur :

- Zone.
- Distance si disponible.
- Type de livraison.
- Poids ou volume si applicable.
- Conditions commerciales.
- Paramètres administratifs.

Prévoir des adresses avec des indications complémentaires, car toutes les adresses locales ne disposent pas nécessairement d'une numérotation formelle.

---

# 19. NOTIFICATIONS ET COMMUNICATION

Créer un système central de notifications.

Événements :

- Inscription.
- Confirmation de compte.
- Mot de passe modifié.
- Commande créée.
- Paiement confirmé.
- Paiement échoué.
- Commande acceptée.
- Commande refusée.
- Stock insuffisant.
- Préparation terminée.
- Livraison affectée.
- Livraison démarrée.
- Livraison effectuée.
- Remboursement.
- Litige.
- Nouveau message.

Canaux possibles :

- Notifications internes.
- Email.
- SMS.
- WhatsApp via fournisseur officiel si configuré.

Créer des adaptateurs pour les fournisseurs externes.

Les notifications doivent être :

- Stockées.
- Consultables.
- Marquées comme lues.
- Filtrables.
- Historisées.

Ne pas déclarer envoyé un message qui n'a pas réellement été transmis.

Prévoir les tentatives et les échecs d'envoi.

---

# 20. ANALYTICS ET REPORTING

Créer un système d'analyse basé sur les données réelles.

Indicateurs :

- GMV.
- Chiffre d'affaires encaissé.
- Revenu net de la plateforme.
- Commissions.
- Commandes.
- Panier moyen.
- Clients actifs.
- Taux de conversion lorsque mesurable.
- Taux d'annulation.
- Taux de livraison.
- Retours.
- Remboursements.
- Performance fournisseurs.
- Produits populaires.
- Performance par catégorie.

Prévoir :

- Filtres par dates.
- Comparaison des périodes.
- Graphiques.
- Tableaux.
- Exports CSV et XLSX.
- Rapports financiers.
- Rapports opérationnels.

Documenter la formule utilisée pour chaque indicateur.

Ne pas inventer des métriques ou afficher des chiffres fictifs lorsque les données sont absentes.

---

# 21. GESTION DES ERREURS ET EXPÉRIENCE UTILISATEUR

Aucune page ne doit produire une interface cassée lorsqu'une API échoue.

Prévoir :

- Error boundaries React.
- Pages 404.
- Pages 403.
- Pages 500.
- États de chargement.
- Skeletons.
- Messages d'erreur explicites.
- Notifications Toast.
- Dialogues de confirmation.
- Retry lorsque approprié.
- Journalisation des erreurs backend.

Les formulaires doivent fournir :

- Validation immédiate.
- Validation côté serveur.
- Messages compréhensibles.
- Indications des champs obligatoires.
- Désactivation pendant la soumission.
- Protection contre les doubles soumissions.

Ne jamais utiliser `alert()` comme système principal de notification.

---

# 22. ACCESSIBILITÉ ET QUALITÉ DU FRONTEND

Respecter les bonnes pratiques WCAG 2.2 AA lorsque possible.

Exigences :

- Contraste.
- Navigation clavier.
- Focus visible.
- Labels.
- Attributs ARIA nécessaires.
- Hiérarchie des titres.
- Textes alternatifs.
- Modales accessibles.
- Respect des préférences de mouvement.
- Messages d'erreur accessibles.

Optimiser :

- Taille des bundles.
- Chargement des images.
- Lazy loading.
- Code splitting.
- Requêtes réseau.
- Rendu des tableaux.
- Cache.
- Temps de chargement.

---

# 23. TESTS OBLIGATOIRES

Ne pas considérer le projet terminé sans tests exécutés.

## Tests unitaires

Tester :

- Calcul des prix.
- Remises.
- Coupons.
- Commissions.
- Attribution fournisseurs.
- Disponibilité.
- Réservation du stock.
- Transitions de statut.
- Idempotence.
- Frais de livraison.
- Calcul des soldes.
- Remboursements.

## Tests d'intégration

Tester :

- Authentification.
- Autorisations.
- API produits.
- API fournisseurs.
- API commandes.
- API paiements.
- API livraisons.
- Base de données.
- RLS.
- Transactions.

## Tests frontend

Tester :

- Formulaires.
- Navigation.
- Panier.
- Checkout.
- Filtres.
- Modales.
- Gestion des erreurs.
- Permissions d'interface.
- Responsive design.

## Tests end-to-end

Scénario complet à tester :

1. Inscription du client.
2. Connexion.
3. Consultation du catalogue.
4. Ajout de plusieurs produits au panier.
5. Sélection de produits provenant de plusieurs fournisseurs.
6. Validation du checkout.
7. Paiement Sandbox.
8. Création de la commande principale.
9. Création des sous-commandes.
10. Connexion fournisseur.
11. Confirmation fournisseur.
12. Préparation.
13. Connexion administrateur.
14. Affectation d'un livreur.
15. Livraison.
16. Confirmation de livraison.
17. Vérification de la transaction.
18. Vérification des soldes.
19. Vérification des historiques.

Tester aussi :

- Paiement échoué.
- Webhook reçu deux fois.
- Rupture de stock.
- Fournisseur refusant une commande.
- Client annulant une commande autorisée.
- Livraison échouée.
- Remboursement partiel.
- Utilisateur non autorisé tentant d'accéder aux ressources d'un autre.

---

# 24. DONNÉES DE DÉMONSTRATION

Créer si nécessaire un système de seed contrôlé uniquement pour le développement et les tests.

Prévoir :

- Un super administrateur.
- Plusieurs rôles gestionnaires.
- Plusieurs fournisseurs.
- Plusieurs livreurs.
- Plusieurs clients.
- Catégories.
- Produits.
- Offres fournisseurs.
- Stocks.
- Commandes.
- Transactions Sandbox.

Les données de démonstration doivent être clairement identifiées.

Ne jamais générer automatiquement de comptes de production avec mots de passe connus.

Ne jamais mélanger les données de test et les transactions réelles.

---

# 25. DOCUMENTATION ET DÉPLOIEMENT

Créer ou actualiser :

- README.md.
- ARCHITECTURE.md.
- DATABASE.md.
- API.md.
- SECURITY.md.
- DEPLOYMENT.md.
- TESTING.md.
- `.env.example`.

Documenter :

- Installation.
- Prérequis.
- Configuration locale.
- Variables d'environnement.
- Migrations.
- Seed.
- Lancement.
- Build.
- Tests.
- Déploiement.
- Sauvegardes.
- Restauration.
- Configuration des paiements.
- Configuration des fournisseurs externes.

Préparer les environnements :

- Development.
- Test.
- Staging.
- Production.

Configurer les scripts :

- dev.
- build.
- start.
- lint.
- typecheck.
- test.
- test:e2e.
- db:migrate.
- db:seed.

Mettre en place une CI permettant de vérifier :

- Installation.
- Lint.
- TypeScript.
- Tests.
- Build.

Ne jamais committer un fichier `.env` contenant des secrets.

---

# 26. MÉTHODOLOGIE D'EXÉCUTION OBLIGATOIRE

Tu dois avancer par étapes sans t'arrêter à la planification.

## PHASE 1 — Audit

- Examiner le dépôt.
- Cartographier les modules.
- Identifier les problèmes.
- Évaluer les fonctionnalités existantes.
- Déterminer les migrations nécessaires.

Livrable : rapport d'audit.

## PHASE 2 — Architecture

- Clarifier la structure.
- Normaliser les modules.
- Standardiser les contrats API.
- Définir les états frontend.
- Définir les permissions.
- Définir le modèle de données.

Livrable : architecture validée dans la documentation.

## PHASE 3 — Base de données et backend

- Corriger la persistance.
- Centraliser l'authentification.
- Sécuriser les sessions.
- Créer ou corriger les migrations.
- Implémenter les API.
- Implémenter les services métier.
- Implémenter les transactions.
- Implémenter les permissions.
- Implémenter les webhooks.
- Implémenter la gestion des erreurs.

Livrable : backend opérationnel.

## PHASE 4 — Design system et frontend

- Créer les composants communs.
- Harmoniser les layouts.
- Améliorer le design.
- Créer les dashboards.
- Créer les formulaires.
- Connecter les pages aux API.
- Implémenter les états.
- Créer les notifications.
- Corriger le responsive.

Livrable : frontend complet et connecté.

## PHASE 5 — Fonctionnalités métiers

Implémenter et connecter :

- Catalogue.
- Fournisseurs.
- Stock.
- Panier.
- Checkout.
- Commandes.
- Paiements.
- Livraisons.
- Retours.
- Finance.
- Notifications.
- Reporting.

Livrable : workflows réels opérationnels.

## PHASE 6 — Tests et corrections

- Tests unitaires.
- Tests API.
- Tests base de données.
- Tests permissions.
- Tests frontend.
- Tests E2E.
- Analyse des erreurs.
- Corrections.

Livrable : suite de tests exécutée et résultats documentés.

## PHASE 7 — Finalisation

- Documentation.
- Configuration production.
- Vérification des variables.
- Vérification des migrations.
- Vérification de la sécurité.
- Build final.
- Préparation au déploiement.

Livrable : version stable et documentée.

Ne t'arrête pas après avoir rendu le plan.

Après chaque phase, vérifie que les modifications compilent et que les tests pertinents passent avant de poursuivre.

Si une étape dépend de credentials externes absents, construis l'adaptateur, son interface, ses tests et sa configuration, puis documente précisément ce qui reste à activer.

---

# 27. RÈGLES STRICTES DE DÉVELOPPEMENT

1. Ne génère pas une application fictive.
2. Ne remplace pas la logique métier par des tableaux statiques.
3. Ne laisse pas de boutons sans comportement.
4. Ne laisse pas de routes sans page réelle.
5. Ne crée pas de formulaires qui ne sauvegardent rien.
6. Ne simule pas une transaction bancaire comme si elle était réelle.
7. Ne stocke pas les secrets dans le frontend.
8. Ne contourne pas les permissions.
9. Ne désactive pas RLS pour résoudre un problème.
10. Ne supprime pas de migrations existantes sans analyse.
11. Ne supprime pas les données utilisateur existantes.
12. Ne duplique pas des composants inutilement.
13. Ne crée pas de logique métier contradictoire.
14. Ne multiplie pas les bibliothèques sans justification.
15. Ne laisse pas de TODO critiques.
16. N'ignore pas les erreurs TypeScript.
17. Ne masque pas une erreur API en affichant un succès.
18. Ne considère pas un mock comme une intégration réelle.
19. Ne modifie pas les règles commerciales sans les documenter.
20. Ne déploie jamais une migration destructive sans stratégie de sauvegarde et de migration des données.

Utilise des noms explicites, du code typé, des fonctions courtes et des composants réutilisables.

Centralise les constantes métier.

Toutes les fonctions doivent être testables.

Ne sacrifie jamais la sécurité ou la cohérence financière pour gagner du temps.

---

# 28. CRITÈRES FINAUX DE VALIDATION

L'application ne sera considérée comme achevée que lorsque les critères suivants seront satisfaits :

### Interface

- [ ] Toutes les interfaces sont modernes et cohérentes.
- [ ] Toutes les routes principales fonctionnent.
- [ ] Les interfaces sont responsive.
- [ ] Les composants sont réutilisables.
- [ ] Les formulaires sont validés.
- [ ] Les états de chargement et d'erreur sont présents.
- [ ] Les boutons ont des actions réelles.

### Backend

- [ ] Les API sont fonctionnelles.
- [ ] Les erreurs sont normalisées.
- [ ] La validation est faite côté serveur.
- [ ] Les rôles sont vérifiés.
- [ ] La sécurité est renforcée.
- [ ] Les traitements concurrents sont protégés.
- [ ] Les transactions sont atomiques.

### Base de données

- [ ] Supabase est la source de vérité.
- [ ] Les migrations sont complètes.
- [ ] Les contraintes sont en place.
- [ ] Les politiques RLS sont vérifiées.
- [ ] Les relations sont cohérentes.
- [ ] Les données sensibles sont protégées.

### Métier

- [ ] Le catalogue fonctionne.
- [ ] Le panier fonctionne.
- [ ] Le checkout fonctionne.
- [ ] Le multi-fournisseur fonctionne.
- [ ] Les commandes fonctionnent.
- [ ] Les stocks fonctionnent.
- [ ] Les fournisseurs fonctionnent.
- [ ] Les livreurs fonctionnent.
- [ ] Les paiements Sandbox fonctionnent.
- [ ] Les remboursements sont traçables.
- [ ] Les modules financiers sont cohérents.
- [ ] Les notifications fonctionnent.

### Qualité

- [ ] TypeScript passe.
- [ ] Lint passe.
- [ ] Tests unitaires exécutés.
- [ ] Tests intégration exécutés.
- [ ] Tests E2E exécutés.
- [ ] Build production réussi.
- [ ] Documentation disponible.
- [ ] Variables d'environnement documentées.

Ne coche pas un critère simplement parce que tu as créé le fichier correspondant. Il faut démontrer son fonctionnement.

---

# 29. LIVRABLE FINAL ATTENDU

À la fin du travail, fournis un compte rendu précis contenant :

1. Résumé de l'application.
2. Architecture finale.
3. Fonctionnalités réellement implémentées.
4. Fonctionnalités corrigées.
5. Fonctionnalités nouvelles.
6. Tables de base de données.
7. API créées ou modifiées.
8. Rôles et permissions.
9. Gestion des états frontend.
10. Intégrations externes.
11. Tests exécutés.
12. Résultats du build.
13. Problèmes encore présents.
14. Variables d'environnement à renseigner.
15. Instructions de lancement.
16. Instructions de déploiement.
17. Fonctionnalités nécessitant des clés API ou validations externes.

Pour chaque fonctionnalité, précise si elle est :

- OPÉRATIONNELLE.
- PARTIELLEMENT OPÉRATIONNELLE.
- EN ATTENTE DE CONFIGURATION EXTERNE.
- NON IMPLÉMENTÉE.

Ne déclare jamais une fonctionnalité terminée si elle n'a pas été testée.

---

# 30. INSTRUCTION FINALE

Je ne veux pas simplement un beau frontend.

Je veux un véritable produit logiciel full-stack.

Je veux que chaque page corresponde à une vraie fonctionnalité métier, que chaque bouton déclenche une action réelle, que chaque formulaire communique avec le backend, que chaque donnée soit correctement enregistrée en base, que chaque utilisateur ait accès uniquement aux ressources autorisées et que tous les workflows soient cohérents.

Je veux une plateforme capable d'évoluer, d'accueillir plusieurs fournisseurs, de traiter des commandes multi-fournisseurs, d'assurer les paiements, de gérer les livraisons, de calculer les commissions et de fournir une vision financière fiable.

**Ta priorité absolue est de livrer un système réellement fonctionnel, pas simplement une interface impressionnante.**

Commence par auditer le code existant, puis implémente les améliorations directement dans le dépôt.

Ne t'arrête pas au rapport d'audit.

Ne me demande pas de confirmer chaque décision technique non bloquante. Fais des choix professionnels, documente-les et avance.

Si une information commerciale ou un accès externe manque, utilise une configuration explicite et une intégration Sandbox au lieu d'inventer des données ou de déclarer le travail terminé.

Travaille jusqu'à obtenir une version cohérente, testée, documentée, sécurisée et prête à être déployée.

**OBJECTIF FINAL : ivMarket doit devenir une marketplace ivoirienne multi-fournisseurs moderne, complète, évolutive, fiable et exploitable dans des conditions réelles de production.**
