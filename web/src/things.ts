// Doors, stairs and lights: drawing them, using them, and the DM's settings for
// them. The rules are in things.go.

import { $, make, refill } from './dom';
import { game, on, change, canEditToken } from './net';
import { isSelected } from './map';
import { toast } from './toast';
import type { Thing, Token } from './types';

const layer = $('things');

export const thingAt = (square: { x: number; y: number }) =>
  game.map.things.find((thing) => thing.x === square.x && thing.y === square.y);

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
  refill(layer, game.map.things.map((thing) => {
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

// The buttons for what your character can reach. They also work when a token
// covers the thing itself.
function drawNearby() {
  const tokens = Object.values(game.tokens)
    .filter((token) => canEditToken(token) && (!game.dm || isSelected(token.id)));
  const buttons = tokens.flatMap((token) => game.map.things
    .filter((thing) => isNextTo(token, thing))
    .map((thing) => {
      const who = tokens.length > 1 ? `${game.characters[token.characterId]?.name || token.name}: ` : '';
      const button = make('button', { textContent: who + whatItDoes(thing), onclick: () => use(thing, token) });
      button.dataset.key = `${token.id} ${thing.id}`;
      return button;
    }));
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
