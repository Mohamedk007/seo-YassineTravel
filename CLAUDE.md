# CLAUDE.md — Yassine Travel
## Mission : transformer yassinetravel.com en plateforme SaaS Travel in Morocco

Tu interviens sur le dépôt existant de Yassine Travel. Ton objectif est de faire évoluer le site actuel vers une plateforme professionnelle, rapide, administrable et SaaS-ready pour les opérateurs de voyages au Maroc, sans casser le site public, le SEO, les formulaires ni les fonctionnalités déjà opérationnelles.

**Règle absolue : commence par auditer le code réel. Ne suppose jamais qu'une technologie, une table, une route ou une fonctionnalité existe parce qu'elle est mentionnée dans ce document.** Le dépôt et ses tests sont la source de vérité.

---

# 1. Contexte produit et positionnement

Yassine Travel fournit :
- transferts privés depuis et vers les aéroports marocains ;
- chauffeur privé et transport interurbain ;
- circuits privés, excursions et excursions à la journée ;
- voyages sur mesure et expériences premium ;
- hébergements et activités via des partenaires locaux.

Positionnement marketing recommandé :

> Discover Morocco Your Way. Privately.
> Private tours, airport transfers and tailor-made journeys, organised by local Moroccan experts.

La plateforme doit servir deux objectifs complémentaires :

1. **Site public B2C** : attirer des voyageurs, présenter les services et convertir les visites en demandes qualifiées puis en réservations.
2. **Back-office SaaS B2B** : permettre à Yassine Travel — puis à d'autres agences/opérateurs si le modèle commercial est confirmé — de gérer prospects, clients, devis, réservations, prestations, partenaires, opérations, paiements enregistrés, factures et contenus.

Ne transforme pas le site en dashboard générique. Il doit rester une vraie marque de voyage, avec un back-office métier.

## Principes métier

- Chaque transfert et circuit vendu comme privé doit être explicitement présenté comme privé ; ne pas suggérer de transport partagé si ce n'est pas le cas.
- Ne jamais inventer une licence, assurance, certification, note, nombre de clients, disponibilité, avis, prix ou caractéristique d'un véhicule.
- Les prix, devises, taxes, commissions et marges doivent être configurables et traçables.
- Une demande n'est pas une réservation confirmée. Distinguer clairement lead, devis, réservation et paiement.
- Ne jamais enregistrer de numéro de carte, CVV, PIN ou autre donnée de carte bancaire. Enregistrer uniquement les références et statuts retournés par un prestataire de paiement, si celui-ci est intégré.
- Le back-office doit pouvoir fonctionner en français et en anglais au minimum. Le site public doit préserver les langues et URLs déjà présentes (notamment `/en/` et `/fr/` si elles existent).

---

# 2. Phase 0 obligatoire — audit avant toute modification

Avant de coder :

1. Lire `README`, `package.json`, lockfiles, configuration Vite, routes, variables d'environnement d'exemple, scripts, tests et structure complète du dépôt.
2. Cartographier les applications et packages du monorepo. Vérifier notamment si la structure `apps/web` existe réellement.
3. Identifier le frontend, le backend/API, la base SQL, l'ORM, l'authentification, le stockage de fichiers, l'envoi d'emails, l'hébergement et le déploiement actuels.
4. Lister les routes publiques existantes et leur comportement : homepage, about, tours, luxury tours, private tours, day trips, airport transfers et pages de destinations.
5. Identifier tous les formulaires, boutons WhatsApp, liens téléphoniques, CTA, formulaires de devis et leurs handlers réels.
6. Vérifier si les demandes sont actuellement envoyées par email, stockées en base, ou les deux. Prouver le résultat par le code et les tests.
7. Identifier les données actuellement codées en dur, dans JSON, dans des fichiers statiques, dans `localStorage`/`sessionStorage` ou uniquement dans l'état React.
8. Examiner le SEO technique : metadata, canonical, hreflang, sitemap, robots, schema.org, rendu/prerender, redirections, liens internes et pages 404.
9. Lancer les commandes existantes de lint, typecheck, tests et build. Noter les erreurs préexistantes.
10. Produire `docs/audit-initial.md` avec :
   - architecture constatée ;
   - schéma des flux de données ;
   - inventaire des fonctionnalités ;
   - problèmes critiques ;
   - dette technique ;
   - risques de régression SEO ;
   - recommandations classées P0/P1/P2 ;
   - décisions techniques proposées et raisons.

