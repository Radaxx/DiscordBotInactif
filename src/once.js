// Mode « scan ponctuel » : se connecte, scanne, poste le résultat dans le salon, puis s'arrête.
// Utilisé par la GitHub Action (pas besoin d'héberger le bot en continu).
require('dotenv').config();
const { Client, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');
const { scanGuild } = require('./scanner');
const { buildReport, memberNames, hasSpoken } = require('./report');
const stateStore = require('./state');

const { DISCORD_TOKEN, GUILD_ID, CHANNEL_ID, FULL_SCAN, CHECK_USERS } = process.env;
if (!DISCORD_TOKEN || !GUILD_ID || !CHANNEL_ID) {
  console.error('Variables manquantes : DISCORD_TOKEN, GUILD_ID et CHANNEL_ID sont obligatoires.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once('clientReady', async () => {
  let code = 0;
  try {
    console.log(`Connecté en tant que ${client.user.tag}`);
    const guild = await client.guilds.fetch(GUILD_ID);
    const channel = await guild.channels.fetch(CHANNEL_ID);

    // Vérifie avant le scan que le bot pourra poster le résultat.
    const needed = {
      ViewChannel: 'Voir le salon',
      SendMessages: 'Envoyer des messages',
      EmbedLinks: 'Intégrer des liens',
      AttachFiles: 'Joindre des fichiers',
    };
    const perms = channel.permissionsFor(guild.members.me);
    const missing = Object.entries(needed)
      .filter(([flag]) => !perms?.has(PermissionFlagsBits[flag]))
      .map(([, label]) => label);
    if (missing.length) {
      throw new Error(
        `Le bot ne peut pas poster dans #${channel.name} (${CHANNEL_ID}). ` +
          `Permissions manquantes : ${missing.join(', ')}. ` +
          'Modifiez le salon → Permissions → ajoutez le bot (ou son rôle) avec ces permissions.',
      );
    }

    const state = stateStore.load();
    console.log(
      state.lastFullScan
        ? `État précédent chargé : ${state.speakers.size} personnes ayant déjà parlé (scan du ${state.lastFullScan}).`
        : 'Aucun état précédent : scan complet.',
    )
    if (FULL_SCAN === 'true') {
      console.log('Option « complet » cochée : on repart de zéro et on relit tout.');
      state.speakers.clear();
      state.aliases.clear();
      state.lastSeen = {};
    }

    // Mode diagnostic : on suit des membres précis pendant le scan.
    const watch = new Map();
    for (const id of (CHECK_USERS ?? '').split(/[\s,;]+/).filter(Boolean)) {
      const m = await guild.members.fetch(id).catch(() => null);
      if (!m) {
        console.log(`[diagnostic] ${id} : membre introuvable sur le serveur.`);
        continue;
      }
      watch.set(id, { label: `${m.user.tag} (${m.displayName})`, names: new Set(memberNames(m)), found: 0, relayed: 0, member: m });
    }
    if (watch.size && FULL_SCAN !== 'true') {
      console.log('[diagnostic] ⚠️ « complet » n\'est pas coché : seuls les NOUVEAUX messages seront examinés.');
    }

    const result = await scanGuild(guild, state, (t) => console.log(t), watch);
    for (const w of watch.values()) {
      console.log(
        `[diagnostic] ${w.label} : ${w.found} message(s) trouvé(s), ${w.relayed} message(s) relayé(s) à son nom → ` +
          (hasSpoken(w.member, state) ? 'compté comme ayant parlé.' : 'compté comme SILENCIEUX.'),
      );
    }
    state.lastFullScan = new Date().toISOString();
    stateStore.save(state);
    console.log(`Scan terminé : ${result.channels} salons, ${result.messages} nouveaux messages.`);

    // Essaie plusieurs formats, du plus riche au plus simple, et journalise ce qui bloque.
    const members = await guild.members.fetch();
    const withMentions = await buildReport(guild, state, result, { members });
    const withNames = await buildReport(guild, state, result, { members, mentions: false });
    const attempts = [
      ['carte avec mentions + fichier', withMentions.embedMessage],
      ['carte avec noms (sans mentions) + fichier', withNames.embedMessage],
      ['texte + fichier', withNames.textMessage],
      ['texte seul', withNames.textOnly],
    ];
    let sent = false;
    for (const [label, payload] of attempts) {
      try {
        await channel.send(payload);
        console.log(`Résultat posté dans le salon (format : ${label}).`);
        sent = true;
        break;
      } catch (err) {
        console.warn(`Échec de l'envoi (format : ${label}) : [${err.code}] ${err.message}`);
        if (err.code === 20062) {
          console.warn(
            `→ #${channel.name} est probablement un salon lié à un jeu (ex. chat de guilde World of Warcraft) : ` +
              'Discord y interdit les messages de bots. Relancez en indiquant un autre salon dans le champ « salon ».',
          );
          break;
        }
      }
    }
    if (!sent) throw new Error("Impossible de poster dans le salon, quel que soit le format (voir les erreurs ci-dessus).");
  } catch (err) {
    console.error(err);
    code = 1;
  } finally {
    await client.destroy();
    process.exit(code);
  }
});

client.login(DISCORD_TOKEN).catch((err) => {
  if (/disallowed intents/i.test(err.message)) {
    console.error(
      "Discord refuse la connexion : une option « Privileged Gateway Intents » n'est pas activée.\n" +
        "→ https://discord.com/developers/applications → votre application → onglet Bot → " +
        "Activez « Server Members Intent », puis « Save Changes ».",
    );
  } else if (/token/i.test(err.message)) {
    console.error('Token Discord invalide : vérifiez le secret DISCORD_TOKEN.');
  } else {
    console.error(err);
  }
  process.exit(1);
});
