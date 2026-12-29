// The battle map: drawing the grid, digging rooms, and moving tokens.

import { $ } from './dom';
import type { Token } from './types';
import { game, on, change, tell, roomCode, canEditToken } from './net';
import { openCharacter } from './sheet';
import { openMonster } from './monsters';
import { openMapMenu, openTokenMenu } from './menu';
import { amountIn, describe, hurtTokens, numbersOf } from './health';
import { startCamera } from './camera';
import { aimAt, isAiming } from './spells';
import { marks, openConditions } from './conditions';
import { areaAt, areaText, clickThing, thingAt } from './things';
import { toast } from './toast';
import { chosenLook, drawGround, showLooks } from './looks';
import { FEET, canMoveNow, feetLeft, inFight, moveLimit, movesFreely, walkableFrom } from './movement';

const board = $('board');
const canvas = $<HTMLCanvasElement>('grid');
const reachCanvas = $<HTMLCanvasElement>('reach');
const visionBox = $<HTMLInputElement>('vision');
const layer = $('tokens');
const nameInput = $<HTMLInputElement>('token-name');
const sizeInput = $<HTMLSelectElement>('token-size');
const colorInput = $<HTMLInputElement>('token-color');
const colsInput = $<HTMLInputElement>('cols');
const rowsInput = $<HTMLInputElement>('rows');
const toolButtons = document.querySelectorAll<HTMLButtonElement>('button[data-tool]');

type Tool = 'move' | 'dig' | 'fill';
interface Drag {
  id: string; el: HTMLElement; pointer: number;
  grabX: number; grabY: number;
  x: number; y: number;           // the square it is over now
  allowed: boolean;               // may it be put down there?
  walkable: Map<string, number>;  // feet to each square, when it has to walk
  group: string[];                // everything that moves along, itself included
}

// In a fight, players first plan a move and then confirm it. Until then nobody
// else sees it, no movement is spent, and nothing new comes into view.
interface Plan { id: string; from: string; x: number; y: number; feet: number }

let cell = 40;        // size of one square on screen, in pixels
let tool: Tool = 'move';
const selection = new Set<string>(); // ids of all selected tokens
let selected = '';    // the selected token, or empty if there are none or several
let drag: Drag | null = null; // the token being dragged right now
let plan: Plan | null = null;
let justDragged = false; // so letting go of a token doesn't count as a click
const stroke = new Set<string>(); // squares touched while digging

// ---------- Drawing the map ----------

const COLORS = { line: '#b5d3e6', wall: '#123a5a', dark: '#0d2233' };

// How well a square is seen: '0' never, '1' remembered, '2' dimly, '3' clearly.
const seen = (x: number, y: number) => game.map.sight?.[y]?.[x] ?? '3';

function drawMap() {
  const { cols, rows, image } = game.map;
  const floor = new Set(game.map.floor);
  for (const key of stroke) {
    if (tool === 'dig') floor.add(key); else floor.delete(key);
  }

  board.style.width = `${cols * cell}px`;
  board.style.height = `${rows * cell}px`;
  board.style.setProperty('--cell', `${cell}px`);
  canvas.width = cols * cell;
  canvas.height = rows * cell;
  const pen = canvas.getContext('2d')!;

  const picture = $<HTMLImageElement>('map-image');
  picture.hidden = !image;
  if (image) {
    const src = `/map-image/${image.id}`;
    if (picture.getAttribute('src') !== src) picture.src = src;
    pen.strokeStyle = 'rgba(18, 58, 90, .35)';
    for (let x = 0; x <= cols; x++) line(pen, x, 0, x, rows);
    for (let y = 0; y <= rows; y++) line(pen, 0, y, cols, y);
    drawShadows(pen);
    return;
  }

  const lookAt = (key: string, open: boolean) => {
    if (stroke.has(key)) return chosenLook(open);
    return game.map.paint?.[key] ?? (open ? game.map.floorLook : game.map.rockLook);
  };
  drawGround(pen, cell, cols, rows, floor, lookAt);
  const open = [...floor].map((key) => key.split(',').map(Number)).filter(([x, y]) => x < cols && y < rows);
  for (const [x, y] of open) {
    pen.strokeStyle = lookAt(`${x},${y}`, true) ? 'rgb(20 15 10 / .22)' : COLORS.line;
    pen.lineWidth = 1;
    pen.strokeRect(x * cell + 0.5, y * cell + 0.5, cell, cell);
  }
  // A wall goes wherever an open square meets rock. A player may not know yet
  // what is on the other side, and then we don't draw one.
  const isWall = (x: number, y: number) => !floor.has(`${x},${y}`) && (game.dm || seen(x, y) !== '0');
  pen.strokeStyle = game.map.rockLook ? '#1b1714' : COLORS.wall;
  pen.lineWidth = 3;
  pen.lineCap = 'square';
  for (const [x, y] of open) {
    if (isWall(x, y - 1)) line(pen, x, y, x + 1, y);
    if (isWall(x, y + 1)) line(pen, x, y + 1, x + 1, y + 1);
    if (isWall(x - 1, y)) line(pen, x, y, x, y + 1);
    if (isWall(x + 1, y)) line(pen, x + 1, y, x + 1, y + 1);
  }
  drawShadows(pen);
}