**Ne commence pas une migration de framework ou une réécriture complète.** Préserve la stack existante si elle est saine. N'ajoute pas de dépendance lourde sans justification mesurable.

Si une décision irréversible est nécessaire (suppression de données, changement de fournisseur DB, migration majeure, refonte des URLs), arrête-toi et présente le plan avant exécution.

---

# 3. Architecture cible : SaaS évolutif, pas sur-ingénieré

## 3.1 Architecture logique

Séparer clairement :
- **Public website** : pages SEO, catalogue, pages destination, pages de services, formulaires.
- **Application métier** : espace authentifié / dashboard.
- **Backend/API** : validation, autorisation, règles métier, transactions et intégrations.
- **SQL database** : source de vérité des données métier.
- **File storage** : images, documents, pièces jointes et factures PDF ; conserver les métadonnées et permissions en SQL.
- **Background jobs** : emails, rappels, génération de documents et synchronisations.
- **Observability** : logs structurés, erreurs et suivi des tâches.

Le frontend ne doit jamais accéder directement aux secrets ou contourner les règles métier. Toute opération sensible passe par le backend et vérifie les permissions côté serveur.

## 3.2 SaaS / multi-tenancy

Préparer une architecture multi-tenant si le dépôt et le modèle commercial le justifient :
- entité `tenants` / organisations ;
- chaque donnée métier appartenant à une organisation porte un `tenant_id` non nul ;
- isolation des données au niveau backend et, si PostgreSQL le permet dans l'architecture retenue, politiques RLS ;
- rôles et permissions par organisation ;
- paramètres par tenant : nom commercial, logo, coordonnées, langues, devise par défaut, fuseau horaire, règles de réservation, modèles d'emails et branding ;
- prévoir des domaines personnalisés/white-label comme évolution, pas comme prérequis du MVP.

Yassine Travel doit être le premier tenant. Ne crée pas de faux comptes ou de fausses données clients pour remplir le dashboard.

**Sécurité multi-tenant :** toutes les lectures, mises à jour, suppressions, exports, fichiers et tâches asynchrones doivent être scoppés au tenant autorisé. Ne jamais se fier à un `tenant_id` envoyé par le navigateur sans le valider depuis la session et les droits serveur. Ajouter des tests prouvant qu'un tenant ne peut pas lire ou modifier les données d'un autre.

## 3.3 Stack et base de données

- Réutiliser la base SQL déjà en place si elle est fiable.
- Si aucune base n'existe, privilégier PostgreSQL managé pour la production.
- Choisir l'ORM/migrations selon la stack existante ; ne pas mélanger plusieurs ORM.
- Les migrations doivent être versionnées, reproductibles et testées.
- Ajouter contraintes, clés étrangères, index, transactions et règles d'intégrité.
- Utiliser des UUID ou identifiants non devinables pour les identifiants exposés.
- Stocker les dates en UTC et afficher selon le fuseau horaire configuré (Maroc par défaut).
- Utiliser des types décimaux adaptés pour les montants monétaires, jamais des flottants binaires.
- Conserver la devise originale de chaque prix/transaction (MAD, EUR, USD au minimum si utile) et le taux de conversion appliqué lorsqu'une conversion est nécessaire.
- Ne pas stocker les images binaires dans les colonnes SQL par défaut : stocker les fichiers dans un stockage objet et les métadonnées/URLs contrôlées en base.

Ne choisis pas Supabase, Prisma, Drizzle, Laravel, Express ou un autre outil par réflexe : vérifie d'abord ce qui existe et documente le choix.

---

# 4. Persistance SQL : règle non négociable

**Toute donnée métier créée, modifiée ou utilisée dans le cadre d'une opération doit être persistée en SQL.** L'état React, `localStorage` et les fichiers JSON ne sont pas des systèmes de stockage métier.

