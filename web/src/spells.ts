// Casting spells and other areas: choose one, aim it on the map, and cast. The
// server decides what is inside, see areas.go and spells.go.

import { $, make, refill, refillWhenNew } from './dom';
import { game, on, change, canEditToken } from './net';
import { centreOnToken, selectedTokens } from './map';
import { amountOnRealDice, usesRealDice } from './dice';
import { placeToasts, toast } from './toast';
import { byLevel, knownSpells } from './learn';
import { diceFor, raysFor, spellDC, spells, targetsFor, times, type Spell } from './rules';
import type { Ability, Cast, Casting, Character, Item, Shape, Token } from './types';

const ABILITY_NAMES: Record<Ability, string> = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};
const dialog = $<HTMLDialogElement>('spell-dialog');
const search = $<HTMLInputElement>('spell-search');
const form = $<HTMLFormElement>('spell-form');
const field = <T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(name: string) =>
  form.elements.namedItem(name) as T;
const slotSelect = field<HTMLSelectElement>('slot');

let chosen: Spell | null = null;
let caster: Token | null = null;
let scroll = ''; // id of the scroll you cast from

const character = (): Character | undefined => (caster ? game.characters[caster.characterId] : undefined);
const slotsLeft = (c: Character, level: number) => c.slots[level - 1] - c.slotsUsed[level - 1];

// ---------- Choosing ----------

// Players cast with their own character. The DM casts with the selected token,
// or with none, such as for a trap.
function findCaster(): Token | null {
  const selected = selectedTokens().map((id) => game.tokens[id]).find((token) => token && canEditToken(token));
  if (selected || game.dm) return selected ?? null;
  return Object.values(game.tokens).find(canEditToken) ?? null;
}

$('cast').onclick = () => {
  caster = findCaster();
  if (!caster && !game.dm) return toast('Put your character on the map first.');
  search.value = '';
  open(chosen && listed().includes(chosen) && canCast(chosen) ? chosen : listed()[0] ?? null);
};

function open(spell: Spell | null, item = '') {
  scroll = item;
  $('spell-caster').textContent = caster
    ? `${character()?.name || caster.name} casts`
    : 'Nobody is selected, so this comes from nowhere, like a trap';
  $('spell-choose').hidden = !!item;
  $('spell-note').textContent = '';
  if (!dialog.open) dialog.showModal();
  choose(spell);
}

// The Cast buttons on a sheet, and scrolls.
export function castFromSheet(characterId: string, spell: Spell, item = '') {
  caster = Object.values(game.tokens).find((token) => token.characterId === characterId) ?? null;
  if (!caster) return toast('Put this character on the map first.');
  open(spell, item);
}

// A flask of acid and so on. The server knows what it does.
export function throwItem(characterId: string, item: Item) {
  caster = Object.values(game.tokens).find((token) => token.characterId === characterId) ?? null;
  if (!caster) return toast('Put this character on the map first.');
  startAiming({
    ...emptyCasting(), shape: 'one', range: 20, name: item.name, dice: item.dice, kind: item.damage, save: 'dex', item: item.id,
  }, 'action', 1);
}

$('spell-close').onclick = () => dialog.close();
search.oninput = drawList;

// Players see what they have learned. The DM can cast anything.
function listed(): Spell[] {
  const c = character();
  return game.dm ? spells : c ? knownSpells(c) : [];
}
const isFighting = () => !!game.combat?.order.some((entry) => entry.tokenId === caster?.id);
function canCast(spell: Spell): boolean {
  const c = character();
  if (game.dm || !spell.level) return true;
  return !!c && ((!!spell.ritual && !isFighting()) || c.slots.some((_, i) => i + 1 >= spell.level && slotsLeft(c, i + 1) > 0));
}

function drawList() {
  const wanted = search.value.trim().toLowerCase();
  const all = listed();
  const found = all.filter((spell) => spell.name.toLowerCase().includes(wanted))
    // Names that start with it come first, so "fireb" gives Fireball.
    .sort((x, y) => Number(y.name.toLowerCase().startsWith(wanted)) - Number(x.name.toLowerCase().startsWith(wanted))
      || (game.dm ? 0 : byLevel(x, y)));
  $('spell-none').hidden = game.dm || all.length > 0;
  refill($('spell-list'), [...found, null].map((spell) => {
    const button = make('button', { type: 'button', className: 'mob', disabled: !!spell && !canCast(spell), onclick: () => choose(spell) },
      make('span', { className: 'mob-name' }, spell?.name ?? 'Your own area',
        make('small', {}, spell ? [spell.level ? `Level ${spell.level}` : 'Cantrip', shapeText(spell), !canCast(spell) && 'no slots left'].filter(Boolean).join(', ')
          : 'A breath, a flask of oil, a trap')));
    button.dataset.key = spell?.name ?? '';
    const item = make('li', {}, button);
    item.classList.toggle('current', spell === chosen);
    return item;
  }));
}

