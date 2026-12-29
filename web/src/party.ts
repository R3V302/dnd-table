// The party panel: how everybody is doing, for all players and the DM.

import { $, make, refill } from './dom';
import { game, on } from './net';
import { healthBar } from './health';
import { showToken } from './map';
import { openCharacter } from './sheet';

export const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

function draw() {
  const party = Object.values(game.characters)
    .filter((c) => c.ownerId)
    .sort((a, b) => Number(b.ownerId === game.personId) - Number(a.ownerId === game.personId)
      || a.name.localeCompare(b.name));
  $('no-party').hidden = party.length > 0;

  refill($('party-list'), party.map((c) => {
    const player = game.people.find((person) => person.id === c.ownerId)?.name ?? '';
    const token = Object.values(game.tokens).find((t) => t.characterId === c.id);
    const about = [player, `${c.className || 'Level'} ${c.level}`, `${c.xp} XP`].filter(Boolean).join(', ');

    const open = make('button', { className: 'mob', onclick: () => openCharacter(c.id) },
      make('span', { className: 'mob-name' }, c.name || 'Unnamed', make('small', {}, about)));
    open.dataset.key = `open ${c.id}`;
    open.title = 'Open the sheet';
    const top = make('div', { className: 'party-top' }, open);
    if (token) {
      const find = make('button', { textContent: 'Find', title: 'Show on the map', onclick: () => showToken(token.id) });
      find.dataset.key = `find ${c.id}`;
      find.setAttribute('aria-label', `Show ${c.name} on the map`);
      top.append(find);
    }

    const card = make('li', {}, top,
      make('p', { className: 'party-hp' },
        make('b', {}, `${c.hp}/${c.maxHp}`), ` HP${c.tempHp ? ` + ${c.tempHp} temporary` : ''}`,
        make('span', {}, `AC ${c.ac}`)),
      healthBar(c));
    card.classList.toggle('low', c.hp > 0 && c.hp * 2 <= c.maxHp);
    card.classList.toggle('down', c.hp === 0);
    if (c.status) card.append(make('p', { className: 'party-status', textContent: c.status }));

    const slots = c.slots.flatMap((max, i) => {
      if (!max) return [];
      const left = max - c.slotsUsed[i];
      const row = make('span', { className: 'slots' }, `${ORDINALS[i]} `, '●'.repeat(left) + '○'.repeat(max - left));
      row.setAttribute('role', 'img');
      row.setAttribute('aria-label', `${left} of ${max} ${ORDINALS[i]} level slots left`);
      return [row];
    });
    if (slots.length) card.append(make('p', { className: 'party-slots' }, ...slots));
    return card;
  }));
}

for (const topic of ['characters', 'tokens', 'players'] as const) on(topic, draw);

// The tabs at the top of the side panel.
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-side-tab]')) {
  button.onclick = () => { document.body.dataset.side = button.dataset.sideTab; };
}