Cela inclut, selon les fonctionnalités effectivement développées :
- demandes de contact et demandes de devis ;
- prospects, clients et coordonnées ;
- notes internes, historique de conversations et suivis ;
- devis, versions de devis, lignes de prestations, prix, remises, taxes et commissions ;
- réservations, voyageurs, dates, statuts et préférences ;
- circuits, excursions, itinéraires, étapes, inclusions et exclusions ;
- transferts, trajets, lieux de prise en charge et dépose, informations de vol ;
- véhicules, capacités, équipements et documents ;
- chauffeurs, guides, équipes et disponibilités ;
- fournisseurs, hôtels, riads, camps, restaurants et prestataires d'activités ;
- tarifs fournisseurs, coûts, marges et règles tarifaires ;
- paiements enregistrés, acomptes, soldes, remboursements et références de transactions ;
- factures, reçus, documents et pièces jointes ;
- comptes utilisateurs, rôles, permissions et préférences ;
- paramètres d'organisation, modèles de messages et contenu administrable ;
- historique des changements et événements d'audit.

Ne crée pas toutes les tables aveuglément : transforme cet inventaire en modèle relationnel cohérent à partir des parcours réellement retenus.

## 4.1 Modèle de données métier à évaluer

Évaluer au minimum les entités suivantes et documenter les relations :
- `tenants`
- `users`, `memberships`, `roles` / permissions
- `customers`, `travellers`, `leads`, `lead_activities`
- `services`, `tours`, `tour_translations`, `itinerary_days`, `itinerary_stops`
- `transfer_requests`, `transport_vehicles`, `drivers`
- `suppliers`, `accommodations`, `activities`, `supplier_services`
- `quotes`, `quote_versions`, `quote_items`
- `bookings`, `booking_travellers`, `booking_services`
- `payments`, `refunds` (métadonnées seulement, jamais les données de carte)
- `invoices`, `invoice_items`
- `availability` / `resource_allocations` si la disponibilité est réellement gérée
- `media_assets`, `documents`
- `email_events`, `notifications`
- `tenant_settings`, `audit_logs`

Normaliser les données. Éviter les énormes tables fourre-tout, les colonnes JSON pour remplacer des relations essentielles et les doublons de données client. JSONB peut être utilisé pour des métadonnées flexibles, pas pour contourner le modèle relationnel.

## 4.2 Cycle commercial et opérationnel

Concevoir des transitions de statuts explicites, validées côté serveur, par exemple :

Lead :
`new → contacted → qualified → quoted → won / lost`

Quote :
`draft → sent → accepted / rejected / expired`

Booking :
`pending → confirmed → in_progress → completed`
avec annulation et autres cas gérés explicitement.

Payment :
`unpaid → partially_paid → paid`
avec échec, remboursement partiel et remboursement complet si applicable.

Les noms finaux doivent être cohérents dans l'API, la base et l'interface. Enregistrer qui a effectué un changement et quand.

## 4.3 Formulaires publics : email + SQL

Pour chaque formulaire public :
1. Valider les champs côté client et côté serveur.
2. Nettoyer/normaliser les données et appliquer une protection anti-spam adaptée.
3. Créer la demande en base avec un identifiant unique et un statut initial.
4. Enregistrer la date, la page d'origine, la langue et les informations de campagne disponibles (UTM/referrer), sans collecte excessive.
5. Déclencher l'email de notification après l'enregistrement réussi.
6. Enregistrer le statut d'envoi et les erreurs d'email.
7. Afficher un accusé de réception uniquement après confirmation de la création en base.
8. Si l'email échoue, conserver la demande et permettre une nouvelle tentative.
9. Éviter les doublons lors d'un double clic ou d'une nouvelle tentative réseau (idempotency key).
10. Ajouter un test d'intégration prouvant qu'une demande existe en base même si l'envoi email échoue.

L'email est une notification, **pas** la base de données.

---

# 5. Modules SaaS métier

Construire progressivement. Ne pas livrer un écran décoratif sans opérations réelles derrière.

## MVP — priorité P0

### CRM / demandes
- liste des leads avec recherche, filtres, pagination et statuts ;
- fiche client et historique ;
- création manuelle et réception des demandes du site ;
- assignation à un membre de l'équipe ;
- notes internes et tâches de suivi ;
- source de lead et suivi des conversions.

