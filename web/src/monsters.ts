// The DM's monster panel. It shows one of three things: the monsters on the
// map, one monster's sheet, or the library to add new ones from.

import { $, make, refill } from './dom';
import { game, on, change } from './net';
import { amountIn, healthBar, hurtTokens } from './health';
import { drawAttacks } from './attacks';
import { isSelected, showToken, viewCentre } from './map';
import type { Ability, LibraryMonster, Monster, Side, Token } from './types';
import { people } from './people';

type View = 'list' | 'sheet' | 'library';
let view: View = 'list';
let current = ''; // id of the monster whose sheet is open
let spot: { x: number; y: number } | null = null; // where new ones go

function show(next: View) {
  view = next;
  document.body.dataset.side = 'monsters';
  document.body.dataset.view = 'characters'; // on a phone, leave the map
  draw();
}

const tokenOf = (monsterId: string): Token | undefined =>
  Object.values(game.tokens).find((token) => token.monsterId === monsterId);

function draw() {
  if (!game.dm) return;
  if (view === 'sheet' && !game.monsters[current]) view = 'list'; // it was deleted
  $('monster-list-view').hidden = view !== 'list';
  $('monster-sheet').hidden = view !== 'sheet';
  $('monster-library').hidden = view !== 'library';
  if (view === 'list') drawList();
  if (view === 'sheet') drawSheet();
  if (view === 'library') drawOwn();
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.back-to-monsters')) {
  button.onclick = () => { spot = null; show('list'); };
}

// ---------- The monsters on the map ----------

function drawList() {
  const tokens = Object.values(game.tokens)
    .filter((token) => game.monsters[token.monsterId])
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  $('no-monsters').hidden = tokens.length > 0;
  refill($('monster-list'), tokens.map((token) => {
    const monster = game.monsters[token.monsterId];
    const notes = [token.side, token.hidden ? 'hidden' : '', monster.status].filter(Boolean).join(', ');
    const dot = make('span', { className: 'dot' });
    dot.style.background = token.color;
    dot.dataset.side = token.side;

    const find = make('button', { className: 'mob', title: 'Show on the map', onclick: () => showToken(token.id) },
      dot,
      make('span', { className: 'mob-name' }, token.name, make('small', {}, notes || monster.kind)),
      make('span', { className: 'mob-hp' }, `${monster.hp}/${monster.maxHp}`, healthBar(monster)));
    find.dataset.key = `find ${token.id}`;
    const open = make('button', { textContent: 'Sheet', onclick: () => openMonster(monster.id) });
    open.dataset.key = `open ${token.id}`;
    open.setAttribute('aria-label', `Open the sheet of ${token.name}`);

    const item = make('li', {}, find, open);
    item.classList.toggle('current', isSelected(token.id));
    item.classList.toggle('ghost', token.hidden);
    item.classList.toggle('down', monster.hp === 0);
    return item;
  }));
}

$('open-library').onclick = () => openLibrary();

// ---------- One monster's sheet ----------

export function openMonster(id: string) {
  current = id;
  show('sheet');
}

const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const modifier = (score: number) => Math.floor((score - 10) / 2);
const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);

const words = (key: keyof Monster, label: string) =>
  `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
const number = (key: keyof Monster, label: string, min: number, max: number) =>
  `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;
const lines = (key: keyof Monster, label: string) =>
  `<label class="long">${label}<textarea data-field="${key}" rows="6"></textarea></label>`;

const sheet = $<HTMLFormElement>('monster-form');
sheet.innerHTML = `
  <div class="name-row" id="mob-token-name"><label>Name players see<input id="mob-name" maxlength="40"></label></div>
  <div class="row">${words('name', 'Creature')}${words('kind', 'Kind')}</div>
  <div class="hit-points">
    <div class="hp-fields three">
      ${number('hp', 'Hit points', 0, 9999)}${number('maxHp', 'Maximum', 1, 9999)}${number('tempHp', 'Temporary', 0, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="mob-amount" type="number" inputmode="numeric" min="0" max="9999" value="1"></label>
      <button type="button" id="mob-damage">Damage</button>
      <button type="button" id="mob-heal">Heal</button>
    </div>
  </div>
  <div class="row three">
    ${number('ac', 'Armour Class', 0, 40)}${number('speed', 'Speed (ft)', 0, 200)}${words('cr', 'Challenge')}
  </div>
  <label>Attitude to the party<select id="mob-side"><option value="">Hostile</option>
    <option value="neutral">Neutral</option><option value="friendly">Friendly</option></select></label>
  <label>Status, such as poisoned<input data-field="status" maxlength="100"></label>
  <div class="abilities small">
    ${ABILITIES.map((key) => `<div><b>${key.toUpperCase()}</b><button type="button" class="ability-roll" data-check="${key}"><output data-mod="${key}"></output></button>
      <input type="number" inputmode="numeric" data-field="${key}" min="1" max="30" aria-label="${key} score"></div>`).join('')}
  </div>
  <div id="mob-attacks" class="attacks"></div>
  ${lines('actions', 'Actions')}
  ${lines('traits', 'Traits')}
  ${lines('notes', 'Your notes')}
  <div class="sheet-end">
    <button type="button" id="mob-save">Save to my creatures</button>
    <button type="button" id="mob-delete">Delete</button>
  </div>`;
