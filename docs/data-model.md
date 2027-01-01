# Modèle de données proposé

**Statut :** proposition Phase A, actualisée le 1 janvier 2027 après l’ajout de la fondation Phase B. Les migrations existantes et les définitions de schéma du dump fourni ont été examinées. Le dump contient des données, mais leur contenu métier n’a pas été analysé ni intégré dans le modèle; ce document ne certifie pas l’état d’une base distante. La migration 012 définit maintenant `tenants` et `staff_memberships`, mais elle n’a pas été exécutée et le runtime ne les utilise pas encore.

## Règles de conception

- MySQL et InnoDB restent le moteur cible à court terme.
- Réutiliser les entités existantes et leurs clés; éviter de recréer un second CRM ou une seconde finance.
- Les identifiants internes numériques restent internes; les APIs exposent `public_id` aléatoires.
- Utiliser UTC pour timestamps techniques; garder les dates métier (jour de transfert/voyage) en `DATE`/heure locale avec timezone explicite, actuellement `Africa/Casablanca`.
- Montants exacts `DECIMAL`, devise conservée et devise MAD actuelle explicitement documentée; aucune donnée de carte.
- JSON sert aux métadonnées flexibles ou snapshots immuables, pas à remplacer les relations métier.
- L’historique des statuts et l’acteur sont conservés pour demandes, réservations et opérations sensibles.

## Inventaire actuel et rôle observé

| Entité SQL existante | Rôle / relations observées |
|---|---|
| `staff_users` | Comptes du personnel, hash scrypt, rôle global; cible de `assigned_to` et de nombreux `created_by`/`updated_by` |
| `customers` | Contacts métier; parent facultatif des leads, proformas, invoices et bookings |
| `leads` | Demandes et clics WhatsApp; lien customer facultatif, source/locale/status, idempotence, assignation et métadonnées |
| `transfer_requests` | Détails transport reliés à un lead |
| `lead_events` | Historique d’événement/statut de lead |
| `newsletter_subscribers` | Abonnés, consentement, source et désinscription |
| `notification_outbox` | Événements email reliés à lead ou newsletter, état/attempt/lease |
| `audit_events` | Acteur et action sur entité; JSON d’audit limité |
| `rate_limit_buckets` | Limiteur persistant partagé |
| `tour_products` | Produit opérationnel avec ID de tour statique, prix de base/devise/capacité/zone et métadonnées |
| `bookings` | Réservation liée à produit, customer et lead; statut, dates, party, montant, lieux, idempotence |
| `booking_travelers` | Voyageurs d’une réservation |
| `booking_status_history` | Transitions de réservation et acteur |
| `booking_resource_locks`, `booking_resources` | Synchronisation et affectation de ressources par réservation |
| `fleet_vehicles`, `fleet_maintenance` | Véhicules/maintenance; données seedées par la migration versionnée |
| `proformas`, `proforma_lines` | Proformas et lignes, prix/taxe/coût/marge/prestation selon migrations 008/011 |
| `tax_rule_versions` | Versions de règles fiscales |
| `invoices`, `invoice_lines` | Factures et snapshot; relation proforma/customer/règle fiscale |
| `payments` | Écritures paiement/remboursement attachées à invoice; référence et méthode, pas de carte |
| `schema_migrations`, compteurs | Contrôle d’application/checksum et numérotation transactionnelle |

Le contenu catalogue EN/FR et les contenus du site restent principalement dans les fichiers sources selon le runtime audité. Le dump fourni révèle en plus un CMS relationnel non présent dans les migrations du dépôt : `cms_entries`, `cms_translations`, `cms_relations`, `cms_revisions`. Le dump inclut également des tables WordPress `wp_*`; aucun raccord actuel de ces tables au runtime Node n’a été établi. La présence dans un export ne prouve ni usage courant ni compatibilité/migration contrôlée.

### CMS SQL présent dans le dump fourni (non réconcilié)

| Entité observée dans le dump seulement | Rôle suggéré par les colonnes |
|---|---|
| `cms_entries` | Identité/type/classement d’une entrée (destination, tour, catégorie, service, article ou aéroport); clé métier unique `(type, entry_key)` dans l’export |
| `cms_translations` | Paire entrée/langue, JSON de brouillon et version publiée, numéro de version et horodatage |
| `cms_relations` | Relations typées entre entrées avec position, par exemple tour/destination/catégorie et article/destination |
| `cms_revisions` | Historique JSON versionné d’une entrée et d’une langue |