// Cover what can't be seen. The DM still sees everything, with a light shade
// over the squares that no player sees right now.
function drawShadows(pen: CanvasRenderingContext2D) {
  if (!game.map.sight) return;
  const shade: Record<string, number> = game.dm ? { 0: 0.3, 1: 0.3 } : { 0: 1, 1: 0.6, 2: 0.22 };
  pen.fillStyle = COLORS.dark;
  for (let y = 0; y < game.map.rows; y++) {
    for (let x = 0; x < game.map.cols; x++) {
      pen.globalAlpha = shade[seen(x, y)] ?? 0;
      if (pen.globalAlpha) pen.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  pen.globalAlpha = 1;
}

// Colour the squares the selected character can walk to this turn. The canvas
// has one pixel per square, and the style sheet stretches it over the map.
function drawReach() {
  const { cols, rows } = game.map;
  reachCanvas.width = cols;
  reachCanvas.height = rows;
  const token = game.tokens[selected];
  const feet = token ? feetLeft(token) : null;
  if (feet === null) return;
  const pen = reachCanvas.getContext('2d')!;
  pen.fillStyle = 'rgb(240 165 20 / .38)';
  for (const [key, away] of walkableFrom(token)) {
    if (away > feet) continue;
    const [x, y] = key.split(',').map(Number);
    // Big tokens cover several squares wherever they stop.
    for (let i = 0; i < token.size; i++) {
      for (let j = 0; j < token.size; j++) {
        pen.clearRect(x + i, y + j, 1, 1);
        pen.fillRect(x + i, y + j, 1, 1);
      }
    }
  }
}

function line(pen: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  pen.beginPath();
  pen.moveTo(x1 * cell, y1 * cell);
  pen.lineTo(x2 * cell, y2 * cell);
  pen.stroke();
}

// ---------- Drawing tokens ----------

// "Goblin 2" becomes G2, and "Mira Thorn" becomes MT. Signs are skipped, unless
// there is nothing else. Going by whole characters keeps emoji in one piece.
function initials(name: string) {
  const words = name.match(/[\p{L}\p{N}]+/gu);
  if (!words) return [...name.trim()][0] ?? '?';
  const last = words[words.length - 1];
  const second = words.length === 1 ? '' : /^\d/.test(last) ? last.slice(0, 2) : [...last][0];
  return ([...words[0]][0] + second).toUpperCase();
}

function drawTokens() {
  for (const id of selection) if (!game.tokens[id]) selection.delete(id);
  selected = selection.size === 1 ? [...selection][0] : '';
  checkPlan();
  for (const el of [...layer.children] as HTMLElement[]) if (!game.tokens[el.dataset.id!]) el.remove();

  for (const token of Object.values(game.tokens)) {
    let el = layer.querySelector<HTMLElement>(`[data-id="${token.id}"]`);
    if (!el) {
      el = document.createElement('button');
      el.className = 'token';
      el.dataset.id = token.id;
      el.append(document.createElement('span'), document.createElement('small'), document.createElement('i'), document.createElement('em'));
      layer.append(el);
    }
    const character = game.characters[token.characterId];
    const name = character?.name || token.name;
    const [face, label, hp, mark] = [...el.children] as HTMLElement[];
    face.textContent = initials(name);
    label.textContent = name;
    mark.textContent = marks(token);
    // Those who may know the numbers get a bar. Players get a word and a mark.
    const numbers = numbersOf(token);
    hp.hidden = !numbers;
    if (numbers) hp.style.setProperty('--hp', String(Math.min(1, numbers.hp / numbers.maxHp)));
    else if (token.health && token.health !== 'unhurt') label.textContent += `, ${token.health}`;
    el.dataset.health = numbers ? '' : token.health;
    el.setAttribute('aria-label', name
      + (describe(token) ? `, ${describe(token)}` : '')
      + token.conditions.map((condition) => `, ${condition}`).join('')
      + (token.side && !token.characterId ? `, ${token.side}` : '')
      + (token.hidden ? ', hidden from players' : ''));
    el.dataset.side = token.characterId ? '' : token.side;
    el.classList.toggle('ghost', token.hidden);
    el.classList.toggle('mine', !game.dm && canEditToken(token));
    el.classList.toggle('selected', selection.has(token.id));
    el.classList.toggle('named', token.id === selected); // names would overlap in a group
    el.classList.toggle('down', (numbers ? numbers.hp === 0 : token.health === 'down'));
    el.style.setProperty('--color', token.color);
    el.style.setProperty('--size', String(token.size));
    el.classList.toggle('turn', game.combat?.turnOf === token.id);
    // Slide to a new square, but don't slide when the map is only zooming.
    const at = placeOf(token);
    const square = `${at.x},${at.y}`;
    el.classList.toggle('planned', plan?.id === token.id);
    if (!drag?.group.includes(token.id)) {
      el.classList.toggle('glide', !!el.dataset.square && el.dataset.square !== square);
      el.dataset.square = square;
      place(el, at.x * cell, at.y * cell);
    }
  }
  drawTokenBar();
  drawGroupBar();
  drawPlan();
  drawReach();
  drawDarkHint();
  drawStart();
  tell('selection');
}

// Where the party arrives on this map. Only the DM sees it.
function drawStart() {
  const { start } = game.map;
  $('start').hidden = !start;
  if (start) place($('start'), start.x * cell, start.y * cell);
}

// With limited vision, you need a character on the map to see anything.
function drawDarkHint() {
  $('in-the-dark').hidden = game.dm || !game.map.vision
    || Object.values(game.tokens).some(canEditToken);
}

export const centreOnToken = (token: Token) => camera.centreOn(token.x, token.y);

// Used by the turn bar.
export function showToken(id: string) {
  document.body.dataset.view = 'map';
  selectOnly([id]);
  const el = layer.querySelector<HTMLElement>(`[data-id="${id}"]`);
  el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  // Rings that shrink towards the token catch your eye.
  const ring = (size: number) => ({ outline: `4px solid rgb(240 165 20 / ${size ? 0 : 1})`, outlineOffset: `${size}px` });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el?.animate([ring(60), ring(0)], { duration: 600, iterations: 3 });
  }
}

const place = (el: HTMLElement, left: number, top: number) => { el.style.left = `${left}px`; el.style.top = `${top}px`; };

function drawTokenBar() {
  const token = game.tokens[selected];
  const character = token && game.characters[token.characterId];
  const mine = !!token && canEditToken(token);
  $('token-bar').hidden = !token;
  if (!token) return;
  $('token-info').textContent = `${character?.name || token.name}: ${[describe(token), ...token.conditions].filter(Boolean).join(', ')}`;
  $('token-conditions').hidden = !mine;
  $('token-hp').hidden = !mine || !numbersOf(token);
  // A player's character takes its name from the sheet. For everything else,
  // this is the name that players see.
  nameInput.closest('label')!.hidden = !game.dm || !!character?.ownerId;
  sizeInput.closest('label')!.hidden = !game.dm;
  colorInput.closest('label')!.hidden = !mine;
  $('remove-token').hidden = !mine || (!game.dm && inFight(token));
  $('open-sheet').hidden = !character && !game.monsters[token.monsterId];
  $('toggle-hidden').textContent = token.hidden ? 'Reveal to players' : 'Hide from players';
  if (document.activeElement !== nameInput) nameInput.value = token.name;
  sizeInput.value = String(token.size);
  colorInput.value = token.color;
}

// Several tokens at once: the DM can reveal or hide them together.
function drawGroupBar() {
  const tokens = [...selection].map((id) => game.tokens[id]);
  $('group-bar').hidden = tokens.length < 2;
  $('group-count').textContent = `${tokens.length} tokens selected`;
  $('group-reveal').hidden = !tokens.some((token) => token.hidden);
  $('group-hide').hidden = !tokens.some((token) => !token.hidden);
}

// Select these tokens and nothing else. An empty list clears the selection.
export const isSelected = (id: string) => selection.has(id);
export const selectedTokens = () => [...selection];

function selectOnly(ids: string[]) {
  selection.clear();
  for (const id of ids) selection.add(id);
  drawTokens();
}

// Holding Shift (or Ctrl, or Cmd on a Mac) means "add to the selection".
const isAdding = (event: MouseEvent) =>
  game.dm && (event.shiftKey || event.ctrlKey || event.metaKey);

const updateToken = (id: string, fields: Partial<Token>) =>
  change({ type: 'update', collection: 'tokens', id, fields, on: movesFreely() });

// ---------- Planning a move ----------

// Where to draw a token: at its planned square, if it has one.
const placeOf = (token: Token) => (plan?.id === token.id ? plan : token);
const mustPlan = (token: Token) => !game.dm && inFight(token);
export const hasPlan = () => plan !== null;

// Forget the plan when it's no longer possible, such as when the turn is over.
function checkPlan() {
  if (!plan) return;
  const token = game.tokens[plan.id];
  if (!token || !mustPlan(token) || !canMoveNow(token)
    || plan.from !== `${token.x},${token.y}` || plan.feet > moveLimit(token)) plan = null;
}

function moveTo(token: Token, x: number, y: number, feet: number) {
  if (!mustPlan(token)) {
    if (x !== token.x || y !== token.y) updateToken(token.id, { x, y });
  } else if (x === token.x && y === token.y) {
    plan = null;
  } else {
    plan = { id: token.id, from: `${token.x},${token.y}`, x, y, feet };
  }
}

function drawPlan() {
  const token = plan && game.tokens[plan.id];
  $('plan-bar').hidden = !token;
  const origin = $('origin');
  origin.hidden = !token;
  if (!plan || !token) return;
  place(origin, token.x * cell, token.y * cell);
  origin.style.setProperty('--size', String(token.size));
  const left = (feetLeft(token) ?? 0) - plan.feet;
  $('plan-text').textContent = `Move ${plan.feet} ft? You’ll have ${left} ft left.`;
}

function confirmPlan() {
  if (!plan) return;
  const { id, x, y } = plan;
  plan = null;
  updateToken(id, { x, y });
  drawTokens();
}
function cancelPlan() {
  plan = null;
  drawTokens();
}
$('plan-go').onclick = confirmPlan;
$('plan-cancel').onclick = cancelPlan;

// ---------- Moving tokens ----------

const tokenAt = (event: Event) => (event.target as Element).closest<HTMLElement>('.token');

function squareAt(event: { clientX: number; clientY: number }) {
  const box = board.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(game.map.cols - 1, Math.floor((event.clientX - box.left) / cell))),
    y: Math.max(0, Math.min(game.map.rows - 1, Math.floor((event.clientY - box.top) / cell))),
  };
}

