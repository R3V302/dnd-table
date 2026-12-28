// Holds the game in memory and saves it to data/room.json.

import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';

const DIR = new URL('./data', import.meta.url).pathname;
const FILE = path.join(DIR, 'room.json');
export const IMAGE_FILE = path.join(DIR, 'map-image');

fs.mkdirSync(DIR, { recursive: true });

function makeCode() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no l/1/i/o/0 mix-ups
  return Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('');
}

// A little dungeon to start in: [x, y, width, height] of each open area.
function starterFloor() {
  const areas = [
    [2, 2, 7, 5], [9, 4, 4, 1], [13, 2, 6, 6], [15, 8, 1, 4],
    [12, 12, 9, 5], [4, 7, 1, 5], [2, 12, 6, 5], [8, 14, 4, 1],
    [19, 4, 4, 1], [23, 2, 5, 7], [25, 9, 1, 5], [21, 14, 7, 1],
  ];
  const cells = new Set();
  for (const [x, y, w, h] of areas)
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) cells.add(`${x + i},${y + j}`);
  return [...cells];
}

function newRoom() {
  return {
    code: makeCode(),
    map: { cols: 30, rows: 19, floor: starterFloor(), image: null },
    tokens: {},
    characters: {},
  };
}

export const room = fs.existsSync(FILE)
  ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
  : newRoom();

if (process.env.ROOM_CODE) room.code = process.env.ROOM_CODE;

export function saveNow() {
  // Write a temporary file first, so a crash can't leave a half-written save.
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(room, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}

let timer = null;
export function saveSoon() {
  timer ??= setTimeout(() => {
    timer = null;
    saveNow();
  }, 500);
}
