// What floors and walls look like. Every texture is worked out here, one dot at
// a time, from noise: random numbers that change smoothly from place to place.
// They repeat after 8 squares without a visible seam.

import { $, make } from './dom';
import { game, on, change } from './net';

const SQUARES = 8;  // before a texture repeats
const DOTS = 48;    // per square
const SIZE = SQUARES * DOTS;

type Colour = [number, number, number];

// ---------- Noise ----------

// Always the same "random" number from 0 to 1 for the same place.
function random(x: number, y: number, seed: number) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1103515245);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const mod = (n: number, m: number) => ((n % m) + m) % m;
const smooth = (t: number) => t * t * (3 - 2 * t);
const step = (from: number, to: number, n: number) => smooth(Math.max(0, Math.min(1, (n - from) / (to - from))));

// Hills and valleys. u and v go from 0 to 1 over the whole texture, and there
// are across × down hills in it.
function noise(u: number, v: number, across: number, down: number, seed: number) {
  const x = u * across;
  const y = v * down;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const at = (i: number, j: number) => random(mod(x0 + i, across), mod(y0 + j, down), seed);
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
}

// Big hills with smaller ones on top.
function rough(u: number, v: number, hills: number, seed: number) {
  let sum = 0;
  let height = 0.5;
  for (let i = 0; i < 4; i++) {
    sum += noise(u, v, hills << i, hills << i, seed + i) * height;
    height /= 2;
  }
  return sum / 0.9375;
}

// Stones: every place belongs to the nearest of many scattered points. Gives
// how far it is from the middle, how far from the next stone, and which stone.
function stones(u: number, v: number, across: number, seed: number) {
  const x = u * across;
  const y = v * across;
  let near = 9;
  let next = 9;
  let id = 0;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const a = mod(i, across);
      const b = mod(j, across);
      const away = Math.hypot(i + 0.15 + 0.7 * random(a, b, seed) - x, j + 0.15 + 0.7 * random(a, b, seed + 1) - y);
      if (away < near) { next = near; near = away; id = random(a, b, seed + 2); } else if (away < next) next = away;
    }
  }
  return { middle: near, edge: next - near, id };
}

// Rows of bricks, planks or blocks, each row shifted.
function rows(u: number, v: number, across: number, down: number, shift: number, seed: number) {
  const row = Math.floor(v * down);
  const x = u * across + row * shift + (shift ? 0 : random(row, 7, seed) * across);
  const column = Math.floor(x);
  return {
    id: random(mod(column, across), row, seed),
    // In dots from the nearest side.
    side: Math.min(x - column, 1 - (x - column)) * SIZE / across,
    top: Math.min(v * down - row, 1 - (v * down - row)) * SIZE / down,
  };
}

const mix = (a: Colour, b: Colour, t: number): Colour =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const light = (c: Colour, by: number): Colour => [c[0] * by, c[1] * by, c[2] * by];

// ---------- The textures ----------

interface Look { name: string; label: string; paint: (u: number, v: number) => Colour }

const PLAIN: Record<'floor' | 'rock', string> = { floor: '#fbfdfe', rock: '#2d6d9e' };

