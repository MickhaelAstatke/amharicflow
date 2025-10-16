import manifest from './manifest.json';

const loaders = {
  'units/L0-Alphabet-Intro.json': () => require('./units/L0-Alphabet-Intro.json'),
  'units/L0-Alphabet-Vowels.json': () => require('./units/L0-Alphabet-Vowels.json'),
  'units/L0-Alphabet-Blends.json': () => require('./units/L0-Alphabet-Blends.json'),
  'units/A1-Fidel-HA.json': () => require('./units/A1-Fidel-HA.json'),
  'units/A1-Fidel-LA.json': () => require('./units/A1-Fidel-LA.json'),
  'units/A1-Fidel-MA.json': () => require('./units/A1-Fidel-MA.json'),
  'units/A1-Fidel-SA.json': () => require('./units/A1-Fidel-SA.json'),
  'units/A1-Fidel-QA.json': () => require('./units/A1-Fidel-QA.json'),
  'units/A1-Fidel-NA.json': () => require('./units/A1-Fidel-NA.json'),
  'units/A1-Drills-Syllables.json': () => require('./units/A1-Drills-Syllables.json'),
  'units/A1-Vocab-Greetings.json': () => require('./units/A1-Vocab-Greetings.json'),
  'units/A1-Vocab-Food.json': () => require('./units/A1-Vocab-Food.json'),
  'units/A1-Grammar-Pronouns.json': () => require('./units/A1-Grammar-Pronouns.json'),
  'units/A1-Story-Merkato.json': () => require('./units/A1-Story-Merkato.json'),
  'units/L1-Vocabulary-Greetings.json': () => require('./units/L1-Vocabulary-Greetings.json'),
  'units/L2-Daily-Life-Market.json': () => require('./units/L2-Daily-Life-Market.json'),
  'units/L3-Grammar-Connectors.json': () => require('./units/L3-Grammar-Connectors.json'),
  'units/L4-Literature-Proverbs.json': () => require('./units/L4-Literature-Proverbs.json'),
};

export const contentManifest = manifest;

export async function loadContent() {
  return manifest.units.map((entry) => {
    const loader = loaders[entry.module];
    if (!loader) {
      throw new Error(`Missing loader for module ${entry.module}`);
    }
    const data = loader();
    const unit = data.default ?? data;
    if (!unit.metadata) {
      unit.metadata = entry.metadata;
    }
    return {
      ...entry,
      ...unit,
      metadata: { ...(unit.metadata || {}), ...(entry.metadata || {}) }
    };
  });
}

export function getUnitById(id) {
  const entry = manifest.units.find((u) => u.id === id);
  if (!entry) {
    return null;
  }
  const loader = loaders[entry.module];
  if (!loader) {
    throw new Error(`Missing loader for module ${entry.module}`);
  }
  const data = loader();
  const unit = data.default ?? data;
  return {
    ...entry,
    ...unit,
    metadata: { ...(unit.metadata || {}), ...(entry.metadata || {}) }
  };
}
