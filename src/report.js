// Construit le message de résultat (embed + fichier) à partir de l'état du scan.
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const { normName } = require('./scanner');

/** Noms sous lesquels un membre peut apparaître dans un message relayé. */
function memberNames(m) {
  return [m.user.username, m.user.globalName, m.nickname, m.displayName].filter(Boolean).map(normName);
}

/** Vrai si le membre a parlé (directement, ou via un relais/webhook portant son nom). */
function hasSpoken(m, state) {
  return state.speakers.has(m.id) || memberNames(m).some((n) => state.aliases.has(n));
}

function fmtDate(d) {
  return d ? d.toISOString().slice(0, 10) : '?';
}

// `members` peut être fourni pour éviter de redemander la liste (requête très limitée par Discord).
async function buildReport(guild, state, result, { mentions = true, members } = {}) {
  members ??= await guild.members.fetch();
  const humans = members.filter((m) => !m.user.bot);
  const silent = humans
    .filter((m) => !hasSpoken(m, state))
    .sort((a, b) => (a.joinedTimestamp ?? 0) - (b.joinedTimestamp ?? 0));

  const lines = silent.map(
    (m) => `${m.user.tag}\t${m.displayName}\t${m.id}\tarrivé le ${fmtDate(m.joinedAt)}`,
  );
  const preview = silent
    .first(30)
    .map((m) => (mentions ? `<@${m.id}>` : m.displayName.replace(/([*_~`|>\\])/g, '\\$1')))
    .join(mentions ? ' ' : ', ');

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
      // <#id> : Discord affiche le vrai nom du salon à l'utilisateur, même si le bot ne le voit pas.
      value: result.skipped.slice(0, 15).map((c) => `<#${c.id}> — ${c.reason}`).join('\n').slice(0, 1024),
    });
  }

  const files = silent.size
    ? [
        new AttachmentBuilder(Buffer.from(`pseudo\tnom affiché\tid\tarrivée\n${lines.join('\n')}\n`, 'utf8'), {
          name: 'membres-silencieux.tsv',
        }),
      ]
    : [];

  const summary =
    `**Membres n’ayant jamais parlé : ${silent.size} / ${humans.size}**\n` +
    `Salons lus : ${result.channels} — nouveaux messages lus : ${result.messages}` +
    (result.skipped.length ? `\n⚠️ Salons inaccessibles : ${result.skipped.slice(0, 15).map((c) => `<#${c.id}>`).join(', ')}` : '');

  // allowedMentions vide : on affiche les mentions sans notifier les personnes.
  return {
    embedMessage: { content: '', embeds: [embed], files, allowedMentions: { parse: [] } },
    textMessage: { content: summary.slice(0, 2000), files, allowedMentions: { parse: [] } },
    textOnly: { content: summary.slice(0, 2000), allowedMentions: { parse: [] } },
  };
}

module.exports = { buildReport, memberNames, hasSpoken };
