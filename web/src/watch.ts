// The DM's list of what players change by hand, see watch.go.

import { $, make } from './dom';
import { game, on } from './net';
import { toast } from './toast';
import type { Change } from './types';

const onlyFlagged = $<HTMLInputElement>('watch-flagged');

function row(change: Change) {
  const time = new Date(change.time).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const item = make('li', {}, make('b', {}, change.character || 'Unnamed'), ` ${change.text}`, make('small', {}, `${change.who}, ${time}`));
  item.classList.toggle('flag', change.flag);
  return item;
}

function draw() {
  if (!game.dm) return;
  const list = game.watch.filter((change) => change.flag || !onlyFlagged.checked);
  $('no-watch').hidden = list.length > 0;
  $('watch-list').replaceChildren(...list.slice(-300).reverse().map(row)); // newest first
}
onlyFlagged.onchange = draw;

on('watch', (message) => {
  draw();
  if (message?.type === 'watch' && message.change.flag && !$('side-watch').offsetParent) {
    toast(`${message.change.character} ${message.change.text}`);
  }
});
