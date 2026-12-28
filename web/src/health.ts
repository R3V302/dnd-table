// Hit points: what to show, and dealing damage. The server does the sums.

import { game, change, canEditToken } from './net';
import type { Token } from './types';

interface Numbers { hp: number; maxHp: number; tempHp: number; ac: number }

// The exact numbers, if you may know them.
export const numbersOf = (token: Token): Numbers | undefined =>
  game.characters[token.characterId] ?? game.monsters[token.monsterId];

export function describe(token: Token): string {
  const n = numbersOf(token);
  if (!n) return token.health;
  return `${n.hp} of ${n.maxHp} hit points${n.tempHp ? ` + ${n.tempHp} temporary` : ''}, AC ${n.ac}`;
}

// Hurt every given token by this much. A negative amount heals.
export function hurtTokens(ids: Iterable<string>, amount: number) {
  if (!amount) return;
  const characters: string[] = [];
  const monsters: string[] = [];
  for (const id of ids) {
    const token = game.tokens[id];
    if (!token || !canEditToken(token)) continue;
    if (token.characterId) characters.push(token.characterId);
    else if (token.monsterId) monsters.push(token.monsterId);
  }
  if (characters.length) change({ type: 'hurt', collection: 'characters', ids: characters, value: amount });
  if (monsters.length) change({ type: 'hurt', collection: 'monsters', ids: monsters, value: amount });
}

// An amount from a number box, never negative.
export const amountIn = (input: HTMLInputElement) => Math.max(0, Math.round(Number(input.value) || 0));

// A small bar that shows how much is left.
export function healthBar(n: Numbers): HTMLElement {
  const bar = document.createElement('i');
  bar.className = 'health';
  bar.style.setProperty('--hp', String(Math.min(1, n.hp / n.maxHp)));
  return bar;
}
