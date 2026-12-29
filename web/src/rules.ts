// The lists from the rules: classes, spells and items. The server reads the same
// files and has the last word, see rules.go.

import type { Ability, Character, Item, Shape } from './types';

export interface Class {
  name: string; hitDie: number; ability: Ability | '';
  cantrips: number[]; prepared: number[]; slots: number[][]; // by level
}

export interface Spell {
  name: string; level: number; classes: string[]; time: 'action' | 'bonus' | 'reaction' | 'long';
  shape: Shape; size: number; width: number; range: number;
  save: Ability | ''; half: boolean; dice: string; kind: string;
  concentration: boolean; stays: boolean; text: string;
  // Left out when they are empty.
  attack?: boolean; heal?: boolean; addMod?: boolean; scales?: boolean; ritual?: boolean;
  up?: string; rays?: number; moreRays?: boolean; many?: number; moreMany?: boolean; rounds?: number;
}

export let classes: Class[] = [];
export let spells: Spell[] = [];
export let items: Item[] = [];

const waiting: (() => void)[] = [];
let loaded = false;
export function whenRulesLoad(fn: () => void) { if (loaded) fn(); else waiting.push(fn); }

async function load<T>(file: string): Promise<T[]> {
  const answer = await fetch(file);
  if (!answer.ok) throw new Error(`${file} could not be loaded`);
  return answer.json() as Promise<T[]>;
}
async function loadAll() {
  try {
    [classes, spells, items] = await Promise.all([load<Class>('classes.json'), load<Spell>('spells.json'), load<Item>('items.json')]);
  } catch {
    setTimeout(loadAll, 5000);
    return;
  }
  loaded = true;
  for (const fn of waiting) fn();
}
loadAll();

// The experience you need for level 1, 2, 3 and so on.
export const XP = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
  85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];

const modifier = (score: number) => Math.floor((score - 10) / 2);

// The class in what somebody typed, such as "Wizard (Evoker)".
export function classOf(text: string): Class | undefined {
  const lower = text.toLowerCase();
  const place = (item: Class) => lower.indexOf(item.name.toLowerCase());
  return classes.filter((item) => place(item) >= 0).sort((a, b) => place(a) - place(b))[0];
}

export const spellNamed = (name: string) => spells.find((spell) => spell.name === name);

export function castingModifier(c: Character): number {
  const ability = classOf(c.className)?.ability;
  return modifier(ability ? c[ability] : Math.max(c.int, c.wis, c.cha));
}
export const spellDC = (c: Character) => 8 + 2 + Math.floor((c.level - 1) / 4) + castingModifier(c);

export function canLearn(c: Character, spell: Spell): boolean {
  const known = classOf(c.className);
  if (!known || !spell.classes.includes(known.name)) return false;
  if (!spell.level) return known.cantrips[c.level - 1] > 0;
  const highest = c.slots.reduce((best, count, i) => (count ? i + 1 : best), 0);
  return spell.level <= (known.name === 'Warlock' ? Math.max(highest, Math.min(9, Math.floor((c.level + 1) / 2))) : highest);
}

// ---------- Dice ----------

function parse(dice: string) {
  const counts = new Map<number, number>();
  let bonus = 0;
  for (const [, count, sides, flat] of dice.matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)) {
    if (sides) counts.set(Number(sides), (counts.get(Number(sides)) ?? 0) + (Number(count) || 1));
    else bonus += Number(flat);
  }
  return { counts, bonus };
}
function write({ counts, bonus }: ReturnType<typeof parse>) {
  const text = [...counts].map(([sides, count]) => `${count}d${sides}`).join('+');
  return text ? text + (bonus ? (bonus > 0 ? '+' : '') + bonus : '') : String(bonus);
}

// The same dice, several times. For a critical hit, only the dice double.
export function times(dice: string, count: number, withBonus = true): string {
  const { counts, bonus } = parse(dice);
  return write({ counts: new Map([...counts].map(([sides, n]) => [sides, n * count])), bonus: withBonus ? bonus * count : bonus });
}

const cantripPower = (level: number) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);

// Damage or healing with this slot. For the DM's monsters there is no character.
export function diceFor(spell: Spell, slot: number, c?: Character): string {
  if (!spell.dice) return '';
  const total = parse(spell.scales && !spell.rays && c ? times(spell.dice, cantripPower(c.level)) : spell.dice);
  const steps = Math.max(0, slot - spell.level);
  if (spell.up && steps) {
    const up = parse(times(spell.up, steps));
    for (const [sides, count] of up.counts) total.counts.set(sides, (total.counts.get(sides) ?? 0) + count);
    total.bonus += up.bonus;
  }
  if (spell.addMod && c) total.bonus += castingModifier(c);
  return write(total);
}

export function raysFor(spell: Spell, slot: number, c?: Character): number {
  if (!spell.rays) return 0;
  return spell.moreRays ? spell.rays + Math.max(0, slot - spell.level) : cantripPower(c?.level ?? 1);
}

// How many creatures you can choose.
export function targetsFor(spell: Spell, slot: number, c?: Character): number {
  return raysFor(spell, slot, c) || (spell.many || 1) + (spell.moreMany ? Math.max(0, slot - spell.level) : 0);
}