### Devis
- création d'un devis à partir d'un lead ;
- lignes de services, coûts, prix de vente, remise, marge et devise ;
- versionnement et historique ;
- génération PDF ;
- envoi par email ;
- lien public sécurisé de consultation/acceptation avec token expirant ;
- acceptation du devis pouvant créer une réservation selon les règles configurées.

### Réservations
- fiche de réservation, voyageurs, dates et services ;
- statut, acompte attendu, montant payé et solde ;
- notes opérationnelles ;
- documents associés ;
- timeline des changements.

### Catalogue
- tours, excursions, transferts et services ;
- contenu multilingue ;
- itinéraires par jour et étapes ;
- prix de base et règles tarifaires ;
- inclusions, exclusions, durée, capacité et galerie média ;
- publication/dépublication sur le site public.

### Dashboard
- nouveaux leads ;
- devis à relancer ;
- réservations à venir ;
- montants encaissés et soldes attendus ;
- indicateurs calculés depuis SQL, avec période et devise explicites.

## P1 — opérations et gestion

- fournisseurs et partenaires ;
- hôtels/riads/camps, activités et coûts négociés ;
- véhicules, chauffeurs et guides ;
- planning et affectation des ressources ;
- factures et reçus ;
- suivi des acomptes, soldes et remboursements ;
- modèles d'emails et notifications ;
- exports CSV contrôlés.

## P2 — SaaS commercialisable

- onboarding de nouvelles agences ;
- abonnement et plans si le modèle est validé ;
- quotas et fonctionnalités par plan ;
- personnalisation de marque ;
- domaines personnalisés ;
- gestion des équipes et permissions avancées ;
- rapports multi-périodes et intégrations externes.

Ne pas intégrer un système de paiement récurrent ou une facturation SaaS avant d'avoir défini le modèle commercial, les obligations légales et le prestataire approprié.

---

# 6. UX, identité visuelle et outils de design

Le produit doit évoquer le voyage au Maroc : confiance, hospitalité, expertise locale, simplicité et qualité. Éviter le rendu dashboard générique généré par IA.

## Outils à évaluer — ne pas installer aveuglément

Vérifier la compatibilité avec le framework, la version de React, le bundler, le CSS existant, l'accessibilité, le poids du bundle, la licence et la maintenance avant adoption.

### Astryx
- Site : https://astryx.atmeta.com/
- Repo : https://github.com/meta/astryx
- Design system React avec composants accessibles, thèmes et CLI.
- Exige React 19+ selon la documentation actuelle.
- **Avant installation :** vérifier la version réelle de React dans le dépôt. Si React est inférieur à 19, ne pas forcer une mise à niveau majeure sans analyse des dépendances et plan de migration.
- Si compatible, tester sur une seule page ou un petit ensemble de composants avant adoption globale.
- Ne pas mélanger plusieurs design systems sans raison.

### Hallmark
- Repo : https://github.com/mHalo/hallmark-skill
- Skill de direction artistique et d'audit anti-interface générique.
- L'utiliser pour auditer l'identité visuelle, la hiérarchie, la structure des pages et les anti-patterns.
- Faire l'audit avant le redesign. Conserver le contenu métier, les URLs, les formulaires et les comportements fonctionnels.
- Examiner les commandes et instructions officielles du dépôt avant installation.

### 21st.dev
- Plugin Claude Code : https://github.com/21st-dev/claude-code-plugin
- Skills : https://github.com/21st-dev/skill
- Documentation : https://21st.dev/
- L'utiliser pour rechercher et comparer des composants réels, des sections de landing pages et des patterns UI.
- Réutiliser uniquement les composants utiles et compatibles avec la stack.
- Ne pas copier un site concurrent ni installer des composants simplement parce qu'ils sont visuellement impressionnants.
- Éviter les doublons : choisir le plugin Claude Code ou le pack de skills, pas les deux en même temps.

### Hairline
- Vérifier le projet exact avant usage : https://hairline.lucasmarkes.com/
- Démonstrations/paquet éventuel : https://www.npmjs.com/package/@lucasmarkes/hairline
- Peut servir à créer un élément graphique isométrique fin et interactif, par exemple un détail de hero.
- Usage facultatif et limité. Ne pas en faire une dépendance globale, ne pas l'utiliser dans chaque page et ne pas sacrifier la vitesse mobile.
- Respecter `prefers-reduced-motion`, le clavier, le tactile et les performances. Charger à la demande si nécessaire.