Le dump est daté et cible MariaDB 12.3.4 selon son en-tête. Les quatre tables ne sont pas définies par `server/migrations/*.sql`; le code `admin-server.js` examiné utilise actuellement un magasin `overrides.json`. Avant toute action, comparer les migrations `schema_migrations`, le code effectivement déployé et l’origine de ces tables. Ne pas importer le dump dans la DB applicative, supprimer les tables ou basculer le CMS vers SQL sur la seule base de ce fichier.

```mermaid
erDiagram
  CMS_ENTRIES ||--o{ CMS_REVISIONS : historise
  CMS_ENTRIES ||--o{ CMS_TRANSLATIONS : traduit
  CMS_ENTRIES ||--o{ CMS_RELATIONS : source_ou_cible
```

> Le schéma de l’export montre des identifiants `from_id`/`to_id`; il ne suffit pas à prouver que les contraintes de clé étrangère sont effectivement imposées en base. Les tables CMS du diagramme sont donc séparées de l’ERD applicatif migré ci-dessus.

## Fondation tenant ajoutée en Phase B (non exécutée)

| Nouvelle table définie dans `server/migrations/012_tenant_foundation.sql` | Champs et invariants |
|---|---|
| `tenants` | `id`, `public_id`, `slug`, `name`, `status`, timestamps; unicité du `public_id` et du `slug`; état limité à `active`/`suspended` |
| `staff_memberships` | Références restrictives vers `tenants` et `staff_users`, rôle limité à la liste supportée, état actif; unicité `(tenant_id, staff_user_id)` |

La migration crée au premier passage le tenant `yassine-travel` et rattache les comptes SQL staff existants. Cette fondation est additive et ne modifie aucune table métier. Elle n’a pas été appliquée à une base; les memberships ne sont pas lus par l’authentification ni les routes. Aucune isolation tenant n’est donc actuellement garantie.

```mermaid
erDiagram
  TENANTS ||--o{ STAFF_MEMBERSHIPS : autorise
  STAFF_USERS ||--o{ STAFF_MEMBERSHIPS : rejoint
```

## ERD de l’existant vérifié

```mermaid
erDiagram
  STAFF_USERS ||--o{ LEADS : assigne
  STAFF_USERS ||--o{ BOOKINGS : cree_ou_modifie
  STAFF_USERS ||--o{ AUDIT_EVENTS : agit
  CUSTOMERS o|--o{ LEADS : correspond
  CUSTOMERS o|--o{ BOOKINGS : voyageur_principal
  CUSTOMERS ||--o{ PROFORMAS : recoit
  CUSTOMERS ||--o{ INVOICES : facture
  LEADS ||--o| TRANSFER_REQUESTS : details_transfert
  LEADS ||--o{ LEAD_EVENTS : historique
  LEADS o|--o{ BOOKINGS : convertit_en
  LEADS o|--o{ PROFORMAS : demande_associee
  LEADS ||--o{ NOTIFICATION_OUTBOX : declenche
  NEWSLETTER_SUBSCRIBERS ||--o{ NOTIFICATION_OUTBOX : declenche
  TOUR_PRODUCTS ||--o{ BOOKINGS : concerne
  BOOKINGS ||--o{ BOOKING_TRAVELERS : comprend
  BOOKINGS ||--o{ BOOKING_STATUS_HISTORY : historise
  BOOKINGS ||--o{ BOOKING_RESOURCES : affecte
  FLEET_VEHICLES ||--o{ FLEET_MAINTENANCE : entretient
  PROFORMAS ||--|{ PROFORMA_LINES : detaille
  PROFORMAS ||--o| INVOICES : convertit
  INVOICES ||--|{ INVOICE_LINES : fige
  INVOICES ||--o{ PAYMENTS : regle
  TAX_RULE_VERSIONS ||--o{ INVOICES : calcule
```

> Le diagramme simplifie certains chemins d’accès; les définitions exactes et contraintes font autorité dans `server/migrations/*.sql`.

