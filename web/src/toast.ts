// Short messages that pop up over the map and disappear by themselves.

import { $, make } from './dom';

// Keep them above the bar with the Damage button.
export function placeToasts() {
  const map = $('scroller').getBoundingClientRect(); // empty when a phone shows the sheets
  $('toasts').style.bottom = `${(map.height ? innerHeight - map.bottom : 0) + 14}px`;
}

export function toast(...content: (Node | string)[]) {
  const toasts = $('toasts');
  placeToasts();
  const message = make('p', {}, ...content);
  toasts.append(message);
  while (toasts.children.length > 4) toasts.firstChild!.remove();
  setTimeout(() => message.remove(), 7000);
}
