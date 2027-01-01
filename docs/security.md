# Sécurité — état et garde-fous

**Phase B — première tranche, 1 janvier 2027.** Ce document décrit l’implémentation constatée et ce qui reste nécessaire avant de déclarer l’application multi-tenant ou prête à traiter des données réelles en SaaS. Il ne constitue pas une certification de production.

## État constaté

- L’admin est servi par Express et utilise un cookie de session signé HMAC, `HttpOnly`, `SameSite=Strict`, avec `Secure` si Express considère la requête sécurisée. Les modifications API exigent `X-Admin-Request: 1`; les routes appliquent des permissions côté serveur.
- Les mots de passe SQL staff sont vérifiés avec scrypt. Un compte de secours `ADMIN_USER` / `ADMIN_PASSWORD` peut aussi authentifier l’admin sans `staff_users`.
- Les permissions sont calculées depuis les rôles codés dans `server/auth/staff.js`. Il n’existe pas encore de memberships utilisés par le runtime.
- Le limiteur d’échecs de connexion de `admin-server.js` est une `Map` dans un processus Node. Il ne partage pas l’état entre plusieurs workers/redémarrages.
- L’écriture d’audit est tentée après certaines actions, mais `audit()` capture ses erreurs; certaines mutations peuvent donc réussir même si la trace d’audit ne s’écrit pas.
- Les entités métier existantes ne sont pas scoppées par tenant. Les rôles ne sont pas une isolation organisationnelle.
- Le dump fourni contient des lignes de données et doit être traité comme confidentiel. Ne pas le committer, le joindre à un ticket public ou le transmettre à un service externe sans autorisation explicite.

## Fondations ajoutées dans cette tranche

`server/migrations/012_tenant_foundation.sql` définit une table `tenants` et une table `staff_memberships`. Lorsqu’elle est exécutée, elle crée idempotemment l’organisation initiale `yassine-travel` et rattache les comptes présents dans `staff_users` à cette organisation, en conservant uniquement les rôles supportés par le code.

Cette migration n’ajoute pas de `tenant_id` aux données CRM, réservations, finances, flotte, outbox ou contenus. Le runtime ne lit pas encore `staff_memberships`. **Elle ne permet pas de créer une seconde organisation ni de revendiquer l’isolation SaaS.** Les tests de cette tranche vérifient la structure additive de la migration, pas des requêtes d’isolation en base.

## Règles de secrets et de données

- Conserver `DATABASE_URL`, `DB_PASSWORD`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, identifiants SMTP et tokens uniquement dans la configuration secrète de l’hébergeur. `.env.example` reste vide d’identifiants.
- Définir explicitement un `ADMIN_SESSION_SECRET` aléatoire et dédié avant mise en production; ne pas dépendre du secret dérivé de `ADMIN_USER:ADMIN_PASSWORD`.
- Activer TLS (`DB_SSL=true`) pour les connexions DB distantes seulement lorsque le certificat/CA est configuré et vérifié. Pour une DB locale à l’hébergeur, suivre le mode TLS pris en charge par cet hébergement.
- Ne jamais stocker de numéro de carte, CVV, PIN ou secret de paiement. Garder uniquement références et statuts non sensibles retournés par un prestataire.
- Ne pas journaliser mots de passe, cookies, tokens, payloads complets de formulaire, informations personnelles inutiles ou données privées de clients.
- Les documents privés ne doivent pas être placés dans les assets publics ou servis sans contrôle d’autorisation.

## Conditions requises avant d’autoriser plusieurs tenants

1. Établir la version réellement déployée et vérifier la source de vérité SQL. Comparer les tables du dump, les migrations du dépôt et `schema_migrations`; ne pas importer le dump pour résoudre un écart.
2. Authentifier un utilisateur à travers un membership actif et calculer son tenant côté serveur. Un tenant reçu dans le corps, query string ou header ne doit jamais être pris comme autorité.
3. Ajouter `tenant_id NOT NULL` et index/contraintes composées aux entités métier, avec backfill contrôlé vers le premier tenant et stratégie de reprise.
4. Scoper chaque `SELECT`, `UPDATE`, `DELETE`, recherche, export, fichier et tâche asynchrone au tenant d’après la session, y compris les modules transversaux et les rapports.
5. Ajouter des tests d’intégration MySQL/MariaDB isolée : utilisateur A ne lit, modifie, supprime ni n’exporte aucune ligne de B; vérifier aussi jobs, pièces jointes, outbox et cas d’IDs devinables.
6. Rendre les actions sensibles auditées de façon fiable/transactionnelle, avec un tenant dans chaque événement et des métadonnées minimales.
7. Évaluer les migrations et tests contre la version DB réellement retenue. Ne pas se fonder sur un test statique seul pour prouver les clés étrangères, contraintes ou isolation.

## Vérification sécurité locale

- `npm test` contient les tests d’authentification existants et le test de la migration 012.
- Aucun test multi-tenant HTTP/DB n’est revendiqué; il n’existe pas encore de tenant isolation runtime.
- Ne lancer `npm run db:migrate` que sur une base de test jetable ou un staging restauré et identifié, après vérification de la version et du checksum; ne pas exécuter contre la base distante par défaut.