layer.addEventListener('pointerdown', (event) => {
  const el = tokenAt(event);
  if (!el || tool !== 'move' || event.button !== 0 || isAdding(event) || isAiming()) return;
  const token = game.tokens[el.dataset.id!];
  const group = game.dm && selection.size > 1 && selection.has(token.id) ? [...selection] : [token.id];
  if (group.length === 1 && !canMoveNow(token)) return; // the click below still selects it
  const at = placeOf(token);
  justDragged = false;
  drag = {
    id: token.id, el, pointer: event.pointerId,
    grabX: event.clientX - at.x * cell, grabY: event.clientY - at.y * cell,
    x: at.x, y: at.y, allowed: true, walkable: walkableFrom(token), group,
  };
  el.setPointerCapture(event.pointerId);
  if (!selection.has(token.id)) selectOnly([token.id]);
});

layer.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const token = game.tokens[drag.id];
  if (!token) { drag = null; return; }
  const left = event.clientX - drag.grabX;
  const top = event.clientY - drag.grabY;
  // Everything in the group moves by the same distance on screen.
  for (const id of drag.group) {
    const other = game.tokens[id];
    const el = layer.querySelector<HTMLElement>(`[data-id="${id}"]`);
    if (!other || !el) continue;
    el.classList.remove('glide');
    place(el, left + (other.x - token.x) * cell, top + (other.y - token.y) * cell);
  }
  justDragged = true;
  const x = Math.max(0, Math.min(game.map.cols - token.size, Math.round(left / cell)));
  const y = Math.max(0, Math.min(game.map.rows - token.size, Math.round(top / cell)));
  // Diagonals count the same as straight lines.
  const straight = FEET * Math.max(Math.abs(x - token.x), Math.abs(y - token.y));
  if (drag.group.length > 1) {
    // The server lets each one walk as far as it can.
    Object.assign(drag, { x, y, allowed: true });
    drag.el.dataset.feet = `${drag.group.length} tokens, ${straight} ft`;
    return;
  }
  // Players walk around walls, and in a fight everybody does. Otherwise the DM
  // may put tokens anywhere, so then we just measure.
  const walks = !game.dm || (inFight(token) && !movesFreely());
  const feet = walks ? drag.walkable.get(`${x},${y}`) : straight;
  const limit = moveLimit(token);
  Object.assign(drag, { x, y, allowed: feet !== undefined && feet <= limit });
  drag.el.classList.toggle('blocked', !drag.allowed);
  if (feet === undefined) drag.el.dataset.feet = 'Can’t get there';
  else if (feet > limit) drag.el.dataset.feet = `${feet} ft is too far`;
  else drag.el.dataset.feet = `${feet} ft`;
});

function endDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const { id, el, x, y, allowed, walkable, group } = drag;
  const token = game.tokens[id];
  delete el.dataset.feet;
  el.classList.remove('blocked');
  delete el.dataset.square; // it is under the mouse, so don't slide
  drag = null;
  if (token && justDragged && allowed && event.type === 'pointerup') {
    if (group.length > 1) moveGroup(group, x - token.x, y - token.y);
    else moveTo(token, x, y, walkable.get(`${x},${y}`) ?? 0);
  }
  drawTokens();
}

function moveGroup(ids: string[], x: number, y: number) {
  if (!x && !y) return;
  change({ type: 'moveGroup', ids, x, y, on: movesFreely() });
  // Show it at once. The server then sends where each one really ended up.
  for (const id of ids) {
    const token = game.tokens[id];
    if (token) Object.assign(token, { x: token.x + x, y: token.y + y });
  }
}
layer.addEventListener('pointerup', endDrag);
layer.addEventListener('pointercancel', endDrag);

layer.addEventListener('click', (event) => {
  const el = tokenAt(event);
  const wasDrag = justDragged;
  justDragged = false;
  if (!el || tool !== 'move' || wasDrag) return;
  if (isAiming()) return aim(event, true);
  const id = el.dataset.id!;
  if (!isAdding(event)) return selectOnly([id]);
  if (selection.has(id)) selection.delete(id); else selection.add(id);
  drawTokens();
});

