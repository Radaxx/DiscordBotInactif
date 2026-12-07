require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Events,
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const { scanGuild } = require('./scanner');
const { buildReport } = require('./report');
const stateStore = require('./state');

const { DISCORD_TOKEN, GUILD_ID, CHANNEL_ID } = process.env;
if (!DISCORD_TOKEN || !GUILD_ID || !CHANNEL_ID) {
  console.error('Variables manquantes : DISCORD_TOKEN, GUILD_ID et CHANNEL_ID doivent être définies dans .env');
  process.exit(1);
}

const command = new SlashCommandBuilder()
  .setName('inactifs')
  .setDescription("Liste les membres du serveur qui n'ont jamais envoyé de message")
  .addBooleanOption((o) =>
    o.setName('complet').setDescription("Tout relire depuis le début au lieu de ne lire que les nouveaux messages"),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // intent privilégié : à activer dans le portail développeur
    GatewayIntentBits.GuildMessages,
  ],
});

const state = stateStore.load();
let scanning = false;

// Suivi en direct : toute personne qui parle pendant que le bot tourne est notée.
client.on(Events.MessageCreate, (msg) => {
  if (msg.guildId !== GUILD_ID || msg.author.bot || msg.system) return;
  if (!state.speakers.has(msg.author.id)) {
    state.speakers.add(msg.author.id);
    stateStore.save(state);
  }
});

client.once(Events.ClientReady, async (c) => {
  console.log(`Connecté en tant que ${c.user.tag}`);
  const guild = await c.guilds.fetch(GUILD_ID).catch(() => null);
  if (!guild) {
    console.error(`Le bot n'est pas sur le serveur ${GUILD_ID}. Invitez-le d'abord.`);
    return;
  }
  await guild.commands.set([command.toJSON()]);
  console.log('Commande /inactifs enregistrée sur le serveur.');
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'inactifs') return;

  if (interaction.guildId !== GUILD_ID || interaction.channelId !== CHANNEL_ID) {
    return interaction.reply({
      content: `Cette commande ne peut être utilisée que dans <#${CHANNEL_ID}>.`,
      flags: MessageFlags.Ephemeral,
    });
  }
  if (scanning) {
    return interaction.reply({ content: 'Un scan est déjà en cours, patientez.', flags: MessageFlags.Ephemeral });
  }

  scanning = true;
  await interaction.deferReply();
  try {
    const guild = interaction.guild;

    if (interaction.options.getBoolean('complet')) {
      state.speakers.clear();
      state.aliases.clear();
      state.lastSeen = {};
    }

    let lastUpdate = 0;
    const progress = async (text) => {
      const now = Date.now();
      if (now - lastUpdate < 3000) return;
      lastUpdate = now;
      await interaction.editReply(`⏳ ${text}`).catch(() => {});
    };

    await interaction.editReply('⏳ Démarrage du scan…');
    const result = await scanGuild(guild, state, progress);
    state.lastFullScan = new Date().toISOString();
    stateStore.save(state);

    await interaction.editReply('⏳ Récupération de la liste des membres…');
    const report = (await buildReport(guild, state, result)).embedMessage;
    // Le jeton d'une interaction expire après 15 min : si le scan a été long, on poste directement.
    await interaction.editReply(report).catch(() => interaction.channel.send(report));
  } catch (err) {
    console.error(err);
    await interaction.editReply(`❌ Erreur pendant le scan : ${err.message}`).catch(() => {});
  } finally {
    scanning = false;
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
