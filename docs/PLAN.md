# Plan d’évolution — Yassine Travel

**But :** conserver le site public bilingue et son référencement, tout en ajoutant un centre de travail simple pour une petite équipe. Ce document décrit une cible et un ordre de réalisation; il ne signifie pas que les fonctions non présentes existent déjà.

## Ce que le dépôt montre (et ce qu’il ne prouve pas)

- Le site public est React/Vite avec rendu serveur Express et routes anglaises/françaises. Il y a déjà des pages de tours, transferts, destinations, blog, contenus éditoriaux, métadonnées SEO et données structurées.
- Le serveur expose les formulaires publics; demandes de devis et transferts sont validés et enregistrés en base, et le bulletin d’information est stocké. Un message de succès est envoyé après persistance. Ce n’est pas la même chose qu’une confirmation par courriel : l’outbox existe, mais il faut vérifier les réglages et l’envoi réellement utilisé en production.
- L’admin a une connexion, rôles/permis, gestion de contenu, leads, fiches clients, catalogue de base, réservations, calendrier, ressources affectées, notifications et journal d’audit. Le calendrier et les réservations sont regroupés dans un écran Opérations; ce n’est pas encore un centre complet.
- Les modifications du contenu public passent par des fichiers JSON d’override et des médias; elles ne signifient pas que tout le catalogue opérationnel est éditable en base.
- Les migrations livrées créent une base **MySQL**. Le dépôt ne confirme ni PostgreSQL installé ni que cette branche est déployée sur le site en production.

### Vérification du document source

Le document indiqué par `PROJECT_STATUS.md` est `brain/tour-operator-platform-roadmap.md`, non `docs/roadmap.md`. Je l’ai lu et comparé au code. L’affirmation selon laquelle les demandes de devis, transferts et newsletter affichent simplement un succès sans API ni persistance est **dépassée/incorrecte pour cette branche** : des endpoints existent et persistent les données. En revanche, ni le dépôt ni une visite du site public ne prouvent qu’il s’agit du code actuellement en production. Les recommandations sur prix avancés, politiques de réservation, flux finance, flotte, import contrôlé, restore et amélioration mobile restent pertinentes car ces fonctions sont absentes ou incomplètes dans le code examiné.

## Architecture cible

### Choix de départ

Conserver un **monolithe modulaire** : un processus Node/Express, l’interface publique et l’admin séparée, un seul API serveur. Garder SSR/prérendu/cache pour les pages publiques et isoler les API de l’admin. Cela est moins coûteux et plus simple à exploiter qu’une architecture en microservices pour une très petite équipe.

**Base de données :** PostgreSQL est la cible proposée par l’ancien document, mais le système actuel fonctionne avec MySQL et ses migrations. Ne pas changer de moteur maintenant. D’abord confirmer les capacités de l’hébergement et la sauvegarde/restauration; décider ensuite si PostgreSQL apporte une valeur suffisante. Toute migration de moteur est un projet distinct avec sauvegarde, conversion testée, comparaison des données et plan de retour arrière.

### Modules et données

- **Accès et traçabilité :** `staff_users`, rôles/permis, sessions, `audit_events`, limites de connexion partagées.
- **CRM :** `customers`, `leads`, `lead_events`, préférences/consentements limités au nécessaire, liens et historique.
- **Offre :** conserver le contenu SEO EN/FR et les identifiants de tours; compléter `tour_products` par variantes, itinéraires/jours/nuitées, règles tarifaires datées, devise, taxes approuvées, inclusions, dépôt et conditions d’annulation.
- **Devis / réservations :** `quotes` et versions, `bookings`, `booking_travelers`, lignes de prestations/service legs, historique de statut, dates locales de voyage et fuseau Morocco explicites. Distinguer demande, devis, option temporaire et réservation confirmée.
- **Calendrier / dispatch :** `calendar_events` ou projection des réservations et legs, affectations par leg; contrôles transactionnels contre chevauchements, capacité et conflits. Garder la saisie manuelle avec raison et audit.
- **Flotte :** `vehicles`, `drivers`, disponibilités/blocages, entretiens/incidents et métadonnées d’échéance. Documents confidentiels dans un stockage privé et autorisé, jamais dans les assets publics.
- **Documents et finance :** `proformas`, versions/lignes, `invoices` avec instantané immuable, `payments` et remboursements, numérotation transactionnelle, échéances et soldes. Montants exacts en `DECIMAL` avec devise et version de règle fiscale.
- **Notifications et reporting :** outbox avec état, tentatives et erreur exploitable; rapports calculés à partir des entités ci-dessus, exports à permissions limitées.