const nameBox = $<HTMLInputElement>('mob-name');
const amountBox = $<HTMLInputElement>('mob-amount');
const sideBox = $<HTMLSelectElement>('mob-side');

function drawSheet() {
  const monster = game.monsters[current];
  const token = tokenOf(current);
  $('mob-token-name').hidden = !token; // saved monsters aren't on the map
  if (token && document.activeElement !== nameBox) nameBox.value = token.name;
  sideBox.value = token?.side ?? monster.side;
  for (const input of sheet.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')) {
    if (input !== document.activeElement) input.value = String(monster[input.dataset.field as keyof Monster]);
  }
  for (const key of ABILITIES) {
    const bonus = modifier(monster[key]);
    sheet.querySelector(`[data-mod="${key}"]`)!.textContent = signed(bonus);
    const check = sheet.querySelector<HTMLElement>(`[data-check="${key}"]`)!;
    check.dataset.roll = bonus ? `1d20${bonus < 0 ? '-' : '+'}${Math.abs(bonus)}` : '1d20';
    check.dataset.label = `${token?.name ?? monster.name}: ${key.toUpperCase()} check`;
    check.dataset.token = token?.id ?? '';
    check.setAttribute('aria-label', `Roll a ${key.toUpperCase()} check`);
  }
  sheet.querySelector<HTMLElement>('.hp-change')!.hidden = !token;
  $('mob-save').hidden = !token;
  drawAttacks($('mob-attacks'), monster.actions, token?.name ?? monster.name, token?.id);
}

sheet.addEventListener('submit', (event) => event.preventDefault());
sheet.addEventListener('focusout', () => setTimeout(draw));
sheet.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement;
  const { field } = input.dataset;
  if (!field) return;
  const isNumber = input.type === 'number';
  if (isNumber && (input.value === '' || !input.checkValidity())) return;
  change({
    type: 'update', collection: 'monsters', id: current,
    fields: { [field]: isNumber ? Number(input.value) : input.value },
  });
  draw();
});
nameBox.oninput = () => {
  const token = tokenOf(current);
  if (token) change({ type: 'update', collection: 'tokens', id: token.id, fields: { name: nameBox.value } });
};
// On the map, the token knows. In the list, the creature itself.
sideBox.onchange = () => {
  const token = tokenOf(current);
  const fields = { side: sideBox.value as Side };
  if (token) change({ type: 'update', collection: 'tokens', id: token.id, fields });
  else change({ type: 'update', collection: 'monsters', id: current, fields });
};
const hurtCurrent = (amount: number) => {
  const token = tokenOf(current);
  if (token) hurtTokens([token.id], amount);
};
$('mob-damage').onclick = () => hurtCurrent(amountIn(amountBox));
$('mob-heal').onclick = () => hurtCurrent(-amountIn(amountBox));
$('mob-save').onclick = () => saveToList(current);
$('mob-delete').onclick = () => {
  const token = tokenOf(current);
  const name = token?.name ?? game.monsters[current].name;
  if (!confirm(`Delete ${name}? This can't be undone.`)) return;
  if (token) change({ type: 'remove', collection: 'tokens', id: token.id });
  else change({ type: 'remove', collection: 'monsters', id: current });
};

// Keep a copy of a monster, to use again later.
export function saveToList(monsterId: string) {
  const monster = game.monsters[monsterId];
  const token = tokenOf(monsterId);
  change({
    type: 'add', collection: 'monsters',
    fields: {
      ...monster, hp: monster.maxHp, tempHp: 0, status: '',
      side: token?.side ?? monster.side, size: token?.size ?? monster.size, color: token?.color ?? monster.color,
    },
  });
  openLibrary();
}

