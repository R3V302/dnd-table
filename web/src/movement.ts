// How far a token can walk. The server checks every move again (see route() and
// walk() in combat.go). This copy is only for showing it on the map.

import { game, canEditToken } from './net';
import type { Token } from './types';

export const FEET = 5; // one square

export const inFight = (token: Token) =>
  !!game.combat?.order.some((entry) => entry.tokenId === token.id);
const isTheirTurn = (token: Token) => game.combat?.turnOf === token.id;

// Feet left this turn. When it isn't their turn, how far they could go on it.
// Players don't know how fast a monster is, so for them it's null.
export function feetLeft(token: Token): number | null {
  const walker = game.characters[token.characterId] ?? game.monsters[token.monsterId];
  if (!walker) return null;
  if (!game.combat || !isTheirTurn(token)) return walker.speed;
  return Math.max(0, walker.speed + game.combat.dashed - game.combat.moved);
}

export const canMoveNow = (token: Token) =>
  canEditToken(token) && (game.dm || !inFight(token) || isTheirTurn(token));

// The most feet a player may move the token now. Nothing limits the DM, or
// anybody outside a fight.
export const moveLimit = (token: Token) =>
  (!game.dm && inFight(token) ? feetLeft(token) ?? 0 : Infinity);

// Every square a token can walk to, and how many feet away it is. It spreads
// out from the token like water, one step at a time, and rock stops it.
export function walkableFrom(token: Token): Map<string, number> {
  const { cols, rows, floor, image, sight } = game.map;
  const open = new Set(floor);
  const isOpen = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < cols && y < rows
    && (image ? sight?.[y][x] !== '0' : open.has(`${x},${y}`));
  const fits = (x: number, y: number) => {
    for (let i = 0; i < token.size; i++) {
      for (let j = 0; j < token.size; j++) if (!isOpen(x + i, y + j)) return false;
    }
    return true;
  };

  const feet = new Map([[`${token.x},${token.y}`, 0]]);
  let edge = [[token.x, token.y]];
  for (let away = FEET; edge.length; away += FEET) {
    const next: number[][] = [];
    for (const [x, y] of edge) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const key = `${x + dx},${y + dy}`;
          if (feet.has(key) || !fits(x + dx, y + dy)) continue;
          // No squeezing diagonally past the corner of a wall.
          if (dx && dy && (!fits(x + dx, y) || !fits(x, y + dy))) continue;
          feet.set(key, away);
          next.push([x + dx, y + dy]);
        }
      }
    }
    edge = next;
  }
  return feet;
}