const FLOORS: Look[] = [
  { name: 'cobblestone', label: 'Cobbles', paint(u, v) {
    const { middle, edge, id } = stones(u + (noise(u, v, 32, 32, 5) - 0.5) * 0.008, v, 24, 1);
    const stone = light(mix([146, 143, 136], [176, 170, 158], id), 1.08 - middle * 0.32 + (rough(u, v, 32, 3) - 0.5) * 0.22);
    return mix([84, 79, 72], stone, step(0.03, 0.17, edge));
  } },
  { name: 'tiles', label: 'Stone tiles', paint(u, v) {
    const { id, side, top } = rows(u, v, 8, 8, 0.5, 11);
    const tile = light(mix([172, 168, 158], [196, 190, 177], id), 0.86 + rough(u, v, 8, 12) * 0.28);
    const crack = Math.abs(rough(u, v, 6, 17) - 0.5) < 0.006 ? 0.35 : 0;
    return mix(tile, [94, 89, 80], Math.max(crack, 1 - step(0.7, 2.6, Math.min(side, top))));
  } },
  { name: 'bricks', label: 'Bricks', paint(u, v) {
    const { id, side, top } = rows(u, v, 16, 32, 0.5, 21);
    const brick = light(mix([164, 92, 70], [190, 122, 94], id), 0.84 + rough(u, v, 32, 22) * 0.32);
    return mix([186, 172, 154], brick, step(0.4, 1.5, Math.min(side, top)));
  } },
  { name: 'wood', label: 'Wood', paint(u, v) {
    const { id, side, top } = rows(u, v, 3, 24, 0, 31);
    const grain = noise(u, v + (noise(u, v, 12, 24, 34) - 0.5) * 0.015, 10, 192, 32) * 0.6 + noise(u, v, 24, 384, 33) * 0.4;
    const plank = light(mix([156, 111, 68], [186, 140, 90], id), 0.8 + grain * 0.36);
    return mix([74, 48, 28], plank, step(0.2, 1.3, Math.min(side, top)));
  } },
  { name: 'dirt', label: 'Dirt', paint(u, v) {
    const ground = mix([126, 93, 62], [168, 131, 91], step(0.25, 0.75, rough(u, v, 8, 41)));
    const { middle, id } = stones(u, v, 20, 45);
    const pebble = id > 0.8 ? 1 - step(0.1, 0.22, middle) : 0;
    return mix(light(ground, 0.9 + noise(u, v, 128, 128, 43) * 0.2), light([176, 160, 138], 1.1 - middle), pebble);
  } },
  { name: 'grass', label: 'Grass', paint(u, v) {
    const ground = mix([92, 132, 62], [136, 168, 84], step(0.25, 0.75, rough(u, v, 8, 51)));
    const blades = noise(u + (noise(u, v, 48, 48, 54) - 0.5) * 0.02, v, 160, 56, 52) * 0.6 + noise(u, v, 96, 40, 53) * 0.4;
    return light(ground, 0.72 + blades * 0.54);
  } },
  { name: 'sand', label: 'Sand', paint(u, v) {
    const wave = Math.sin((v * 40 + (rough(u, v, 6, 61) - 0.5) * 9) * Math.PI * 2);
    return light(mix([214, 188, 138], [231, 209, 163], rough(u, v, 8, 62)), 0.97 + wave * 0.025 + (noise(u, v, 192, 192, 63) - 0.5) * 0.07);
  } },
  { name: 'snow', label: 'Snow', paint(u, v) {
    return light(mix([206, 220, 233], [248, 251, 253], step(0.25, 0.7, rough(u, v, 6, 71))), 0.985 + noise(u, v, 160, 160, 72) * 0.03);
  } },
  { name: 'water', label: 'Water', paint(u, v) {
    const bend = (rough(u, v, 8, 81) - 0.5) * 0.06;
    const { edge } = stones(u + bend, v + bend, 10, 82);
    return mix(mix([66, 132, 164], [92, 160, 186], rough(u, v, 6, 83)), [176, 218, 228], (1 - step(0, 0.13, edge)) * 0.6);
  } },
  { name: 'lava', label: 'Lava', paint(u, v) {
    const bend = (rough(u, v, 8, 91) - 0.5) * 0.07;
    const { edge } = stones(u + bend, v - bend, 11, 92);
    const crust = light([92, 50, 40], 0.7 + rough(u, v, 32, 93) * 0.6);
    const glow = 1 - step(0.02, 0.32, edge);
    return mix(crust, mix([214, 72, 20], [255, 196, 70], glow), step(0.1, 0.7, glow));
  } },
];