// ---------- The library ----------

const SHOWN = 40; // the full list is long, so searching narrows it down
let library: LibraryMonster[] | null = null;
const search = $<HTMLInputElement>('library-search');
const challenge = $<HTMLSelectElement>('library-cr');
const count = $<HTMLInputElement>('library-count');
const startHidden = $<HTMLInputElement>('library-hidden');
const sideSelect = $<HTMLSelectElement>('library-side');

export async function openLibrary(at: { x: number; y: number } | null = null) {
  spot = at;
  show('library');
  if (!library) {
    try {
      const answer = await fetch('monsters.json');
      if (!answer.ok) throw new Error();
      library = await answer.json() as LibraryMonster[];
      refill($('people-library'), people(library).map((person) => libraryRow(person, `people ${person.name}`)));
    } catch {
      $('library-note').textContent = 'The list of monsters could not be loaded. Refresh the page to try again.';
      return;
    }
    const value = (cr: string) => (cr.includes('/') ? 1 / Number(cr.slice(2)) : Number(cr));
    const ratings = [...new Set(library.map((monster) => monster.cr))].sort((a, b) => value(a) - value(b));
    challenge.append(...ratings.map((cr) => new Option(`Challenge ${cr}`, cr)));
  }
  drawLibrary();
}

function drawLibrary() {
  if (!library) return;
  const wanted = search.value.trim().toLowerCase();
  const found = library.filter((monster) =>
    (!challenge.value || monster.cr === challenge.value)
    && `${monster.name} ${monster.kind}`.toLowerCase().includes(wanted));
  refill($('library-list'), found.slice(0, SHOWN).map((monster) => libraryRow(monster, `srd ${monster.name}`)));
  $('library-note').textContent = found.length > SHOWN
    ? `Showing ${SHOWN} of ${found.length}. Search to narrow it down.`
    : found.length ? '' : 'No monsters match. Try another word or challenge rating.';
}

function drawOwn() {
  const own = Object.values(game.monsters).filter((monster) => monster.saved)
    .sort((a, b) => a.name.localeCompare(b.name));
  $('no-own').hidden = own.length > 0;
  refill($('own-list'), own.map((monster) => {
    const edit = make('button', { textContent: 'Edit', onclick: () => openMonster(monster.id) });
    edit.dataset.key = `edit ${monster.id}`;
    edit.setAttribute('aria-label', `Edit ${monster.name}`);
    return libraryRow(monster, monster.id, edit);
  }));
}

function libraryRow(monster: LibraryMonster, key: string, ...more: Node[]) {
  const add = make('button', { textContent: 'Add', className: 'primary', onclick: () => deploy(monster) });
  add.dataset.key = `add ${key}`;
  add.setAttribute('aria-label', `Add ${monster.name} to the map`);
  const facts = [monster.kind, monster.cr && `CR ${monster.cr}`, `${monster.maxHp} HP`].filter(Boolean);
  return make('li', {}, make('span', { className: 'mob-name' }, monster.name, make('small', {}, facts.join(', '))), ...more, add);
}

function deploy(monster: LibraryMonster) {
  const how = Math.max(1, Math.min(20, Math.round(Number(count.value)) || 1));
  // Only the numbers: the server makes a new id.
  change({
    type: 'deploy', fields: { ...monster, notes: monster.notes ?? '', ...(sideSelect.value !== 'usual' && { side: sideSelect.value as Side }) },
    ...(spot ?? viewCentre()), count: how, on: startHidden.checked,
  });
  $('library-done').textContent = `Added ${how === 1 ? '' : `${how} × `}${monster.name}${startHidden.checked ? ', hidden from players' : ''}.`;
}

search.oninput = drawLibrary;
challenge.onchange = drawLibrary;
$('add-token').onclick = () => openLibrary();
$('new-own').onclick = () => {
  openNext = true;
  change({ type: 'add', collection: 'monsters', fields: { name: 'New creature' } });
};
let openNext = false; // open the sheet of the monster we just asked for

on('monsters', (message) => {
  if (openNext && message?.type === 'added' && message.collection === 'monsters' && message.by === game.you) {
    openNext = false;
    return openMonster(message.item.id);
  }
  draw();
});
for (const topic of ['tokens', 'selection', 'online'] as const) on(topic, draw);