## Proposition logique cible — sans migration immédiate

### Organisation et accès (conditionnel au produit SaaS)

- `tenants(id, public_id, name, status, created_at, updated_at)` — structure définie par la migration 012; exécution et activation non effectuées.
- `staff_memberships(tenant_id, staff_user_id, role, active, created_at)` — structure définie par la migration 012; le runtime ne la consulte pas.
- `roles`/`permissions` — rester simple au MVP; les rôles actuels codés en permissions peuvent être versionnés plutôt que dupliqués en table si les besoins restent fixes.
- `tenant_settings(tenant_id, default_language, currency, timezone, branding, reservation settings)` — colonnes normalisées pour clés requêtées, JSON limité aux préférences flexibles.

**Important :** ne pas ajouter `tenant_id` au schéma existant avant d’avoir établi une règle de migration sûre. Pour la cible, toute table opérationnelle porte une clé tenant non nulle, les références utilisent idéalement des contraintes composées `(tenant_id, entity_id)`, et les tests prouvent l’isolation de chaque endpoint/export/job/fichier. Ne pas faire confiance au tenant envoyé par le client.

### Modèle prospect/client et activité

- Réutiliser `customers`, `leads`, `lead_events`; ajouter éventuellement `lead_activities` pour notes/tâches/suivis structurés seulement si le modèle actuel `lead_events` n’est pas suffisant.
- Garder coordonnées client centralisées; les snapshots historiques explicites restent dans les documents légaux lorsqu’ils sont émis.
- Conserver `transfer_requests` pour les champs propres au transfert, et ajouter une relation service quand une demande multi-prestations est réellement requise.
- Capturer la source, page, locale, campagne consentie avec rétention limitée; éviter l’User-Agent/IP ou autres données sans besoin précis.

### Catalogue/publication

- Garder `tour_products` lié par `static_tour_id` et ajouter progressivement des tables ciblées : `tour_translations(product_id, locale, title, description, slug...)`, `itinerary_days`, `itinerary_stops`, `service_variants` et `pricing_rules` datées uniquement lorsque les fonctionnalités sont définies.
- Ajouter `media_assets` comme métadonnées SQL (tenant, storage key, mime, taille, visibilité, droits, alt EN/FR); les fichiers eux-mêmes résident en stockage approprié.
- Ne pas recopier textes statiques à l’identique dans une nouvelle table tant qu’une stratégie de réconciliation/fallback et une source d’autorité ne sont pas définies.

### Devis et réservation

- Le schéma a `proformas` et lignes; la migration additive 013 ajoute `quote_public_links` pour le partage client d’une proforma émise, sans introduire une seconde entité de devis.
- `quote_public_links` référence une proforma et conserve uniquement un identifiant public, le hash SHA-256 du bearer token, dates d’expiration/révocation/acceptation et l’acteur créateur. Le token brut est transmis une seule fois à l’émetteur.
- La consultation publique applique une projection explicite de champs autorisés; coûts directs, marges, informations de véhicule et notes internes restent exclus. La page est `noindex`/`no-store` et le token ne figure pas dans les logs applicatifs.
- L’acceptation vérifie expiration, révocation et statut, enregistre une seule acceptation avec audit et reste idempotente. Elle ne confirme/crée pas de booking car les proformas ne fournissent pas toujours dates globales, voyageurs et données opérationnelles requises.
- La migration 013 est additive, versionnée, et non appliquée. Les versions de devis et la conversion explicite vers booking restent des évolutions distinctes.
- Cible proposée à évaluer plus tard : versionnement explicite des proformas/items, puis `bookings`, `booking_travellers`, `booking_services`/service legs.
- Les items/version émis conservent snapshots de description, quantité, devise, unité, prix, taxe, remise, coût/marge privés et totaux; les champs internes ne sont jamais exposés à la route publique.
- Réutiliser le statut/history actuel des bookings, en clarifiant `draft`, `provisional`, `confirmed`, `in_progress`, `completed`, `cancelled` avec règles de transition et date auditée.

### Prestataires, ressources et opérations (P1 conditionnel)

