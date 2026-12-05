// Persistance de l'état du scan : qui a déjà parlé, et jusqu'où chaque salon a été lu.
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      speakers: new Set(raw.speakers ?? []),
      // noms affichés par des webhooks/relais (ex. chat de guilde du jeu)
      aliases: new Set(raw.aliases ?? []),
      // channelId -> id du message le plus récent déjà lu
      lastSeen: raw.lastSeen ?? {},
      lastFullScan: raw.lastFullScan ?? null,
    };
  } catch {
    return { speakers: new Set(), aliases: new Set(), lastSeen: {}, lastFullScan: null };
  }
}

function save(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({
      speakers: [...state.speakers],
      aliases: [...state.aliases],
      lastSeen: state.lastSeen,
      lastFullScan: state.lastFullScan,
    }),
  );
  fs.renameSync(tmp, STATE_FILE);
}

module.exports = { load, save };
