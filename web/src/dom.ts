// Find an element by its id, and say what kind it is:  $<HTMLInputElement>('cols')
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`There is no element with id "${id}"`);
  return element as T;
}

// Make an element in one go:  make('button', { textContent: 'Heal', onclick: heal })
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  settings: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), settings);
  element.append(...children);
  return element;
}

// Put new items in a list without the keyboard losing its place. Items keep
// their place when their buttons have the same data-key as before.
export function refill(list: HTMLElement, items: Node[]) {
  const active = document.activeElement as HTMLElement | null;
  const key = active && list.contains(active) ? active.dataset.key : undefined;
  list.replaceChildren(...items);
  if (key) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