### Unslop
- Repo : https://github.com/heydamir/unslop
- Skill d'audit et d'amélioration des interfaces trop génériques ou artificiellement générées.
- L'utiliser après la première direction artistique et avant validation finale.
- Exiger un audit avant modification, puis conserver un diff clair et vérifier visuellement chaque écran.
- Respecter la licence du projet et ses exigences d'attribution.

## Direction artistique

- Définir un système de design cohérent : couleurs, typographie, espacements, grilles, boutons, formulaires, tableaux, cartes et états.
- Garder une identité premium, chaleureuse et éditoriale, inspirée du Maroc sans clichés visuels.
- Utiliser de vraies photos de véhicules, guides, hébergements et expériences avec droits d'utilisation vérifiés.
- Éviter les dégradés violets génériques, les halos décoratifs, les emojis comme icônes d'interface, les animations gratuites, les cartes répétitives et les titres artificiellement grandiloquents.
- Privilégier une typographie lisible, une hiérarchie nette et des CTA explicites.
- Les écrans métier doivent être denses mais lisibles, avec filtres, états vides utiles, erreurs compréhensibles et confirmations d'action.
- Accessibilité : navigation clavier, focus visible, contrastes, labels, erreurs associées aux champs et reduced motion.

**Processus UI obligatoire :**
1. Étudier l'interface actuelle et les parcours.
2. Faire un audit Hallmark/Unslop ou équivalent et relever les problèmes.
3. Définir une direction artistique et des tokens.
4. Proposer une page pilote.
5. Faire valider la direction avant de généraliser si un choix de marque important est nécessaire.
6. Implémenter par composants réutilisables.
7. Vérifier en navigateur à plusieurs tailles d'écran.
8. Contrôler les régressions fonctionnelles et visuelles.

---

# 7. Marketing, conversion et SEO

## Homepage

Clarifier dès le premier écran :
- qui est Yassine Travel ;
- quels services sont proposés ;
- pourquoi réserver directement ;
- quelle action effectuer ensuite.

Message à tester :
**Discover Morocco Your Way. Privately.**
Private tours, airport transfers and tailor-made journeys, organised by local Moroccan experts.

CTA principal : `Plan Your Morocco Trip` ou équivalent localisé.
CTA secondaire : `Explore Private Tours`.
WhatsApp reste accessible, mais ne doit pas masquer le CTA principal.

Organiser la page dans cet ordre logique :
1. proposition de valeur ;
2. choix des services ;
3. preuves de confiance vérifiables ;
4. circuits et expériences sélectionnés ;
5. fonctionnement de la réservation ;
6. avis clients authentiques ;
7. FAQ utile ;
8. CTA final.

Éviter les formulaires répétés et les bandes de badges dupliquées.

## Pages commerciales

- Pages distinctes et utiles pour les transferts RAK, CMN, Rabat-Salé, Tanger, Fès et Agadir.
- Pages de tours avec durée, itinéraire, inclusions, exclusions, conditions, capacité et prix clairement expliqués.
- Contenu réellement spécifique à chaque destination ; ne pas dupliquer le même texte en changeant uniquement le nom de ville.
- Montrer des photos réelles, véhicules, étapes et hébergements lorsque disponibles.
- Expliquer les différences entre transfert, chauffeur à disposition, excursion privée et circuit sur mesure.

## SEO technique

Préserver les URLs indexées et éviter les changements de slug sans redirection 301 documentée.
Vérifier :
- title et meta description uniques ;
- H1 unique et hiérarchie H2/H3 ;
- canonical correct ;
- hreflang cohérent entre langues ;
- sitemap XML et robots.txt ;
- données structurées adaptées et exactes (Organization/TravelAgency si justifié, Product/Offer seulement si conforme, BreadcrumbList, FAQPage uniquement selon les règles Google applicables) ;
- liens internes ;
- images optimisées avec alt descriptifs ;
- rendu HTML exploitable par les moteurs ;
- pages 404 et redirections ;
- absence de pages dupliquées ou de contenu mince.

