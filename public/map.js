// The battle map: drawing the grid, digging rooms, and moving tokens.

import { game, on, change, roomCode } from './net.js';
import { openCharacter } from './sheet.js';

const $ = (id) => document.getElementById(id);
const board = $('board');
const canvas = $('grid');
const layer = $('tokens');

let cell = 40;        // size of one square on screen, in pixels
let tool = 'move';    // 'move', 'dig' or 'fill'
let selected = null;  // id of the selected token
let drag = null;      // the token being dragged right now
const stroke = new Set(); // squares touched while digging

// ---------- Drawing the map ----------

const COLORS = { rock: '#2d6d9e', floor: '#fbfdfe', line: '#b5d3e6', wall: '#123a5a' };

function drawMap() {
  const { cols, rows, image } = game.map;
  const floor = new Set(game.map.floor);
  for (const key of stroke) tool === 'dig' ? floor.add(key) : floor.delete(key);

  board.style.width = `${cols * cell}px`;
  board.style.height = `${rows * cell}px`;
  board.style.setProperty('--cell', `${cell}px`);
  canvas.width = cols * cell;
  canvas.height = rows * cell;
  const pen = canvas.getContext('2d');

  const picture = $('map-image');
  picture.hidden = !image;
  if (image) {
    const src = `/map-image/${image.id}`;
    if (picture.getAttribute('src') !== src) picture.src = src;
    pen.strokeStyle = 'rgba(18, 58, 90, .35)';
    for (let x = 0; x <= cols; x++) line(pen, x, 0, x, rows);
    for (let y = 0; y <= rows; y++) line(pen, 0, y, cols, y);
    return;
  }

  pen.fillStyle = COLORS.rock;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const open = [...floor].map((key) => key.split(',').map(Number)).filter(([x, y]) => x < cols && y < rows);
  for (const [x, y] of open) {
    pen.fillStyle = COLORS.floor;
    pen.fillRect(x * cell, y * cell, cell, cell);
    pen.strokeStyle = COLORS.line;
    pen.lineWidth = 1;
    pen.strokeRect(x * cell + 0.5, y * cell + 0.5, cell, cell);
  }
  // A wall goes wherever an open square meets rock.
  pen.strokeStyle = COLORS.wall;
  pen.lineWidth = 3;
  pen.lineCap = 'square';
  for (const [x, y] of open) {
    if (!floor.has(`${x},${y - 1}`)) line(pen, x, y, x + 1, y);
    if (!floor.has(`${x},${y + 1}`)) line(pen, x, y + 1, x + 1, y + 1);
    if (!floor.has(`${x - 1},${y}`)) line(pen, x, y, x, y + 1);
    if (!floor.has(`${x + 1},${y}`)) line(pen, x + 1, y, x + 1, y + 1);
  }
}

function line(pen, x1, y1, x2, y2) {
  pen.beginPath();
  pen.moveTo(x1 * cell, y1 * cell);
  pen.lineTo(x2 * cell, y2 * cell);
  pen.stroke();
}

// ---------- Drawing tokens ----------

function initials(name) {
  const words = name.trim().split(/\s+/);
  const last = words.at(-1);
  // "Goblin 2" becomes G2, "Mira Thorn" becomes MT
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? last.slice(0, 2).replace(/\D.*/, last[0]) : '')).toUpperCase();
}

