// The character sheet. It is built once from the lists below, then filled in.
// Any input with a data-field attribute saves itself.

import { $ } from './dom';
import type { Ability, Character } from './types';
import { game, on, change, canEditCharacter } from './net';
import { addToken } from './map';
import { amountIn } from './health';
import { ORDINALS } from './party';
import { make, refillWhenNew } from './dom';
import { drawAttacks } from './attacks';
import { classes, classOf, whenRulesLoad, XP } from './rules';
import { drawKnown } from './learn';
import { drawItems } from './items';

const sheet = $('sheet');
let current = ''; // id of the open character, or empty

const ABILITIES: Record<Ability, string> = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution',
  int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};
const ABILITY_KEYS = Object.keys(ABILITIES) as Ability[];
const SKILLS: Record<string, Ability> = {
  Acrobatics: 'dex', 'Animal Handling': 'wis', Arcana: 'int', Athletics: 'str',
  Deception: 'cha', History: 'int', Insight: 'wis', Intimidation: 'cha',
  Investigation: 'int', Medicine: 'wis', Nature: 'int', Perception: 'wis',
  Performance: 'cha', Persuasion: 'cha', Religion: 'int', 'Sleight of Hand': 'dex',
  Stealth: 'dex', Survival: 'wis',
};
const LONG_TEXT = {
  attacks: 'Attacks', spells: 'Notes about your spells', equipment: 'Other things you carry',
  features: 'Features and traits', notes: 'Notes',
};
const TOKEN_COLORS = ['#1f7a5c', '#7a4a9e', '#b8860b', '#1d5fa8', '#a8446b', '#4d5b66'];

// ---------- The rules ----------

const modifier = (score: number) => Math.floor((score - 10) / 2);
const proficiency = (level: number) => 2 + Math.floor((level - 1) / 4);
const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);

function skillBonus(c: Character, skill: string) {
  const times = c.expertise.includes(skill) ? 2 : c.skills.includes(skill) ? 1 : 0;
  return modifier(c[SKILLS[skill]]) + times * proficiency(c.level);
}
const saveBonus = (c: Character, ability: Ability) =>
  modifier(c[ability]) + (c.saves.includes(ability) ? proficiency(c.level) : 0);

// ---------- Building the page ----------

