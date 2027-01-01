// The DM's list of maps. You can look at one and prepare it, while the players
// stay on the live one.

import { $, make, refill } from './dom';
import { game, on, change } from './net';

const list = $('map-list');
const nameInput = $<HTMLInputElement>('map-name');
const newName = $<HTMLInputElement>('new-map-name');
const settings = $<HTMLDetailsElement>('map-settings');

const nameOf = (id: string) => game.maps.find((map) => map.id === id)?.name ?? '';

function draw() {
  if (!game.dm) return;
  const here = game.map.id;

  refill(list, game.maps.map(({ id, name, party }) => {
    const notes = [party.join(', '), id === here ? 'you are here' : ''];
    const open = make('button', {
      className: 'mob', disabled: id === here, onclick: () => change({ type: 'viewMap', id }),
    }, make('span', { className: 'mob-name' }, name, make('small', {}, notes.filter(Boolean).join(', '))));
    open.title = 'Look at this map yourself';
    open.dataset.key = `open ${id}`;
    const item = make('li', {}, open);
    item.classList.toggle('current', id === here);
    if (id !== game.live || game.maps.some((map) => map.id !== id && map.party.length)) {
      const show = make('button', { textContent: 'Take everybody', onclick: () => takePlayers(id) });
      show.dataset.key = `show ${id}`;
      show.setAttribute('aria-label', `Take the players to ${name}`);
      item.append(show);
    }
    return item;
  }));

  if (document.activeElement !== nameInput) nameInput.value = nameOf(here);
  $('delete-map').hidden = here === game.live || !!game.maps.find((map) => map.id === here)?.party.length;

  // The party can be spread over several maps, so always say who is elsewhere.
  const away = game.maps.filter((map) => map.id !== here && map.party.length);
  const nobodyHere = !game.maps.find((map) => map.id === here)?.party.length;
  $('elsewhere').hidden = away.length === 0 && here === game.live;
  $('elsewhere-text').textContent = (nobodyHere ? `You’re preparing “${nameOf(here)}”. ` : '')
    + (away.length ? '' : `New players start on “${nameOf(game.live)}”.`)
    + away.map((map) => `${map.party.join(' and ')} ${map.party.length > 1 ? 'are' : 'is'} on “${map.name}”.`).join(' ');
  refill($('elsewhere-buttons'), [
    ...(away.length ? away : game.maps.filter((map) => map.id === game.live && map.id !== here)).map((map) => {
      const go = make('button', {
        textContent: away.length > 1 ? `Go to “${map.name}”` : 'Go there',
        onclick: () => change({ type: 'viewMap', id: map.id }),
      });
      go.dataset.key = map.id;
      return go;
    }),
    make('button', { textContent: 'Take everybody here', className: 'primary', onclick: () => takePlayers(here) }),
  ]);
}

function takePlayers(id: string) {
  settings.open = false;
  change({ type: 'showMap', id });
}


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
  if (confirm(`Delete “${nameOf(game.map.id)}” and all the monsters on it?`)) {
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
  if (confirm('Make a new player code? New players need the new one. Everybody who has played before stays logged in on their own device. To get rid of somebody, use Remove in the Party tab.')) {
    change({ type: 'newCode' });
  }
};
