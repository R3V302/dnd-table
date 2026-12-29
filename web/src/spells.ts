// Casting spells and other areas: choose one, aim it on the map, and cast. The
// server decides what is inside, see areas.go and spells.go.

import { $, make, refill, refillWhenNew } from './dom';
import { game, on, change, canEditToken } from './net';
import { centreOnToken, selectedTokens } from './map';
import { amountOnRealDice, usesRealDice } from './dice';
import { placeToasts, toast } from './toast';
import type { Ability, Cast, Casting, Shape, Token } from './types';

// An entry in spells.json.
interface Spell {
  name: string; level: number; shape: Shape; size: number; width: number; range: number;
  save: Ability | ''; half: boolean; dice: string; kind: string; up: string;
  bonus: boolean; concentration: boolean; stays: boolean; text: string;
}

const ABILITY_NAMES: Record<Ability, string> = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};
const dialog = $<HTMLDialogElement>('spell-dialog');
const search = $<HTMLInputElement>('spell-search');
const form = $<HTMLFormElement>('spell-form');
const field = <T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(name: string) =>
  form.elements.namedItem(name) as T;
const slotSelect = field<HTMLSelectElement>('slot');

let spells: Spell[] | null = null;
let chosen: Spell | null = null;
let caster: Token | null = null;

// ---------- Choosing ----------

// Players cast with their own character. The DM casts with the selected token,
// or with none, such as for a trap.
function findCaster(): Token | null {
  const selected = selectedTokens().map((id) => game.tokens[id]).find((token) => token && canEditToken(token));
  if (selected || game.dm) return selected ?? null;
  return Object.values(game.tokens).find(canEditToken) ?? null;
}

$('cast').onclick = async () => {
  caster = findCaster();
  if (!caster && !game.dm) return toast('Put your character on the map first.');
  $('spell-caster').textContent = caster
    ? `${game.characters[caster.characterId]?.name || caster.name} casts`
    : 'Nobody is selected, so this comes from nowhere, like a trap';
  dialog.showModal();
  if (!spells) {
    try {
      const answer = await fetch('spells.json');
      if (!answer.ok) throw new Error();
      spells = await answer.json() as Spell[];
    } catch {
      $('spell-note').textContent = 'The list of spells could not be loaded. You can still fill in your own area.';
      return;
    }
  }
  drawList();
  if (!chosen) choose(null);
};
$('spell-close').onclick = () => dialog.close();
search.oninput = drawList;

function drawList() {
  const wanted = search.value.trim().toLowerCase();
  const found = (spells ?? []).filter((spell) => spell.name.toLowerCase().includes(wanted))
    // Names that start with it come first, so "fireb" gives Fireball.
    .sort((x, y) => Number(y.name.toLowerCase().startsWith(wanted)) - Number(x.name.toLowerCase().startsWith(wanted)));
  refill($('spell-list'), [null, ...found].map((spell) => {
    const button = make('button', { type: 'button', className: 'mob', onclick: () => choose(spell) },
      make('span', { className: 'mob-name' }, spell?.name ?? 'Your own area',
        make('small', {}, spell ? `${spell.level ? `Level ${spell.level}` : 'Cantrip'}, ${shapeText(spell)}` : 'A breath, a flask of oil, a trap')));
    button.dataset.key = spell?.name ?? '';
    const item = make('li', {}, button);
    item.classList.toggle('current', spell === chosen);
    return item;
  }));
}

function shapeText({ shape, size, width }: { shape: Shape; size: number; width: number }) {
  if (shape === 'circle') return `${size} ft radius`;
  if (shape === 'around') return `${size} ft around you`;
  if (shape === 'line') return `${size} ft line, ${width} ft wide`;
  return `${size} ft ${shape}`;
}

// Fill in the form. Everything can still be changed.
function choose(spell: Spell | null) {
  chosen = spell;
  field('name').value = spell?.name ?? '';
  field<HTMLSelectElement>('shape').value = spell?.shape ?? 'circle';
  field('size').value = String(spell?.size ?? 10);
  field('width').value = String(spell?.width || 5);
  field('range').value = String(spell?.range ?? 30);
  field('dice').value = spell?.dice ?? '';
  field<HTMLSelectElement>('kind').value = spell?.kind ?? '';
  field<HTMLSelectElement>('save').value = spell ? spell.save : 'dex';
  field('half').checked = spell?.half ?? true;
  field('stays').checked = spell?.stays ?? false;
  field('dc').value = String(saveDC());
  $('spell-text').textContent = spell?.text ?? 'Fill in what it does. Leave the damage empty if it does none.';

  // Which slot to use, from the spell's own level up.
  const character = caster && game.characters[caster.characterId];
  const levels = spell?.level ? Array.from({ length: 10 - spell.level }, (_, i) => spell.level + i) : [];
  const left = (level: number) => (character ? character.slots[level - 1] - character.slotsUsed[level - 1] : 0);
  slotSelect.replaceChildren(
    ...levels.filter((level) => left(level) > 0).map((level) => new Option(`Level ${level}, ${left(level)} left`, String(level))),
    new Option(spell?.level && character ? 'None, such as from a scroll' : 'None', '0'));
  slotSelect.selectedIndex = 0;
  slotSelect.closest('label')!.hidden = !spell?.level || !character;
  $('spell-no-slots').hidden = !(spell?.level && character && slotSelect.value === '0');
  drawForm();
  upcast();
  drawList();
}