- Évaluer `suppliers`, `supplier_services`, `accommodations`, `activities`, `drivers`, `vehicle_documents` seulement au moment du parcours d’affectation.
- Remplacer graduellement `resource_type/resource_key` opaque par des références typées pour ressources critiques, sans casser les locks et bookings existants.
- Les indisponibilités et ressources affectées doivent empêcher les chevauchements en transaction; documents privés restent servis par autorisation et URL de courte durée.

### Paiements et documents

- Conserver `invoices`, `invoice_lines`, `payments` et snapshots actuels; ne jamais stocker de données carte.
- Cible éventuelle `payment_events` / `refunds` si prestataire intégré, contenant seulement fournisseur, référence, état, devise, montants, timestamps et payload nettoyé/minimal.
- Ne pas ajouter de flux de paiement récurrent ni facturation SaaS sans choix de prestataire, validation légale/comptable et règles de remboursement.
- La génération PDF devra stocker document/metadata et empreinte versionnée; l’URL privée sera temporaire et contrôlée.

### Notifications et audit

- Garder l’outbox SQL comme frontière transactionnelle; considérer `email_events` séparé seulement si historique client visible/diagnostic impose plus que l’état d’outbox.
- Compléter l’audit à l’endroit de chaque mutation sensible et conserver acteur, tenant, type/id de l’objet, action et informations non sensibles.
- Éviter les payloads JSON contenant des doublons de données personnelles; transmettre au worker la donnée strictement nécessaire.

## Parcours relationnel recommandé

```text
Lead public
  ├─ 0..1 Customer correspondant (déduplication contrôlée)
  ├─ 0..1 TransferRequest si transfert
  ├─ 1..n LeadEvents
  ├─ 0..n Quote/Proforma + QuoteVersions + Items
  └─ 0..n Booking après action/acceptation explicite
       ├─ 1..n BookingTravellers
       ├─ 1..n BookingServices / ressources affectées
       ├─ historique des statuts
       └─ 0..n paiements/références via facture ou transaction
```

## Plan de migration additive/non destructif

1. **Préflight lecture seule :** relever version MySQL, `schema_migrations`, contraintes/index/tables, volumes et encodage sur l’environnement visé; obtenir une sauvegarde/restauration validée en staging. Aucune commande de migration en Phase A.
2. **Cartographie legacy :** inventaire des données et formulaires; confirmer unicité client et signification des statuts. Ne pas corriger ou dédupliquer automatiquement des données.
3. **Migration additive d’abord :** nouvelles tables/colonnes NULL ou défaut neutre, index ajoutés de manière compatible; aucune suppression/renommage/retype et aucun changement de moteur.
4. **Double lecture/écriture uniquement si nécessaire :** règles explicites et idempotentes, journaux de comparaison sans données personnelles; ne pas faire de double écriture implicite entre CMS JSON et SQL.
5. **Backfill contrôlé :** dry-run, mapping stable, compte avant/après, collisions en rapport, transaction/batches rejouables et sauvegarde testée. Aucune donnée client réelle en fixtures ou Git.
6. **Activation derrière feature flag :** activer staging et tester routes EN/FR, SEO, isolation, transactions, performance et rollback applicatif.
7. **Retrait éventuel :** seulement après période de stabilité et décision/validation explicites; une suppression de colonne/données ou changement d’URL sort du plan non destructif.
8. **Multi-tenant :** isoler chaque ligne existante dans l’organisation Yassine Travel uniquement après approbation produit; tester qu’un second tenant synthétique n’accède à aucune donnée de l’autre avant tout usage réel.

## Questions de décision non bloquantes pour cette proposition

- Le futur produit doit-il gérer plusieurs agences au lancement ou l’usage de Yassine Travel seul reste-t-il la cible du MVP ?
- Le document commercial client doit-il être nommé et modélisé « devis », « proforma », ou les deux selon un workflow validé par la comptabilité ?
- Quelles règles de prix et d’acompte sont réellement pratiquées (par personne, véhicule, saison, durée de validité) ?
- Les fournisseurs, chauffeurs et guides doivent-ils avoir des comptes, ou restent-ils des fiches internes ?

Ces choix sont nécessaires avant la Phase B/C/D correspondante, mais ne changent pas le constat actuel.