const textField = (key: keyof Character, label: string) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
const numberField = (key: keyof Character, label: string, min: number, max: number) =>
  `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;

const ORDINALS_HTML = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'].map((level, i) =>
  `<label>${level}<input type="number" inputmode="numeric" min="0" max="9" data-slot="${i}"></label>`).join('');

sheet.innerHTML = `<fieldset id="sheet-fields">
  <label class="dm-only">Played by<select id="owner"></select></label>
  <div class="name-row">${textField('name', 'Name')}</div>
  <div class="row"><label>Class<input data-field="className" maxlength="60" list="class-names"></label>${textField('species', 'Species')}</div>
  <div class="row">${textField('background', 'Background')}${numberField('level', 'Level', 1, 20)}</div>
  <datalist id="class-names"></datalist>
  <div id="experience">
    <p id="xp-text"></p>
    <progress id="xp-bar" max="1" aria-label="Experience to the next level"></progress>
    <button type="button" id="level-up" class="primary">Level up</button>
    <label class="dm-only">Experience<input type="number" inputmode="numeric" data-field="xp" min="0" max="999999"></label>
  </div>

  <div class="hit-points">
    <div class="hp-fields three">
      ${numberField('hp', 'Hit points', 0, 999)}
      ${numberField('maxHp', 'Maximum', 1, 999)}
      ${numberField('tempHp', 'Temporary', 0, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="hp-amount" type="number" inputmode="numeric" min="0" max="999" value="1"></label>
      <button type="button" id="damage">Damage</button>
      <button type="button" id="heal">Heal</button>
    </div>
    <button type="button" id="long-rest">Long rest</button>
    <button type="button" id="rules-hp"></button>
  </div>

  <div class="row four">
    ${numberField('ac', 'Armour Class', 0, 40)}
    ${numberField('speed', 'Speed (ft)', 0, 200)}
    <p>Initiative <output data-show="initiative"></output></p>
    <p>Proficiency <output data-show="proficiency"></output></p>
  </div>

  <div class="checks">
    <label class="check"><input type="checkbox" data-field="darkvision"> Darkvision (60 ft)</label>
    <label class="check"><input type="checkbox" data-field="light"> Carrying a light (40 ft)</label>
  </div>

  <label>Status, such as poisoned or concentrating<input data-field="status" maxlength="100"></label>

  <h2>Abilities</h2>
  <div class="abilities">
    ${Object.entries(ABILITIES).map(([key, name]) => `
      <div>
        <b>${name}</b>
        <button type="button" class="ability-roll" data-check="${key}"><output data-mod="${key}"></output></button>
        <input type="number" inputmode="numeric" data-field="${key}" min="1" max="30" aria-label="${name} score">
        <div class="mark" data-save="${key}">
          <button type="button" class="circle"></button>
          <button type="button" class="roll"><span>Save</span><output></output></button>
        </div>
      </div>`).join('')}
  </div>

  <h2>Skills</h2>
  <p class="hint">Click a skill to roll it. Click its circle once for proficiency, twice for expertise. Passive Perception <output data-show="passive"></output></p>
  <div class="skills">
    ${Object.entries(SKILLS).map(([name, ability]) => `
      <div class="mark" data-skill="${name}">
        <button type="button" class="circle"></button>
        <button type="button" class="roll"><span>${name} <small>${ABILITIES[ability].slice(0, 3)}</small></span><output></output></button>
      </div>`).join('')}
  </div>

  <h2>Spell slots</h2>
  <div id="slots"></div>
  <details id="slot-setup">
    <summary>Set how many slots you have</summary>
    <div class="slot-numbers">
      ${ORDINALS_HTML}
    </div>
  </details>

  <h2>Spells</h2>
  <div id="known"></div>

  <h2>Inventory</h2>
  <div id="items"></div>
  <div class="row three">
    ${numberField('gold', 'Gold', 0, 999999)}${numberField('silver', 'Silver', 0, 999999)}${numberField('copper', 'Copper', 0, 999999)}
  </div>

  ${Object.entries(LONG_TEXT).map(([key, label]) =>
    `<label class="long">${label}<textarea data-field="${key}" rows="4"
      placeholder="${key === 'attacks' ? 'Shortsword +7, 1d6+4 piercing' : ''}"></textarea></label>
    ${key === 'attacks' ? '<div id="attack-rolls" class="attacks"></div>' : ''}`).join('')}

  <div class="sheet-end">
    <button type="button" id="put-on-map" class="primary">Put on the map</button>
    <button type="button" id="delete-character">Delete character</button>
  </div>
</fieldset>`;

// These exist now that the sheet is built.
const picker = $<HTMLSelectElement>('character-select');
const putOnMap = $<HTMLButtonElement>('put-on-map');
const fields = $<HTMLFieldSetElement>('sheet-fields');
const ownerSelect = $<HTMLSelectElement>('owner');
const amountInput = $<HTMLInputElement>('hp-amount');
const find = <T extends HTMLElement = HTMLElement>(selector: string) => sheet.querySelector<T>(selector)!;

// ---------- Filling it in ----------

// "Mira Thorn", or "Mira Thorn (Sam)" when somebody else plays her.
function pickerLabel(c: Character) {
  const name = c.name || 'Unnamed';
  if (!c.ownerId) return `${name} (only you can see this)`;
  if (c.ownerId === game.personId) return name;
  return `${name} (${game.people.find((person) => person.id === c.ownerId)?.name ?? '…'})`;
}

function draw() {
  const list = Object.values(game.characters);
  if (!game.characters[current]) {
    current = (list.find((item) => item.ownerId === game.personId) ?? list[0])?.id ?? '';
  }
  const c = game.characters[current];

  picker.replaceChildren(...list.map((item) => new Option(pickerLabel(item), item.id)));
  picker.hidden = !list.length;
  picker.value = current;
  $('no-character').hidden = !!c;
  sheet.hidden = !c;
  if (!c) return;

  // Other people's sheets can be read, but not changed.
  fields.disabled = !canEditCharacter(c);
  if (ownerSelect !== document.activeElement) {
    ownerSelect.replaceChildren(
      new Option('Nobody (only the DM can see it)', ''),
      ...game.people.map((person) => new Option(person.name, person.id)));
    ownerSelect.value = c.ownerId;
  }

  for (const input of sheet.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')) {
    // Leave the box you are typing in alone.
    const value = c[input.dataset.field as keyof Character];
    if (input.type === 'checkbox') (input as HTMLInputElement).checked = value === true;
    else if (input !== document.activeElement) input.value = String(value);
  }
  drawSlots(c);
  drawLevel(c);
  drawKnown($('known'), c);
  drawItems($('items'), c);
  drawAttacks($('attack-rolls'), c.attacks, c.name);
  for (const key of ABILITY_KEYS) {
    find(`[data-mod="${key}"]`).textContent = signed(modifier(c[key]));
    canRoll(find(`[data-check="${key}"]`), modifier(c[key]), `${ABILITIES[key]} check`);
    const save = find(`[data-save="${key}"]`);
    mark(save, c.saves.includes(key) ? 'proficient' : 'none', saveBonus(c, key), `${ABILITIES[key]} save`);
  }
  for (const name of Object.keys(SKILLS)) {
    const level = c.expertise.includes(name) ? 'expertise' : c.skills.includes(name) ? 'proficient' : 'none';
    mark(find(`[data-skill="${name}"]`), level, skillBonus(c, name), name);
  }
  const show = {
    initiative: signed(modifier(c.dex)),
    proficiency: signed(proficiency(c.level)),
    passive: 10 + skillBonus(c, 'Perception'),
  };
  for (const [key, value] of Object.entries(show)) {
    find(`[data-show="${key}"]`).textContent = String(value);
  }
  const onMap = Object.values(game.tokens).some((t) => t.characterId === c.id);
  putOnMap.disabled = onMap;
  putOnMap.textContent = onMap ? 'Already on the map' : 'Put on the map';
}

// The level comes from the DM and from experience, so players can't type it.
function drawLevel(c: Character) {
  find<HTMLInputElement>('[data-field="level"]').readOnly = !game.dm;
  const next = XP[c.level];
  const from = XP[c.level - 1];
  $('xp-text').textContent = next === undefined ? `${c.xp} XP, the highest level` : `${c.xp} of ${next} XP for level ${c.level + 1}`;
  $<HTMLProgressElement>('xp-bar').value = next === undefined ? 1 : Math.min(1, (c.xp - from) / (next - from));
  $('level-up').hidden = next === undefined || c.xp < next;

  // The slots follow from the class. Only homemade classes need them typed in.
  const known = classOf(c.className);
  $('slot-setup').hidden = !game.dm && !!known;
  const average = rulesHp(c);
  $('rules-hp').hidden = average === null || average === c.maxHp;
  $('rules-hp').textContent = `Set the maximum to ${average}, the average for a level ${c.level} ${known?.name}`;
}

function rulesHp(c: Character): number | null {
  const known = classOf(c.className);
  if (!known) return null;
  const con = modifier(c.con);
  return Math.max(1, known.hitDie + con) + (c.level - 1) * Math.max(1, known.hitDie / 2 + 1 + con);
}

// One circle per slot. Clicking a full one uses it, clicking an empty one gets
// it back.
function drawSlots(c: Character) {
  for (const input of sheet.querySelectorAll<HTMLInputElement>('[data-slot]')) {
    if (input !== document.activeElement) input.value = String(c.slots[Number(input.dataset.slot)]);
  }
  refillWhenNew($('slots'), [c.id, c.slots, c.slotsUsed], () => c.slots.flatMap((max, level) => {
    if (!max) return [];
    const left = max - c.slotsUsed[level];
    const circles = Array.from({ length: max }, (_, i) => {
      const full = i < left;
      const circle = make('button', {
        type: 'button', textContent: full ? '●' : '○',
        onclick: () => {
          const { slotsUsed } = game.characters[current];
          save({ slotsUsed: slotsUsed.with(level, slotsUsed[level] + (full ? 1 : -1)) });
        },
      });
      circle.dataset.key = `${level} ${i}`;
      circle.setAttribute('aria-label', full ? `Use a ${ORDINALS[level]} level slot` : `Get a ${ORDINALS[level]} level slot back`);
      return circle;
    });
    return [make('p', { className: 'slot-row' }, make('span', {}, ORDINALS[level]), ...circles)];
  }));
}

function mark(button: HTMLElement, level: string, bonus: number, name: string) {
  button.dataset.level = level;
  button.querySelector('output')!.textContent = signed(bonus);
  button.querySelector('.circle')!.setAttribute('aria-label', `${name}: ${level === 'none' ? 'not proficient' : level}`);
  canRoll(button.querySelector<HTMLElement>('.roll')!, bonus, name);
}

// dice.ts rolls when you click anything with a data-roll.
function canRoll(button: HTMLElement, bonus: number, what: string) {
  const c = game.characters[current];
  button.dataset.roll = bonus ? `1d20${bonus < 0 ? '-' : '+'}${Math.abs(bonus)}` : '1d20';
  button.dataset.label = `${c.name}: ${what}`;
  button.setAttribute('aria-label', `Roll ${what} ${signed(bonus)}`);
}

// ---------- Saving changes ----------

function save(fields: Partial<Character>) {
  change({ type: 'update', collection: 'characters', id: current, fields });
  draw();
}

sheet.addEventListener('submit', (event) => event.preventDefault());

sheet.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement;
  const { field, slot } = input.dataset;
  if (input.readOnly) return;
  if (slot && input.value !== '' && input.checkValidity()) {
    const { slots, slotsUsed } = game.characters[current];
    const level = Number(slot);
    const max = Number(input.value);
    save({ slots: slots.with(level, max), slotsUsed: slotsUsed.with(level, Math.min(slotsUsed[level], max)) });
  }
  if (!field) return;
  if (input.type === 'checkbox') return save({ [field]: input.checked });
  const isNumber = input.type === 'number';
  // Wait while a number box is empty or out of range.
  if (isNumber && (input.value === '' || !input.checkValidity())) return;
  save({ [field]: isNumber ? Number(input.value) : input.value });
});
sheet.addEventListener('focusout', () => setTimeout(draw)); // show the saved value again

sheet.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('.circle')?.closest<HTMLElement>('.mark');
  if (!button) return;
  const c = game.characters[current];
  const without = <T>(list: T[], item: T) => list.filter((other) => other !== item);
  const ability = button.dataset.save as Ability | undefined;
  const skill = button.dataset.skill!;
  if (ability) {
    save({ saves: c.saves.includes(ability) ? without(c.saves, ability) : [...c.saves, ability] });
  } else if (c.expertise.includes(skill)) {
    save({ skills: without(c.skills, skill), expertise: without(c.expertise, skill) });
  } else if (c.skills.includes(skill)) {
    save({ expertise: [...c.expertise, skill] });
  } else {
    save({ skills: [...c.skills, skill] });
  }
});

const hurt = (amount: number) =>
  change({ type: 'hurt', collection: 'characters', ids: [current], value: amount });
$('damage').onclick = () => hurt(amountIn(amountInput));
$('heal').onclick = () => hurt(-amountIn(amountInput));
$('long-rest').onclick = () => {
  if (confirm('Take a long rest? This restores all hit points and spell slots.')) change({ type: 'longRest', id: current });
};
$('level-up').onclick = () => change({ type: 'levelUp', id: current });
$('rules-hp').onclick = () => {
  const c = game.characters[current];
  const maxHp = rulesHp(c);
  // Somebody who wasn't hurt stays that way.
  if (maxHp !== null) save({ maxHp, ...(c.hp > 0 && { hp: c.hp >= c.maxHp ? maxHp : Math.min(c.hp, maxHp) }) });
};
whenRulesLoad(() => {
  $('class-names').replaceChildren(...classes.map(({ name }) => new Option(name)));
  draw();
});

$('new-character').onclick = () => change({ type: 'add', collection: 'characters', fields: {} });
ownerSelect.onchange = () => save({ ownerId: ownerSelect.value });
picker.onchange = () => { current = picker.value; draw(); };
putOnMap.onclick = () => {
  const c = game.characters[current];
  const index = Object.keys(game.characters).indexOf(current);
  addToken({ name: c.name, characterId: c.id, color: TOKEN_COLORS[index % TOKEN_COLORS.length] });
  document.body.dataset.view = 'map';
};
$('delete-character').onclick = () => {
  const { name, id } = game.characters[current];
  if (confirm(`Delete ${name || 'this character'} for everyone? This can't be undone.`)) {
    change({ type: 'remove', collection: 'characters', id });
  }
};

export function openCharacter(id: string) {
  current = id;
  document.body.dataset.side = 'characters';
  document.body.dataset.view = 'characters';
  draw();
}

on('characters', (message) => {
  if (message?.type === 'added' && message.collection === 'characters' && message.by === game.you) current = message.item.id;
  draw();
});
on('tokens', draw);
on('players', draw);
