// The picture of a map. With limited vision, the server only gives us the
// squares we have seen, and we put them together here. See picture.go.

import { $ } from './dom';
import { game, pictureKey } from './net';

const whole = $<HTMLImageElement>('map-image');
const parts = $<HTMLCanvasElement>('map-squares');
const AT_ONCE = 400; // the most squares in one answer
const PER_ROW = 20;

let shown = '';   // the picture we have or are getting
let busy = false;
let sheet = '';   // the picture and size that our squares belong to
const have = new Set<string>();

const ask = (path: string, more: RequestInit = {}) =>
  fetch(path, { ...more, headers: { 'X-Picture-Key': pictureKey() } });

export function showPicture() {
  const { image, vision, cols, rows } = game.map;
  const all = game.dm || !vision;
  whole.hidden = !image || !all;
  parts.hidden = !image || all;
  if (!image) return;
  if (all) void getWhole(image.id);
  else void getSquares(image.id, `${image.id} ${cols} ${rows}`);
}

async function getWhole(id: string) {
  if (shown === id) return;
  shown = id;
  whole.removeAttribute('src');
  try {
    const answer = await ask(`/map-image/${id}`);
    if (!answer.ok) throw new Error();
    const address = URL.createObjectURL(await answer.blob());
    if (shown !== id) return URL.revokeObjectURL(address);
    whole.onload = whole.onerror = () => URL.revokeObjectURL(address);
    whole.src = address;
  } catch {
    if (shown === id) shown = ''; // try again when something changes
  }
}

async function getSquares(id: string, now: string) {
  if (sheet !== now) {
    sheet = now;
    have.clear();
    parts.width = parts.height = 1;
  }
  if (busy) return;
  const { cols, rows, sight } = game.map;
  const cells: string[] = [];
  for (let y = 0; y < rows && cells.length < AT_ONCE; y++) {
    for (let x = 0; x < cols && cells.length < AT_ONCE; x++) {
      if (sight && sight[y][x] !== '0' && !have.has(`${x},${y}`)) cells.push(`${x},${y}`);
    }
  }
  if (!cells.length) return;
  busy = true;
  let worked = false;
  try {
    const answer = await ask(`/map-squares/${id}`, { method: 'POST', body: JSON.stringify({ cells }) });
    if (!answer.ok) throw new Error();
    const picture = await createImageBitmap(await answer.blob());
    if (sheet === now) {
      put(picture, cells, cols, rows, Number(answer.headers.get('X-Picture-Width')), Number(answer.headers.get('X-Picture-Height')));
      for (const cell of cells) have.add(cell);
    }
    worked = true;
  } catch { /* try again when something changes */ }
  busy = false;
  if (worked || sheet !== now) showPicture(); // there may be more by now
}

// The same sums as in picture.go: every square has a place in the answer whose
// sides are a multiple of 16.
function put(picture: ImageBitmap, cells: string[], cols: number, rows: number, width: number, height: number) {
  if (parts.width !== width || parts.height !== height) { parts.width = width; parts.height = height; }
  const pen = parts.getContext('2d')!;
  const round = (n: number) => Math.ceil(n / 16) * 16;
  const placeW = round(Math.floor(width / cols) + 1);
  const placeH = round(Math.floor(height / rows) + 1);
  cells.forEach((cell, i) => {
    const [x, y] = cell.split(',').map(Number);
    const left = Math.floor(x * width / cols);
    const top = Math.floor(y * height / rows);
    const wide = Math.floor((x + 1) * width / cols) - left;
    const tall = Math.floor((y + 1) * height / rows) - top;
    if (wide > 0 && tall > 0) {
      pen.drawImage(picture, (i % PER_ROW) * placeW, Math.floor(i / PER_ROW) * placeH, wide, tall, left, top, wide, tall);
    }
  });
}

// Draw the picture again before sending it. That turns photos the right way up,
// makes huge ones smaller, and leaves out where a photo was taken.
export async function prepare(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 6000 / Math.max(picture.width, picture.height), Math.sqrt(16e6 / (picture.width * picture.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(picture.width * scale));
  canvas.height = Math.max(1, Math.floor(picture.height * scale));
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error())), 'image/jpeg', 0.95));
}
