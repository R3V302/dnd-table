// Looking around the map: drag to move the view, scroll to zoom, and hold Shift
// while dragging to draw a box around tokens.
//
// This file knows nothing about D&D. map.ts tells it what it may do, through
// the Rules below.

import { $ } from './dom';

const SMALLEST = 12; // size of a square on screen, in pixels
const LARGEST = 72;

interface Rules {
  getCell(): number;
  setCell(size: number): void;              // redraw the map at a new size
  isBusy(): boolean;                        // moving a token or digging
  canPan(event: PointerEvent): boolean;
  canBoxSelect(event: PointerEvent): boolean;
  onEmptyClick(event: PointerEvent): void;
  // The box, counted in squares.
  onBox(left: number, top: number, right: number, bottom: number): void;
}

interface Gesture {
  kind: 'pan' | 'box';
  pointer: number;
  startX: number; startY: number;           // where the mouse went down
  scrollLeft: number; scrollTop: number;    // where the view was then
  moved: boolean;
}

const limit = (size: number) => Math.max(SMALLEST, Math.min(LARGEST, size));

export function startCamera(rules: Rules) {
  const scroller = $('scroller');
  const board = $('board');
  const box = $('select-box');
  let gesture: Gesture | null = null;

  // ---------- Dragging ----------

  scroller.addEventListener('pointerdown', (event) => {
    // Fingers already scroll the map by themselves. Pressing the scroller
    // itself, and not what's inside, means its scroll bars.
    if (event.pointerType !== 'mouse' || event.target === scroller || gesture || rules.isBusy()) return;
    const middle = event.button === 1; // moves the view with any tool
    if (!middle && (event.button !== 0 || !rules.canPan(event))) return;

    gesture = {
      kind: !middle && rules.canBoxSelect(event) ? 'box' : 'pan',
      pointer: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      scrollLeft: scroller.scrollLeft, scrollTop: scroller.scrollTop,
      moved: false,
    };
    scroller.setPointerCapture(event.pointerId);
  });

  scroller.addEventListener('pointermove', (event) => {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    // A hand is never perfectly still, so ignore the first few pixels.
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true;
    if (gesture.kind === 'pan') {
      scroller.classList.add('panning');
      scroller.scrollLeft = gesture.scrollLeft - dx;
      scroller.scrollTop = gesture.scrollTop - dy;
    } else {
      const { left, top, right, bottom } = boxFrom(gesture, event);
      box.hidden = false;
      Object.assign(box.style, {
        left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
      });
    }
  });

  scroller.addEventListener('pointerup', (event) => {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    if (gesture.kind === 'box' && gesture.moved) {
      const cell = rules.getCell();
      const { left, top, right, bottom } = boxFrom(gesture, event);
      rules.onBox(left / cell, top / cell, right / cell, bottom / cell);
    } else if (gesture.kind === 'pan' && !gesture.moved && event.button === 0) {
      rules.onEmptyClick(event);
    }
    stop();
  });
  scroller.addEventListener('pointercancel', stop);

  function stop() {
    gesture = null;
    box.hidden = true;
    scroller.classList.remove('panning');
  }

  // The corners of the box, in pixels from the corner of the map.
  function boxFrom(start: Gesture, event: PointerEvent) {
    const edge = board.getBoundingClientRect();
    return {
      left: Math.min(start.startX, event.clientX) - edge.left,
      top: Math.min(start.startY, event.clientY) - edge.top,
      right: Math.max(start.startX, event.clientX) - edge.left,
      bottom: Math.max(start.startY, event.clientY) - edge.top,
    };
  }

  // Stop the middle button's own scrolling mode in some browsers.
  scroller.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });

  // ---------- Zooming ----------

  // The exact zoom. Squares are drawn in whole pixels, but small trackpad
  // movements must add up, so we remember the fraction here.
  let exact = rules.getCell();

  // Zoom while keeping the spot under (clientX, clientY) where it is.
  function zoomTo(size: number, clientX: number, clientY: number) {
    exact = limit(size);
    const before = rules.getCell();
    const after = Math.round(exact);
    if (after === before) return;
    const old = board.getBoundingClientRect();
    const x = (clientX - old.left) / before;
    const y = (clientY - old.top) / before;
    rules.setCell(after);
    const now = board.getBoundingClientRect();
    scroller.scrollLeft += now.left + x * after - clientX;
    scroller.scrollTop += now.top + y * after - clientY;
  }

  scroller.addEventListener('wheel', (event) => {
    event.preventDefault(); // otherwise the page would scroll or zoom too
    if (gesture || rules.isBusy()) return;
    // Some mice count in lines instead of pixels.
    const amount = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
    // A mouse wheel moves in big steps. A trackpad sends many tiny ones, so each
    // must count for more. Browsers report a pinch as Ctrl + scroll.
    const tiny = Math.abs(amount) < 50;
    const speed = !tiny ? 0.0018 : event.ctrlKey ? 0.015 : 0.005;
    zoomTo(exact * Math.exp(-amount * speed), event.clientX, event.clientY);
  }, { passive: false });

  // Safari reports a pinch in its own way, as a scale since the pinch began.
  let pinchFrom = 0;
  scroller.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    pinchFrom = exact;
  });
  scroller.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    const { scale, clientX, clientY } = event as MouseEvent & { scale: number };
    if (!gesture && !rules.isBusy()) zoomTo(pinchFrom * scale, clientX, clientY);
  });

  // The + and - keys work everywhere, also where a browser ignores pinching.
  document.addEventListener('keydown', (event) => {
    const typing = (event.target as Element).closest('input, textarea, select');
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomButton(1.25);
    if (event.key === '-') zoomButton(0.8);
  });

  function zoomButton(factor: number) {
    const view = scroller.getBoundingClientRect();
    zoomTo(rules.getCell() * factor, view.left + view.width / 2, view.top + view.height / 2);
  }
  $('zoom-in').onclick = () => zoomButton(1.25);
  $('zoom-out').onclick = () => zoomButton(0.8);

  // ---------- The first look ----------

  let shown = ''; // id of the map we looked at last

  // Start with the map in the middle, and as much of it in view as is readable.
  function showWholeMap(id: string, cols: number, rows: number) {
    if (shown === id || !scroller.clientWidth) return false;
    shown = id;
    const fits = Math.min((scroller.clientWidth - 40) / cols, (scroller.clientHeight - 40) / rows);
    exact = Math.floor(Math.max(26, Math.min(48, fits)));
    rules.setCell(exact);
    scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
    return true;
  }

  // Put a square in the middle of the screen.
  function centreOn(x: number, y: number) {
    const cell = rules.getCell();
    const view = scroller.getBoundingClientRect();
    const map = board.getBoundingClientRect();
    scroller.scrollLeft += map.left + (x + 0.5) * cell - (view.left + view.width / 2);
    scroller.scrollTop += map.top + (y + 0.5) * cell - (view.top + view.height / 2);
  }

  return { showWholeMap, centreOn };
}
