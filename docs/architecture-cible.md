# Architecture cible proposée

**Phase B — fondation additive locale, 1 janvier 2027.** Cette architecture conserve la stack réelle du dépôt et vise une évolution progressive, sans migration de moteur ni réécriture du site public. La migration 012 définit `tenants` et `staff_memberships`, mais n’a pas été exécutée; le runtime reste mono-organisation et aucune isolation tenant n’est activée.

## Principes

- Le monolithe modulaire Express reste l’unité de déploiement à court terme.
- Le site public conserve React/Vite, SSR, routes EN/FR, slugs et sitemaps existants.
- MySQL reste le stockage SQL, `mysql2/promise` l’accès DB, et les migrations SQL numérotées/checksumées restent explicites.
- Les décisions de réservation/prix, l’authentification, les permissions et la validation demeurent côté serveur.
- Le contenu marketing/SEO, les opérations CRM, les fichiers médias et les notifications gardent des responsabilités séparées.
- Les migrations, exports et changements production exigent snapshot/backup préalable et vérification staging; aucune migration ne doit être automatique au démarrage.

## Vue logique

```mermaid
flowchart LR
  Visitor[Visiteur EN / FR] --> Public[Site public React + Vite]
  Public --> SSR[Express SSR et routes publiques]
  Public --> PublicAPI[API publique Express]
  Staff[Membre équipe] --> AdminUI[Interface admin séparée]
  AdminUI --> AdminAPI[API admin Express]
  SSR --> SEO[Contenu statique EN / FR + SEO]
  AdminAPI --> Auth[Session signée + permissions côté serveur]
  PublicAPI --> Validate[Validation, normalisation, rate limit, idempotence]
  Auth --> Domain[Modules métier]
  Validate --> Domain
  Domain --> SQL[(MySQL)]
  AdminAPI --> Content[Overrides CMS + médias]
  Content --> SSR
  Domain --> Outbox[Outbox notifications SQL]
  Outbox --> Worker[Worker périodique / cron]
  Worker --> SMTP[SMTP]
  Files[Stockage médias/document privé] --> Domain
  Observe[Logs / santé / alertes] -.-> SSR
  Observe -.-> AdminAPI
  Observe -.-> Worker
```

## Modules et limites

### Site public

- Pages et données éditoriales bilingues restent sous `apps/web/src/data` initialement.
- Les pages reçoivent leur contenu depuis le rendu serveur et les overrides CMS validés.
- URL/canonical/hreflang/sitemap sont dérivés de la table de routes actuelle; leurs chemins restent stables.
- Les formulaires soumettent à l’API; le succès affiché suit l’écriture SQL.

### API et domaine

- `server/routes/public-leads.js`, `server/routes/public-quotes.js` et les routes `admin-server.js` restent les adaptateurs HTTP.
- Les liens publics de devis réutilisent les proformas émises : token opaque hashé, expiration 1–30 jours (7 par défaut), révocation, limiteur SQL, page noindex/no-store et acceptation auditée/idempotente. Aucun coût interne ou marge n’est projeté.
- L’acceptation d’un devis ne vaut pas réservation confirmée; création/confirmation de booking nécessite les informations opérationnelles et le workflow dédiés.
- Les modules `server/modules/*` portent les règles métier transactionnelles et les accès SQL.
- L’identité/organisation autorisée doit être dérivée de la session côté serveur, jamais d’un `tenant_id` reçu comme autorité par le navigateur.
- Distinguer strictement lead, quote/proforma, booking, invoice et payment; transitions validées et historisées.

### Persistance et contenu

- MySQL reste le stockage relationnel opérationnel du dépôt; garder les migrations SQL numérotées explicites et ne jamais inférer l’état live à partir du dump seul. Les montants utilisent `DECIMAL`/arithmétique exacte et conservent devise/règle applicable.
- Le runtime admin examiné utilise un fichier d’overrides JSON. Le dump fourni contient aussi un CMS SQL (`cms_entries`, `cms_translations`, `cms_relations`, `cms_revisions`) absent des migrations du dépôt. Garder ces deux constats séparés jusqu’à ce que l’origine, le déploiement, le schéma `schema_migrations` et le code live soient recoupés; ne pas adopter ou importer le CMS SQL à l’aveugle.
- Les fichiers publics existants peuvent rester sous `apps/web/public/images`.
- Les documents privés futurs ne doivent pas être exposés sous `dist/` ou `/uploads` public; utiliser un stockage privé et des URLs temporaires autorisées.
- Le magasin CMS JSON n’est durable que si son emplacement serveur est sauvegardé et compatible avec la topologie de déploiement. À long terme, comparer ses usages avec les tables CMS SQL du dump avant de choisir une source d’autorité; ne supprimer ni fusionner aucune donnée durant cette réconciliation.

### Notifications et tâches

