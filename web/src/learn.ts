// The spells on a character sheet, and choosing them.

import { $, make, refill, refillWhenNew } from './dom';
import { game, on, change } from './net';
import { canLearn, classOf, spellNamed, spells, type Spell } from './rules';
import { castFromSheet } from './spells';
import type { Character } from './types';

const levelName = (level: number) => (level ? `Level ${level}` : 'Cantrip');
export const byLevel = (a: Spell, b: Spell) => a.level - b.level || a.name.localeCompare(b.name);
export const knownSpells = (c: Character) => c.known.map(spellNamed).filter((spell) => !!spell).sort(byLevel);

// How many you have, and how many the class gives.
function count(c: Character): string {
  const known = classOf(c.className);
  if (!known?.ability) return '';
  const mine = knownSpells(c);
  const cantrips = mine.filter((spell) => !spell.level).length;
  const parts = [];
  if (known.cantrips[c.level - 1]) parts.push(`${cantrips} of ${known.cantrips[c.level - 1]} cantrips`);
  parts.push(`${mine.length - cantrips} of ${known.prepared[c.level - 1]} other spells`);
  return `${parts.join(', ')} for a level ${c.level} ${known.name}.`;
}

export function drawKnown(box: HTMLElement, c: Character) {
  refillWhenNew(box, [c.id, c.known, c.className, c.level, spells.length, game.dm], () => {
    const mine = knownSpells(c);
    const known = classOf(c.className);
    const rows = mine.map((spell) => {
      const facts = [levelName(spell.level), spell.time === 'bonus' && 'bonus action', spell.time === 'reaction' && 'reaction',
        spell.concentration && 'concentration', spell.ritual && 'ritual'].filter(Boolean).join(', ');
      const cast = make('button', { type: 'button', textContent: 'Cast', onclick: () => castFromSheet(c.id, spell) });
      cast.setAttribute('aria-label', `Cast ${spell.name}`);
      return make('li', {}, make('span', { className: 'mob-name' }, spell.name, make('small', {}, facts)), cast);
    });
    const text = count(c) || (known ? `A ${known.name} doesn’t get spells. Your DM can still give you some.`
      : 'Fill in your class at the top to choose spells.');
    return [make('p', { className: 'hint' }, text), make('ul', { className: 'mobs' }, ...rows),
      ...(game.dm || known?.ability ? [make('button', { type: 'button', textContent: 'Choose spells', onclick: () => open(c.id) })] : [])];
  });
}

// ---------- Choosing ----------

const dialog = $<HTMLDialogElement>('learn-dialog');
const search = $<HTMLInputElement>('learn-search');
const level = $<HTMLSelectElement>('learn-level');
const all = $<HTMLInputElement>('learn-all');
let who = '';
let reading = ''; // the spell whose text is open
level.append(new Option('All', ''), ...Array.from({ length: 10 }, (_, i) => new Option(levelName(i), String(i))));

function open(id: string) {
  who = id;
  reading = '';
  search.value = '';
  level.value = '';
  all.checked = false;
  draw();
  dialog.showModal();
}

function draw() {
  const c = game.characters[who];
  if (!c) return dialog.close();
  $('learn-title').textContent = `Spells for ${c.name}`;
  $('learn-count').textContent = count(c);
  const wanted = search.value.trim().toLowerCase();
  const found = spells.filter((spell) => (c.known.includes(spell.name) || canLearn(c, spell) || (game.dm && all.checked))
    && spell.name.toLowerCase().includes(wanted) && (!level.value || spell.level === Number(level.value))).sort(byLevel);
  const scrolled = $('learn-list').scrollTop;
  refill($('learn-list'), found.map((spell) => {
    const box = make('input', { type: 'checkbox', checked: c.known.includes(spell.name) });
    box.onchange = () => change({ type: 'learn', id: who, name: spell.name, on: box.checked });
    box.dataset.key = `box ${spell.name}`;
    box.setAttribute('aria-label', `${c.name} knows ${spell.name}`);
    const read = make('button', {
      className: 'mob', title: 'Read what it does',
      onclick: () => { reading = reading === spell.name ? '' : spell.name; draw(); },
    }, make('span', { className: 'mob-name' }, spell.name, make('small', {}, levelName(spell.level))));
    read.dataset.key = `read ${spell.name}`;
    read.setAttribute('aria-expanded', String(reading === spell.name));
    const row = make('li', {}, make('label', { className: 'check' }, box), read);
    if (reading === spell.name) row.append(make('p', { textContent: spell.text }));
    return row;
  }));
  $('learn-list').scrollTop = scrolled;
}
search.oninput = draw;
level.onchange = draw;
all.onchange = draw;
$('learn-done').onclick = () => dialog.close();
on('characters', () => { if (dialog.open) draw(); });
