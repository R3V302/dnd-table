// The DM's list of players: help with a forgotten PIN, and removing somebody.

import { $, make, refill } from './dom';
import { game, on, change } from './net';

function draw() {
  if (!game.dm) return;
  $('no-people').hidden = game.people.length > 0;
  refill($('people-list'), game.people.map(({ id, name, hasPin }) => {
    const notes = [game.online.includes(name) && 'here now', !hasPin && 'no PIN yet'].filter(Boolean).join(', ');
    const row = make('li', {}, make('span', { className: 'mob-name' }, name, make('small', {}, notes)));
    if (hasPin) {
      const reset = make('button', { textContent: 'Take off PIN', onclick: () => {
        if (confirm(`Take off ${name}’s PIN? They are logged out everywhere, and choose a new one when they join. Ask them to do that right away, because until then anybody with the player code can.`)) {
          change({ type: 'resetPIN', id });
        }
      } });
      reset.dataset.key = `pin ${id}`;
      reset.setAttribute('aria-label', `Take off the PIN of ${name}`);
      row.append(reset);
    }
    const remove = make('button', { textContent: 'Remove', onclick: () => {
      if (confirm(`Remove ${name} from the table? You keep their characters. This also makes a new player code. Everybody else stays logged in.`)) {
        change({ type: 'removePerson', id });
      }
    } });
    remove.dataset.key = `remove ${id}`;
    remove.setAttribute('aria-label', `Remove ${name}`);
    row.append(remove);
    return row;
  }));
}
on('players', draw);
on('online', draw);