function drawTokens() {
  if (selected && !game.tokens[selected]) selected = null;
  for (const el of [...layer.children]) if (!game.tokens[el.dataset.id]) el.remove();

  for (const token of Object.values(game.tokens)) {
    let el = layer.querySelector(`[data-id="${token.id}"]`);
    if (!el) {
      el = document.createElement('button');
      el.className = 'token';
      el.dataset.id = token.id;
      el.append(document.createElement('span'), document.createElement('small'), document.createElement('i'));
      layer.append(el);
    }
    const character = game.characters[token.characterId];
    const name = character?.name || token.name;
    const [face, label, hp] = el.children;
    face.textContent = initials(name);
    label.textContent = name;
    hp.hidden = !character;
    if (character) hp.style.setProperty('--hp', Math.min(1, character.hp / character.maxHp));
    el.setAttribute('aria-label', character ? `${name}, ${character.hp} of ${character.maxHp} hit points` : name);
    el.classList.toggle('selected', token.id === selected);
    el.classList.toggle('down', !!character && character.hp === 0);
    el.style.setProperty('--color', token.color);
    el.style.setProperty('--size', token.size);
    if (drag?.id !== token.id) place(el, token.x * cell, token.y * cell);
  }
  drawTokenBar();
}

const place = (el, left, top) => { el.style.left = `${left}px`; el.style.top = `${top}px`; };

function drawTokenBar() {
  const token = game.tokens[selected];
  $('token-bar').hidden = !token;
  if (!token) return;
  const linked = !!game.characters[token.characterId];
  $('token-name').closest('label').hidden = linked; // the sheet owns the name
  $('open-sheet').hidden = !linked;
  if (document.activeElement !== $('token-name')) $('token-name').value = token.name;
  $('token-size').value = token.size;
  $('token-color').value = token.color;
}

function select(id) { selected = id; drawTokens(); }

const updateToken = (id, fields) => change({ type: 'update', collection: 'tokens', id, fields });

// ---------- Moving tokens ----------

function squareAt(event) {
  const box = board.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(game.map.cols - 1, Math.floor((event.clientX - box.left) / cell))),
    y: Math.max(0, Math.min(game.map.rows - 1, Math.floor((event.clientY - box.top) / cell))),
  };
}

layer.addEventListener('pointerdown', (event) => {
  const el = event.target.closest('.token');
  if (!el || tool !== 'move' || event.button !== 0) return;
  const token = game.tokens[el.dataset.id];
  drag = {
    id: token.id, el, pointer: event.pointerId,
    grabX: event.clientX - token.x * cell, grabY: event.clientY - token.y * cell,
    fromX: token.x, fromY: token.y,
  };
  el.setPointerCapture(event.pointerId);
  select(token.id);
});

layer.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const token = game.tokens[drag.id];
  if (!token) { drag = null; return; }
  const left = event.clientX - drag.grabX;
  const top = event.clientY - drag.grabY;
  place(drag.el, left, top);
  const x = Math.max(0, Math.min(game.map.cols - token.size, Math.round(left / cell)));
  const y = Math.max(0, Math.min(game.map.rows - token.size, Math.round(top / cell)));
  // Tell the others each time the token enters a new square.
  if (x !== token.x || y !== token.y) updateToken(token.id, { x, y });
  // One square is 5 feet, and diagonals count the same.
  const feet = 5 * Math.max(Math.abs(x - drag.fromX), Math.abs(y - drag.fromY));
  drag.el.dataset.feet = `${feet} ft`;
});

function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  delete drag.el.dataset.feet;
  drag = null;
  drawTokens();
}
layer.addEventListener('pointerup', endDrag);
layer.addEventListener('pointercancel', endDrag);

layer.addEventListener('click', (event) => {
  const el = event.target.closest('.token');
  if (el && tool === 'move') select(el.dataset.id);
});

layer.addEventListener('keydown', (event) => {
  const token = game.tokens[event.target.closest('.token')?.dataset.id];
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!token || !step) return;
  event.preventDefault();
  updateToken(token.id, { x: Math.max(0, token.x + step[0]), y: Math.max(0, token.y + step[1]) });
});

// ---------- Digging rooms ----------

let digging = false;

board.addEventListener('pointerdown', (event) => {
  if (tool === 'move') {
    if (!event.target.closest('.token')) select(null);
    return;
  }
  digging = true;
  board.setPointerCapture(event.pointerId);
  dig(event);
});
board.addEventListener('pointermove', (event) => { if (digging) dig(event); });

function dig(event) {
  const { x, y } = squareAt(event);
  stroke.add(`${x},${y}`);
  drawMap();
}