const ROCKS: Look[] = [
  { name: 'rock', label: 'Rock', paint(u, v) {
    const bend = (rough(u, v, 12, 101) - 0.5) * 0.09;
    const { middle, edge, id } = stones(u + bend, v + bend, 7, 102);
    const stone = light(mix([84, 80, 76], [106, 101, 95], id), 1.1 - middle * 0.35 + (rough(u, v, 24, 103) - 0.5) * 0.5);
    return mix([48, 45, 43], stone, 0.35 + 0.65 * step(0, 0.12, edge));
  } },
  { name: 'blocks', label: 'Stone blocks', paint(u, v) {
    const { id, side, top } = rows(u, v, 12, 16, 0.5, 111);
    const block = light(mix([88, 84, 80], [118, 112, 104], id), 0.78 + rough(u, v, 24, 112) * 0.42);
    return mix([46, 43, 40], block, step(0.5, 2.6, Math.min(side, top)));
  } },
  { name: 'earth', label: 'Earth', paint(u, v) {
    const { middle, id } = stones(u, v, 18, 123);
    const pebble = id > 0.72 ? 1 - step(0.12, 0.28, middle) : 0;
    return mix(light(mix([66, 47, 34], [98, 72, 51], rough(u, v, 10, 121)), 0.86 + noise(u, v, 96, 96, 122) * 0.28), [122, 108, 92], pebble);
  } },
  { name: 'forest', label: 'Forest', paint(u, v) {
    const bend = (noise(u, v, 72, 72, 131) - 0.5) * 0.035;
    const { middle, edge, id } = stones(u + bend, v - bend, 9, 132);
    const tree = light(mix([44, 84, 44], [84, 120, 54], id), 1.28 - middle * 0.9 + (noise(u, v, 88, 88, 133) - 0.5) * 0.5);
    return mix([20, 38, 24], tree, step(0, 0.2, edge));
  } },
  { name: 'sea', label: 'Deep water', paint(u, v) {
    const bend = (rough(u, v, 8, 141) - 0.5) * 0.08;
    const { edge } = stones(u + bend, v + bend, 8, 142);
    return mix(mix([24, 66, 100], [38, 88, 124], rough(u, v, 6, 143)), [84, 142, 170], (1 - step(0, 0.1, edge)) * 0.45);
  } },
  { name: 'dark', label: 'Darkness', paint(u, v) {
    return light([26, 25, 32], 0.7 + rough(u, v, 6, 151) * 0.6);
  } },
];

const finished = new Map<string, HTMLCanvasElement>();
function texture(look: Look): HTMLCanvasElement {
  let canvas = finished.get(look.name);
  if (canvas) return canvas;
  canvas = make('canvas', { width: SIZE, height: SIZE });
  const pen = canvas.getContext('2d')!;
  const dots = pen.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const at = (y * SIZE + x) * 4;
      dots.data.set(look.paint(x / SIZE, y / SIZE), at);
      dots.data[at + 3] = 255;
    }
  }
  pen.putImageData(dots, 0, 0);
  finished.set(look.name, canvas);
  return canvas;
}

// ---------- Drawing the ground ----------

// These grow over the edge of the ones before them, so grass and dirt don't
// meet in a straight line.
const SOFT = ['water', 'lava', 'sand', 'dirt', 'grass', 'snow'];