function shapeText({ shape, size, width, range }: { shape: Shape; size: number; width: number; range: number }) {
  if (shape === 'self') return '';
  if (shape === 'one') return range <= 5 ? 'touch' : `${range} ft`;
  if (shape === 'circle') return `${size} ft radius`;
  if (shape === 'around') return `${size} ft around you`;
  if (shape === 'line') return `${size} ft line, ${width} ft wide`;
  return `${size} ft ${shape}`;
}

// Fill in the form. The DM can change everything. For players, the numbers of a
// spell come from the list and their sheet.
function choose(spell: Spell | null) {
  chosen = spell;
  form.classList.toggle('simple', !!spell && (!game.dm || !!scroll));
  field('name').value = spell?.name ?? '';
  field<HTMLSelectElement>('shape').value = spell?.shape ?? 'circle';
  field('size').value = String(spell?.size || 10);
  field('width').value = String(spell?.width || 5);
  field('range').value = String(spell?.range ?? 30);
  field<HTMLSelectElement>('kind').value = spell?.kind ?? '';
  field<HTMLSelectElement>('save').value = spell ? spell.save : 'dex';
  field('half').checked = spell?.half ?? true;
  field('stays').checked = spell?.stays ?? false;
  field('dc').value = String(saveDC());
  $('spell-text').textContent = spell?.text ?? 'Fill in what it does. Leave the damage empty if it does none.';

  // Which slot to use, from the spell's own level up.
  const c = character();
  const levels = spell?.level && c && !scroll ? Array.from({ length: 10 - spell.level }, (_, i) => spell.level + i) : [];
  const options = levels.filter((level) => slotsLeft(c!, level) > 0).map((level) => new Option(`Level ${level}, ${slotsLeft(c!, level)} left`, String(level)));
  if (spell?.ritual && !isFighting()) options.push(new Option('As a ritual, 10 minutes longer and no slot', '0'));
  else if (game.dm) options.push(new Option('None', '0'));
  slotSelect.replaceChildren(...options);
  slotSelect.selectedIndex = 0;
  slotSelect.closest('label')!.hidden = !levels.length || !options.length;
  $('spell-no-slots').hidden = !levels.length || options.length > 0;
  $<HTMLButtonElement>('spell-aim').disabled = levels.length > 0 && !options.length;
  drawForm();
  upcast();
  drawList();
}

// For a monster, the DC in its actions.
function saveDC(): number {
  const c = character();
  if (c) return spellDC(c);
  const actions = caster && game.monsters[caster.monsterId]?.actions;
  return Number(actions?.match(/DC (\d+)/)?.[1]) || 13;
}

const slot = () => Number(slotSelect.value) || chosen?.level || 0;

// A higher slot often means more dice.
function upcast() {
  const spell = chosen;
  field('dice').value = spell ? diceFor(spell, slot(), character()) : '';
  $('spell-facts').textContent = '';
  if (!spell) return;
  const dice = field('dice').value;
  const rays = raysFor(spell, slot(), character());
  const what = [rays > 1 ? `${rays} × ${dice}` : dice, spell.heal ? 'healing' : spell.kind].filter(Boolean).join(' ');
  $('spell-facts').textContent = [
    dice && what, spell.attack && `+${saveDC() - 8} to hit`,
    spell.save && `${ABILITY_NAMES[spell.save]} save, DC ${saveDC()}`, shapeText(spell),
    spell.time === 'bonus' && 'bonus action', spell.time === 'reaction' && 'reaction', spell.time === 'long' && 'takes longer than a turn',
    spell.concentration && 'concentration',
  ].filter(Boolean).join(', ');
}
slotSelect.onchange = upcast;

