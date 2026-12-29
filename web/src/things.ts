// Doors, stairs and lights: drawing them, using them, and the DM's settings for
// them. The rules are in things.go.

import { $, make, refill } from './dom';
import { game, on, change, canEditToken } from './net';
import { isSelected } from './map';
import { toast } from './toast';
import type { Thing, Token } from './types';

const layer = $('things');

export const thingAt = (square: { x: number; y: number }) =>
  game.map.things.find((thing) => thing.kind !== 'area' && thing.x === square.x && thing.y === square.y);
export const areaAt = (square: { x: number; y: number }) =>
  game.map.things.find((thing) => thing.kind === 'area' && thing.cells.includes(`${square.x},${square.y}`));

// "Moonbeam: 2d10 radiant when you enter it, 8 rounds left"
export const areaText = (area: Thing) => (area.about ? `${area.name}: ${area.about}` : area.name);

const isNextTo = (token: Token, { x, y }: Thing) =>
  x >= token.x - 1 && x <= token.x + token.size && y >= token.y - 1 && y <= token.y + token.size;

// "Open the door", or whatever using it would do now.
function whatItDoes(thing: Thing): string {
  if (thing.kind === 'stairs') return `Take the ${thing.name}`;
  if (thing.kind === 'light') return `${thing.lit ? 'Put out' : 'Light'} the ${thing.name}`;
  return `${thing.open ? 'Close' : 'Open'} the ${thing.name}`;
}

// ---------- Drawing ----------

function draw() {
  const open = new Set(game.map.floor);
  const isOpen = (x: number, y: number) => open.has(`${x},${y}`);
  drawAreas();
  refill(layer, game.map.things.filter((thing) => thing.kind !== 'area').map((thing) => {
    const button = make('button', {
      className: `thing ${thing.kind}`,
      title: thing.name + (thing.locked ? ' (locked)' : '') + (thing.secret ? ' (secret)' : ''),
      // A mouse is handled by the map, see clickThing. This is for touch and keys.
      onclick: () => clickThing(thing),
    });
    button.dataset.key = thing.id;
    button.setAttribute('aria-label', whatItDoes(thing));
    button.style.setProperty('--x', String(thing.x));
    button.style.setProperty('--y', String(thing.y));
    button.classList.toggle('open', thing.open);
    button.classList.toggle('lit', thing.lit);
    button.classList.toggle('secret', thing.secret);
    button.classList.toggle('locked', thing.locked);
    // Draw a door across the way you walk through it.
    button.classList.toggle('upright', isOpen(thing.x - 1, thing.y) || isOpen(thing.x + 1, thing.y));
    return button;
  }));
  drawNearby();
}

// What spells left behind, such as fire or fog. Like the walking area, it has
// one pixel per square.
const AREA_COLOURS: Record<string, string> = {
  fire: '#e8590c', cold: '#4dabf7', acid: '#82c91e', poison: '#5c940d', lightning: '#fab005', thunder: '#868e96',
  necrotic: '#495057', radiant: '#ffd43b', psychic: '#cc5de8', force: '#845ef7',
};
function drawAreas() {
  const canvas = $<HTMLCanvasElement>('areas');
  canvas.width = game.map.cols;
  canvas.height = game.map.rows;
  const pen = canvas.getContext('2d')!;
  pen.globalAlpha = 0.45;
  const names: Node[] = [];
  for (const area of game.map.things.filter((thing) => thing.kind === 'area')) {
    pen.fillStyle = AREA_COLOURS[area.damage] ?? '#7048a8';
    const cells = area.cells.map((cell) => cell.split(',').map(Number));
    for (const [x, y] of cells) pen.fillRect(x, y, 1, 1);
    // Its name goes at the top.
    const top = Math.min(...cells.map(([, y]) => y));
    const row = cells.filter(([, y]) => y === top).map(([x]) => x);
    const label = make('span', { className: 'area-name', textContent: area.name + (area.rounds > 0 && area.rounds <= 10 ? `, ${area.rounds} left` : ''), title: areaText(area) });
    label.style.setProperty('--x', String((Math.min(...row) + Math.max(...row) + 1) / 2));
    label.style.setProperty('--y', String(top));
    names.push(label);
  }
  $('area-names').replaceChildren(...names);
}

// The buttons for what your character can reach. They also work when a token
// covers the thing itself.
function drawNearby() {
  const tokens = Object.values(game.tokens)
    .filter((token) => canEditToken(token) && (!game.dm || isSelected(token.id)));
  const buttons = tokens.flatMap((token) => game.map.things
    .filter((thing) => thing.kind !== 'area' && isNextTo(token, thing))
    .map((thing) => {
      const who = tokens.length > 1 ? `${game.characters[token.characterId]?.name || token.name}: ` : '';
      const button = make('button', { textContent: who + whatItDoes(thing), onclick: () => use(thing, token) });
      button.dataset.key = `${token.id} ${thing.id}`;
      return button;
    }));
  if (!game.dm) {
    for (const area of game.map.things.filter((thing) => thing.kind === 'area' && thing.mine)) {
      const button = make('button', { textContent: `End ${area.name}`, onclick: () => change({ type: 'endArea', id: area.id }) });
      button.dataset.key = `end ${area.id}`;
      buttons.push(button);
    }
  }
  refill($('nearby'), buttons.slice(0, 8));
  $('nearby').hidden = buttons.length === 0;
}

