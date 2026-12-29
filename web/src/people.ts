// People and animals who aren't out to fight. Their numbers come from the most
// similar entry in the monster book.

import type { LibraryMonster } from './types';

const PEOPLE: { name: string; like: string; color: string; notes: string }[] = [
  { name: 'Villager', like: 'Commoner', color: '#8a6d3b', notes: 'Knows the local gossip.' },
  { name: 'Trader', like: 'Commoner', color: '#6b4aa0', notes: 'Buys and sells. Write down what is for sale here.' },
  { name: 'Innkeeper', like: 'Commoner', color: '#a0522d', notes: 'A bed, a hot meal and the latest rumours.' },
  { name: 'Blacksmith', like: 'Commoner', color: '#4d5b66', notes: 'Weapons, armour and repairs.' },
  { name: 'Farmer', like: 'Commoner', color: '#6b7a2a', notes: 'Has trouble with something in the fields.' },
  { name: 'Sage', like: 'Commoner', color: '#1d5fa8', notes: 'Knows about old places and strange things.' },
  { name: 'Healer', like: 'Priest Acolyte', color: '#2a8a86', notes: 'Can patch the party up.' },
  { name: 'Priest', like: 'Priest', color: '#b8860b', notes: '' },
  { name: 'Town guard', like: 'Guard', color: '#2f5d8a', notes: 'Keeps the peace, and asks what you are doing here.' },
  { name: 'Noble', like: 'Noble', color: '#8e2f6b', notes: 'Has money, and wants something done quietly.' },
  { name: 'Guide', like: 'Scout', color: '#3f6b3a', notes: 'Knows the way.' },
  { name: 'Riding Horse', like: 'Riding Horse', color: '#8a5a2b', notes: '' },
  { name: 'Mule', like: 'Mule', color: '#7a6a58', notes: '' },
  { name: 'Dog', like: 'Mastiff', color: '#a0703a', notes: '' },
  { name: 'Cat', like: 'Cat', color: '#55504a', notes: '' },
];

export const people = (library: LibraryMonster[]): LibraryMonster[] => PEOPLE.flatMap(({ like, ...person }) => {
  const same = library.find((monster) => monster.name === like);
  return same ? [{ ...same, ...person, side: 'neutral' as const }] : [];
});