Ne jamais promettre un classement Google. Utiliser Search Console et des données réelles pour prioriser.

## Analytics

Mettre en place une mesure respectueuse de la vie privée :
- clic WhatsApp ;
- clic téléphone ;
- début et soumission de formulaire ;
- demande de devis ;
- acceptation d'un devis ;
- réservation confirmée ;
- source/campagne si consentement et réglementation le permettent.

Ne pas envoyer de données personnelles dans les outils analytics. Documenter les événements et leur déclencheur.

---

# 8. Performance — priorité majeure mobile

Objectifs Core Web Vitals au 75e percentile :
- LCP ≤ 2,5 s ;
- INP ≤ 200 ms ;
- CLS ≤ 0,1.

À mesurer avant et après chaque série de changements. Ne jamais annoncer un score non mesuré.

Priorités :
- identifier et optimiser l'image LCP ;
- images AVIF/WebP et dimensions explicites ;
- `srcset`/`sizes` adaptés ;
- lazy loading sous la ligne de flottaison ;
- ne pas lazy-loader l'image LCP ;
- limiter les scripts tiers ;
- supprimer le JavaScript et CSS inutilisés ;
- découpage du code par route ;
- chargement différé des modules non critiques ;
- réduire les animations coûteuses ;
- éviter les polices multiples et les variantes inutiles ;
- réserver l'espace des images et composants pour éviter les CLS ;
- tester sur mobile réel ou émulation réseau/CPU ralentie.

Le site public doit rester rapide même si le dashboard SaaS ajoute des dépendances. Séparer les bundles public et application lorsque l'architecture le permet.

---

# 9. Sécurité, confidentialité et conformité

- Authentification robuste et gestion de session sécurisée.
- Autorisation côté serveur pour chaque ressource et action.
- RBAC avec permissions minimales.
- Protection CSRF/XSS/SQL injection selon la stack.
- Validation stricte des entrées.
- Rate limiting sur login, formulaires publics et endpoints sensibles.
- Protection anti-spam sans bloquer les vrais voyageurs.
- Secrets uniquement dans les variables d'environnement ; jamais dans le frontend ni dans Git.
- Chiffrement en transit ; chiffrement au repos via l'infrastructure.
- Journal d'audit pour les actions sensibles.
- Sauvegardes automatiques SQL, rétention définie et test de restauration.
- Politique de rétention et suppression des données.
- Consentement et transparence pour les données personnelles et cookies selon les obligations applicables.
- Ne jamais exposer les notes internes, marges, coûts fournisseurs ou données d'autres clients dans les vues publiques.
- Les documents privés doivent être servis via des URLs temporaires et contrôlées.
- Ne pas journaliser les mots de passe, tokens, données de paiement ou informations personnelles inutiles.

---

# 10. Qualité, tests et définition de terminé

Chaque fonctionnalité doit inclure :
- validation frontend et backend ;
- états loading, empty, success et error ;
- gestion des erreurs et logs utiles ;
- tests unitaires des règles métier ;
- tests d'intégration DB/API ;
- tests de permissions et d'isolation tenant ;
- test de parcours navigateur pour les parcours critiques ;
- migrations et données de test non sensibles ;
- documentation de l'API et des décisions.

Parcours critiques à tester :
1. Un visiteur envoie une demande depuis le site.
2. La demande est persistée en SQL.
3. L'email de notification est envoyé ou l'échec est enregistré sans perdre la demande.
4. Un membre autorisé voit la demande dans le CRM.
5. Il crée et envoie un devis.
6. Le client accepte le devis via un lien sécurisé.
7. Une réservation est créée ou mise à jour sans doublon.
8. Un paiement/acompte est enregistré avec sa référence et son statut, sans données de carte.
9. Une facture/reçu peut être généré si la fonctionnalité est activée.
10. Un utilisateur d'un autre tenant ne peut accéder à aucune de ces données.

Avant chaque livraison :
- lint ;
- typecheck ;
- tests ;
- build production ;
- vérification mobile ;
- test SEO des pages touchées ;
- inspection du diff et des migrations.

