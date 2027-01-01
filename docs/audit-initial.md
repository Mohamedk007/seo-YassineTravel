# Audit initial — Yassine Travel

**Date de l’audit :** 1 janvier 2027  
**Périmètre :** dépôt local et scripts/tests présents, complétés par l’inspection des définitions de schéma du dump SQL fourni (export MariaDB daté du 31 décembre 2026). Les lignes de données du dump n’ont pas été exploitées comme fixtures ni reproduites ici. Aucun accès direct à la production, à l’hébergement ou à Search Console n’a été utilisé; l’origine/actualité du dump reste à confirmer.  
**Phase :** A uniquement — constat et propositions, sans changement applicatif ni migration exécutée.

## Résumé exécutif

Le dépôt n’est pas un simple site Vite : il contient déjà un monolithe modulaire Node/Express, un site public React bilingue rendu côté serveur, une interface d’administration, une base MySQL, des migrations SQL explicites et plusieurs modules métier (demandes, CRM, réservations, flotte, proformas/factures et paiements). `apps/web` existe réellement.

Le site public reste fondé principalement sur du contenu EN/FR statique dans les sources JavaScript. Le code admin observé enregistre ses overrides dans `content/overrides.json` et les médias dans `content/uploads`. Toutefois, le dump SQL fourni contient aussi un CMS relationnel (`cms_entries`, `cms_translations`, `cms_relations`, `cms_revisions`) ainsi que des tables WordPress historiques. Ces tables ne figurent pas dans les migrations du dépôt et leur usage par l’application actuelle n’est pas établi : il existe donc un écart de schéma/source de vérité à clarifier avant toute importation ou migration. Les demandes publiques, clients, réservations et finances passent déjà par MySQL dans le code.

**Décision immédiate :** conserver React 18/Vite/Express et MySQL, préserver les URLs localisées existantes, ne pas introduire PostgreSQL ou un nouvel ORM, et définir les prochaines évolutions à partir de la base et des parcours réellement utilisés. Le multi-tenant est une évolution conditionnelle, pas un prétexte pour ajouter maintenant `tenant_id` partout.

## Architecture constatée

- **Monorepo npm** avec workspace `apps/*`; seul `apps/web` est identifié comme application dans le workspace. Pas de README à la racine trouvé dans l’inventaire ciblé.
- **Public :** React 18.3, React Router 7, Vite 7 et Tailwind 3 sous `apps/web/src`. `server.js` charge le bundle SSR compilé et sert routes/pages et assets via Express.
- **Administration :** entrée Vite séparée `apps/web/admin.html`, interface dans `apps/web/admin`, API dans `admin-server.js`. L’accès est protégé par session signée, rôles/permis, contrôle de requête et vérifications côté serveur.
- **API publique :** `/api/public/*` est monté dans `server/routes/public-leads.js`; les formulaires envoient les demandes par `fetch` à l’API.
- **SQL :** MySQL via `mysql2/promise` (`server/db.js`). Configuration avec `DATABASE_URL` ou `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`. Le pool est borné. Aucun ORM déclaré.
- **Migrations :** fichiers numérotés sous `server/migrations`, vérifiés par checksum par `tools/migrate-db.mjs`; exécution explicite par `npm run db:migrate`, pas au démarrage.
- **Notifications :** table outbox SQL et worker Nodemailer, script explicite `npm run notifications:process`; SMTP est lu par variables d’environnement. Un job externe/cron pour exécuter régulièrement le worker n’est pas établi par le dépôt.
- **Contenu et médias :** contenu public de base réparti dans `apps/web/src/data` (catalogues, destinations, blog, pages EN/FR). Dans le code admin examiné, le CMS garde des overrides JSON et des uploads image sous `content/`. Le dump ajouté contient aussi quatre tables SQL `cms_*` avec entrées, traductions brouillon/publiées, relations typées et révisions; aucun raccord à ces tables n’a été trouvé dans les migrations du dépôt ou le flux admin décrit ci-dessus. Il contient également un ensemble de tables `wp_*`; leur maintien/usage actuel n’est pas prouvé.
- **Tests/CI :** Node test runner; GitHub Actions utilise Node 22 et exécute tests, build, lint et `git diff --check`.
- **Déploiement :** `server.js` documente un fonctionnement derrière Apache/LiteSpeed/Passenger sur Hostinger; le dépôt ne confirme pas le déploiement actif, ses variables ou son infrastructure actuelle.

## Schéma des flux observés

