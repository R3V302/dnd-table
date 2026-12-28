// The character sheet. It is built once from the lists below, then filled in.
// Any input with a data-field attribute saves itself.

import { game, on, change } from './net.js';
import { addToken } from './map.js';

const $ = (id) => document.getElementById(id);
const sheet = $('sheet');
let current = null; // id of the open character

const ABILITIES = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution',
  int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};
const SKILLS = {
  Acrobatics: 'dex', 'Animal Handling': 'wis', Arcana: 'int', Athletics: 'str',
  Deception: 'cha', History: 'int', Insight: 'wis', Intimidation: 'cha',
  Investigation: 'int', Medicine: 'wis', Nature: 'int', Perception: 'wis',
  Performance: 'cha', Persuasion: 'cha', Religion: 'int', 'Sleight of Hand': 'dex',
  Stealth: 'dex', Survival: 'wis',
};
const LONG_TEXT = {
  attacks: 'Attacks', spells: 'Spells', equipment: 'Equipment',
  features: 'Features and traits', notes: 'Notes',
};
const TOKEN_COLORS = ['#1f7a5c', '#7a4a9e', '#b8860b', '#1d5fa8', '#a8446b', '#4d5b66'];

// ---------- The rules ----------

const modifier = (score) => Math.floor((score - 10) / 2);
const proficiency = (level) => 2 + Math.floor((level - 1) / 4);
const signed = (n) => (n < 0 ? `−${-n}` : `+${n}`);

function skillBonus(c, skill) {
  const times = c.expertise.includes(skill) ? 2 : c.skills.includes(skill) ? 1 : 0;
  return modifier(c[SKILLS[skill]]) + times * proficiency(c.level);
}
const saveBonus = (c, ability) =>
  modifier(c[ability]) + (c.saves.includes(ability) ? proficiency(c.level) : 0);

// ---------- Building the page ----------

