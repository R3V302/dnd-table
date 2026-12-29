// The DM's list of maps. You can look at one and prepare it, while the players
// stay on the live one.

import { $, make, refill } from './dom';
import { game, on, change } from './net';

const list = $('map-list');
const bringParty = $<HTMLInputElement>('bring-party');
const nameInput = $<HTMLInputElement>('map-name');
const newName = $<HTMLInputElement>('new-map-name');
const settings = $<HTMLDetailsElement>('map-settings');

const nameOf = (id: string) => game.maps.find((map) => map.id === id)?.name ?? '';

function draw() {
  if (!game.dm) return;
  const here = game.map.id;

  refill(list, game.maps.map(({ id, name }) => {
    const notes = [id === game.live ? 'the players are here' : '', id === here ? 'you are here' : ''];
    const open = make('button', {
      className: 'mob', disabled: id === here, onclick: () => change({ type: 'viewMap', id }),
    }, make('span', { className: 'mob-name' }, name, make('small', {}, notes.filter(Boolean).join(', '))));
    open.title = 'Look at this map yourself';
    open.dataset.key = `open ${id}`;
    const item = make('li', {}, open);
    item.classList.toggle('current', id === here);
    if (id !== game.live) {
      const show = make('button', { textContent: 'Take players', onclick: () => takePlayers(id) });
      show.dataset.key = `show ${id}`;
      show.setAttribute('aria-label', `Take the players to ${name}`);
      item.append(show);
    }
    return item;
  }));

  if (document.activeElement !== nameInput) nameInput.value = nameOf(here);
  $('delete-map').hidden = here === game.live;
  $('elsewhere').hidden = here === game.live;
  $('elsewhere-text').textContent =
    `You’re preparing “${nameOf(here)}”. The players are on “${nameOf(game.live)}”.`;
}

function takePlayers(id: string) {
  settings.open = false;
  change({ type: 'showMap', id, on: bringParty.checked });
}

$('elsewhere-show').onclick = () => takePlayers(game.map.id);
$('elsewhere-back').onclick = () => change({ type: 'viewMap', id: game.live });

$('new-map').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!newName.value.trim()) return;
  change({ type: 'addMap', name: newName.value });
  newName.value = '';
});

nameInput.onchange = () => {
  if (nameInput.value.trim()) change({ type: 'renameMap', id: game.map.id, name: nameInput.value });
};
nameInput.onblur = () => setTimeout(draw);

$('delete-map').onclick = () => {
  if (confirm(`Delete “${nameOf(game.map.id)}” and all the monsters on it? This can't be undone.`)) {
    change({ type: 'deleteMap', id: game.map.id });
  }
};

// Close the settings when you click somewhere else.
document.addEventListener('pointerdown', (event) => {
  if (settings.open && !settings.contains(event.target as Node)) settings.open = false;
});

on('maps', draw);
on('map', draw);

// ---------- Undo ----------

const undoButton = $<HTMLButtonElement>('undo');
undoButton.onclick = () => change({ type: 'undo' });
on('undo', () => {
  undoButton.disabled = !game.undo;
  undoButton.title = game.undo ? `Undo: ${game.undo} (Ctrl+Z)` : 'Nothing to undo';
});
document.addEventListener('keydown', (event) => {
  const typing = (event.target as Element).closest('input, textarea, select');
  if (!game.dm || typing || event.key !== 'z' || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  change({ type: 'undo' });
});

// ---------- The player code ----------

on('code', () => { $('player-code').textContent = game.code; });
$('copy-code').onclick = async () => {
  const text = `${location.origin}\nCode: ${game.code}`;
  try {
    await navigator.clipboard.writeText(text);
    $('copy-code').textContent = 'Copied';
    setTimeout(() => { $('copy-code').textContent = 'Copy the address and code'; }, 2000);
  } catch {
    prompt('Copy this:', text.replace('\n', '  ')); // some browsers don't allow copying
  }
};
$('new-code').onclick = () => {
  if (confirm('Make a new player code? Everybody has to type the new one next time they join.')) {
    change({ type: 'newCode' });
  }
};