// 8 + proficiency + the best of the abilities you cast with. For a monster, the
// DC in its actions.
function saveDC(): number {
  const character = caster && game.characters[caster.characterId];
  if (character) {
    const best = Math.max(character.int, character.wis, character.cha);
    return 8 + 2 + Math.floor((character.level - 1) / 4) + Math.floor((best - 10) / 2);
  }
  const actions = caster && game.monsters[caster.monsterId]?.actions;
  return Number(actions?.match(/DC (\d+)/)?.[1]) || 13;
}

// A higher slot often means more dice.
function upcast() {
  if (!chosen?.up || !chosen.dice) return;
  const extra = Math.max(0, Number(slotSelect.value) - chosen.level);
  const [count, sides] = chosen.up.split('d').map(Number);
  const [first, ...rest] = chosen.dice.split('+');
  const [firstCount, firstSides] = first.split('d').map(Number);
  const dice = firstSides === sides
    ? [`${firstCount + extra * count}d${sides}`, ...rest]
    : [...chosen.dice.split('+'), ...(extra ? [`${extra * count}d${sides}`] : [])];
  field('dice').value = dice.join('+');
}
slotSelect.onchange = upcast;

function drawForm() {
  const shape = field<HTMLSelectElement>('shape').value as Shape;
  field('width').closest('label')!.hidden = shape !== 'line';
  field('range').closest('label')!.hidden = shape !== 'circle' && shape !== 'cube';
  field('dc').closest('label')!.hidden = !field<HTMLSelectElement>('save').value;
  field('half').closest('label')!.hidden = !field<HTMLSelectElement>('save').value;
}
form.addEventListener('input', drawForm);

// ---------- Aiming ----------

interface Aiming { casting: Casting; bonus: boolean; fixed: boolean; hits: string[]; reaches: boolean }
let aiming: Aiming | null = null;
export const isAiming = () => aiming !== null;

const number = (name: string) => Math.round(Number(field(name).value)) || 0;

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const shape = field<HTMLSelectElement>('shape').value as Shape;
  if (!caster && !(shape === 'circle' || (shape === 'cube' && number('range') > 0))) {
    $('spell-note').textContent = 'This shape starts at somebody, so select a token first.';
    return;
  }
  $('spell-note').textContent = '';
  aiming = {
    casting: {
      shape, size: number('size'), width: number('width'),
      range: shape === 'circle' || shape === 'cube' ? number('range') : 0,
      x: caster?.x ?? 0, y: caster?.y ?? 0,
      name: field('name').value.trim() || 'Area', level: Number(slotSelect.value),
      dice: field('dice').value.replace(/\s/g, ''), kind: field<HTMLSelectElement>('kind').value,
      save: field<HTMLSelectElement>('save').value as Ability | '', half: field('half').checked, dc: number('dc'),
      stays: field('stays').checked, concentration: chosen?.concentration ?? false,
    },
    bonus: chosen?.bonus ?? false, fixed: shape === 'around', hits: [], reaches: true,
  };
  dialog.close();
  document.body.dataset.view = 'map';
  drawBar();
  if (caster && innerWidth <= 900) centreOnToken(caster); // little room on a phone
  ask();
});

let asked = '';
function ask() {
  if (!aiming) return;
  const now = `${aiming.casting.x},${aiming.casting.y}`;
  if (now === asked) return;
  asked = now;
  change({ type: 'aim', casting: aiming.casting, token: caster?.id ?? '' });
}

// Called by the map with a place in squares, such as 4.7. The mouse moves the
// area until you click. After that, click again to move it.
export function aimAt(x: number, y: number, clicked: boolean) {
  if (!aiming || aiming.casting.shape === 'around' || (aiming.fixed && !clicked)) return;
  const { casting } = aiming;
  // Circles and cubes go on a corner between squares, the others on a square.
  const corner = casting.shape === 'circle' || (casting.shape === 'cube' && casting.range > 0);
  casting.x = corner ? Math.round(x) : Math.floor(x);
  casting.y = corner ? Math.round(y) : Math.floor(y);
  if (clicked) aiming.fixed = true;
  ask();
  drawBar();
}