Ne pas déclarer une tâche terminée si le build échoue, si les données ne sont pas persistées, si les permissions ne sont pas vérifiées ou si une action UI est seulement simulée.

---

# 11. Méthode d'exécution attendue de Claude Code

Travailler par phases petites et vérifiables.

## Phase A — Audit et plan
- Auditer le dépôt.
- Créer `docs/audit-initial.md`.
- Créer `docs/architecture-cible.md`.
- Créer `docs/data-model.md` avec ERD Mermaid.
- Lister les décisions et risques.
- Ne pas modifier massivement le code.

## Phase B — Fondations data
- Mettre en place/valider PostgreSQL et l'accès serveur.
- Concevoir les migrations.
- Ajouter authentification, organisations/tenants et permissions.
- Ajouter audit logs.
- Ajouter tests d'isolation.
- Mettre en place sauvegarde et documentation de restauration.

## Phase C — Enquiry & CRM
- Relier tous les formulaires au backend.
- Persister chaque demande en SQL.
- Fiabiliser notification email et retries.
- Construire le CRM minimal.
- Tester le parcours complet.

## Phase D — Devis, réservations et catalogue
- Construire le modèle métier.
- Ajouter CRUD sécurisé, historique et workflows.
- Relier le catalogue public aux données administrables sans casser le SEO.
- Ajouter PDF et emails si nécessaire.

## Phase E — Refonte marketing/UI
- Définir la direction visuelle.
- Corriger la homepage et les pages de conversion.
- Utiliser Astryx uniquement si compatible et justifié.
- Utiliser 21st.dev pour explorer des composants, Hallmark/Unslop pour auditer la qualité visuelle.
- Utiliser Hairline uniquement comme détail optionnel et performant.

## Phase F — Performance, SEO et QA
- Mesurer Lighthouse/PageSpeed avant/après.
- Corriger les Core Web Vitals.
- Vérifier URLs, metadata, hreflang, sitemap et schema.
- Tester les parcours sur desktop et mobile.
- Préparer une checklist de déploiement et rollback.

## Règles de collaboration
- Avant une phase, annoncer le périmètre, les fichiers touchés et les risques.
- Ne pas demander une validation pour chaque petit changement réversible ; avancer par lots cohérents.
- Demander validation avant suppression de données, migration destructive, changement majeur d'architecture, coût externe ou changement de marque irréversible.
- Ne pas masquer les erreurs avec des `any`, des casts abusifs ou des `catch` silencieux.
- Ne pas laisser de TODO critique, de mock data en production ou de boutons sans action réelle.
- Ne pas remplacer des données réelles par des exemples.
- Après chaque phase, fournir un résumé, les fichiers modifiés, les migrations, les tests exécutés, les résultats et les points restant à faire.

---

# 12. Livrables attendus

À la fin, le dépôt doit contenir (adapter les chemins à la structure réelle) :
- `CLAUDE.md` — ces instructions ;
- `docs/audit-initial.md` ;
- `docs/architecture-cible.md` ;
- `docs/data-model.md` ;
- `docs/security.md` ;
- `docs/backup-restore.md` ;
- `docs/analytics-events.md` ;
- migrations SQL versionnées ;
- tests automatisés ;
- `.env.example` sans secrets ;
- instructions de développement local et déploiement.

## Critères d'acceptation finaux

- Le site public existant fonctionne toujours et ses URLs SEO importantes sont préservées.
- Les formulaires enregistrent réellement les demandes en SQL.
- L'échec de l'email ne provoque jamais la perte d'une demande.
- Le CRM, les devis et les réservations lisent et écrivent dans la base réelle.
- Les rôles et l'isolation des organisations sont testés.
- Les données métier ne dépendent pas de `localStorage` ou d'un fichier JSON comme source de vérité.
- Les coûts, marges et notes internes ne sont jamais visibles publiquement.
- Les pages publiques sont rapides sur mobile et les résultats sont mesurés.
- Les changements UI ont été vérifiés dans un navigateur.
- Les builds, tests et migrations passent.
- Les sauvegardes et la restauration sont documentées.

**Commence maintenant par la Phase A uniquement.** N'implémente pas toute la plateforme avant d'avoir livré l'audit du dépôt, le modèle de données proposé et un plan de migration non destructif.