Pas de données de carte bancaire. Avant les factures officielles, faire valider par le comptable les champs marocains, taxes, libellés et séquences de numéros. Import du classeur uniquement vers une zone de préparation, jamais directement en production.

## Carte des écrans staff

Navigation courte, avec libellés métier clairs et actions principales visibles. Sur téléphone, navigation compacte et formulaires découpés; aucune table ne doit imposer un défilement horizontal sans alternative utile.

1. **Aujourd’hui** — demandes à traiter, départs proches, paiements en retard, alertes véhicules.
2. **Demandes** — boîte de réception, recherche/filtres, détail, notes, responsable, statut, action « Créer un devis ».
3. **Clients** — recherche, profil, consentements/préférences, demandes, réservations et solde; fusion de doublons avec confirmation.
4. **Devis** — créer depuis une demande, lignes et règles de prix, version, PDF provisoire, date limite et conversion contrôlée.
5. **Réservations** — liste/détail, voyageurs, statut, dates, historique, paiements et legs.
6. **Calendrier & dispatch** — jour/semaine, filtres, affecter véhicule/chauffeur/guide à chaque trajet, conflits expliqués.
7. **Tours & tarifs** — produits opérationnels, variantes et tarifs; aperçu EN/FR SEO sans modifier le texte public accidentellement.
8. **Flotte** — véhicules, conducteurs, disponibilités, entretien, incidents et documents/échéances.
9. **Factures & paiements** — proformas, factures émises, encaissements, remboursements, soldes et export.
10. **Rapports** — conversion, activité, revenus, impayés, occupation flotte et échéances.
11. **Équipe & réglages** — comptes/permis, notifications, numérotation et paramètres approuvés.
12. **Journal** — recherche des changements sensibles, acteur, date et motif.

## Petits jalons avec tests cliquables

### 0 — Confirmer la réalité de production et sécuriser la base
- Vérifier avec l’hébergeur le dépôt/build actif, variables DB et version déployée; comparer une page et un parcours réel au build local. Faire une sauvegarde puis restaurer une copie hors production.
- Clarifier les règles métier du classeur sans importer de données personnelles dans Git.
- **Acceptation :** vous ouvrez le site de test, soumettez une demande test, la voyez dans l’admin, puis restaurez une sauvegarde de test et retrouvez la demande. Le site production n’est ni migré ni modifié pendant cette vérification.

### 1 — Rendre la boîte de demandes fiable
- Vérifier bout en bout demandes, transferts, newsletter, outbox et configuration de notification; ajouter visibilité « à envoyer / envoyé / échec » et nouvelle tentative sûre.
- Harmoniser les étapes visibles, sans confondre demande et réservation.
- **Acceptation :** soumettre une demande test; elle apparaît une seule fois dans « Demandes », peut recevoir une note et changer de statut. Une panne de notification reste visible et réessayable; aucune réservation n’apparaît automatiquement.

### 2 — Profil client et conversion de demande
- Recherche client, historique, doublons à examiner; créer un brouillon de réservation depuis la demande avec les coordonnées reprises et modifiables.
- **Acceptation :** depuis une demande test, ouvrir/créer le client puis « Créer une réservation brouillon »; les coordonnées sont reprises, et la demande reste visible dans l’historique.

### 3 — Devis et tarifs fiables
- Introduire variantes et règles de prix versionnées, saisons, taille/groupe/âges selon les règles choisies, monnaie, frais/taxes validés, dépôt et conditions. Créer versions de devis, sans confirmation instantanée implicite.
- **Acceptation :** créer deux devis de test pour deux tailles de groupe; l’écran montre le calcul, les inclusions et la devise. Modifier un tarif ne change pas un devis déjà émis; un devis accepté se convertit avec une action explicite.

### 4 — Réservations, calendrier et dispatch lisibles
- Améliorer les vues mobile/desktop, legs de service, contrôles de disponibilité, affectation par véhicule/chauffeur/guide et historique des changements.
- **Acceptation :** créer deux réservations test qui se chevauchent pour un véhicule; la seconde est bloquée avec une explication. Après affectation d’une autre ressource, elle apparaît au bon endroit dans le calendrier local du Maroc.

### 5 — Flotte et rappels
- Créer véhicules/conducteurs, capacités, indisponibilités, maintenance, documents et alertes d’échéance; accès limité aux documents sensibles.
- **Acceptation :** ajouter un véhicule test, le rendre indisponible sur une date, puis vérifier qu’il ne peut pas être affecté ce jour-là et qu’une échéance proche apparaît dans les alertes.