on('aimed', (message) => {
  if (message?.type !== 'aimed' || !aiming) return;
  if (message.x !== aiming.casting.x || message.y !== aiming.casting.y) return; // an older question
  aiming.hits = message.hits;
  aiming.reaches = message.reaches;
  drawPreview(message.cells);
  drawBar();
});

function drawPreview(cells: string[]) {
  const canvas = $<HTMLCanvasElement>('aim');
  canvas.width = game.map.cols;
  canvas.height = game.map.rows;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = aiming?.reaches ? 'rgb(214 60 20 / .5)' : 'rgb(90 90 90 / .5)';
  for (const cell of cells) {
    const [x, y] = cell.split(',').map(Number);
    pen.fillRect(x, y, 1, 1);
  }
}

function drawBar() {
  $('aim-bar').hidden = !aiming;
  placeToasts();
  $('board').classList.toggle('aiming', !!aiming);
  if (!aiming) return;
  const names = aiming.hits.map((id) => {
    const token = game.tokens[id];
    return token && (game.characters[token.characterId]?.name || token.name);
  }).filter(Boolean);
  $('aim-text').textContent = !aiming.reaches ? `${aiming.casting.name}: too far away, or something is in between`
    : `${aiming.casting.name}: ${names.length ? names.join(', ') : 'nobody you can see is inside'}`;
  $<HTMLButtonElement>('aim-go').disabled = !aiming.reaches || !aiming.fixed;
  $('aim-go').textContent = aiming.fixed ? 'Cast' : 'Click the map to aim';
}

function stopAiming() {
  aiming = null;
  asked = '';
  drawPreview([]);
  drawBar();
}
$('aim-cancel').onclick = stopAiming;
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && aiming) stopAiming(); });

$('aim-go').onclick = async () => {
  if (!aiming) return;
  const { casting, bonus } = aiming;
  let cost: 'action' | 'bonus' = bonus ? 'bonus' : 'action';
  const entry = game.combat?.order.find((other) => other.tokenId === caster?.id);
  if (entry && !game.dm) {
    if (game.combat?.turnOf !== entry.tokenId) return toast('Wait for your turn.');
    if (cost === 'action' && entry.usedAction) {
      if (entry.usedBonus) return toast('Your action and bonus action are gone.');
      if (!confirm('Your action is gone. Cast it with your bonus action?')) return;
      cost = 'bonus';
    } else if (cost === 'bonus' && entry.usedBonus) return toast('Your bonus action is gone.');
  }
  let value: number | null = null;
  if (casting.dice && usesRealDice()) {
    value = await amountOnRealDice(casting.dice, casting.name);
    if (value === null) return;
  }
  change({ type: 'cast', casting, token: caster?.id ?? '', with: cost, real: value !== null, value: value ?? 0 });
  stopAiming();
};

// The map changed under us, or the caster is gone.
on('map', () => { if (aiming) { asked = ''; ask(); } });
on('tokens', () => {
  if (caster && !game.tokens[caster.id]) { caster = null; stopAiming(); }
});

// ---------- The DM decides ----------

function drawCasts() {
  const box = $('casts');
  box.hidden = game.casts.length === 0;
  // Keep what the DM has typed when another spell comes in.
  refillWhenNew(box, game.casts, () => game.casts.map(drawCast));
}

function drawCast(cast: Cast) {
  const inputs = new Map<string, HTMLInputElement>();
  const rows = cast.targets.map((target) => {
    const input = make('input', { type: 'number', min: '0', max: '9999', value: String(target.amount), inputMode: 'numeric' });
    input.setAttribute('aria-label', `Damage for ${target.name}`);
    inputs.set(target.token, input);
    return make('li', {}, make('span', { className: 'mob-name' }, target.name, make('small', {}, target.why)), input);
  });
  const settle = (apply: boolean) => change({
    type: 'settleCast', id: cast.id, on: apply,
    amounts: Object.fromEntries([...inputs].map(([id, input]) => [id, Math.max(0, Math.round(Number(input.value)) || 0)])),
  });
  const deals = cast.total > 0;
  return make('section', {},
    make('p', {}, make('b', {}, cast.title), deals ? `, ${cast.total} ${cast.kind} damage`.replace('  ', ' ') : ''),
    make('ul', { className: 'mobs' }, ...rows),
    make('div', { className: 'cast-buttons' },
      ...(deals ? [make('button', { className: 'primary', textContent: 'Deal this damage', onclick: () => settle(true) })] : []),
      make('button', { textContent: deals ? 'No damage' : 'Done', onclick: () => settle(false) })));
}
on('casts', drawCasts);

field<HTMLSelectElement>('save').append(new Option('No save', ''),
  ...(Object.entries(ABILITY_NAMES)).map(([key, name]) => new Option(name, key)));