```text
Visiteur EN/FR
  ├─ navigation → routes React → rendu initial SSR Express → HTML avec head SEO
  ├─ demande / transfert → formulaire React → /api/public/*
  │   → validation + limite de débit + idempotence
  │   → transaction MySQL : lead/client + événements + proforma brouillon + outbox
  │   → accusé de réception après succès de la transaction
  ├─ newsletter → validation + consentement → MySQL + outbox
  └─ clic WhatsApp → endpoint de mesure → enregistrement SQL (si DB disponible)

Équipe
  └─ /admin → session + permission serveur → /api/admin/* → modules métier → MySQL
       ├─ CMS → overrides JSON et fichiers médias
       ├─ lead / client / booking / flotte / devis proforma / facture / paiements
       └─ outbox → worker Nodemailer → SMTP (configuration et réussite non vérifiées ici)
```

La soumission publique ne crée pas une réservation confirmée. Pour une demande de circuit/transfert, la transaction métier enregistre un lead et un brouillon de proforma. La création de réservation passe par une action d’équipe.

## Inventaire fonctionnel prouvé par le code

| Domaine | État observé | Preuve principale |
|---|---|---|
| Pages publiques | Accueil, à propos, tours/catégories, fiches tour, destinations, blog/articles, guide, avis, galerie, FAQ, contact, conditions, cookies, transferts aéroport et fiches transfert, chauffeurs privés | `apps/web/src/routes.jsx`, `apps/web/src/data/route-config.js` |
| Langues | EN et FR avec slugs distincts; la langue est incluse dans les URLs localisées | `apps/web/src/seo/sitemap.js`, `apps/web/src/i18n` |
| SEO | SSR, canonical, hreflang, metadata, Open Graph/Twitter, sitemap index et sous-sitemaps, robots, JSON-LD, statuts 404 côté serveur | `server.js`, `apps/web/src/seo` et `apps/web/public/robots.txt` |
| Formulaire de demande | Validation serveur, consentement, anti-spam honeypot, rate-limit, idempotency key, enregistrement SQL et outbox | `LeadForm.jsx`, `server/routes/public-leads.js`, `server/modules/leads.js` |
| Transfert | Champs transfert dédiés et `transfer_requests`; aucun indice d’une confirmation automatique | `AirportTransferBookingForm.jsx`, `server/modules/leads.js` |
| Newsletter | Validation, consentement, stockage SQL et événement outbox | `LeadForm.jsx`, `server/modules/leads.js` |
| CRM / demandes | Liste, recherche, statuts, notes, assignation, clients et audit existent dans l’admin | `admin-server.js`, `server/modules/admin-leads.js`, `server/modules/crm.js` |
| Réservations / calendrier | Réservations staff, voyageurs, transitions, ressources et détection de conflit; pas de checkout public confirmé | `server/modules/bookings.js`, `server/modules/calendar.js` |
| Catalogue métier | `tour_products` fait le pont avec les IDs statiques; le catalogue SEO demeure source de contenu | migration `005_operations_foundation.sql`, `server/modules/catalog.js` |
| Finances | Proformas/lignes, factures/snapshots, règles de taxe, paiements et remboursements comme mouvements; montants MAD | migrations 008–011 et modules finance |
| Flotte | Registre véhicules, entretien et champs d’échéance dans les migrations; les données seedées proviennent de la migration et certains champs restent NULL | migrations `007_fleet_registry.sql`, `008_clients_proformas_fleet.sql` |
| CMS | Code admin observé : overrides JSON validés/rendu-testés, sauvegardes locales limitées, uploads image. Le dump contient aussi `cms_entries`, `cms_translations`, `cms_relations`, `cms_revisions` hors migrations du dépôt; usage runtime non confirmé | `admin-server.js`; dump SQL fourni |
| WordPress historique | Tables `wp_*` présentes dans le dump (core/plugins); aucune preuve dans le code audité qu’elles sont encore utilisées par le site Node | dump SQL fourni; aucun raccord correspondant identifié dans le code Node examiné |
| WhatsApp/téléphone | Liens de contact et mesure de clic WhatsApp; pas de preuve d’intégration de conversation WhatsApp | `apps/web/src/data/contact.js`, `Layout.jsx` |

## Données et systèmes de stockage

