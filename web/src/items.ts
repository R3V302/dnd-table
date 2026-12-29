// What a character carries: the list on the sheet, adding things, and using
// them. The server takes away what is used up, see items.go.

import { $, make, refill, refillWhenNew } from './dom';
import { game, on, change, canEditCharacter } from './net';
import { amountOnRealDice, usesRealDice } from './dice';
import { items, spellNamed, spells } from './rules';
import { castFromSheet, throwItem } from './spells';
import type { Character, Item } from './types';

const SCROLL = 'Scroll of ';
const scrollSpell = (item: Item) => (item.name.startsWith(SCROLL) ? spellNamed(item.name.slice(SCROLL.length)) : undefined);

function useLabel(item: Item): string {
  if (item.kind === 'Potion') return 'Drink';
  if (item.dice) return 'Throw';
  return scrollSpell(item) ? 'Cast' : 'Use';
}

async function use(c: Character, item: Item, to = '') {
  dialog.close();
  const spell = scrollSpell(item);
  if (spell) return castFromSheet(c.id, spell, item.id);
  if (item.dice) return throwItem(c.id, item);
  let value: number | null = null;
  if (item.heal && usesRealDice()) {
    value = await amountOnRealDice(item.heal, item.name);
    if (value === null) return;
  }
  change({ type: 'useItem', id: c.id, item: item.id, to, real: value !== null, value: value ?? 0 });
}

// ---------- On the sheet ----------

export function drawItems(box: HTMLElement, c: Character) {
  refillWhenNew(box, [c.id, c.items, c.str, canEditCharacter(c)], () => {
    const rows = [...c.items].sort((a, b) => Number(b.uses) - Number(a.uses) || a.name.localeCompare(b.name)).map((item) => {
      const open = make('button', { type: 'button', className: 'mob', title: 'More about this', onclick: () => openItem(c.id, item.id) },
        make('span', { className: 'mob-name' }, item.count > 1 ? `${item.name} × ${item.count}` : item.name, make('small', {}, item.kind)));
      open.dataset.key = `open ${item.id}`;
      const row = make('li', {}, open);
      if (item.uses) {
        const button = make('button', { type: 'button', textContent: useLabel(item), onclick: () => use(c, item) });
        button.dataset.key = `use ${item.id}`;
        button.setAttribute('aria-label', `${useLabel(item)} ${item.name}`);
        row.append(button);
      }
      return row;
    });
    const weight = c.items.reduce((sum, item) => sum + item.weight * item.count, 0);
    return [
      make('p', { className: 'hint' }, c.items.length
        ? `Carrying ${Math.round(weight * 10) / 10} of ${c.str * 15} lb.` : 'Nothing yet.'),
      make('ul', { className: 'mobs' }, ...rows),
      make('button', { type: 'button', textContent: 'Add something', onclick: () => openAdd(c.id) }),
    ];
  });
}

// ---------- One thing ----------

const dialog = $<HTMLDialogElement>('item-dialog');
const have = $<HTMLInputElement>('item-have');
const giveTo = $<HTMLSelectElement>('item-to');
let who = '';
let which = '';
const current = () => game.characters[who]?.items.find(({ id }) => id === which);

function openItem(characterId: string, itemId: string) {
  who = characterId;
  which = itemId;
  draw();
  dialog.showModal();
}

