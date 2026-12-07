# DiscordBotInactif

Bot Discord qui liste les membres du serveur qui **n'ont jamais envoyé de message**.

## Fonctionnement

- La commande `/inactifs` ne marche que dans le salon configuré (`CHANNEL_ID`). Par défaut, elle est réservée aux membres qui ont la permission *Gérer le serveur*.
- Le bot lit l'historique de tous les salons textuels qu'il peut voir : salons texte, annonces, chats des salons vocaux, fils actifs et fils publics archivés, forums.
- Il note chaque auteur, puis compare avec la liste des membres (les bots sont exclus).
- Il répond avec un résumé (30 mentions au maximum, **sans notifier** les personnes) et un fichier `membres-silencieux.tsv` qui contient la liste complète (pseudo, nom affiché, ID, date d'arrivée), du membre le plus ancien au plus récent.
- Le résultat est enregistré dans `data/state.json`. Les scans suivants ne lisent que les **nouveaux** messages, ce qui les rend rapides. Pendant que le bot tourne, il note aussi en direct les personnes qui écrivent.
- `/inactifs complet:True` repart de zéro et relit tout l'historique.

> Limites : un message supprimé avant le scan ne compte pas. Les salons que le bot ne peut pas lire sont signalés dans la réponse. Les fils privés archivés ne sont pas lus. Parler uniquement en vocal ne compte pas comme « avoir parlé ».

## Utilisation sans rien installer (GitHub Actions) — recommandé

Le scan tourne sur les serveurs de GitHub et le résultat est posté dans le salon. Pas besoin de Node sur votre PC.

1. Faites les étapes 1 et 2 de l'installation ci-dessous (intent + invitation du bot).
2. Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**
   - Name : `DISCORD_TOKEN`
   - Secret : le token de votre bot
3. Onglet **Actions** → *Lister les membres inactifs* → **Run workflow**.
   Au bout de quelques minutes, le résultat apparaît dans le salon configuré.
   - Le champ **salon** permet de choisir où poster (ID du salon : clic droit sur le salon → *Copier l'identifiant*, après avoir activé le *Mode développeur* dans Paramètres → Avancés).
   - Pour changer le salon par défaut : Settings → Secrets and variables → Actions → onglet **Variables** → `CHANNEL_ID`.
   - ⚠️ Les salons liés à un jeu (ex. chat de guilde World of Warcraft) refusent les messages de bots (erreur 20062) : choisissez un salon Discord classique.

Dans ce mode, la commande `/inactifs` n'est pas disponible : elle demande que le bot tourne en continu. Il suffit de relancer le workflow chaque fois que vous voulez une liste à jour.

## Résumé des conversations (GitHub Actions)

Le workflow **Résumé des conversations** lit les messages des X dernières heures, les fait résumer par Claude (API Anthropic) et poste le résumé dans un salon.

Mise en place (une seule fois) :
1. Portail développeur Discord → *Bot* → activez **Message Content Intent**. Sans lui, le bot ne voit pas le texte des messages.
2. Créez une clé API sur https://platform.claude.com (*API Keys*). L'utilisation est payante, au nombre de tokens.
3. GitHub → Settings → Secrets and variables → Actions :
   - onglet *Secrets* : `ANTHROPIC_API_KEY` = la clé ;
   - onglet *Variables* (facultatif) : `SUMMARY_SOURCE_ID` = salon à résumer, `SUMMARY_CHANNEL_ID` = salon où poster.

Ensuite : Actions → *Résumé des conversations* → **Run workflow** et choisissez le nombre d'heures. Laissez « salon_source » vide et sans variable pour résumer tous les salons lisibles.

Pour un résumé automatique chaque jour, décommentez le bloc `schedule` dans `.github/workflows/resume.yml`.

> Le texte des messages de la période est envoyé à l'API Anthropic pour produire le résumé. Le résumé ne notifie personne. Le journal du workflow affiche seulement le nombre de messages, jamais leur contenu.

## Installation

1. **Portail développeur** (https://discord.com/developers/applications → votre application → *Bot*) :
   - activez **Server Members Intent** (obligatoire) ;
   - régénérez le token si celui-ci a été partagé quelque part (*Reset Token*).
2. **Inviter le bot** sur le serveur (permissions *Voir les salons*, *Envoyer des messages*, *Intégrer des liens*, *Joindre des fichiers*, *Lire l'historique des messages*) :
   ```
   https://discord.com/oauth2/authorize?client_id=1578773403282706603&scope=bot+applications.commands&permissions=117760
   ```
   Pour qu'il lise *tous* les salons, donnez-lui accès aux salons privés (ou un rôle qui les voit).
3. **Lancer le bot en continu** (optionnel, donne accès à `/inactifs`, demande Node.js 18 ou plus récent) :
   ```bash
   npm install
   cp .env.example .env   # puis collez votre token dans DISCORD_TOKEN
   npm start
   ```
4. Dans le salon configuré, tapez `/inactifs`.

Le bot doit tourner en continu (PC allumé, VPS, Raspberry Pi…) pour répondre aux commandes.