function drawForm() {
  const shape = field<HTMLSelectElement>('shape').value as Shape;
  const area = shape !== 'one' && shape !== 'self';
  const show = (name: string, visible: boolean) => { field(name).closest('label')!.hidden = !visible; };
  show('size', area);
  show('width', shape === 'line');
  show('range', shape === 'circle' || shape === 'cube' || shape === 'one');
  show('dc', !!field<HTMLSelectElement>('save').value || !!chosen?.attack);
  show('half', !!field<HTMLSelectElement>('save').value);
  // An explosion is over at once. Only some spells stay.
  show('stays', area && (!chosen || chosen.stays));
  show('rounds', area && !chosen && field('stays').checked);
  $('spell-aim').textContent = shape === 'self' ? 'Cast' : shape === 'one' ? 'Choose who' : 'Aim';
}
form.addEventListener('input', drawForm);

// ---------- Aiming ----------

interface Aiming {
  casting: Casting; time: Spell['time']; fixed: boolean; hits: string[]; reaches: boolean;
  most: number; // how many targets you can choose
}
let aiming: Aiming | null = null;
export const isAiming = () => aiming !== null;

const number = (name: string) => Math.round(Number(field(name).value)) || 0;
const emptyCasting = (): Casting => ({
  shape: 'one', size: 5, width: 5, range: 0, x: caster?.x ?? 0, y: caster?.y ?? 0, name: '', level: 0, dice: '', kind: '',
  save: '', half: false, dc: saveDC(), stays: false, concentration: false, rounds: 0, targets: [], item: '',
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const shape = field<HTMLSelectElement>('shape').value as Shape;
  const anywhere = shape === 'circle' || shape === 'one' || shape === 'self' || (shape === 'cube' && number('range') > 0);
  if (!caster && !anywhere) {
    $('spell-note').textContent = 'This shape starts at somebody, so select a token first.';
    return;
  }
  const casting: Casting = {
    ...emptyCasting(), shape, size: number('size'), width: number('width'),
    range: shape === 'circle' || shape === 'cube' || shape === 'one' ? number('range') : 0,
    name: field('name').value.trim() || 'Area', level: Number(slotSelect.value) || 0,
    dice: field('dice').value.replace(/\s/g, ''), kind: field<HTMLSelectElement>('kind').value,
    save: field<HTMLSelectElement>('save').value as Ability | '', half: field('half').checked, dc: number('dc'),
    stays: field('stays').checked && (!chosen || chosen.stays), concentration: chosen?.concentration ?? false,
    rounds: number('rounds'), item: scroll,
  };
  dialog.close();
  startAiming(casting, chosen?.time ?? 'action', chosen ? targetsFor(chosen, slot(), character()) : 1);
});

function startAiming(casting: Casting, time: Spell['time'], most: number) {
  aiming = { casting, time, most: game.dm && !casting.item ? Math.max(most, 20) : most, fixed: casting.shape === 'around', hits: [], reaches: true };
  if (casting.shape === 'self') return void go();
  document.body.dataset.view = 'map';
  drawBar();
  if (caster && innerWidth <= 900) centreOnToken(caster); // little room on a phone
  if (casting.shape !== 'one') ask();
}

let asked = '';
function ask() {
  if (!aiming) return;
  const now = `${aiming.casting.x},${aiming.casting.y} ${aiming.casting.targets}`;
  if (now === asked) return;
  asked = now;
  change({ type: 'aim', casting: aiming.casting, token: caster?.id ?? '' });
}

// Called by the map with a place in squares, such as 4.7. The mouse moves the
// area until you click. After that, click again to move it.
export function aimAt(x: number, y: number, clicked: boolean) {
  if (!aiming || aiming.casting.shape === 'around' || (aiming.fixed && !clicked)) return;
  const { casting } = aiming;
  if (casting.shape === 'one') {
    if (clicked) chooseTarget(Math.floor(x), Math.floor(y));
    return;
  }
  // Circles and cubes go on a corner between squares, the others on a square.
  const corner = casting.shape === 'circle' || (casting.shape === 'cube' && casting.range > 0);
  casting.x = corner ? Math.round(x) : Math.floor(x);
  casting.y = corner ? Math.round(y) : Math.floor(y);
  if (clicked) aiming.fixed = true;
  ask();
  drawBar();
}

// Click a token to choose it, and again to let it go.
function chooseTarget(x: number, y: number) {
  if (!aiming) return;
  const under = Object.values(game.tokens).filter((token) => x >= token.x && x < token.x + token.size && y >= token.y && y < token.y + token.size);
  const token = under.sort((a, b) => a.size - b.size)[0]; // small ones are on top
  if (!token) return;
  const { casting, most } = aiming;
  if (casting.targets.includes(token.id)) casting.targets = casting.targets.filter((id) => id !== token.id);
  else casting.targets = [...casting.targets, token.id].slice(-most);
  aiming.fixed = casting.targets.length > 0;
  if (!aiming.fixed) aiming.hits = [];
  ask();
  drawBar();
}

