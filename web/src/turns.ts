// The bar with everybody's turns, shown during a fight.

import { $, make, refill } from './dom';
import { game, on, change, canEditToken } from './net';
import { feetLeft } from './movement';
import { hasPlan, showToken } from './map';
import type { TurnEntry } from './types';

const order = $('order');
const startButton = $<HTMLButtonElement>('start-combat');
const nextButton = $('next-turn');
const dashButton = $<HTMLButtonElement>('dash');

function draw() {
  const { combat } = game;
  $('turns').hidden = !combat;
  startButton.hidden = !!combat;
  startButton.disabled = !Object.values(game.tokens).some((token) => token.characterId || token.side !== 'neutral');
  document.title = 'D&D table';
  if (!combat) return;

  const token = game.tokens[combat.turnOf];
  const entry = combat.order.find((item) => item.tokenId === combat.turnOf);
  const mine = !!token && canEditToken(token);
  const feet = token ? feetLeft(token) : null;

  let text = `Round ${combat.round}. `;
  if (!entry) text += 'Waiting for the DM.';
  else if (mine && !game.dm) text += `Your turn, ${entry.name}!`;
  else text += `${entry.name}’s turn.`;
  if (entry && feet !== null) text += ` ${feet} ft of movement left.`;
  $('turn-text').textContent = text;
  if (mine && !game.dm) document.title = 'Your turn!';

  nextButton.hidden = !mine;
  nextButton.textContent = game.dm ? 'Next turn' : 'End my turn';
  dashButton.hidden = !mine || feet === null;
  drawActions(entry, mine);

  // Don't rebuild the list while somebody is typing a number in it.
  if (!(document.activeElement instanceof HTMLInputElement && order.contains(document.activeElement))) {
    order.replaceChildren(...combat.order.map(drawEntry));
  }
}

function drawEntry(entry: TurnEntry) {
  const item = document.createElement('li');
  item.classList.toggle('current', entry.tokenId === game.combat?.turnOf);
  item.classList.toggle('ghost', !!game.tokens[entry.tokenId]?.hidden);

  if (entry.canEdit) {
    const input = document.createElement('input');
    input.type = 'number';
    input.value = String(entry.initiative);
    input.setAttribute('aria-label', `Initiative for ${entry.name}`);
    input.onchange = () => {
      const value = Math.round(Number(input.value)) || 0;
      input.blur();
      change({ type: 'setInitiative', id: entry.tokenId, value });
    };
    input.onblur = () => setTimeout(draw);
    item.append(input);
  } else {
    const number = document.createElement('span');
    number.textContent = String(entry.initiative);
    item.append(number);
  }

  const name = document.createElement('button');
  name.textContent = entry.name;
  name.disabled = !game.tokens[entry.tokenId]; // a friend who is out of sight
  name.onclick = () => showToken(entry.tokenId);
  item.append(name);

  if (game.dm) {
    const leave = document.createElement('button');
    leave.textContent = '×';
    leave.setAttribute('aria-label', `Take ${entry.name} out of the fight`);
    leave.onclick = () => change({ type: 'leaveCombat', id: entry.tokenId });
    item.append(leave);
  }
  return item;
}

startButton.onclick = () => change({ type: 'startCombat' });
$('end-combat').onclick = () => change({ type: 'endCombat' });
// Say whose turn we mean, so a double click can't skip somebody.
nextButton.onclick = () => {
  if (hasPlan() && !confirm('You haven’t confirmed your move. End your turn without it?')) return;
  change({ type: 'nextTurn', id: game.combat?.turnOf ?? '' });
};
dashButton.onclick = () => {
  const entry = game.combat?.order.find((item) => item.tokenId === game.combat?.turnOf);
  if (!entry) return;
  if (game.dm || !entry.usedAction) return change({ type: 'dash', id: entry.tokenId, with: 'action' });
  if (confirm('Your action is gone. Dash with your bonus action? Only some characters can, such as a rogue.')) {
    change({ type: 'dash', id: entry.tokenId, with: 'bonus' });
  }
};

// What the one whose turn it is can still do. The app ticks these off for
// dashing and doors. For the rest, such as attacks, you click them yourself.
function drawActions(entry: TurnEntry | undefined, mine: boolean) {
  const box = $('actions');
  box.hidden = !entry || !mine;
  if (!entry || !mine) return;
  dashButton.disabled = !game.dm && entry.usedAction && entry.usedBonus;
  const button = (label: string, what: 'action' | 'bonus' | 'free', used: boolean) => {
    const element = make('button', {
      textContent: label, title: used ? 'Used. Click to get it back.' : 'Click when you use it',
      onclick: () => change({ type: 'spend', id: entry.tokenId, with: what, on: !used }),
    });
    element.dataset.key = what;
    element.setAttribute('aria-pressed', String(used));
    element.setAttribute('aria-label', `${label}, ${used ? 'used' : 'not used yet'}`);
    return element;
  };
  refill(box, [
    button('Action', 'action', entry.usedAction),
    button('Bonus action', 'bonus', entry.usedBonus),
    button('Free interaction', 'free', entry.usedFree),
  ]);
}

for (const topic of ['combat', 'tokens', 'characters'] as const) on(topic, draw);