// ---------- Using ----------

export function clickThing(thing: Thing) {
  const near = Object.values(game.tokens).filter((token) => canEditToken(token) && isNextTo(token, thing));
  const token = near.find((other) => isSelected(other.id)) ?? (game.dm ? undefined : near[0]);
  if (token) return use(thing, token);
  if (!game.dm) return toast('Move next to it first.');
  if (thing.kind === 'stairs') editThing(thing);
  else change({ type: 'useThing', id: thing.id, token: '', with: '' });
}

function use(thing: Thing, token: Token) {
  let cost: '' | 'action' | 'bonus' = '';
  if (thing.kind !== 'stairs') {
    const paid = howToPay(token);
    if (paid === null) return;
    cost = paid;
  }
  change({ type: 'useThing', id: thing.id, token: token.id, with: cost });
}

// In a fight, one thing per turn is free. After that it takes your action.
function howToPay(token: Token): '' | 'action' | 'bonus' | null {
  const entry = game.combat?.order.find((other) => other.tokenId === token.id);
  if (!entry || game.dm) return '';
  if (game.combat?.turnOf !== token.id) {
    toast('Wait for your turn.');
    return null;
  }
  if (!entry.usedFree) return '';
  if (!entry.usedAction) {
    return confirm('You’ve used your free interaction this turn. Use your action for this?') ? 'action' : null;
  }
  if (!entry.usedBonus) {
    return confirm('Your action is gone too. Use your bonus action? Only some characters can, such as a Thief.') ? 'bonus' : null;
  }
  toast('You have nothing left for that this turn.');
  return null;
}

// ---------- The DM's settings ----------

const dialog = $<HTMLDialogElement>('thing-dialog');
const nameInput = $<HTMLInputElement>('thing-name');
const mapSelect = $<HTMLSelectElement>('thing-map');
const spotSelect = $<HTMLSelectElement>('thing-spot');
const radiusInput = $<HTMLInputElement>('thing-radius');
let editing: Thing | null = null;
let waitingFor: { x: number; y: number } | null = null; // new stairs, to open their settings

export const updateThing = (thing: Thing, fields: Partial<Thing>) =>
  change({ type: 'updateThing', id: thing.id, fields });

export function addThing(kind: Thing['kind'], square: { x: number; y: number }) {
  if (kind === 'stairs') waitingFor = square;
  change({ type: 'addThing', kind, ...square });
}

export function editThing(thing: Thing) {
  editing = thing;
  nameInput.value = thing.name;
  radiusInput.value = String(thing.radius);
  $('thing-stairs').hidden = thing.kind !== 'stairs';
  $('thing-light').hidden = thing.kind !== 'light';
  mapSelect.replaceChildren(new Option('Nowhere yet', ''), ...game.maps.map(({ id, name }) => new Option(name, id)));
  mapSelect.value = thing.toMap;
  fillSpots(thing.toThing);
  dialog.showModal();
}

function fillSpots(chosen: string) {
  const map = game.maps.find(({ id }) => id === mapSelect.value);
  spotSelect.closest('label')!.hidden = !map;
  const others = map?.stairs.filter(({ id }) => id !== editing?.id) ?? [];
  // Number them when several have the same name.
  spotSelect.replaceChildren(
    new Option('The party’s starting point', ''),
    ...others.map(({ id, name }, i) => {
      const same = others.filter((other) => other.name === name);
      return new Option(same.length > 1 ? `${name} ${same.findIndex((other) => other.id === id) + 1}` : name, id);
    }));
  spotSelect.value = chosen;
  if (spotSelect.selectedIndex < 0) spotSelect.value = '';
}
mapSelect.onchange = () => fillSpots('');
$('thing-cancel').onclick = () => dialog.close();
$('thing-form').addEventListener('submit', () => {
  if (!editing) return;
  updateThing(editing, {
    name: nameInput.value.trim() || editing.name, radius: Number(radiusInput.value) || editing.radius,
    toMap: mapSelect.value, toThing: mapSelect.value ? spotSelect.value : '',
  });
});

// ---------- When something changes ----------

on('map', () => {
  draw();
  const added = waitingFor && thingAt(waitingFor);
  if (added?.kind === 'stairs') {
    waitingFor = null;
    editThing(added);
  }
});
for (const topic of ['tokens', 'selection', 'characters'] as const) on(topic, drawNearby);
on('note', (message) => { if (message?.type === 'note') toast(message.text); });