- **SQL, migrations du dépôt :** `customers`, `leads`, `transfer_requests`, `lead_events`, `newsletter_subscribers`, `notification_outbox`, `staff_users`, `audit_events`, `rate_limit_buckets`, `tour_products`, `bookings`, `booking_travelers`, `booking_status_history`, `booking_resources`, `fleet_vehicles`, `fleet_maintenance`, `proformas`, `proforma_lines`, `tax_rule_versions`, `invoices`, `invoice_lines`, `payments` et compteurs.
- **SQL, présentes dans le dump fourni mais absentes des migrations du dépôt :** `cms_entries`, `cms_translations`, `cms_relations`, `cms_revisions`. Le dump contient aussi des tables `wp_*` de WordPress et données d’export; elles ne sont pas déclarées dans les migrations applicatives auditées. Le dump est une pièce d’analyse, pas une preuve d’état de production ni une autorisation d’import.
- **Code statique :** les pages, textes EN/FR, tours, destinations et blog restent dans les modules `apps/web/src/data`. Le catalogue de gestion n’est pas la source de vérité complète du texte public.
- **Fichiers JSON de contenu :** le runtime de `admin-server.js` examiné utilise `content/overrides.json`; il ne remplace pas SQL pour les demandes/clients/réservations. Les sauvegardes d’overrides sont locales au serveur et ne constituent pas une politique de backup SQL. L’écart avec le CMS SQL du dump doit être résolu avant de définir la source d’autorité éditoriale.
- **Fichiers média :** images publiques dans `apps/web/public/images`; médias ajoutés au CMS dans `content/uploads`. Pas de stockage objet distant confirmé.
- **Fichier de dump :** export de schéma et de données; traiter le fichier comme confidentiel, ne pas le versionner ni l’envoyer à des services externes. Le contenu des lignes n’a pas été inventorié ni intégré aux livrables.
- **Stockage navigateur :** `localStorage` sert au consentement cookie (attendu); aucune preuve de données métier stockées en navigateur trouvée dans le code public examiné.

## Critiques et dette technique

### P0 — à sécuriser/prouver avant toute évolution métier supplémentaire

1. **Production non vérifiée.** Le code, `.env.example` et les migrations ne permettent pas de conclure quelle version est en production, si MySQL est accessible ou quelles migrations sont appliquées. Vérifier via staging et sauvegarde/restauration autorisés, sans lancer de migration sur la production.
2. **Livraison email non prouvée.** L’outbox et le worker existent; les variables SMTP locales et un exécuteur périodique opérationnel ne sont pas prouvés. Vérifier le scheduler/cron Hostinger, les statuts outbox et une réception de test autorisée.
3. **Séparation tenant inexistante.** Les entités métier n’ont pas de `tenant_id`; les contrôles actuels sont des rôles pour un seul espace. Ne pas vendre ou exposer plusieurs organisations avant une isolation de bout en bout testée.
4. **Écart de schéma CMS à résoudre.** Le dump MariaDB fourni comporte quatre tables CMS relationnelles absentes des migrations du dépôt, tandis que le runtime admin audité lit/écrit `overrides.json`. L’origine et l’usage actif du dump ne sont pas confirmés. Ne pas importer, supprimer ou faire basculer la source CMS avant comparaison de la base réellement déployée, des versions `schema_migrations`, du code runtime et d’une sauvegarde restaurée en staging.

### P1 — qualité et exploitation

- Les requêtes d’accès base et plusieurs modules supposent implicitement un seul tenant; futures modifications devront injecter le tenant depuis une session côté serveur.
- L’admin CMS dépend de fichiers partagés locaux et d’un chemin de publication Git optionnel; la disponibilité/atomicité multi-instance et la sauvegarde hors serveur ne sont pas démontrées.
- L’authentification de l’admin combine utilisateur d’environnement et comptes SQL. Le contrôle de login-failure est documenté comme process-local dans `docs/PLAN.md`/`PROJECT_STATUS.md`; il faut vérifier l’état actuel de ce contrôle avant de l’appeler partagé.
- Le worker traite l’outbox de manière rejouable, mais SMTP « exactly once » n’est pas garanti après un crash entre l’envoi et l’update SQL; prévoir une stratégie de doublon acceptable.
- Le schéma actuel de paiements est limité à MAD et à des écritures manuelles; ce n’est pas une intégration de prestataire de paiement ni un grand livre multi-devise.
- Il n’y a pas de preuve de génération PDF côté serveur ni de lien de devis public à token expirant; l’impression navigateur mentionnée dans le plan n’équivaut pas à un document livré et versionné.
- Absence de README racine utile; `docs/PLAN.md` et `PROJECT_STATUS.md` donnent du contexte, mais certaines affirmations sont des états de travail datés et ne remplacent pas la vérification d’exécution.

## Risques SEO

