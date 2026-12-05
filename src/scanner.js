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
    const types = ['public'];
    // Les fils privés archivés ne sont lisibles qu'avec la permission « Gérer les fils ».
    if (parent.type !== ChannelType.GuildForum && parent.type !== ChannelType.GuildMedia
        && parent.permissionsFor(me)?.has(PermissionFlagsBits.ManageThreads)) {
      types.push('private');
    }
    for (const type of types) {
      let before;
      for (;;) {
        let res;
        try {
          res = await parent.threads.fetchArchived({ type, before, limit: 100 });
        } catch (err) {
          if (type === 'public') onSkip?.(parent, err);
          break;
        }
        for (const t of res.threads.values()) threads.set(t.id, t);
        if (!res.hasMore || res.threads.size === 0) break;
        before = res.threads.last();
      }
    }
  }
  return [...threads.values()];
}

/** Normalise un nom pour comparer un pseudo de membre avec le nom affiché par un webhook/relais. */
function normName(name) {
  return String(name ?? '').normalize('NFKC').trim().toLowerCase();
}

/**
 * Lit les messages d'un salon, du plus récent jusqu'au dernier message déjà vu.
 * Ajoute les auteurs (non-bots) dans state.speakers.
 */
async function scanChannel(channel, state, watch) {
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
      count++;
      if (msg.system) continue;

      if (!msg.author.bot) state.speakers.add(msg.author.id);
      // Commande slash d'un autre bot : le message est signé par le bot, mais c'est la personne qui a agi.
      const invoker = msg.interactionMetadata?.user ?? msg.interaction?.user;
      if (invoker && !invoker.bot) state.speakers.add(invoker.id);
      // Webhooks / relais (chat de guilde du jeu, Tupperbox…) : on retient le nom affiché.
      if (msg.webhookId || (msg.author.bot && msg.author.id !== channel.client.user.id)) {
        state.aliases.add(normName(msg.author.username));
      }

      if (watch?.size) {
        const hits = [];
        if (watch.has(msg.author.id)) hits.push([msg.author.id, 'message']);
        if (invoker && watch.has(invoker.id)) hits.push([invoker.id, 'commande slash']);
        for (const [id, how] of hits) {
          const w = watch.get(id);
          w.found++;
          if (w.found <= 5) {
            console.log(`  [diagnostic] ${w.label} : ${how} dans #${channel.name} le ${msg.createdAt.toISOString().slice(0, 10)} — ${msg.url}`);
          }
        }
        if (msg.webhookId || msg.author.bot) {
          for (const w of watch.values()) {
            if (w.names.has(normName(msg.author.username)) && w.relayed++ < 5) {
              console.log(`  [diagnostic] ${w.label} : message relayé (bot/webhook « ${msg.author.username} ») dans #${channel.name} — ${msg.url}`);
            }
          }
        }
      }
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
async function scanGuild(guild, state, onProgress, watch) {
  const me = guild.members.me;
  await guild.channels.fetch();

  const skipped = [];
  const targets = [...guild.channels.cache.values()].filter(
    (c) => TEXT_TYPES.has(c.type) && canRead(c, me),
  );
  const threads = await collectThreads(guild, me, (c) => skipped.push(c.name));
  for (const t of threads) {
    if (canRead(t, me)) targets.push(t);
    else skipped.push(t.name);
  }

  let messages = 0;
  for (let i = 0; i < targets.length; i++) {
    const ch = targets[i];
    await onProgress?.(`Lecture de #${ch.name} (${i + 1}/${targets.length}) — ${messages} messages lus`);
    try {
      messages += await scanChannel(ch, state, watch);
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

module.exports = { scanGuild, normName };