on('aimed', (message) => {
  if (message?.type !== 'aimed' || !aiming) return;
  if (message.x !== aiming.casting.x || message.y !== aiming.casting.y) return; // an older question
  aiming.hits = message.hits;
  aiming.reaches = message.reaches;
  const { shape } = aiming.casting;
  drawPreview(shape !== 'one' ? message.cells : message.hits.flatMap((id) => {
    const token = game.tokens[id];
    if (!token) return [];
    return Array.from({ length: token.size ** 2 }, (_, i) => `${token.x + (i % token.size)},${token.y + Math.floor(i / token.size)}`);
  }));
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
  const one = aiming.casting.shape === 'one';
  $('aim-text').textContent = one && !names.length ? `${aiming.casting.name}: ${aiming.most > 1 && !game.dm ? `choose up to ${aiming.most} targets` : 'choose a target'}`
    : !aiming.reaches ? `${aiming.casting.name}: too far away, or something is in between`
    : `${aiming.casting.name}: ${names.length ? names.join(', ') : 'nobody you can see is inside'}`;
  $<HTMLButtonElement>('aim-go').disabled = !aiming.reaches || !aiming.fixed;
  $('aim-go').textContent = aiming.fixed ? (aiming.casting.item && aiming.casting.dice ? 'Throw' : 'Cast') : one ? 'Click a token' : 'Click the map to aim';
}

function stopAiming() {
  aiming = null;
  asked = '';
  drawPreview([]);
  drawBar();
}
$('aim-cancel').onclick = stopAiming;
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && aiming) stopAiming(); });

$('aim-go').onclick = () => void go();

async function go() {
  if (!aiming) return;
  const { casting, time } = aiming;
  let cost: 'action' | 'bonus' = time === 'bonus' ? 'bonus' : 'action';
  const entry = game.combat?.order.find((other) => other.tokenId === caster?.id);
  const stop = (why: string) => { toast(why); if (casting.shape === 'self') stopAiming(); };
  if (entry && !game.dm && time !== 'reaction') {
    if (time === 'long') return stop(`${casting.name} takes too long to cast in a fight.`);
    if (game.combat?.turnOf !== entry.tokenId) return stop('Wait for your turn.');
    if (cost === 'action' && entry.usedAction) {
      if (entry.usedBonus) return stop('Your action and bonus action are gone.');
      if (!confirm('Your action is gone. Cast it with your bonus action?')) return stop('Not cast.');
      cost = 'bonus';
    } else if (cost === 'bonus' && entry.usedBonus) return stop('Your bonus action is gone.');
  }
  // Real dice: first the d20 for an attack, then the damage. The server rolls
  // spells with several rays.
  let hit = 0;
  let value: number | null = null;
  const spell = spells.find(({ name }) => name === casting.name);
  const rays = spell ? raysFor(spell, casting.level, character()) : 0;
  if (casting.dice.includes('d') && usesRealDice() && rays <= 1 && !(spell?.attack && casting.targets.length > 1)) {
    let dice = casting.dice;
    if (spell?.attack) {
      const shown = await amountOnRealDice('1d20', `${casting.name}, to hit`);
      if (shown === null) return;
      hit = shown;
      if (hit === 20) dice = times(dice, 2, false);
    }
    value = await amountOnRealDice(dice, casting.name);
    if (value === null) return;
  }
  change({ type: 'cast', casting, token: caster?.id ?? '', with: cost, real: value !== null, value: value ?? 0, hit });
  stopAiming();
}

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
  const deals = cast.total > 0 || cast.targets.some((target) => target.amount > 0);
  return make('section', {},
    make('p', {}, make('b', {}, cast.title), cast.total ? `, ${cast.total} ${cast.kind} damage`.replace('  ', ' ') : ''),
    make('ul', { className: 'mobs' }, ...rows),
    make('div', { className: 'cast-buttons' },
      ...(deals ? [make('button', { className: 'primary', textContent: 'Deal this damage', onclick: () => settle(true) })] : []),
      make('button', { textContent: deals ? 'No damage' : 'Done', onclick: () => settle(false) })));
}
on('casts', drawCasts);

field<HTMLSelectElement>('save').append(new Option('No save', ''),
  ...(Object.entries(ABILITY_NAMES)).map(([key, name]) => new Option(name, key)));