- Le routage EN/FR, canonical/hreflang, sitemap et rendu serveur sont présents et des tests de parité de routes existent; conserver `route-config.js`, les tables localisées et les IDs de tours.
- Toute conversion du contenu statique vers SQL peut changer le rendu, les slugs, les métadonnées, le maillage, les sitemaps et les alternates EN/FR. Exiger une comparaison d’URL et de HTML avant/après, plus redirections 301 explicites si une URL doit changer.
- `server.js` rend l’URL nue avec le contenu de la langue par défaut et conserve le canonical `/en/...`; ne pas modifier ce comportement sans mesurer l’indexation et valider la stratégie.
- Les règles 301 `www`→apex et suppression de slash sont explicites dans `server.js`; préserver le host/canonical et le query string.
- Les données structurées incluent Organization/TravelAgency, BreadcrumbList et FAQPage. Confirmer l’exactitude des avis/notes et la conformité aux règles Google avant enrichissement; aucun score de performance ni trafic SEO n’a été mesuré durant cet audit.
- Les sitemaps sont générés au build et dynamiquement affectés par le CMS; tester l’intégralité index → sous-sitemaps après tout changement de source du catalogue.

## Recommandations priorisées

### P0
- Établir la photographie autorisée du déploiement (version, variables masquées, schéma/migrations appliquées, scheduler outbox) et la procédure de backup/restore sur copie non-production.
- Ajouter des tests d’intégration avec MySQL de test/staging pour les formulaires, idempotence, outbox avec SMTP en échec, et transitions de réservation; ne pas dépendre uniquement de tests de logique simulés.
- Avant une offre multi-agence, définir le tenant et les frontières d’autorisation, puis tester les lectures/écritures/exports/fichiers/tâches contre une seconde organisation factice en environnement de test seulement.

### P1
- Documenter les événements analytics réellement déclenchés et leur consentement; auditer qu’aucune donnée personnelle n’est envoyée aux analytics.
- Consolider la sauvegarde DB (rétention, chiffrement, restauration testée) distincte des backups CMS.
- Faire un parcours QA desktop/mobile et mesurer CWV sur field data/PageSpeed; aucune valeur n’est revendiquée ici.
- Clarifier dans l’interface les objets « demande », « proforma/devis », « réservation » et « paiement » selon leur cycle métier réel.

### P2
- Relier progressivement le contenu catalogue admin aux pages publiques via identifiants stables, en gardant les sources actuelles en fallback et sans changer les URLs.
- Ajouter versionnage de devis et lien public d’acceptation après clarification du sens métier et sécurité token.
- Évaluer stockage objet, domaines personnalisés, SaaS multi-tenant et abonnement seulement quand le modèle commercial et l’hébergement sont confirmés.

## Décisions techniques proposées

1. Conserver le monolithe modulaire Express et les entrées client/SSR séparées; pas de migration React/routeur.
2. Réutiliser MySQL et `mysql2/promise`, avec migrations SQL numérotées/checksumées; pas de nouvel ORM.
3. Garder les données SEO EN/FR locales pendant le premier palier; construire une synchronisation explicite plutôt qu’un basculement silencieux vers SQL.
4. Séparer contenu public, données métier SQL et médias privés/publics avec des permissions distinctes.
5. Préparer l’isolation tenant dans l’architecture et les nouvelles APIs, sans migration généralisée tant que la portée SaaS n’est pas décidée.
6. Ne pas créer de tables d’abonnement ni de paiements en ligne avant validation commerciale, juridique/comptable et prestataire.

## Vérifications exécutées

- `npm test` : **79 tests passés, 0 échec** (Node 22 local); warnings Node `MODULE_TYPELESS_PACKAGE_JSON` présents lors du chargement ESM.
- `npm run lint` : **échec**, 40 erreurs ESLint. Elles portent principalement sur `import/no-unresolved` (résolution des modules depuis la configuration web) et `no-undef` pour `process`/`Buffer` dans `admin-server.js`. Ces erreurs n’ont pas été corrigées en Phase A; leur caractère préexistant n’a pas été comparé à un commit de référence.
- `npm run build` : **réussi** (build client et SSR). Le générateur a annoncé 27 pages sitemap, 31 tours, 8 destinations, 8 articles et 47 images. Vite signale des imports statiques/dynamiques mixtes qui empêchent certains découpages de chunks, sans faire échouer le build.
- Les trois premières tentatives Bash étaient des échecs de démarrage de Git Bash (`add_item ... errno 1`) avant exécution npm; elles ne sont pas des échecs de code.
- Non exécuté : `db:migrate`, `db:health`, tests contre MySQL, tests email réels, import classeur, visite production, Lighthouse/PageSpeed et inspection navigateur.

## Fichiers de Phase A

- [Architecture cible](architecture-cible.md)
- [Modèle de données proposé](data-model.md)