const textField = (key, label) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
const numberField = (key, label, min, max) =>
  `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;

sheet.innerHTML = `
  <div class="name-row">${textField('name', 'Name')}</div>
  <div class="row">${textField('className', 'Class')}${textField('species', 'Species')}</div>
  <div class="row">${textField('background', 'Background')}${numberField('level', 'Level', 1, 20)}</div>

  <div class="hit-points">
    <div class="hp-fields">
      ${numberField('hp', 'Hit points', 0, 999)}
      ${numberField('maxHp', 'Maximum', 1, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="hp-amount" type="number" inputmode="numeric" min="0" max="999" value="1"></label>
      <button type="button" id="damage">Damage</button>
      <button type="button" id="heal">Heal</button>
    </div>
  </div>

  <div class="row four">
    ${numberField('ac', 'Armour Class', 0, 40)}
    ${numberField('speed', 'Speed (ft)', 0, 200)}
    <p>Initiative <output data-show="initiative"></output></p>
    <p>Proficiency <output data-show="proficiency"></output></p>
  </div>

  <h2>Abilities</h2>
  <div class="abilities">
    ${Object.entries(ABILITIES).map(([key, name]) => `
      <div>
        <b>${name}</b>
        <output data-mod="${key}"></output>
        <input type="number" inputmode="numeric" data-field="${key}" min="1" max="30" aria-label="${name} score">
        <button type="button" class="mark" data-save="${key}"><span>Save</span><output></output></button>
      </div>`).join('')}
  </div>

  <h2>Skills</h2>
  <p class="hint">Tap a skill once for proficiency, twice for expertise. Passive Perception <output data-show="passive"></output></p>
  <div class="skills">
    ${Object.entries(SKILLS).map(([name, ability]) => `
      <button type="button" class="mark" data-skill="${name}">
        <span>${name} <small>${ABILITIES[ability].slice(0, 3)}</small></span><output></output>
      </button>`).join('')}
  </div>

  ${Object.entries(LONG_TEXT).map(([key, label]) =>
    `<label class="long">${label}<textarea data-field="${key}" rows="4"></textarea></label>`).join('')}

  <div class="sheet-end">
    <button type="button" id="put-on-map" class="primary">Put on the map</button>
    <button type="button" id="delete-character">Delete character</button>
  </div>`;

// ---------- Filling it in ----------

function draw() {
  const list = Object.values(game.characters);
  if (!game.characters[current]) current = list[0]?.id ?? null;
  const c = game.characters[current];

  const picker = $('character-select');
  picker.replaceChildren(...list.map((item) => new Option(item.name || 'Unnamed', item.id)));
  picker.hidden = !list.length;
  picker.value = current ?? '';
  $('no-character').hidden = !!c;
  sheet.hidden = !c;
  if (!c) return;

  for (const input of sheet.querySelectorAll('[data-field]')) {
    // Leave the box you are typing in alone.
    if (input !== document.activeElement) input.value = c[input.dataset.field];
  }
  for (const key of Object.keys(ABILITIES)) {
    sheet.querySelector(`[data-mod="${key}"]`).textContent = signed(modifier(c[key]));
    const save = sheet.querySelector(`[data-save="${key}"]`);
    mark(save, c.saves.includes(key) ? 'proficient' : 'none', saveBonus(c, key), `${ABILITIES[key]} save`);
  }
  for (const name of Object.keys(SKILLS)) {
    const level = c.expertise.includes(name) ? 'expertise' : c.skills.includes(name) ? 'proficient' : 'none';
    mark(sheet.querySelector(`[data-skill="${name}"]`), level, skillBonus(c, name), name);
  }
  const show = {
    initiative: signed(modifier(c.dex)),
    proficiency: signed(proficiency(c.level)),
    passive: 10 + skillBonus(c, 'Perception'),
  };
  for (const [key, value] of Object.entries(show)) {
    sheet.querySelector(`[data-show="${key}"]`).textContent = value;
  }
  const onMap = Object.values(game.tokens).some((t) => t.characterId === c.id);
  $('put-on-map').disabled = onMap;
  $('put-on-map').textContent = onMap ? 'Already on the map' : 'Put on the map';
}

function mark(button, level, bonus, name) {
  button.dataset.level = level;
  button.querySelector('output').textContent = signed(bonus);
  button.setAttribute('aria-label', `${name} ${signed(bonus)}, ${level === 'none' ? 'not proficient' : level}`);
}

// ---------- Saving changes ----------

function save(fields) {
  change({ type: 'update', collection: 'characters', id: current, fields });
  draw();
}

sheet.addEventListener('submit', (event) => event.preventDefault());

sheet.addEventListener('input', (event) => {
  const { field } = event.target.dataset;
  if (!field) return;
  const isNumber = event.target.type === 'number';
  // Wait while a number box is empty or out of range.
  if (isNumber && (event.target.value === '' || !event.target.checkValidity())) return;
  save({ [field]: isNumber ? Number(event.target.value) : event.target.value });
});
sheet.addEventListener('focusout', () => setTimeout(draw)); // show the saved value again

sheet.addEventListener('click', (event) => {
  const button = event.target.closest('.mark');
  if (!button) return;
  const c = game.characters[current];
  const without = (list, item) => list.filter((other) => other !== item);
  const { save: ability, skill } = button.dataset;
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

const amount = () => Math.max(0, Math.round(Number($('hp-amount').value) || 0));
$('damage').onclick = () => save({ hp: Math.max(0, game.characters[current].hp - amount()) });
$('heal').onclick = () => {
  const { hp, maxHp } = game.characters[current];
  save({ hp: Math.max(hp, Math.min(maxHp, hp + amount())) });
};

$('new-character').onclick = () => change({ type: 'add', collection: 'characters', fields: {} });
$('character-select').onchange = (event) => { current = event.target.value; draw(); };
$('put-on-map').onclick = () => {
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

export function openCharacter(id) {
  current = id;
  document.body.dataset.view = 'characters';
  draw();
}

on('characters', (message) => {
  if (message.type === 'added' && message.by === game.you) current = message.item.id;
  draw();
});
on('tokens', draw);