### 6 — Proformas, factures, paiements
- Après validation comptable, construire séquences transactionnelles, versions et instantanés PDF, paiements partiels/remboursements et soldes. Pas de paiement en ligne dans ce jalon.
- **Acceptation :** générer une proforma de test, l’émettre en facture puis enregistrer deux versements; le solde est juste, l’ancienne facture ne change pas après modification d’un tarif et chaque document garde son numéro.

### 7 — Rapports, sauvegarde et qualité publique
- Rapports par rôle, exports minimaux, journal consultable, procédure de restauration périodiquement répétée; améliorer accessibilité mobile et mesurer les performances publiques et conversions.
- **Acceptation :** un compte de vente ne voit pas les rapports financiers non autorisés; le propriétaire filtre un rapport par période; la restauration de test est refaite et documentée; un contrôle téléphone permet de compléter les parcours EN et FR au clavier et au tactile.

### 2 — Centre de contrôle staff et système visuel (en cours, vérifié localement)

- La direction visuelle retenue est **Atlas clair** : surfaces claires, accent terracotta, cartes sobres, actions visibles et focus clavier.
- La navigation staff expose « Aujourd’hui », les demandes, les clients, les opérations, les réservations, le journal et les outils selon les permissions du compte.
- « Aujourd’hui » lit uniquement les demandes et réservations présentes dans MySQL. Les paiements et documents véhicules sont affichés comme **non configurés**, car les tables correspondantes n’existent pas encore.
- La recherche globale couvre uniquement les types autorisés par le rôle : demandes, clients et/ou réservations. Le serveur applique cette restriction; l’interface n’est pas une frontière de sécurité.
- Les résultats de recherche ouvrent directement la demande, le client ou la réservation concerné lorsque l’identifiant public est fourni.
- Les états de chargement, erreur, nouvelle tentative, liste vide et donnée indisponible sont présents. Les contrôles importants restent utilisables au clavier.
- Sur petit écran, la navigation devient une barre horizontale défilante, les grilles passent en une colonne et les tableaux restent accessibles dans leur conteneur de défilement.
- **Acceptation locale :** les tests de routes vérifient session, permissions, CSRF, base indisponible et recherche bornée; `npm test`, `npm run lint`, `npm run build` et `git diff --check` doivent rester verts. Le contrôle visuel réel sur téléphone et les données de production restent à faire manuellement.

### 2.1 — Résultats de la revue sceptique (26 décembre 2026)

- Corrigé : le tableau de bord et la recherche n’exigent plus arbitrairement `leads.read`; ils acceptent un rôle disposant d’au moins une permission métier pertinente.
- Corrigé : les résultats globaux sont filtrés côté serveur selon les permissions réelles du rôle; un compte comptable ne reçoit pas des leads ou réservations non autorisés.
- Corrigé : les identifiants de recherche sont transmis aux écrans Demandes, Clients et Réservations pour ouvrir le bon enregistrement.
- Corrigé : la navigation mobile ne monopolise plus la moitié de l’écran; elle devient compacte et défilante horizontalement, avec pagination et listes utilisables au toucher.
- Vérifié : aucune route d’administration n’est publique par défaut; la session signée, la permission et le garde CSRF restent appliqués aux actions concernées.
- Non terminé : les données de paiements/impayés n’existent pas dans le schéma actuel; elles ne peuvent donc pas être affichées comme chiffres réels.
- La flotte réelle est maintenant préparée par la migration manuelle `007_fleet_registry.sql` : huit véhicules, V05/V07 fusionnés selon confirmation, champs inconnus conservés en `NULL`. L’écran Flotte et ses routes sont protégés par `fleet.read`/`fleet.write`; V02 conserve son échéance du 4 décembre 2026 et apparaît expiré à la date du 27 décembre 2026.
- **Prérequis d’affichage :** appliquer explicitement la migration `007` dans l’environnement voulu via la procédure de migration vérifiée; aucune migration n’est exécutée au démarrage ni appliquée en production par ce changement.
- Non terminé : une capture Playwright ou un test manuel sur appareils réels n’a pas été exécuté dans cette revue; le CSS responsive a été inspecté et compilé, mais cela ne remplace pas un contrôle tactile.
- Non terminé : plusieurs écrans opérationnels hérités contiennent encore du texte anglais; le shell « Aujourd’hui » est en français, mais la traduction complète de l’admin reste un jalon séparé.

### 2.2 — Clients, proformas et suivi de flotte (code local, migration non appliquée)