function finishDigging() {
  if (!digging) return;
  digging = false;
  change({ type: 'carve', cells: [...stroke], open: tool === 'dig' });
  stroke.clear();
}
board.addEventListener('pointerup', finishDigging);
board.addEventListener('pointercancel', finishDigging);

// ---------- Buttons ----------

for (const button of document.querySelectorAll('[data-tool]')) {
  button.onclick = () => {
    tool = button.dataset.tool;
    board.dataset.tool = tool;
    for (const b of document.querySelectorAll('[data-tool]')) {
      if (b !== board) b.setAttribute('aria-pressed', b === button);
    }
    if (tool !== 'move') select(null);
  };
}

function zoom(amount) {
  cell = Math.max(20, Math.min(72, cell + amount));
  drawMap();
  drawTokens();
}
$('zoom-in').onclick = () => zoom(8);
$('zoom-out').onclick = () => zoom(-8);

// Find a free square near the middle of what is on screen.
function freeSquare() {
  const view = $('scroller').getBoundingClientRect();
  const middle = squareAt({ clientX: view.left + view.width / 2, clientY: view.top + view.height / 2 });
  const { cols, rows, image } = game.map;
  const floor = new Set(game.map.floor);
  const covered = (x, y) => Object.values(game.tokens).some(
    (t) => x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size);
  let best = middle, bestDistance = Infinity;
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const distance = Math.hypot(x - middle.x, y - middle.y);
      if (distance < bestDistance && !covered(x, y) && (image || floor.has(`${x},${y}`))) {
        best = { x, y };
        bestDistance = distance;
      }
    }
  }
  return best;
}

export function addToken(fields) {
  change({ type: 'add', collection: 'tokens', fields: { ...freeSquare(), ...fields } });
}

$('add-token').onclick = () => {
  const count = Object.values(game.tokens).filter((t) => !t.characterId).length;
  addToken({ name: `Monster ${count + 1}`, color: '#b3362b' });
};

$('token-name').oninput = (e) => updateToken(selected, { name: e.target.value });
$('token-size').onchange = (e) => updateToken(selected, { size: Number(e.target.value) });
$('token-color').oninput = (e) => updateToken(selected, { color: e.target.value });
$('remove-token').onclick = () => change({ type: 'remove', collection: 'tokens', id: selected });
$('open-sheet').onclick = () => openCharacter(game.tokens[selected].characterId);

const resize = () => change({ type: 'resizeMap', cols: $('cols').value, rows: $('rows').value });
$('cols').onchange = resize;
$('rows').onchange = resize;
$('remove-image').onclick = () => change({ type: 'removeImage' });

$('image').onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  $('image-error').textContent = '';
  try {
    const { width, height } = await createImageBitmap(file);
    const answer = await fetch('/map-image', {
      method: 'POST', headers: { 'X-Room-Code': roomCode() }, body: file,
    });
    if (!answer.ok) throw new Error(await answer.text());
    // Keep the number of columns, and match the rows to the picture's shape.
    const { cols } = game.map;
    change({ type: 'resizeMap', cols, rows: Math.round((cols * height) / width) });
  } catch (error) {
    $('image-error').textContent = error instanceof DOMException
      ? 'That file could not be read as a picture. Use a PNG, JPEG or WebP.'
      : error.message;
  }
};

// ---------- When something changes ----------

on('map', () => {
  $('cols').value = game.map.cols;
  $('rows').value = game.map.rows;
  $('remove-image').hidden = !game.map.image;
  for (const name of ['dig', 'fill']) {
    document.querySelector(`button[data-tool="${name}"]`).disabled = !!game.map.image;
  }
  if (game.map.image && tool !== 'move') document.querySelector('button[data-tool="move"]').click();
  drawMap();
});
on('tokens', (message) => {
  if (message.type === 'added' && message.by === game.you) selected = message.item.id;
  drawTokens();
});
on('characters', drawTokens);
