// The menu you get from right-clicking a token or the map.

import { $, make } from './dom';
import { game, change, canEditToken } from './net';
import { amountIn, describe, hurtTokens } from './health';
import { inFight } from './movement';
import { openCharacter } from './sheet';
import { openConditions } from './conditions';
import { addThing, areaAt, areaText, editThing, thingAt, updateThing } from './things';
import type { Side, Thing } from './types';
import { openLibrary, openMonster, saveToList } from './monsters';

const menu = $('menu');
let cameFrom: HTMLElement | null = null; // to give the keyboard its place back

function open(event: MouseEvent, title: string, items: Node[]) {
  cameFrom = document.activeElement as HTMLElement | null;
  menu.replaceChildren(make('p', { textContent: title }), ...items);
  menu.hidden = false;
  // Stay inside the window. From the keyboard, there is no mouse position.
  const from = (event.target as Element).getBoundingClientRect();
  const x = event.clientX || from.right;
  const y = event.clientY || from.bottom;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
  menu.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
}

export function closeMenu() {
  if (menu.hidden) return;
  const hadFocus = menu.contains(document.activeElement);
  menu.hidden = true;
  if (hadFocus) cameFrom?.focus({ preventScroll: true });
}

const item = (text: string, action: () => void, className = '') =>
  make('button', { textContent: text, className, onclick: () => { closeMenu(); action(); } });

export function openTokenMenu(event: MouseEvent, ids: string[]) {
  const tokens = ids.map((id) => game.tokens[id]).filter((token) => token && canEditToken(token));
  if (!tokens.length) return closeMenu();
  const one = tokens.length === 1 ? tokens[0] : null;
  const character = one && game.characters[one.characterId];
  const items: Node[] = [];

  const amount = make('input', { type: 'number', min: '0', max: '9999', value: '1', inputMode: 'numeric' });
  amount.setAttribute('aria-label', 'Amount');
  const hurt = (sign: number) => () => hurtTokens(ids, sign * amountIn(amount));
  const damage = item('Damage', hurt(1));
  amount.onkeydown = (e) => { if (e.key === 'Enter') damage.click(); };
  amount.onfocus = () => amount.select();
  items.push(make('div', { className: 'menu-hp' }, amount, damage, item('Heal', hurt(-1))));

  if (character) items.push(item('Open sheet', () => openCharacter(character.id)));
  if (one && game.monsters[one.monsterId]) items.push(item('Open sheet', () => openMonster(one.monsterId)));

  items.push(item('Conditions', () => openConditions(tokens.map(({ id }) => id))));
  if (game.dm) {
    const monsters = tokens.filter((token) => game.monsters[token.monsterId]).map((token) => token.id);
    if (monsters.length) items.push(item('Duplicate', () => change({ type: 'duplicate', ids: monsters })));
    const sides: [Side, string][] = [['', 'Make hostile'], ['neutral', 'Make neutral'], ['friendly', 'Make friendly']];
    for (const [side, text] of sides) {
      const others = tokens.filter((token) => monsters.includes(token.id) && token.side !== side);
      if (others.length) items.push(item(text, () => {
        for (const { id } of others) change({ type: 'update', collection: 'tokens', id, fields: { side } });
      }));
    }
    const setHidden = (hidden: boolean) => () => {
      for (const { id } of tokens) change({ type: 'update', collection: 'tokens', id, fields: { hidden } });
    };
    if (tokens.some((token) => token.hidden)) items.push(item('Reveal to players', setHidden(false)));
    if (tokens.some((token) => !token.hidden)) items.push(item('Hide from players', setHidden(true)));
    if (game.combat) {
      const fighting = tokens.filter(inFight);
      const watching = tokens.filter((token) => !inFight(token));
      const send = (type: 'joinCombat' | 'leaveCombat', list: typeof tokens) => () => {
        for (const { id } of list) change({ type, id });
      };
      if (watching.length) items.push(item('Add to the fight', send('joinCombat', watching)));
      if (fighting.length) items.push(item('Take out of the fight', send('leaveCombat', fighting)));
    }
    if (one && monsters.length) items.push(item('Save to my creatures', () => saveToList(one.monsterId)));
  }

  const title = one ? character?.name || one.name : `${tokens.length} tokens`;
  const what = one?.characterId ? 'Remove from map' : 'Delete';
  // Players can't leave the map in the middle of a fight.
  if (game.dm || !tokens.some(inFight)) items.push(item(what, () => {
    if (!confirm(`${what === 'Delete' ? 'Delete' : 'Remove'} ${title}?`)) return;
    for (const { id } of tokens) change({ type: 'remove', collection: 'tokens', id });
  }, 'danger'));

  open(event, one ? `${title}: ${describe(one)}` : title, items);
}

export function openMapMenu(event: MouseEvent, square: { x: number; y: number }) {
  const thing = thingAt(square) ?? areaAt(square);
  if (thing) return openThingMenu(event, thing);
  open(event, 'This spot', [
    item('Add creatures here', () => openLibrary(square)),
    item('Add a door', () => addThing('door', square)),
    item('Add stairs or a portal', () => addThing('stairs', square)),
    item('Add a light', () => addThing('light', square)),
    item('The party starts here', () => change({ type: 'setStart', ...square })),
  ]);
}

function openThingMenu(event: MouseEvent, thing: Thing) {
  const items: Node[] = [];
  if (thing.kind === 'area') {
    return open(event, areaText(thing), [thing.mine
      ? item('End it', () => change({ type: 'endArea', id: thing.id }), 'danger')
      : item('Remove', () => change({ type: 'removeThing', id: thing.id }), 'danger')]);
  }
  const toggle = (text: string, fields: Partial<Thing>) => items.push(item(text, () => updateThing(thing, fields)));
  if (thing.kind === 'door') {
    toggle(thing.open ? 'Close' : 'Open', { open: !thing.open });
    toggle(thing.locked ? 'Unlock' : 'Lock', { locked: !thing.locked });
  } else if (thing.kind === 'light') {
    toggle(thing.lit ? 'Put out' : 'Light', { lit: !thing.lit });
  } else {
    toggle(thing.locked ? 'Let players through' : 'Stop players going through', { locked: !thing.locked });
  }
  toggle(thing.secret ? 'Show to players' : 'Make it secret', { secret: !thing.secret });
  items.push(item(thing.kind === 'stairs' ? 'Name and where it leads' : 'Settings', () => editThing(thing)));
  items.push(item('Remove', () => change({ type: 'removeThing', id: thing.id }), 'danger'));
  const to = game.maps.find(({ id }) => id === thing.toMap)?.name;
  open(event, thing.kind === 'stairs' ? `${thing.name}: ${to ? `leads to “${to}”` : 'leads nowhere yet'}` : thing.name, items);
}

menu.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const all = [...menu.querySelectorAll<HTMLElement>('input, button')];
  const next = all.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1);
  all[(next + all.length) % all.length].focus();
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });
document.addEventListener('pointerdown', (event) => {
  if (!menu.contains(event.target as Node)) closeMenu();
}, true);
window.addEventListener('blur', closeMenu);
$('scroller').addEventListener('wheel', closeMenu);
