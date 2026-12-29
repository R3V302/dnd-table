// Starting point in the browser: joining the table and the bar at the top.

import { $ } from './dom';
import { game, on, join, roomCode, sayWho } from './net';
import './map';
import './sheet';
import './turns';
import './monsters';
import './party';
import './dice';
import './maps';
import './things';
import './spells';
import './conditions';
import './learn';
import './items';
import './progress';
import './watch';

const codeForm = $<HTMLFormElement>('join-form');
const codeInput = $<HTMLInputElement>('code');
const whoForm = $<HTMLFormElement>('who-form');
const newName = $<HTMLInputElement>('new-name');

// What this browser remembers, so you only have to do this once.
function remember(values: { code: string; personId: string } | null) {
  try {
    if (values) localStorage.setItem('seat', JSON.stringify(values));
    else localStorage.removeItem('seat');
  } catch { /* storage can be switched off */ }
}
function remembered(): { code: string; personId: string } | null {
  try {
    return JSON.parse(localStorage.getItem('seat') ?? 'null');
  } catch {
    return null;
  }
}

// ---------- Step 1: the code ----------

codeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  $('join-error').textContent = '';
  join(codeInput.value.trim().toLowerCase(), remembered()?.personId ?? '');
});

on('refused', () => {
  showOnly('join');
  codeForm.hidden = false;
  whoForm.hidden = true;
  $('join-error').textContent = 'That code doesn’t match. Check it with your DM.';
});

// ---------- Step 2: who you are (the DM skips this) ----------

on('whoAreYou', (message) => {
  if (message?.type !== 'whoAreYou') return;
  showOnly('join');
  codeForm.hidden = true;
  whoForm.hidden = false;
  $('known-people').hidden = message.people.length === 0;
  $('people').replaceChildren(...message.people.map((person) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = person.name;
    button.onclick = () => sayWho({ personId: person.id });
    return button;
  }));
});

whoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (newName.value.trim()) sayWho({ name: newName.value.trim() });
});

// ---------- At the table ----------

function showOnly(part: 'join' | 'table') {
  $('join').hidden = part !== 'join';
  $('table').hidden = part !== 'table';
}

on('online', () => {
  // The style sheet hides everything marked dm-only from players.
  document.body.dataset.role = game.dm ? 'dm' : 'player';
  showOnly('table');
  $('status').textContent = '';
  remember({ code: roomCode(), personId: game.personId });
});

on('offline', () => {
  const message = 'Connection lost. Trying again…';
  $('status').textContent = message;
  if (!$('join').hidden) $('join-error').textContent = message;
});

on('players', () => {
  const me = game.dm ? 'DM' : game.people.find((person) => person.id === game.personId)?.name;
  $('players').textContent =
    `At the table: ${game.online.map((name) => (name === me ? `${name} (you)` : name)).join(', ')}`;
});

$('leave').onclick = () => {
  remember(null);
  location.reload();
};

// On a phone, only one side shows at a time.
for (const button of document.querySelectorAll<HTMLButtonElement>('nav [data-show]')) {
  button.onclick = () => { document.body.dataset.view = button.dataset.show; };
}

const seat = remembered();
if (seat?.code) join(seat.code, seat.personId);
