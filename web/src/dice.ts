// The dice panel, the log, and the messages that pop up when anybody rolls.
// The server does the rolling, see dice.go.

import { $, make } from './dom';
import { game, on, change } from './net';
import { hurtTokens } from './health';
import { selectedTokens } from './map';
import { placeToasts, toast } from './toast';
import type { LogEntry } from './types';

const realBox = $<HTMLInputElement>('real-dice');
const secretBox = $<HTMLInputElement>('secret-rolls');
const text = $<HTMLInputElement>('roll-text');
const modes = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
let mode = '';

const isDice = (dice: string) => /^\d*d\d+([+-](\d*d\d+|\d+))*$/i.test(dice);

// ---------- Rolling ----------

export function roll(dice: string, name = '', token = '') {
  dice = dice.replace(/\s/g, '').replace(/−/g, '-');
  if (realBox.checked) return askRealDice(dice, name, token);
  send(dice, name, token, null);
}

function send(dice: string, name: string, token: string, shown: number | null) {
  change({
    type: 'roll', dice, name, id: token, mode, on: game.dm && secretBox.checked,
    real: shown !== null, value: shown ?? 0,
  });
  // Advantage is for one d20, and then it's gone.
  if (/^1?d20([+-]\d+)?$/i.test(dice)) setMode('');
}

function setMode(next: string) {
  mode = next;
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
}
for (const button of modes) button.onclick = () => setMode(button.dataset.mode!);

$('quick-dice').append(...[4, 6, 8, 10, 12, 20, 100].map((sides) =>
  make('button', { textContent: `d${sides}`, onclick: () => roll(`1d${sides}`) })));

$('roll-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const dice = text.value.replace(/\s/g, '').replace(/−/g, '-');
  $('roll-error').textContent = isDice(dice) ? '' : 'Write dice like 2d6+3 or d20.';
  if (isDice(dice)) roll(dice);
});

// Skills, saves and attacks on the sheets.
document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('[data-roll]');
  if (button) roll(button.dataset.roll!, button.dataset.label, button.dataset.token);
});

// ---------- Real dice ----------

try {
  realBox.checked = localStorage.getItem('real-dice') === 'yes';
} catch { /* storage can be switched off */ }
realBox.onchange = () => {
  try {
    localStorage.setItem('real-dice', realBox.checked ? 'yes' : 'no');
  } catch { /* fine without it */ }
};

const dialog = $<HTMLDialogElement>('real-dialog');
const shown = $<HTMLInputElement>('real-value');
let answer: (shown: number | null) => void = () => {};

export const usesRealDice = () => realBox.checked;

async function askRealDice(dice: string, name: string, token: string) {
  const shown = await amountOnRealDice(dice, name);
  if (shown !== null) send(dice, name, token, shown);
}


// Ask what somebody's own dice show. It gives null when they cancel.
export function amountOnRealDice(dice: string, name: string): Promise<number | null> {
  const onlyDice = dice.replace(/([+-])\d+(?!\d*d)/gi, '');
  $('real-title').textContent = name ? `${name}, ${dice}` : dice;
  $('real-label').textContent = onlyDice === dice
    ? `What does your ${dice} show?`
    : `What does your ${onlyDice} show, without the bonus?`;
  // With only plus signs, we know the lowest and highest it can show.
  const groups = [...onlyDice.matchAll(/(\d*)d(\d+)/gi)].map((m) => [Number(m[1]) || 1, Number(m[2])]);
  const simple = !onlyDice.includes('-');
  shown.min = simple ? String(groups.reduce((sum, [count]) => sum + count, 0)) : '';
  shown.max = simple ? String(groups.reduce((sum, [count, sides]) => sum + count * sides, 0)) : '';
  shown.value = '';
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => { answer = resolve; });
}
$('real-cancel').onclick = () => dialog.close();
dialog.addEventListener('close', () => answer(dialog.returnValue === 'ok' ? Number(shown.value) : null));

// ---------- The log ----------

const list = $('log');

function describe(entry: LogEntry) {
  const details: string[] = [];
  if (entry.dice) details.push(entry.dice);
  if (entry.faces?.length && !entry.real) details.push(`rolled ${entry.faces.join(', ')}`);
  if (entry.mode) details.push(entry.mode);
  if (entry.real) details.push('real dice');
  if (entry.secret) details.push('secret');
  return details.join(', ');
}

function natural(entry: LogEntry) {
  if (entry.natural === 20) return make('strong', { className: 'natural-20', textContent: 'Natural 20!' });
  if (entry.natural === 1) return make('strong', { className: 'natural-1', textContent: 'Natural 1' });
  return '';
}

function drawEntry(entry: LogEntry) {
  const time = new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const item = make('li');
  item.classList.toggle('secret', !!entry.secret);
  if (entry.kind === 'health') {
    item.append(make('span', { className: 'log-text' }, entry.text, make('small', {}, time)));
    return item;
  }
  item.append(
    make('span', { className: 'log-text' }, entry.text || entry.who, ' ', natural(entry),
      make('small', {}, [entry.text ? entry.who : '', describe(entry), time].filter(Boolean).join(', '))),
    make('b', { textContent: String(entry.total) }));

  // Damage: the DM can give it to the selected tokens straight away.
  if (game.dm && entry.total > 0 && entry.dice && !/^1?d20\b/i.test(entry.dice)) {
    const give = (label: string, amount: number) => make('button', {
      textContent: label, title: `Deal ${amount} damage to the selected tokens`,
      onclick: () => hurtTokens(selectedTokens(), amount),
    });
    const buttons = make('div', { className: 'log-damage' }, give('Damage', entry.total), give('Half', Math.floor(entry.total / 2)));
    buttons.hidden = selectedTokens().length === 0;
    item.append(buttons);
  }
  return item;
}

function drawLog() {
  $('no-log').hidden = game.log.length > 0;
  list.replaceChildren(...[...game.log].reverse().map(drawEntry)); // newest first
}

on('selection', () => {
  placeToasts();
  const none = selectedTokens().length === 0;
  for (const buttons of list.querySelectorAll<HTMLElement>('.log-damage')) buttons.hidden = none;
});

on('log', (message) => {
  if (message?.type !== 'log') return drawLog();
  $('no-log').hidden = true;
  list.prepend(drawEntry(message.entry));
  while (list.children.length > 200) list.lastChild!.remove();
  popUp(message.entry);
});

// ---------- Pop-ups ----------

function popUp(entry: LogEntry) {
  if (list.offsetParent) return; // the log is on screen already
  if (entry.kind === 'health') return toast(entry.text);
  toast(make('b', { textContent: String(entry.total) }),
    make('span', {}, entry.text || `${entry.who} rolled${entry.dice ? ` ${entry.dice}` : ''}`, ' ', natural(entry)));
}
