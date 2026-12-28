// Starting point in the browser: joining the table and the bar at the top.

import { game, on, join } from './net.js';
import './map.js';
import './sheet.js';

const $ = (id) => document.getElementById(id);
const form = $('join-form');

// Remember the name and code, so a refresh is quick.
try {
  form.elements.name.value = localStorage.getItem('name') ?? '';
  form.elements.code.value = localStorage.getItem('code') ?? '';
} catch { /* storage can be switched off */ }

form.addEventListener('submit', (event) => {
  event.preventDefault();
  $('join-error').textContent = '';
  join(form.elements.name.value.trim() || 'Player', form.elements.code.value.trim().toLowerCase());
});

on('refused', () => {
  $('join-error').textContent = 'That code doesn’t match. Check it with whoever runs the server.';
});

on('online', () => {
  $('join').hidden = true;
  $('table').hidden = false;
  $('status').textContent = '';
  try {
    localStorage.setItem('name', form.elements.name.value);
    localStorage.setItem('code', form.elements.code.value);
  } catch { /* fine without it */ }
});

on('offline', () => {
  const message = 'Connection lost. Trying again…';
  $('status').textContent = message;
  if (!$('join').hidden) $('join-error').textContent = message;
});

on('players', () => { $('players').textContent = `At the table: ${game.players.join(', ')}`; });

// On a phone, only one side shows at a time.
for (const button of document.querySelectorAll('nav [data-show]')) {
  button.onclick = () => { document.body.dataset.view = button.dataset.show; };
}