export function drawGround(
  pen: CanvasRenderingContext2D, cell: number, cols: number, tall: number,
  floor: Set<string>, lookAt: (key: string, open: boolean) => string,
) {
  const fill = (look: Look, path: Path2D) => {
    const pattern = pen.createPattern(texture(look), 'repeat')!;
    pattern.setTransform(new DOMMatrix().scale(cell / DOTS));
    pen.fillStyle = pattern;
    pen.fill(path);
  };
  // Sort the squares by what they are made of.
  const squares = { floor: new Map<string, [number, number][]>(), rock: new Map<string, [number, number][]>() };
  const looks = new Map<string, string>(); // of the open squares
  for (let y = 0; y < tall; y++) {
    for (let x = 0; x < cols; x++) {
      const key = `${x},${y}`;
      const open = floor.has(key);
      let name = lookAt(key, open);
      if (!(open ? FLOORS : ROCKS).some((look) => look.name === name)) name = '';
      const list = squares[open ? 'floor' : 'rock'];
      if (!list.has(name)) list.set(name, []);
      list.get(name)!.push([x, y]);
      if (open) looks.set(key, name);
    }
  }
  const outline = (list: [number, number][]) => {
    const path = new Path2D();
    for (const [x, y] of list) path.rect(x * cell, y * cell, cell, cell);
    return path;
  };

  pen.fillStyle = PLAIN.rock;
  pen.fillRect(0, 0, cols * cell, tall * cell);
  for (const look of ROCKS) if (squares.rock.has(look.name)) fill(look, outline(squares.rock.get(look.name)!));
  pen.fillStyle = PLAIN.floor;
  pen.fill(outline(squares.floor.get('') ?? []));

  const order = (name: string) => SOFT.indexOf(name);
  for (const look of [...FLOORS].sort((a, b) => order(a.name) - order(b.name))) {
    const list = squares.floor.get(look.name);
    if (!list) continue;
    const path = outline(list);
    if (SOFT.includes(look.name)) {
      for (const [x, y] of list) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const other = looks.get(`${x + dx},${y + dy}`);
          if (other === undefined || other === look.name || order(other) > order(look.name)) continue;
          for (let i = 0; i < 5; i++) { // little bulges along this side
            const along = (i + 0.5) / 5;
            const middleX = (x + (dx ? (dx > 0 ? 1 : 0) : along)) * cell;
            const middleY = (y + (dy ? (dy > 0 ? 1 : 0) : along)) * cell;
            const size = (0.07 + 0.12 * random(x * 5 + i, y * 4 + dx + dy * 2, 9)) * cell;
            path.moveTo(middleX + size, middleY);
            path.arc(middleX, middleY, size, 0, Math.PI * 2);
          }
        }
      }
    }
    fill(look, path);
  }

  // A little shade along the walls gives them some height.
  pen.fillStyle = 'rgb(20 14 8 / .13)';
  for (const [key, name] of looks) {
    if (!name) continue;
    const [x, y] = key.split(',').map(Number);
    for (const width of [0.08, 0.17]) {
      const side = width * cell;
      if (!floor.has(`${x},${y - 1}`)) pen.fillRect(x * cell, y * cell, cell, side * 1.4);
      if (!floor.has(`${x - 1},${y}`)) pen.fillRect(x * cell, y * cell, side, cell);
      if (!floor.has(`${x + 1},${y}`)) pen.fillRect((x + 1) * cell - side, y * cell, side, cell);
      if (!floor.has(`${x},${y + 1}`)) pen.fillRect(x * cell, (y + 1) * cell - side, cell, side);
    }
  }
}

// ---------- Choosing one ----------

const chosen = { floor: '', rock: '' };
export const chosenLook = (open: boolean) => chosen[open ? 'floor' : 'rock'];

let kind: 'floor' | 'rock' | null = null;

export function showLooks(tool: 'move' | 'dig' | 'fill') {
  kind = tool === 'move' ? null : tool === 'dig' ? 'floor' : 'rock';
  draw();
}

function draw() {
  $('looks').hidden = !kind || !!game.map.image;
  if (!kind || game.map.image) return;
  const now = kind;
  const list = now === 'floor' ? FLOORS : ROCKS;
  $('swatches').setAttribute('aria-label', now === 'floor' ? 'What the floor is made of' : 'What the rock is made of');
  if ($('swatches').dataset.kind === now) {
    for (const button of $('swatches').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.value === chosen[now]));
    return;
  }
  $('swatches').dataset.kind = now;
  $('swatches').replaceChildren(...[null, ...list].map((look) => {
    const button = make('button', {
      value: look?.name ?? '', textContent: look?.label ?? 'Plain',
      onclick: () => { chosen[now] = look?.name ?? ''; draw(); },
    });
    button.setAttribute('aria-pressed', String(button.value === chosen[now]));
    button.style.setProperty('--look', look ? 'none' : `linear-gradient(${PLAIN[now]}, ${PLAIN[now]})`);
    // One at a time, so the page doesn't freeze.
    if (look) setTimeout(() => button.style.setProperty('--look', `url(${swatch(look)})`));
    return button;
  }));
}

function swatch(look: Look) {
  const small = make('canvas', { width: DOTS * 3, height: DOTS * 3 });
  small.getContext('2d')!.drawImage(texture(look), 0, 0);
  return small.toDataURL();
}

$('look-all').onclick = () => { if (kind) change({ type: 'paintAll', open: kind === 'floor', kind: chosen[kind] }); };
on('map', draw);
