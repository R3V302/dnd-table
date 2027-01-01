// Starting point in the browser: joining the table and the bar at the top.

import { $ } from './dom';
import { game, on, join, refusal, sayWho, seatOf } from './net';
import type { Person } from './types';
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
import './people-admin';

const codeForm = $<HTMLFormElement>('join-form');
const codeInput = $<HTMLInputElement>('code');
const whoForm = $<HTMLFormElement>('who-form');
const newName = $<HTMLInputElement>('new-name');
const pin = $<HTMLInputElement>('pin');

interface Seat { code: string; personId: string; key?: string }

// What this browser remembers, so you only have to do this once.
function remember(values: Seat | null) {
  try {
    if (values) localStorage.setItem('seat', JSON.stringify(values));
    else localStorage.removeItem('seat');
  } catch { /* storage can be switched off */ }
}
function remembered(): Seat | null {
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
  join(codeInput.value.trim().toLowerCase(), remembered()?.personId ?? '', remembered()?.key ?? '');
});

on('refused', () => {
  showOnly('join');
  codeForm.hidden = false;
  whoForm.hidden = true;
  $('join-error').textContent = refusal || 'That code doesn’t match. Check it with your DM.';
});

// ---------- Step 2: who you are (the DM skips this) ----------

let me: Person | null = null; // somebody who played before, or null for a new name

function drawWho() {
  $('known-people').hidden = me !== null || $('people').childElementCount === 0;
  $('name-label').hidden = me !== null;
  newName.required = me === null;
  $('who-title').textContent = me ? me.name : 'Who are you?';
  $('pin-text').textContent = me?.hasPin ? 'Your PIN' : 'Choose a PIN, at least 4 characters';
  $('pin-help').hidden = !!me?.hasPin;
  pin.autocomplete = me?.hasPin ? 'current-password' : 'new-password';
  $('who-go').textContent = me ? 'Join the table' : 'Join as a new player';
  $('who-back').hidden = me === null;
}

on('whoAreYou', (message) => {
  if (message?.type !== 'whoAreYou') return;
  showOnly('join');
  codeForm.hidden = true;
  whoForm.hidden = false;
  const typed = newName.value.trim().toLowerCase();
  // Somebody who typed a name that we know, or who was here before.
  const before = me?.id ?? remembered()?.personId;
  me = message.people.find((person) => person.id === before)
    ?? (message.problem && typed ? message.people.find((person) => person.name.toLowerCase() === typed) : undefined) ?? null;
  $('people').replaceChildren(...message.people.map((person) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = person.name;
    button.onclick = () => { me = person; $('who-error').textContent = ''; drawWho(); pin.focus(); };
    return button;
  }));
  $('who-error').textContent = message.problem;
  pin.value = '';
  drawWho();
});

$('who-back').onclick = () => { me = null; $('who-error').textContent = ''; drawWho(); };

whoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sayWho(me ? { personId: me.id, pin: pin.value } : { name: newName.value.trim(), pin: pin.value });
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
  remember(seatOf());
  pin.value = '';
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
if (seat?.code) join(seat.code, seat.personId, seat.key ?? '');