- Le module CRM prend en charge création/modification client, ICE nullable, dates de visite technique et vignette, alertes d’expiration (30 jours) et journal de maintenance. La flotte existante reste conservée; les fonctions de ce jalon sont servies par un seul module CRM afin d’éviter deux implémentations actives.
- Les proformas sont des brouillons/proformas provisoires, en MAD, avec lignes HT, taux TVA par ligne, liens véhicule optionnels et calculs d’entiers exacts. Les références `PF-001` sont allouées sous verrou de transaction. Les actions sont derrière les permissions `customers.*`, `quotes.*` et `fleet.*` et produisent des événements d’audit.
- L’impression du navigateur fournit « Imprimer / Enregistrer en PDF »; ce n’est pas une facture officielle et aucun document n’est envoyé à un client. Les lignes sont immuables après création dans cette première tranche; l’édition de lignes de brouillon et la vraie prévisualisation PDF paginée restent à traiter.
- Migration manuelle `008_clients_proformas_fleet.sql` requise pour les colonnes et tables. Elle n’a pas été appliquée; ne pas utiliser les nouvelles routes avant migration dans l’environnement visé. L’audit suit la convention existante et n’est pas atomique avec la mutation.
- Vérification locale : tests unitaires de calcul, `npm test`, lint, build et diff-check. Ces contrôles ne valident pas la migration sur une base MySQL réelle ni l’impression dans chaque navigateur.


1. **Base de données :** garder MySQL maintenant (recommandé), et ne réévaluer PostgreSQL qu’après vérification de l’hébergement et du besoin réel.
2. **Langues :** garder anglais et français pour le lancement (recommandé); n’ajouter une langue que si quelqu’un peut maintenir les traductions.
3. **Devis et prix :** prix total par véhicule ou prix par personne, règles enfants/saisons, dépôt et durée d’une option — à confirmer avec vos pratiques; commencer par la règle la plus courante, sans confirmation automatique (recommandé).
4. **Factures marocaines :** demander au comptable les taxes, champs légaux, texte et numérotation avant d’automatiser (recommandé, prérequis).
5. **Notifications :** choisir le canal principal (courriel ou WhatsApp) et qui reçoit les alertes; commencer par courriel transactionnel avec une adresse d’équipe, puis ajouter WhatsApp si vous le souhaitez (recommandé).
6. **Import :** utiliser uniquement `npm run import:workbook:dry-run -- --dry-run --input <fichier.csv> --target staging [--staging <copie.csv>] [--report <rapport.json>]`. L’outil ne persiste rien, refuse les cibles nommées production/live/principal et ne stocke pas le fichier source dans le dépôt. Le support `.xlsx` reste conditionné à l’installation explicite d’un parseur validé; aucun import réel n’est inclus.

### 2.3 — Facturation, paiements et règles manuelles (code local, migration non appliquée)

- La migration `009_invoices_payments_tax_rules.sql` ajoute les versions de règles fiscales, les compteurs annuels, les factures avec snapshot JSON gelé, les lignes de facture et les mouvements de paiement/remboursement en MAD. Elle n’est pas appliquée automatiquement et ne crée ni règle fiscale ni compteur initial.
- L’écran staff **Facturation** est visible avec `finance.read`. Un utilisateur autorisé `finance.write` peut saisir une version complète confirmée par le comptable, initialiser explicitement une séquence annuelle et enregistrer des versements ou remboursements. Le serveur bloque la conversion d’une proforma tant qu’une règle active et un compteur de l’année n’existent pas.
- Le flux est `brouillon → émise → acceptée → facture`. La conversion exige une proforma acceptée, recalcule les lignes avec des entiers exacts et verrouille le compteur dans la même transaction que l’insertion. Le snapshot de la facture conserve l’identité client, les lignes, les totaux et la version de règle; aucune modification ultérieure du CRM ou de la proforma ne doit réécrire ce snapshot.
- Le numéro connu `71/2026` n’est pas préchargé. Avant la mise en service, vérifier le dernier numéro réel puis initialiser manuellement `2026` avec cette valeur; ne jamais initialiser une base de production sans autorisation explicite. Une séquence déjà initialisée ne peut pas être remplacée par cette route.
- Les paiements et remboursements sont des lignes séparées et positives. Le solde est calculé à partir de ces lignes; les montants excessifs sont refusés. Aucun numéro de carte n’est accepté ni stocké.
- Vérification locale : tests de calcul fiscal/facture, migration, permissions/CSRF et dry-run synthétique. Restent à valider sur une base MySQL de staging : migration, concurrence/rollback de compteurs, immutabilité du snapshot et procédure de restauration. Ces tests ne constituent pas une validation comptable ou production.
