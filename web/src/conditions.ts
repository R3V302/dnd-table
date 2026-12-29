// Conditions such as poisoned: the marks on a token, and choosing them.

import { $, make } from './dom';
import { game, on, change } from './net';
import type { Token } from './types';

// The same list as in spells.go.
export const CONDITIONS: Record<string, string> = {
  concentrating: '🧠', blinded: '🙈', charmed: '💕', deafened: '🙉', exhausted: '🥱', frightened: '😱',
  grappled: '🤼', incapacitated: '💫', invisible: '👻', paralyzed: '⚡', petrified: '🗿',
  poisoned: '🤢', prone: '🛌', restrained: '🕸️', stunned: '😵', unconscious: '💤',
};
const STOPS = ['grappled', 'paralyzed', 'petrified', 'restrained', 'unconscious'];
export const cannotMove = (token: Token) => token.conditions.some((condition) => STOPS.includes(condition));

// At most three marks fit on a token. The rest is in its name.
export function marks(token: Token): string {
  const all = token.conditions.map((condition) => CONDITIONS[condition] ?? '');
  return all.length > 3 ? `${all.slice(0, 2).join('')}+${all.length - 2}` : all.join('');
}

const dialog = $<HTMLDialogElement>('condition-dialog');
let ids: string[] = [];

export function openConditions(tokenIds: string[]) {
  ids = tokenIds.filter((id) => game.tokens[id]);
  if (!ids.length) return;
  draw();
  dialog.showModal();
}

function draw() {
  const tokens = ids.map((id) => game.tokens[id]).filter(Boolean);
  if (!tokens.length) return dialog.close();
  $('condition-title').textContent = tokens.length > 1 ? `${tokens.length} tokens`
    : game.characters[tokens[0].characterId]?.name || tokens[0].name;
  $('condition-list').replaceChildren(...Object.entries(CONDITIONS).map(([name, mark]) => {
    const box = make('input', { type: 'checkbox', checked: tokens.every((token) => token.conditions.includes(name)) });
    box.onchange = () => {
      for (const { id, conditions } of tokens) {
        const without = conditions.filter((other) => other !== name);
        change({
          type: 'update', collection: 'tokens', id,
          fields: { conditions: box.checked ? [...without, name] : without },
        });
      }
    };
    return make('label', { className: 'check' }, box, ` ${mark} ${name}${STOPS.includes(name) ? ' (can’t move)' : ''}`);
  }));
}
$('condition-done').onclick = () => dialog.close();
on('tokens', () => { if (dialog.open && !dialog.contains(document.activeElement)) draw(); });
