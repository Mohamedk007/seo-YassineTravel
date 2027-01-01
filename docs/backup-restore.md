# Sauvegarde et restauration — MySQL/MariaDB

**État :** procédure proposée, non exécutée. Le dépôt ne prouve pas qu’une sauvegarde automatique ou une rétention sont configurées chez l’hébergeur. Le dump SQL fourni n’est pas considéré comme une sauvegarde validée ni comme preuve de la base actuellement utilisée.

## Périmètre à sauvegarder

1. Base SQL complète de l’application (structure, données, triggers/routines/events si réellement utilisés) à l’aide du mécanisme pris en charge par l’hébergement.
2. `content/overrides.json`, le dossier `content/backups/` utile à la reprise éditoriale et `content/uploads/` si ces fichiers ne sont pas déjà restaurables depuis Git ou une autre sauvegarde.
3. Code/source dans Git et version de release déployée.
4. Inventaire séparé des variables nécessaires au redémarrage. Les valeurs de secrets restent dans le gestionnaire de secrets de l’hébergeur; ne pas les mettre dans le dump ou dans le même dépôt.

La fréquence, durée de conservation, chiffrement et objectifs RPO/RTO doivent être définis avec l’équipe et l’hébergeur. Rien dans le dépôt ne permet d’affirmer qu’un rythme particulier est déjà actif.

## Avant une sauvegarde

- Identifier explicitement l’environnement et le nom de DB, sans copier de mot de passe dans la commande, le terminal ou les logs.
- Confirmer moteur/version, timezone, encodage, espace disque et méthode de sauvegarde cohérente (InnoDB; `--single-transaction` pour dump logique si l’outil/hébergeur le supporte).
- Éviter les exports pendant une migration ou une importation en cours.
- Stocker l’archive chiffrée, avec accès minimum et rétention définie; conserver un checksum à côté, pas des données d’accès.
- Garder le dump hors Git, hors assets publics et hors tickets/chat partagés.

## Restauration de contrôle — staging isolé uniquement

1. Créer une base staging vide et un utilisateur DB distinct, avec privilèges minimaux. Ne pas réutiliser les identifiants de production.
2. Vérifier le moteur et la compatibilité. Le dump fourni déclare MariaDB 12.3.4; ne pas supposer qu’il est interchangeable sans validation avec l’instance MySQL configurée dans l’application. Reproduire d’abord la version source ou suivre le plan de conversion validé.
3. Restaurer la sauvegarde dans staging par l’outil officiel de l’hébergeur ou le client du moteur compatible. Vérifier l’environnement cible avant de confirmer l’opération; ne jamais choisir la base de production comme cible de cet exercice.
4. Comparer le nombre de tables, le schéma et les versions de migration attendues. Ne pas traiter les tables CMS SQL du dump comme consommées par le code Node : l’écart avec le CMS JSON courant doit être résolu séparément.
5. Lancer `npm run db:health` avec les variables de staging seulement; confirmer que le résultat est « configured/connected » sans afficher la chaîne de connexion.
6. Démarrer le code correspondant à la sauvegarde; faire des smoke tests non destructifs sur authentification, lecture des demandes, catalogue, réservations et vues financières autorisées. Utiliser des données de test dédiées pour toute écriture et les supprimer suivant la procédure staging.
7. Vérifier que les fichiers CMS et médias nécessaires sont également restaurés; contrôler permissions et URLs sans rendre documents privés accessibles publiquement.
8. Consigner date, opérateur, versions, checksum, temps de restauration, contrôles et erreurs. La restauration n’est validée qu’après lecture fonctionnelle et vérification des relations/contraintes.

## Reprise après incident

- Déclarer l’incident et identifier la dernière sauvegarde saine avant toute écriture corrective.
- Préserver l’état de la base affectée pour investigation; ne pas importer directement un dump par-dessus une DB en service.
- Restaurer d’abord une copie isolée. Comparer les écritures depuis la sauvegarde (RPO réellement perdu), puis décider du cutover avec un responsable habilité.
- Toute restauration ou bascule de production est une action à impact élevé : exige validation explicite, fenêtre, plan de retour arrière et vérification post-opération.
- Après reprise, vérifier les migrations/checksums, l’outbox notification, l’authentification, les parcours publics et les pages SSR/SEO; reprendre les jobs seulement après contrôle des doublons.

## À compléter avant mise en service

- Nom/lieu des sauvegardes opérées par Hostinger, responsabilité et alertes d’échec.
- Fréquence, rétention, chiffrement, contrôle d’accès et durée réelle de restauration.
- Procédure spécifique aux uploads/media et au contenu CMS.
- Version DB de staging/production et stratégie de compatibilité MariaDB/MySQL.
- Résultat daté d’un restore drill; aucune preuve de ce test n’est actuellement enregistrée.
