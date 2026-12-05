// Parcourt l'historique de tous les salons/fils lisibles pour collecter les auteurs.
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const TEXT_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice, // chat textuel des salons vocaux
  ChannelType.GuildStageVoice,
]);
const THREAD_PARENT_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);

function canRead(channel, me) {
  const perms = channel.permissionsFor(me);
  return perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
}

/** Récupère tous les fils (actifs + archivés publics) du serveur. */
async function collectThreads(guild, me, onSkip) {
  const threads = new Map();
  const active = await guild.channels.fetchActiveThreads();
  for (const t of active.threads.values()) threads.set(t.id, t);

  for (const parent of guild.channels.cache.values()) {
    if (!THREAD_PARENT_TYPES.has(parent.type) || !canRead(parent, me)) continue;
    let before;
    for (;;) {
      let res;
      try {
        res = await parent.threads.fetchArchived({ type: 'public', before, limit: 100 });
      } catch (err) {
        onSkip?.(parent, err);
        break;
      }
      for (const t of res.threads.values()) threads.set(t.id, t);
      if (!res.hasMore || res.threads.size === 0) break;
      before = res.threads.last();
    }
  }
  return [...threads.values()];
}

/**
 * Lit les messages d'un salon, du plus récent jusqu'au dernier message déjà vu.
 * Ajoute les auteurs (non-bots) dans state.speakers.
 */
async function scanChannel(channel, state) {
  const stopAt = state.lastSeen[channel.id];
  let before;
  let newest;
  let count = 0;

  outer: for (;;) {
    const batch = await channel.messages.fetch({ limit: 100, before, cache: false });
    if (batch.size === 0) break;
    for (const msg of batch.values()) {
      if (stopAt && BigInt(msg.id) <= BigInt(stopAt)) break outer;
      newest ??= msg.id;
      if (!msg.author.bot && !msg.system) state.speakers.add(msg.author.id);
      count++;
    }
    if (batch.size < 100) break;
    before = batch.last().id;
  }

  if (newest) state.lastSeen[channel.id] = newest;
  return count;
}

/**
 * Scanne tout le serveur. `onProgress(text)` est appelé régulièrement.
 * Retourne { channels, messages, skipped }.
 */
async function scanGuild(guild, state, onProgress) {
  const me = guild.members.me;
  await guild.channels.fetch();

  const skipped = [];
  const targets = [...guild.channels.cache.values()].filter(
    (c) => TEXT_TYPES.has(c.type) && canRead(c, me),
  );
  const threads = await collectThreads(guild, me, (c) => skipped.push(c.name));
  targets.push(...threads.filter((t) => canRead(t, me)));

  let messages = 0;
  for (let i = 0; i < targets.length; i++) {
    const ch = targets[i];
    await onProgress?.(`Lecture de #${ch.name} (${i + 1}/${targets.length}) — ${messages} messages lus`);
    try {
      messages += await scanChannel(ch, state);
    } catch (err) {
      skipped.push(ch.name);
      console.warn(`Salon ignoré #${ch.name}: ${err.message}`);
    }
  }

  // Salons non lisibles par le bot : signalés pour que l'admin ajuste les permissions.
  for (const c of guild.channels.cache.values()) {
    if (TEXT_TYPES.has(c.type) && !canRead(c, me)) skipped.push(c.name);
  }

  return { channels: targets.length, messages, skipped: [...new Set(skipped)] };
}

module.exports = { scanGuild };
