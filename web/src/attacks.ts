// Finds the dice in written attacks, and makes buttons to roll them. It reads
// what you type on a character sheet:
//     Shortsword +7, 1d6+4 piercing
// and what the monster book says:
//     Scimitar. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.

import { make, refillWhenNew } from './dom';

interface Attack {
  name: string;
  toHit: string | null; // such as "+7"
  damage: { dice: string; kind: string }[];
}

const DICE = /\d*d\d+(?:\s*[+\-−]\s*(?:\d*d\d+|\d+))*/gi;
const KINDS = /^(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)$/i;

export function findAttacks(text: string): Attack[] {
  return text.split('\n').flatMap((line) => {
    const damage = [...line.matchAll(DICE)].map((match) => {
      const after = line.slice(match.index + match[0].length).match(/^\)?\s+([a-z]+)/i)?.[1] ?? '';
      return { dice: match[0].replace(/\s/g, ''), kind: KINDS.test(after) ? after.toLowerCase() : '' };
    });
    const withoutDice = line.replace(DICE, '');
    const toHit = (withoutDice.match(/Attack Roll:\s*([+\-−]\d+)/i)
      ?? withoutDice.match(/(?:^|[\s,:(])([+\-−]\d+)\b/))?.[1] ?? null;
    if (!damage.length && !toHit) return [];
    // The name is everything before the first number or punctuation.
    const name = line.match(/^\s*([^.:,;(\d+−]*[^.:,;(\d+−\s-])/)?.[1] ?? 'Attack';
    return [{ name, toHit, damage }];
  });
}

export function drawAttacks(box: HTMLElement, text: string, who: string, tokenId = '') {
  const button = (key: string, label: string, dice: string, what: string) => {
    const element = make('button', { type: 'button', textContent: label });
    Object.assign(element.dataset, { roll: dice, label: `${who}: ${what}`, token: tokenId, key });
    element.setAttribute('aria-label', `Roll ${what}, ${dice}`);
    return element;
  };
  refillWhenNew(box, [text, who, tokenId], () => findAttacks(text).map(({ name, toHit, damage }, row) => make('p', {},
    make('b', {}, name),
    ...(toHit ? [button(`${row} hit`, `${toHit} to hit`, `1d20${toHit}`, name)] : []),
    ...damage.map(({ dice, kind }, i) =>
      button(`${row} ${i}`, `${dice} ${kind}`.trim(), dice, kind ? `${name}, ${kind} damage` : `${name} damage`)),
    // A critical hit rolls every damage die twice, but not the bonus.
    ...(toHit && damage.length
      ? [button(`${row} crit`, 'Critical',
        damage[0].dice.replace(/(\d*)d(\d+)/gi, (_, count, sides) => `${(Number(count) || 1) * 2}d${sides}`),
        `${name}, critical damage`)]
      : []))));
}