// ---------- Right-clicking ----------

$('scroller').addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const el = tokenAt(event);
  if (el) {
    const id = el.dataset.id!;
    if (!selection.has(id)) selectOnly([id]); // otherwise the menu is for all of them
    openTokenMenu(event, [...selection]);
  } else if (game.dm && board.contains(event.target as Node)) {
    openMapMenu(event, squareAt(event));
  }
});

const STEPS: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

layer.addEventListener('keydown', (event) => {
  if (plan && (event.key === 'Enter' || event.key === 'Escape')) {
    event.preventDefault();
    if (event.key === 'Enter') confirmPlan(); else cancelPlan();
    return;
  }
  const token = game.tokens[tokenAt(event)?.dataset.id ?? ''];
  const step = STEPS[event.key];
  if (!token || !step || !canMoveNow(token)) return;
  event.preventDefault();
  const at = placeOf(token);
  const x = Math.max(0, at.x + step[0]);
  const y = Math.max(0, at.y + step[1]);
  const walks = !game.dm || (inFight(token) && !movesFreely());
  const feet = walks ? walkableFrom(token).get(`${x},${y}`) ?? Infinity : FEET;
  if (feet > moveLimit(token) || feet === Infinity) return;
  moveTo(token, x, y, feet);
  drawTokens();
});

