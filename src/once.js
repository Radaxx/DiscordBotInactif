// Mode « scan ponctuel » : se connecte, scanne, poste le résultat dans le salon, puis s'arrête.
// Utilisé par la GitHub Action (pas besoin d'héberger le bot en continu).
require('dotenv').config();
const { Client, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');
const { scanGuild } = require('./scanner');
const { buildReport } = require('./report');
const stateStore = require('./state');

const { DISCORD_TOKEN, GUILD_ID, CHANNEL_ID, FULL_SCAN } = process.env;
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
    if (FULL_SCAN === 'true') {
      state.speakers.clear();
      state.lastSeen = {};
    }

    const result = await scanGuild(guild, state, (t) => console.log(t));
    state.lastFullScan = new Date().toISOString();
    stateStore.save(state);
    console.log(`Scan terminé : ${result.channels} salons, ${result.messages} nouveaux messages.`);

    await channel.send(await buildReport(guild, state, result));
    console.log('Résultat posté dans le salon.');
  } catch (err) {
    console.error(err);
    code = 1;
  } finally {
    await client.destroy();
    process.exit(code);
  }
});

client.login(DISCORD_TOKEN);
