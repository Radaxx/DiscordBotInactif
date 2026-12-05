require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Events,
  AttachmentBuilder,
  EmbedBuilder,
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');
const { scanGuild } = require('./scanner');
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

function fmtDate(d) {
  return d ? d.toISOString().slice(0, 10) : '?';
}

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
    const members = await guild.members.fetch();
    const humans = members.filter((m) => !m.user.bot);
    const silent = humans
      .filter((m) => !state.speakers.has(m.id))
      .sort((a, b) => (a.joinedTimestamp ?? 0) - (b.joinedTimestamp ?? 0));

    const lines = silent.map(
      (m) => `${m.user.tag}\t${m.displayName}\t${m.id}\tarrivé le ${fmtDate(m.joinedAt)}`,
    );
    const preview = silent
      .first(30)
      .map((m) => `<@${m.id}>`)
      .join(' ');

    const embed = new EmbedBuilder()
      .setTitle('Membres n’ayant jamais parlé')
      .setColor(0xe67e22)
      .setDescription(
        silent.size === 0
          ? 'Tout le monde a déjà envoyé au moins un message 🎉'
          : `${preview}${silent.size > 30 ? `\n… et ${silent.size - 30} autres (voir le fichier joint)` : ''}`,
      )
      .addFields(
        { name: 'Silencieux', value: `${silent.size} / ${humans.size} membres`, inline: true },
        { name: 'Salons lus', value: String(result.channels), inline: true },
        { name: 'Nouveaux messages lus', value: String(result.messages), inline: true },
      )
      .setTimestamp();

    if (result.skipped.length) {
      embed.addFields({
        name: '⚠️ Salons inaccessibles (permissions manquantes)',
        value: result.skipped.slice(0, 20).map((n) => `#${n}`).join(', ').slice(0, 1024),
      });
    }

    const files = silent.size
      ? [
          new AttachmentBuilder(Buffer.from(`pseudo\tnom affiché\tid\tarrivée\n${lines.join('\n')}\n`, 'utf8'), {
            name: 'membres-silencieux.tsv',
          }),
        ]
      : [];

    // allowedMentions vide : on affiche les mentions sans notifier les personnes.
    await interaction.editReply({ content: '', embeds: [embed], files, allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(err);
    await interaction.editReply(`❌ Erreur pendant le scan : ${err.message}`).catch(() => {});
  } finally {
    scanning = false;
  }
});

client.login(DISCORD_TOKEN);