function isOnBoard({ clientX, clientY }: MouseEvent) {
  const box = board.getBoundingClientRect();
  return clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom;
}

// ---------- Aiming a spell ----------

// Where the pointer is, in squares but not rounded.
function aim(event: MouseEvent, clicked: boolean) {
  const box = board.getBoundingClientRect();
  const within = (value: number, most: number) => Math.max(0, Math.min(most, value));
  aimAt(within((event.clientX - box.left) / cell, game.map.cols - 0.01),
    within((event.clientY - box.top) / cell, game.map.rows - 0.01), clicked);
}
board.addEventListener('pointermove', (event) => {
  if (isAiming() && event.pointerType === 'mouse' && !event.buttons) aim(event, false);
});
// Fingers don't go through the camera, which handles the mouse.
board.addEventListener('click', (event) => {
  if (isAiming() && (event as PointerEvent).pointerType !== 'mouse' && !tokenAt(event)) aim(event, true);
});

// ---------- Digging rooms ----------

let digging = false;

board.addEventListener('pointerdown', (event) => {
  if (tool === 'move' || event.button !== 0) return;
  digging = true;
  board.setPointerCapture(event.pointerId);
  dig(event);
});
board.addEventListener('pointermove', (event) => { if (digging) dig(event); });

function dig(event: PointerEvent) {
  const { x, y } = squareAt(event);
  stroke.add(`${x},${y}`);
  drawMap();
}

function finishDigging() {
  if (!digging) return;
  digging = false;
  change({ type: 'carve', cells: [...stroke], open: tool === 'dig', kind: chosenLook(tool === 'dig') });
  stroke.clear();
}
board.addEventListener('pointerup', finishDigging);
board.addEventListener('pointercancel', finishDigging);

// ---------- Buttons ----------

for (const button of toolButtons) {
  button.onclick = () => {
    tool = button.dataset.tool as Tool;
    board.dataset.tool = tool;
    for (const b of toolButtons) b.setAttribute('aria-pressed', String(b === button));
    if (tool !== 'move') selectOnly([]);
    showLooks(tool);
  };
}

// Dragging, zooming and the selection box live in camera.ts.
const camera = startCamera({
  getCell: () => cell,
  setCell(size) {
    cell = size;
    drawMap();
    drawTokens();
  },
  isBusy: () => drag !== null || digging,
  canPan: (event) => tool === 'move' && !tokenAt(event),
  canBoxSelect: isAdding,
  onEmptyClick(event) {
    if (isAiming()) return aim(event, true);
    const thing = isOnBoard(event) && thingAt(squareAt(event));
    if (thing) return clickThing(thing);
    selectOnly([]);
    const area = isOnBoard(event) && areaAt(squareAt(event));
    if (area) toast(areaText(area));
  },
  onBox(left, top, right, bottom) {
    // Only monsters, so you don't hide or move the player they surround. Shift
    // and click still adds a player.
    for (const { id, x, y, size, characterId } of Object.values(game.tokens)) {
      if (game.characters[characterId]?.ownerId) continue;
      if (x < right && x + size > left && y < bottom && y + size > top) selection.add(id);
    }
    drawTokens();
  },
});

// ---------- Buttons for several tokens ----------

function setHidden(hidden: boolean) {
  for (const id of selection) {
    if (game.tokens[id].hidden !== hidden) updateToken(id, { hidden });
  }
}
$('group-reveal').onclick = () => setHidden(false);
$('group-hide').onclick = () => setHidden(true);
$('group-remove').onclick = () => {
  if (!confirm(`Remove ${selection.size} tokens from the map? This can't be undone.`)) return;
  for (const id of selection) change({ type: 'remove', collection: 'tokens', id });
};

// ---------- Adding tokens ----------

