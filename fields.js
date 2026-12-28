// The shape of our data.
//
// Every field a token or character can have is listed here, with a function
// that cleans whatever a browser sent. Anything not listed is thrown away.
// To add a new field to the character sheet, start by adding it here.

const text = (max) => (v) => String(v ?? '').slice(0, max);

const number = (min, max) => (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

const color = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#b3362b');

const listOf = (allowed) => (v) =>
  Array.isArray(v) ? allowed.filter((item) => v.includes(item)) : [];

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

const SKILLS = [
  'Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception',
  'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine',
  'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion',
  'Sleight of Hand', 'Stealth', 'Survival',
];

const score = number(1, 30);

export const FIELDS = {
  tokens: {
    name: text(40),
    color,
    x: number(0, 79),
    y: number(0, 79),
    size: number(1, 4), // 1 = Medium, 2 = Large, 3 = Huge, 4 = Gargantuan
    characterId: text(40),
  },
  characters: {
    name: text(60),
    className: text(60),
    species: text(60),
    background: text(60),
    level: number(1, 20),
    ac: number(0, 40),
    hp: number(0, 999),
    maxHp: number(1, 999),
    speed: number(0, 200),
    str: score, dex: score, con: score, int: score, wis: score, cha: score,
    saves: listOf(ABILITIES),
    skills: listOf(SKILLS),
    expertise: listOf(SKILLS),
    attacks: text(4000),
    spells: text(4000),
    equipment: text(4000),
    features: text(4000),
    notes: text(8000),
  },
};

export const DEFAULTS = {
  tokens: { name: 'Token', color: '#b3362b', x: 0, y: 0, size: 1, characterId: '' },
  characters: {
    name: 'New character', className: '', species: '', background: '',
    level: 1, ac: 10, hp: 10, maxHp: 10, speed: 30,
    str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10,
    saves: [], skills: [], expertise: [],
    attacks: '', spells: '', equipment: '', features: '', notes: '',
  },
};

// Keep only known fields, and clean each one.
export function clean(collection, input) {
  const result = {};
  for (const [key, cleaner] of Object.entries(FIELDS[collection])) {
    if (input && Object.hasOwn(input, key)) result[key] = cleaner(input[key]);
  }
  return result;
}
