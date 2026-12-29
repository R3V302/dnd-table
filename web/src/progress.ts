// Experience and levels, for the DM. The sums are in progress.go.

import { $, make, refill } from './dom';
import { game, on, change } from './net';

const extra = $<HTMLInputElement>('xp-extra');
const startLevel = $<HTMLInputElement>('start-level');
const give = $<HTMLButtonElement>('xp-give');
const left = new Set<string>(); // characters that don't share this time

const party = () => Object.values(game.characters).filter((c) => c.ownerId).sort((a, b) => a.name.localeCompare(b.name));
const slainXP = () => game.progress.slain.reduce((sum, monster) => sum + monster.xp, 0);

function draw() {
  if (!game.dm) return;
  const { slain } = game.progress;
  const many = slain.length === 1 ? slain[0].name : `${slain.length} monsters`;
  $('xp-bar-dm').hidden = !slain.length || !!game.combat;
  $('xp-waiting').textContent = `${many} slain, worth ${slainXP()} XP.`;

  $('no-slain').hidden = slain.length > 0;
  refill($('slain'), slain.map((monster) => {
    const drop = make('button', { textContent: '×', title: 'No XP for this one', onclick: () => change({ type: 'dropSlain', id: monster.id }) });
    drop.dataset.key = monster.id;
    drop.setAttribute('aria-label', `No XP for ${monster.name}`);
    return make('li', {}, make('span', { className: 'mob-name' }, monster.name), `${monster.xp} XP`, drop);
  }));

  const boxes = party().map((c) => {
    const box = make('input', { type: 'checkbox', checked: !left.has(c.id) });
    box.dataset.key = c.id;
    box.onchange = () => { if (box.checked) left.delete(c.id); else left.add(c.id); drawTotal(); };
    return make('label', { className: 'check' }, box, ` ${c.name || 'Unnamed'}`);
  });
  refill($('xp-party'), [make('legend', { textContent: 'Share between' }), ...boxes]);
  if (startLevel !== document.activeElement) startLevel.value = String(game.progress.startLevel);
  drawTotal();
}

function drawTotal() {
  const sharing = party().filter((c) => !left.has(c.id)).length;
  const total = slainXP() + (Math.round(Number(extra.value)) || 0);
  give.disabled = !sharing || !total;
  give.textContent = sharing && total ? `Give ${Math.trunc(total / sharing)} XP each` : 'Give XP';
}
extra.oninput = drawTotal;

$('xp-form').addEventListener('submit', (event) => {
  event.preventDefault();
  change({ type: 'giveXP', ids: party().filter((c) => !left.has(c.id)).map((c) => c.id), value: Math.round(Number(extra.value)) || 0 });
  extra.value = '0';
});
$('xp-open').onclick = () => {
  document.body.dataset.side = 'party';
  document.body.dataset.view = 'characters';
  $('progress').scrollIntoView();
};
startLevel.onchange = () => {
  if (startLevel.value !== '' && startLevel.checkValidity()) change({ type: 'setStartLevel', value: Number(startLevel.value), on: false });
};
$('level-all').onclick = () => {
  if (!startLevel.checkValidity() || startLevel.value === '') return;
  if (confirm(`Set every player’s character to level ${startLevel.value}? This also changes their XP, hit points and spell slots.`)) {
    change({ type: 'setStartLevel', value: Number(startLevel.value), on: true });
  }
};
for (const topic of ['progress', 'combat', 'characters'] as const) on(topic, draw);