// The square in the middle of the screen.
export function viewCentre() {
  const view = $('scroller').getBoundingClientRect();
  if (!view.width) return { x: Math.floor(game.map.cols / 2), y: Math.floor(game.map.rows / 2) };
  return squareAt({ clientX: view.left + view.width / 2, clientY: view.top + view.height / 2 });
}

// Find a free square near the middle of what is on screen.
function freeSquare() {
  const middle = viewCentre();
  const { cols, rows, image } = game.map;
  const floor = new Set(game.map.floor);
  const covered = (x: number, y: number) => Object.values(game.tokens).some(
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

export function addToken(fields: Partial<Token>) {
  change({ type: 'add', collection: 'tokens', fields: { ...freeSquare(), ...fields } });
}

nameInput.oninput = () => updateToken(selected, { name: nameInput.value });
sizeInput.onchange = () => updateToken(selected, { size: Number(sizeInput.value) });
colorInput.oninput = () => updateToken(selected, { color: colorInput.value });
$('toggle-hidden').onclick = () => {
  const token = game.tokens[selected];
  updateToken(selected, { hidden: !token.hidden });
};
$('remove-token').onclick = () => change({ type: 'remove', collection: 'tokens', id: selected });
$('open-sheet').onclick = () => {
  const token = game.tokens[selected];
  if (game.monsters[token.monsterId]) openMonster(token.monsterId);
  else openCharacter(token.characterId);
};
$('token-conditions').onclick = () => openConditions([...selection]);
const amountBox = $<HTMLInputElement>('token-amount');
$('token-damage').onclick = () => hurtTokens(selection, amountIn(amountBox));
$('token-heal').onclick = () => hurtTokens(selection, -amountIn(amountBox));

const resize = () => change({
  type: 'resizeMap',
  cols: Math.round(Number(colsInput.value)) || game.map.cols,
  rows: Math.round(Number(rowsInput.value)) || game.map.rows,
});
colsInput.onchange = resize;
rowsInput.onchange = resize;
visionBox.onchange = () => change({ type: 'setVision', on: visionBox.checked });
$('forget').onclick = () => change({ type: 'forgetExplored' });
$('remove-image').onclick = () => change({ type: 'removeImage' });

const imageInput = $<HTMLInputElement>('image');
imageInput.onchange = async () => {
  const file = imageInput.files?.[0];
  imageInput.value = '';
  if (!file) return;
  $('image-error').textContent = '';
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error('That picture is over 15 MB. Try a smaller one.');
    const { width, height } = await createImageBitmap(file);
    const answer = await fetch('/map-image', {
      method: 'POST', headers: { 'X-Room-Code': roomCode(), 'X-Map-ID': game.map.id }, body: file,
    });
    if (!answer.ok) throw new Error(await answer.text());
    // Keep the number of columns, and match the rows to the picture's shape.
    const { cols } = game.map;
    change({ type: 'resizeMap', cols, rows: Math.round((cols * height) / width) });
  } catch (error) {
    $('image-error').textContent = error instanceof DOMException
      ? 'That file could not be read as a picture. Use a PNG, JPEG or WebP.'
      : (error as Error).message;
  }
};

// ---------- When something changes ----------

on('map', () => {
  colsInput.value = String(game.map.cols);
  rowsInput.value = String(game.map.rows);
  $('remove-image').hidden = !game.map.image;
  for (const button of toolButtons) button.disabled = !!game.map.image && button.dataset.tool !== 'move';
  if (game.map.image && tool !== 'move') toolButtons[0].click();
  visionBox.checked = game.map.vision;
  $('forget').hidden = !game.map.vision;
  drawMap();
  drawTokens();
  if (camera.showWholeMap(game.map.id, game.map.cols, game.map.rows) && !game.dm) {
    const mine = Object.values(game.tokens).find(canEditToken);
    if (mine) camera.centreOn(mine.x, mine.y);
  }
});
on('tokens', (message) => {
  if (message?.type === 'added' && message.collection === 'tokens' && message.by === game.you) {
    return selectOnly([message.item.id]);
  }
  drawTokens();
});
on('characters', drawTokens);
on('monsters', drawTokens);
on('combat', drawTokens);
$('move-freely').onchange = drawTokens;