function draw() {
  const c = game.characters[who];
  const item = current();
  if (!c || !item) return dialog.close();
  $('item-title').textContent = item.name;
  $('item-facts').textContent = [item.kind, item.weight && `${item.weight} lb`, item.cost].filter(Boolean).join(', ');
  $('item-note').textContent = item.note;
  if (have !== document.activeElement) have.value = String(item.count);
  const others = Object.values(game.characters).filter((other) => other.id !== who);
  $('item-give').hidden = !others.length;
  if (giveTo !== document.activeElement) {
    const chosen = giveTo.value;
    giveTo.replaceChildren(...others.map((other) => new Option(other.name || 'Unnamed', other.id)));
    if (others.some(({ id }) => id === chosen)) giveTo.value = chosen;
  }

  // A potion can also go to somebody next to you, such as a friend who is down.
  const token = Object.values(game.tokens).find((other) => other.characterId === who);
  const near = item.kind === 'Potion' && token ? Object.values(game.tokens).filter((other) => other.id !== token.id
    && other.x <= token.x + token.size && other.x + other.size >= token.x
    && other.y <= token.y + token.size && other.y + other.size >= token.y) : [];
  refill($('item-uses'), item.uses ? [
    make('button', { textContent: item.kind === 'Potion' ? 'Drink it' : `${useLabel(item)} it`, onclick: () => use(c, item) }),
    ...near.map((other) => make('button', {
      textContent: `Give it to ${game.characters[other.characterId]?.name || other.name} to drink`, onclick: () => use(c, item, other.id),
    }))] : []);
  for (const input of dialog.querySelectorAll<HTMLInputElement>('#item-have, #item-give *, #item-uses button, #item-remove')) {
    input.disabled = !canEditCharacter(c);
  }
}
have.onchange = () => {
  if (have.value !== '' && have.checkValidity()) change({ type: 'changeItem', id: who, item: which, count: Math.round(Number(have.value)) });
};
$('item-give-go').onclick = () => { if (giveTo.value) change({ type: 'giveItem', id: who, item: which, to: giveTo.value, count: 1 }); };
$('item-remove').onclick = () => {
  if (confirm(`Throw away ${current()?.name}?`)) change({ type: 'changeItem', id: who, item: which, count: 0 });
};
$('item-close').onclick = () => dialog.close();
for (const topic of ['characters', 'tokens'] as const) on(topic, () => { if (dialog.open) draw(); });

// ---------- Adding ----------

const adding = $<HTMLDialogElement>('add-item-dialog');
const search = $<HTMLInputElement>('item-search');
const count = $<HTMLInputElement>('item-count');
const SHOWN = 40;

function openAdd(characterId: string) {
  who = characterId;
  search.value = '';
  count.value = '1';
  $('item-added').textContent = '';
  drawAdd();
  adding.showModal();
}

function drawAdd() {
  const wanted = search.value.trim().toLowerCase();
  const all: Pick<Item, 'name' | 'kind' | 'cost'>[] = [...items];
  if ('scroll of '.includes(wanted.slice(0, 10)) && wanted) {
    all.push(...spells.map((spell) => ({ name: SCROLL + spell.name, kind: 'Scroll', cost: '' })));
  }
  // Every word has to be in it, so "potion heal" finds all healing potions.
  const words = wanted.split(/\s+/);
  const found = all.filter((item) => words.every((word) => item.name.toLowerCase().includes(word)));
  const starts = (item: { name: string }) => Number(item.name.toLowerCase().startsWith(wanted));
  found.sort((a, b) => starts(b) - starts(a) || a.name.localeCompare(b.name));
  refill($('item-list'), found.slice(0, SHOWN).map((item) => {
    const button = make('button', { textContent: 'Add', className: 'primary', onclick: () => add(item.name, {}) });
    button.dataset.key = item.name;
    button.setAttribute('aria-label', `Add ${item.name}`);
    return make('li', {}, make('span', { className: 'mob-name' }, item.name,
      make('small', {}, [item.kind, item.cost].filter(Boolean).join(', '))), button);
  }));
  const own = search.value.trim();
  $('item-own').hidden = !own || found.some((item) => item.name.toLowerCase() === own.toLowerCase());
  $('item-own').textContent = `Add “${own}” as your own thing`;
}

function add(name: string, fields: Partial<Item>) {
  const how = Math.max(1, Math.min(9999, Math.round(Number(count.value)) || 1));
  change({ type: 'addItem', id: who, name, count: how, fields });
  $('item-added').textContent = `Added ${how > 1 ? `${how} × ` : ''}${name}.`;
}
search.oninput = drawAdd;
$('item-own').onclick = () => {
  const note = prompt(`What is ${search.value.trim()}? You can leave this empty.`);
  if (note !== null) add(search.value.trim(), { kind: 'Own', note });
};
$('item-done').onclick = () => adding.close();