- L’insertion métier et l’événement outbox se font dans la même transaction.
- Un exécuteur périodique fiable prend l’outbox avec lease, retry borné et état terminal; le scheduler et son monitoring sont à confirmer auprès de l’hébergement.
- Les logs ne contiennent ni secrets, ni données carte, ni informations personnelles superflues. Les erreurs stockées restent des codes sûrs.

### Authentification et multi-tenant

- Le rôle actuel est un rôle staff global pour une organisation unique; ce n’est pas encore une autorisation par organisation.
- La migration 012 ajoute uniquement les tables `tenants` et `staff_memberships`, avec le premier tenant `yassine-travel` et le rattachement initial des comptes staff lors de son exécution. Elle n’est pas encore appliquée et aucun endpoint ou module ne consomme ces memberships.
- Les entités métier existantes ne sont pas scoppées par tenant; la fondation n’autorise pas encore un deuxième tenant. Toute activation attendra la portée de toutes les opérations et des tests d’isolation DB/API.
- Pour MySQL, l’isolation se fera d’abord au niveau applicatif, avec requêtes obligatoirement scoppées et contraintes composées/transactions; une politique PostgreSQL RLS n’est pas applicable sans changer le moteur, décision hors scope.
- Ne pas créer de faux comptes métier ou migrer des clients réels en phase de conception.

## Déploiement et exploitation

- Garder le déploiement Node/Express/SSR indiqué par `server.js`; confirmer le mode réel Hostinger/Passenger avant d’adapter les scripts.
- Configurer secrets exclusivement sur l’environnement hébergé; ne pas recopier des valeurs de production dans `.env.example`.
- Séparer la release code des opérations SQL : backup, validation préflight, migration manuelle autorisée, smoke tests, surveillance, rollback applicatif compatible.
- Définir les backups SQL avec rétention et restore drill; les backups `content/overrides.json` ne couvrent pas SQL ni les uploads hors dépôt.
- Ajouter alertes pour base inaccessible, worker en retard, outbox terminale et erreurs SSR; `GET /healthz` existe déjà mais ne remplace pas une supervision.

## Plan non destructif par paliers

1. **Inventaire staging (sans écriture)** : identifier version déployée, MySQL/version, migrations enregistrées, tables, job outbox et sauvegardes. Masquer credentials.
2. **Sauvegarde et restauration de preuve** : prendre une sauvegarde cohérente puis la restaurer dans une base isolée; ne pas toucher à la production.
3. **Parcours demande** : ajouter preuve d’intégration DB pour inquiry/transfert/newsletter, idempotence, échec SMTP conservant lead et retry contrôlé.
4. **Fondations d’accès** : documenter permissions/audit existants, fermer l’écart d’authentification/limiteur seulement après vérification code/runtime et tests ciblés.
5. **Modèle de devis/réservation** : versionner explicitement le devis et ses lignes/snapshots, lier à lead/customer puis conversion idempotente vers booking; maintenir les parcours legacy.
6. **Catalogue progressif** : réconcilier tour ID public stable avec produits opérationnels et traductions; garder fallback statique, vérifier le rendu, URLs, canonical, hreflang et sitemap.
7. **SaaS conditionnel** : la fondation tenant additive (migration 012) est définie mais non appliquée; confirmer la décision commerciale et le préflight DB avant son exécution. Concevoir ensuite la portée des tables métier et le backfill historique, puis tester une isolation tenant complète en staging avant toute donnée réelle.
8. **Livraison** : tests, lint, build, parité routes, inspection visuelle mobile, tests SEO et revue diff; déploiement et migration production restent des opérations explicitement autorisées distinctes.

## Risques et décisions à garder ouvertes

- **MySQL ou PostgreSQL :** conserver MySQL; une migration de moteur multiplie les risques et n’est pas justifiée par le code observé.
- **Multi-tenant :** modèle prêt à évoluer, mais ne pas ajouter les colonnes avant une décision de produit et stratégie de conversion des tables existantes.
- **Catalogue SQL :** l’état opérationnel ne remplace pas le contenu SEO; prévoir une synchronisation explicite plutôt qu’une double source opaque.
- **CMS sur fichier :** acceptable pour la situation actuelle si durable et sauvegardé; nécessite réévaluation si plusieurs instances ou plusieurs tenants.
- **Factures/taxes :** les tables existent, mais paramètres et numérotation officielle doivent être confirmés avec comptabilité avant activation réelle.
- **Stockage privé / emails / scheduler :** dépendances hébergeur à confirmer; pas de fournisseur nouveau choisi en Phase A.

## Ce qui n’est pas dans cette phase

Aucune modification de code applicatif, aucune installation, aucune migration exécutée, aucun changement de fournisseur, aucun changement d’URL, aucune donnée de démo et aucun déploiement. La migration 012 et son test statique existent dans le dépôt; la DB n’a pas été touchée.
