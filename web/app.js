"use strict";
(() => {
  // web/src/dom.ts
  function $(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error(`There is no element with id "${id}"`);
    return element;
  }
  function make(tag, settings2 = {}, ...children) {
    const element = Object.assign(document.createElement(tag), settings2);
    element.append(...children);
    return element;
  }
  function refill(list3, items) {
    const active = document.activeElement;
    const key = active && list3.contains(active) ? active.dataset.key : void 0;
    list3.replaceChildren(...items);
    if (key) list3.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  function refillWhenNew(list3, shows, build) {
    const now = JSON.stringify(shows);
    if (list3.dataset.shows === now) return;
    list3.dataset.shows = now;
    refill(list3, build());
  }

  // web/src/net.ts
  var game = {
    you: "",
    // this browser tab
    personId: "",
    // which person you are, or empty for the DM
    dm: false,
    map: { id: "", cols: 30, rows: 19, floor: [], image: null, vision: false, sight: null, start: null, things: [] },
    tokens: {},
    characters: {},
    monsters: {},
    // always empty for players
    combat: null,
    log: [],
    maps: [],
    // always empty for players
    live: "",
    // id of the map where the players are
    code: "",
    // the player code, only for the DM
    undo: "",
    // what the DM can undo, or empty
    online: [],
    people: []
  };
  var canEditCharacter = (c) => game.dm || c.ownerId !== "" && c.ownerId === game.personId;
  function canEditToken(token) {
    const character = game.characters[token.characterId];
    return game.dm || !!character && canEditCharacter(character);
  }
  var listeners = {};
  function on(topic, fn) {
    (listeners[topic] ??= []).push(fn);
  }
  function tell(topic, message) {
    for (const fn of listeners[topic] ?? []) fn(message);
  }
  var waiting = /* @__PURE__ */ new Map();
  var fieldKey = (id, field) => `${id}/${field}`;
  var version = "";
  var socket = null;
  var login = { code: "", personId: "", name: "" };
  var roomCode = () => login.code;
  function join(code, personId) {
    login = { code, personId, name: "" };
    connect();
  }
  function sayWho(who) {
    login = { ...login, personId: "", name: "", ...who };
    sendLogin();
  }
  function sendLogin() {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "join", ...login }));
  }
  function connect() {
    const secure = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${secure}://${location.host}/ws`);
    socket = ws;
    ws.onopen = sendLogin;
    ws.onmessage = (event) => receive(JSON.parse(event.data));
    ws.onclose = (event) => {
      if (event.code === 4001) return tell("refused");
      tell("offline");
      setTimeout(connect, 2e3);
    };
  }
  function change(message) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (message.type === "update") {
      Object.assign(game[message.collection][message.id] ?? {}, message.fields);
      for (const field of Object.keys(message.fields)) {
        const key = fieldKey(message.id, field);
        waiting.set(key, (waiting.get(key) ?? 0) + 1);
      }
    }
    socket.send(JSON.stringify(message));
  }
  function receive(message) {
    switch (message.type) {
      case "whoAreYou":
        tell("whoAreYou", message);
        break;
      case "welcome": {
        if (version && version !== message.version) return location.reload();
        version = message.version;
        const { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo } = message;
        Object.assign(game, { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo });
        login = { ...login, personId, name: "" };
        waiting.clear();
        tell("online");
        for (const topic of ["map", "characters", "monsters", "tokens", "combat", "log", "maps", "undo", "code"]) tell(topic, message);
        break;
      }
      case "players":
        game.online = message.online;
        game.people = message.people;
        tell("players", message);
        break;
      case "map":
        game.map = message.map;
        tell("map", message);
        break;
      case "note":
        tell("note", message);
        break;
      case "undo":
        game.undo = message.label;
        tell("undo", message);
        break;
      case "code":
        game.code = message.code;
        tell("code", message);
        break;
      case "maps":
        game.maps = message.maps;
        game.live = message.live;
        tell("maps", message);
        break;
      case "log":
        game.log.push(message.entry);
        if (game.log.length > 200) game.log.shift();
        tell("log", message);
        break;
      case "combat":
        game.combat = message.combat;
        tell("combat", message);
        break;
      case "added":
        if (message.collection === "tokens") game.tokens[message.item.id] = message.item;
        else if (message.collection === "characters") game.characters[message.item.id] = message.item;
        else game.monsters[message.item.id] = message.item;
        tell(message.collection, message);
        break;
      case "updated": {
        const item2 = game[message.collection][message.id];
        for (const [field, value] of Object.entries(message.fields)) {
          const key = fieldKey(message.id, field);
          const count2 = waiting.get(key) ?? 0;
          if (message.by === game.you && count2 > 0) waiting.set(key, count2 - 1);
          if (waiting.get(key)) continue;
          waiting.delete(key);
          if (item2) Object.assign(item2, { [field]: value });
        }
        tell(message.collection, message);
        break;
      }
      case "removed":
        delete game[message.collection][message.id];
        tell(message.collection, message);
        break;
    }
  }

  // web/src/health.ts
  var numbersOf = (token) => game.characters[token.characterId] ?? game.monsters[token.monsterId];
  function describe(token) {
    const n = numbersOf(token);
    if (!n) return token.health;
    return `${n.hp} of ${n.maxHp} hit points${n.tempHp ? ` + ${n.tempHp} temporary` : ""}, AC ${n.ac}`;
  }
  function hurtTokens(ids, amount) {
    if (!amount) return;
    const characters = [];
    const monsters = [];
    for (const id of ids) {
      const token = game.tokens[id];
      if (!token || !canEditToken(token)) continue;
      if (token.characterId) characters.push(token.characterId);
      else if (token.monsterId) monsters.push(token.monsterId);
    }
    if (characters.length) change({ type: "hurt", collection: "characters", ids: characters, value: amount });
    if (monsters.length) change({ type: "hurt", collection: "monsters", ids: monsters, value: amount });
  }
  var amountIn = (input) => Math.max(0, Math.round(Number(input.value) || 0));
  function healthBar(n) {
    const bar = document.createElement("i");
    bar.className = "health";
    bar.style.setProperty("--hp", String(Math.min(1, n.hp / n.maxHp)));
    return bar;
  }

  // web/src/party.ts
  var ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];
  function draw() {
    const party = Object.values(game.characters).filter((c) => c.ownerId).sort((a, b) => Number(b.ownerId === game.personId) - Number(a.ownerId === game.personId) || a.name.localeCompare(b.name));
    $("no-party").hidden = party.length > 0;
    refill($("party-list"), party.map((c) => {
      const player = game.people.find((person) => person.id === c.ownerId)?.name ?? "";
      const token = Object.values(game.tokens).find((t) => t.characterId === c.id);
      const about = [player, c.className && `${c.className} ${c.level}`].filter(Boolean).join(", ");
      const open2 = make(
        "button",
        { className: "mob", onclick: () => openCharacter(c.id) },
        make("span", { className: "mob-name" }, c.name || "Unnamed", make("small", {}, about))
      );
      open2.dataset.key = `open ${c.id}`;
      open2.title = "Open the sheet";
      const top = make("div", { className: "party-top" }, open2);
      if (token) {
        const find2 = make("button", { textContent: "Find", title: "Show on the map", onclick: () => showToken(token.id) });
        find2.dataset.key = `find ${c.id}`;
        find2.setAttribute("aria-label", `Show ${c.name} on the map`);
        top.append(find2);
      }
      const card = make(
        "li",
        {},
        top,
        make(
          "p",
          { className: "party-hp" },
          make("b", {}, `${c.hp}/${c.maxHp}`),
          ` HP${c.tempHp ? ` + ${c.tempHp} temporary` : ""}`,
          make("span", {}, `AC ${c.ac}`)
        ),
        healthBar(c)
      );
      card.classList.toggle("low", c.hp > 0 && c.hp * 2 <= c.maxHp);
      card.classList.toggle("down", c.hp === 0);
      if (c.status) card.append(make("p", { className: "party-status", textContent: c.status }));
      const slots = c.slots.flatMap((max, i) => {
        if (!max) return [];
        const left = max - c.slotsUsed[i];
        const row = make("span", { className: "slots" }, `${ORDINALS[i]} `, "\u25CF".repeat(left) + "\u25CB".repeat(max - left));
        row.setAttribute("role", "img");
        row.setAttribute("aria-label", `${left} of ${max} ${ORDINALS[i]} level slots left`);
        return [row];
      });
      if (slots.length) card.append(make("p", { className: "party-slots" }, ...slots));
      return card;
    }));
  }
  for (const topic of ["characters", "tokens", "players"]) on(topic, draw);
  for (const button of document.querySelectorAll("[data-side-tab]")) {
    button.onclick = () => {
      document.body.dataset.side = button.dataset.sideTab;
    };
  }

  // web/src/attacks.ts
  var DICE = /\d*d\d+(?:\s*[+\-−]\s*(?:\d*d\d+|\d+))*/gi;
  var KINDS = /^(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)$/i;
  function findAttacks(text2) {
    return text2.split("\n").flatMap((line2) => {
      const damage = [...line2.matchAll(DICE)].map((match) => {
        const after = line2.slice(match.index + match[0].length).match(/^\)?\s+([a-z]+)/i)?.[1] ?? "";
        return { dice: match[0].replace(/\s/g, ""), kind: KINDS.test(after) ? after.toLowerCase() : "" };
      });
      const withoutDice = line2.replace(DICE, "");
      const toHit = (withoutDice.match(/Attack Roll:\s*([+\-−]\d+)/i) ?? withoutDice.match(/(?:^|[\s,:(])([+\-−]\d+)\b/))?.[1] ?? null;
      if (!damage.length && !toHit) return [];
      const name = line2.match(/^\s*([^.:,;(\d+−]*[^.:,;(\d+−\s-])/)?.[1] ?? "Attack";
      return [{ name, toHit, damage }];
    });
  }
  function drawAttacks(box, text2, who, tokenId = "") {
    const button = (key, label, dice, what) => {
      const element = make("button", { type: "button", textContent: label });
      Object.assign(element.dataset, { roll: dice, label: `${who}: ${what}`, token: tokenId, key });
      element.setAttribute("aria-label", `Roll ${what}, ${dice}`);
      return element;
    };
    refillWhenNew(box, [text2, who, tokenId], () => findAttacks(text2).map(({ name, toHit, damage }, row) => make(
      "p",
      {},
      make("b", {}, name),
      ...toHit ? [button(`${row} hit`, `${toHit} to hit`, `1d20${toHit}`, name)] : [],
      ...damage.map(({ dice, kind }, i) => button(`${row} ${i}`, `${dice} ${kind}`.trim(), dice, kind ? `${name}, ${kind} damage` : `${name} damage`)),
      ...toHit && damage.length ? [button(
        `${row} crit`,
        "Critical",
        damage[0].dice.replace(/(\d*)d(\d+)/gi, (_, count2, sides) => `${(Number(count2) || 1) * 2}d${sides}`),
        `${name}, critical damage`
      )] : []
    )));
  }

  // web/src/sheet.ts
  var sheet = $("sheet");
  var current = "";
  var ABILITIES = {
    str: "Strength",
    dex: "Dexterity",
    con: "Constitution",
    int: "Intelligence",
    wis: "Wisdom",
    cha: "Charisma"
  };
  var ABILITY_KEYS = Object.keys(ABILITIES);
  var SKILLS = {
    Acrobatics: "dex",
    "Animal Handling": "wis",
    Arcana: "int",
    Athletics: "str",
    Deception: "cha",
    History: "int",
    Insight: "wis",
    Intimidation: "cha",
    Investigation: "int",
    Medicine: "wis",
    Nature: "int",
    Perception: "wis",
    Performance: "cha",
    Persuasion: "cha",
    Religion: "int",
    "Sleight of Hand": "dex",
    Stealth: "dex",
    Survival: "wis"
  };
  var LONG_TEXT = {
    attacks: "Attacks",
    spells: "Spells",
    equipment: "Equipment",
    features: "Features and traits",
    notes: "Notes"
  };
  var TOKEN_COLORS = ["#1f7a5c", "#7a4a9e", "#b8860b", "#1d5fa8", "#a8446b", "#4d5b66"];
  var modifier = (score) => Math.floor((score - 10) / 2);
  var proficiency = (level) => 2 + Math.floor((level - 1) / 4);
  var signed = (n) => n < 0 ? `\u2212${-n}` : `+${n}`;
  function skillBonus(c, skill) {
    const times = c.expertise.includes(skill) ? 2 : c.skills.includes(skill) ? 1 : 0;
    return modifier(c[SKILLS[skill]]) + times * proficiency(c.level);
  }
  var saveBonus = (c, ability) => modifier(c[ability]) + (c.saves.includes(ability) ? proficiency(c.level) : 0);
  var textField = (key, label) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
  var numberField = (key, label, min, max) => `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;
  var ORDINALS_HTML = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"].map((level, i) => `<label>${level}<input type="number" inputmode="numeric" min="0" max="9" data-slot="${i}"></label>`).join("");
  sheet.innerHTML = `<fieldset id="sheet-fields">
  <label class="dm-only">Played by<select id="owner"></select></label>
  <div class="name-row">${textField("name", "Name")}</div>
  <div class="row">${textField("className", "Class")}${textField("species", "Species")}</div>
  <div class="row">${textField("background", "Background")}${numberField("level", "Level", 1, 20)}</div>

  <div class="hit-points">
    <div class="hp-fields three">
      ${numberField("hp", "Hit points", 0, 999)}
      ${numberField("maxHp", "Maximum", 1, 999)}
      ${numberField("tempHp", "Temporary", 0, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="hp-amount" type="number" inputmode="numeric" min="0" max="999" value="1"></label>
      <button type="button" id="damage">Damage</button>
      <button type="button" id="heal">Heal</button>
    </div>
    <button type="button" id="long-rest">Long rest</button>
  </div>

  <div class="row four">
    ${numberField("ac", "Armour Class", 0, 40)}
    ${numberField("speed", "Speed (ft)", 0, 200)}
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
      </div>`).join("")}
  </div>

  <h2>Skills</h2>
  <p class="hint">Click a skill to roll it. Click its circle once for proficiency, twice for expertise. Passive Perception <output data-show="passive"></output></p>
  <div class="skills">
    ${Object.entries(SKILLS).map(([name, ability]) => `
      <div class="mark" data-skill="${name}">
        <button type="button" class="circle"></button>
        <button type="button" class="roll"><span>${name} <small>${ABILITIES[ability].slice(0, 3)}</small></span><output></output></button>
      </div>`).join("")}
  </div>

  <h2>Spell slots</h2>
  <div id="slots"></div>
  <details id="slot-setup">
    <summary>Set how many slots you have</summary>
    <div class="slot-numbers">
      ${ORDINALS_HTML}
    </div>
  </details>

  ${Object.entries(LONG_TEXT).map(([key, label]) => `<label class="long">${label}<textarea data-field="${key}" rows="4"
      placeholder="${key === "attacks" ? "Shortsword +7, 1d6+4 piercing" : ""}"></textarea></label>
    ${key === "attacks" ? '<div id="attack-rolls" class="attacks"></div>' : ""}`).join("")}

  <div class="sheet-end">
    <button type="button" id="put-on-map" class="primary">Put on the map</button>
    <button type="button" id="delete-character">Delete character</button>
  </div>
</fieldset>`;
  var picker = $("character-select");
  var putOnMap = $("put-on-map");
  var fields = $("sheet-fields");
  var ownerSelect = $("owner");
  var amountInput = $("hp-amount");
  var find = (selector) => sheet.querySelector(selector);
  function pickerLabel(c) {
    const name = c.name || "Unnamed";
    if (!c.ownerId) return `${name} (only you can see this)`;
    if (c.ownerId === game.personId) return name;
    return `${name} (${game.people.find((person) => person.id === c.ownerId)?.name ?? "\u2026"})`;
  }
  function draw2() {
    const list3 = Object.values(game.characters);
    if (!game.characters[current]) {
      current = (list3.find((item2) => item2.ownerId === game.personId) ?? list3[0])?.id ?? "";
    }
    const c = game.characters[current];
    picker.replaceChildren(...list3.map((item2) => new Option(pickerLabel(item2), item2.id)));
    picker.hidden = !list3.length;
    picker.value = current;
    $("no-character").hidden = !!c;
    sheet.hidden = !c;
    if (!c) return;
    fields.disabled = !canEditCharacter(c);
    if (ownerSelect !== document.activeElement) {
      ownerSelect.replaceChildren(
        new Option("Nobody (only the DM can see it)", ""),
        ...game.people.map((person) => new Option(person.name, person.id))
      );
      ownerSelect.value = c.ownerId;
    }
    for (const input of sheet.querySelectorAll("[data-field]")) {
      const value = c[input.dataset.field];
      if (input.type === "checkbox") input.checked = value === true;
      else if (input !== document.activeElement) input.value = String(value);
    }
    drawSlots(c);
    drawAttacks($("attack-rolls"), c.attacks, c.name);
    for (const key of ABILITY_KEYS) {
      find(`[data-mod="${key}"]`).textContent = signed(modifier(c[key]));
      canRoll(find(`[data-check="${key}"]`), modifier(c[key]), `${ABILITIES[key]} check`);
      const save2 = find(`[data-save="${key}"]`);
      mark(save2, c.saves.includes(key) ? "proficient" : "none", saveBonus(c, key), `${ABILITIES[key]} save`);
    }
    for (const name of Object.keys(SKILLS)) {
      const level = c.expertise.includes(name) ? "expertise" : c.skills.includes(name) ? "proficient" : "none";
      mark(find(`[data-skill="${name}"]`), level, skillBonus(c, name), name);
    }
    const show2 = {
      initiative: signed(modifier(c.dex)),
      proficiency: signed(proficiency(c.level)),
      passive: 10 + skillBonus(c, "Perception")
    };
    for (const [key, value] of Object.entries(show2)) {
      find(`[data-show="${key}"]`).textContent = String(value);
    }
    const onMap = Object.values(game.tokens).some((t) => t.characterId === c.id);
    putOnMap.disabled = onMap;
    putOnMap.textContent = onMap ? "Already on the map" : "Put on the map";
  }
  function drawSlots(c) {
    for (const input of sheet.querySelectorAll("[data-slot]")) {
      if (input !== document.activeElement) input.value = String(c.slots[Number(input.dataset.slot)]);
    }
    refillWhenNew($("slots"), [c.id, c.slots, c.slotsUsed], () => c.slots.flatMap((max, level) => {
      if (!max) return [];
      const left = max - c.slotsUsed[level];
      const circles = Array.from({ length: max }, (_, i) => {
        const full = i < left;
        const circle = make("button", {
          type: "button",
          textContent: full ? "\u25CF" : "\u25CB",
          onclick: () => {
            const { slotsUsed } = game.characters[current];
            save({ slotsUsed: slotsUsed.with(level, slotsUsed[level] + (full ? 1 : -1)) });
          }
        });
        circle.dataset.key = `${level} ${i}`;
        circle.setAttribute("aria-label", full ? `Use a ${ORDINALS[level]} level slot` : `Get a ${ORDINALS[level]} level slot back`);
        return circle;
      });
      return [make("p", { className: "slot-row" }, make("span", {}, ORDINALS[level]), ...circles)];
    }));
  }
  function mark(button, level, bonus, name) {
    button.dataset.level = level;
    button.querySelector("output").textContent = signed(bonus);
    button.querySelector(".circle").setAttribute("aria-label", `${name}: ${level === "none" ? "not proficient" : level}`);
    canRoll(button.querySelector(".roll"), bonus, name);
  }
  function canRoll(button, bonus, what) {
    const c = game.characters[current];
    button.dataset.roll = bonus ? `1d20${bonus < 0 ? "-" : "+"}${Math.abs(bonus)}` : "1d20";
    button.dataset.label = `${c.name}: ${what}`;
    button.setAttribute("aria-label", `Roll ${what} ${signed(bonus)}`);
  }
  function save(fields2) {
    change({ type: "update", collection: "characters", id: current, fields: fields2 });
    draw2();
  }
  sheet.addEventListener("submit", (event) => event.preventDefault());
  sheet.addEventListener("input", (event) => {
    const input = event.target;
    const { field, slot } = input.dataset;
    if (slot && input.value !== "" && input.checkValidity()) {
      const { slots, slotsUsed } = game.characters[current];
      const level = Number(slot);
      const max = Number(input.value);
      save({ slots: slots.with(level, max), slotsUsed: slotsUsed.with(level, Math.min(slotsUsed[level], max)) });
    }
    if (!field) return;
    if (input.type === "checkbox") return save({ [field]: input.checked });
    const isNumber = input.type === "number";
    if (isNumber && (input.value === "" || !input.checkValidity())) return;
    save({ [field]: isNumber ? Number(input.value) : input.value });
  });
  sheet.addEventListener("focusout", () => setTimeout(draw2));
  sheet.addEventListener("click", (event) => {
    const button = event.target.closest(".circle")?.closest(".mark");
    if (!button) return;
    const c = game.characters[current];
    const without = (list3, item2) => list3.filter((other) => other !== item2);
    const ability = button.dataset.save;
    const skill = button.dataset.skill;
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
  var hurt = (amount) => change({ type: "hurt", collection: "characters", ids: [current], value: amount });
  $("damage").onclick = () => hurt(amountIn(amountInput));
  $("heal").onclick = () => hurt(-amountIn(amountInput));
  $("long-rest").onclick = () => {
    const { maxHp, slotsUsed } = game.characters[current];
    if (confirm("Take a long rest? This restores all hit points and spell slots.")) {
      save({ hp: maxHp, tempHp: 0, slotsUsed: slotsUsed.map(() => 0) });
    }
  };
  $("new-character").onclick = () => change({ type: "add", collection: "characters", fields: {} });
  ownerSelect.onchange = () => save({ ownerId: ownerSelect.value });
  picker.onchange = () => {
    current = picker.value;
    draw2();
  };
  putOnMap.onclick = () => {
    const c = game.characters[current];
    const index = Object.keys(game.characters).indexOf(current);
    addToken({ name: c.name, characterId: c.id, color: TOKEN_COLORS[index % TOKEN_COLORS.length] });
    document.body.dataset.view = "map";
  };
  $("delete-character").onclick = () => {
    const { name, id } = game.characters[current];
    if (confirm(`Delete ${name || "this character"} for everyone? This can't be undone.`)) {
      change({ type: "remove", collection: "characters", id });
    }
  };
  function openCharacter(id) {
    current = id;
    document.body.dataset.side = "characters";
    document.body.dataset.view = "characters";
    draw2();
  }
  on("characters", (message) => {
    if (message?.type === "added" && message.collection === "characters" && message.by === game.you) current = message.item.id;
    draw2();
  });
  on("tokens", draw2);
  on("players", draw2);

  // web/src/monsters.ts
  var view = "list";
  var current2 = "";
  var spot = null;
  function show(next) {
    view = next;
    document.body.dataset.side = "monsters";
    document.body.dataset.view = "characters";
    draw3();
  }
  var tokenOf = (monsterId) => Object.values(game.tokens).find((token) => token.monsterId === monsterId);
  function draw3() {
    if (!game.dm) return;
    if (view === "sheet" && !game.monsters[current2]) view = "list";
    $("monster-list-view").hidden = view !== "list";
    $("monster-sheet").hidden = view !== "sheet";
    $("monster-library").hidden = view !== "library";
    if (view === "list") drawList();
    if (view === "sheet") drawSheet();
    if (view === "library") drawOwn();
  }
  for (const button of document.querySelectorAll(".back-to-monsters")) {
    button.onclick = () => {
      spot = null;
      show("list");
    };
  }
  function drawList() {
    const tokens = Object.values(game.tokens).filter((token) => game.monsters[token.monsterId]).sort((a, b) => a.name.localeCompare(b.name, void 0, { numeric: true }));
    $("no-monsters").hidden = tokens.length > 0;
    refill($("monster-list"), tokens.map((token) => {
      const monster = game.monsters[token.monsterId];
      const notes = [token.hidden ? "hidden" : "", monster.status].filter(Boolean).join(", ");
      const dot = make("span", { className: "dot" });
      dot.style.background = token.color;
      const find2 = make(
        "button",
        { className: "mob", title: "Show on the map", onclick: () => showToken(token.id) },
        dot,
        make("span", { className: "mob-name" }, token.name, make("small", {}, notes || monster.kind)),
        make("span", { className: "mob-hp" }, `${monster.hp}/${monster.maxHp}`, healthBar(monster))
      );
      find2.dataset.key = `find ${token.id}`;
      const open2 = make("button", { textContent: "Sheet", onclick: () => openMonster(monster.id) });
      open2.dataset.key = `open ${token.id}`;
      open2.setAttribute("aria-label", `Open the sheet of ${token.name}`);
      const item2 = make("li", {}, find2, open2);
      item2.classList.toggle("current", isSelected(token.id));
      item2.classList.toggle("ghost", token.hidden);
      item2.classList.toggle("down", monster.hp === 0);
      return item2;
    }));
  }
  $("open-library").onclick = () => openLibrary();
  function openMonster(id) {
    current2 = id;
    show("sheet");
  }
  var ABILITIES2 = ["str", "dex", "con", "int", "wis", "cha"];
  var modifier2 = (score) => Math.floor((score - 10) / 2);
  var signed2 = (n) => n < 0 ? `\u2212${-n}` : `+${n}`;
  var words = (key, label) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
  var number = (key, label, min, max) => `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;
  var lines = (key, label) => `<label class="long">${label}<textarea data-field="${key}" rows="6"></textarea></label>`;
  var sheet2 = $("monster-form");
  sheet2.innerHTML = `
  <div class="name-row" id="mob-token-name"><label>Name players see<input id="mob-name" maxlength="40"></label></div>
  <div class="row">${words("name", "Monster")}${words("kind", "Kind")}</div>
  <div class="hit-points">
    <div class="hp-fields three">
      ${number("hp", "Hit points", 0, 9999)}${number("maxHp", "Maximum", 1, 9999)}${number("tempHp", "Temporary", 0, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="mob-amount" type="number" inputmode="numeric" min="0" max="9999" value="1"></label>
      <button type="button" id="mob-damage">Damage</button>
      <button type="button" id="mob-heal">Heal</button>
    </div>
  </div>
  <div class="row three">
    ${number("ac", "Armour Class", 0, 40)}${number("speed", "Speed (ft)", 0, 200)}${words("cr", "Challenge")}
  </div>
  <label>Status, such as poisoned<input data-field="status" maxlength="100"></label>
  <div class="abilities small">
    ${ABILITIES2.map((key) => `<div><b>${key.toUpperCase()}</b><button type="button" class="ability-roll" data-check="${key}"><output data-mod="${key}"></output></button>
      <input type="number" inputmode="numeric" data-field="${key}" min="1" max="30" aria-label="${key} score"></div>`).join("")}
  </div>
  <div id="mob-attacks" class="attacks"></div>
  ${lines("actions", "Actions")}
  ${lines("traits", "Traits")}
  ${lines("notes", "Your notes")}
  <div class="sheet-end">
    <button type="button" id="mob-save">Save to my monsters</button>
    <button type="button" id="mob-delete">Delete</button>
  </div>`;
  var nameBox = $("mob-name");
  var amountBox = $("mob-amount");
  function drawSheet() {
    const monster = game.monsters[current2];
    const token = tokenOf(current2);
    $("mob-token-name").hidden = !token;
    if (token && document.activeElement !== nameBox) nameBox.value = token.name;
    for (const input of sheet2.querySelectorAll("[data-field]")) {
      if (input !== document.activeElement) input.value = String(monster[input.dataset.field]);
    }
    for (const key of ABILITIES2) {
      const bonus = modifier2(monster[key]);
      sheet2.querySelector(`[data-mod="${key}"]`).textContent = signed2(bonus);
      const check = sheet2.querySelector(`[data-check="${key}"]`);
      check.dataset.roll = bonus ? `1d20${bonus < 0 ? "-" : "+"}${Math.abs(bonus)}` : "1d20";
      check.dataset.label = `${token?.name ?? monster.name}: ${key.toUpperCase()} check`;
      check.dataset.token = token?.id ?? "";
      check.setAttribute("aria-label", `Roll a ${key.toUpperCase()} check`);
    }
    sheet2.querySelector(".hp-change").hidden = !token;
    $("mob-save").hidden = !token;
    drawAttacks($("mob-attacks"), monster.actions, token?.name ?? monster.name, token?.id);
  }
  sheet2.addEventListener("submit", (event) => event.preventDefault());
  sheet2.addEventListener("focusout", () => setTimeout(draw3));
  sheet2.addEventListener("input", (event) => {
    const input = event.target;
    const { field } = input.dataset;
    if (!field) return;
    const isNumber = input.type === "number";
    if (isNumber && (input.value === "" || !input.checkValidity())) return;
    change({
      type: "update",
      collection: "monsters",
      id: current2,
      fields: { [field]: isNumber ? Number(input.value) : input.value }
    });
    draw3();
  });
  nameBox.oninput = () => {
    const token = tokenOf(current2);
    if (token) change({ type: "update", collection: "tokens", id: token.id, fields: { name: nameBox.value } });
  };
  var hurtCurrent = (amount) => {
    const token = tokenOf(current2);
    if (token) hurtTokens([token.id], amount);
  };
  $("mob-damage").onclick = () => hurtCurrent(amountIn(amountBox));
  $("mob-heal").onclick = () => hurtCurrent(-amountIn(amountBox));
  $("mob-save").onclick = () => saveToList(current2);
  $("mob-delete").onclick = () => {
    const token = tokenOf(current2);
    const name = token?.name ?? game.monsters[current2].name;
    if (!confirm(`Delete ${name}? This can't be undone.`)) return;
    if (token) change({ type: "remove", collection: "tokens", id: token.id });
    else change({ type: "remove", collection: "monsters", id: current2 });
  };
  function saveToList(monsterId) {
    const monster = game.monsters[monsterId];
    const token = tokenOf(monsterId);
    change({
      type: "add",
      collection: "monsters",
      fields: {
        ...monster,
        hp: monster.maxHp,
        tempHp: 0,
        status: "",
        size: token?.size ?? monster.size,
        color: token?.color ?? monster.color
      }
    });
    openLibrary();
  }
  var SHOWN = 40;
  var library = null;
  var search = $("library-search");
  var challenge = $("library-cr");
  var count = $("library-count");
  var startHidden = $("library-hidden");
  async function openLibrary(at = null) {
    spot = at;
    show("library");
    if (!library) {
      try {
        const answer = await fetch("monsters.json");
        if (!answer.ok) throw new Error();
        library = await answer.json();
      } catch {
        $("library-note").textContent = "The list of monsters could not be loaded. Refresh the page to try again.";
        return;
      }
      const value = (cr) => cr.includes("/") ? 1 / Number(cr.slice(2)) : Number(cr);
      const ratings = [...new Set(library.map((monster) => monster.cr))].sort((a, b) => value(a) - value(b));
      challenge.append(...ratings.map((cr) => new Option(`Challenge ${cr}`, cr)));
    }
    drawLibrary();
  }
  function drawLibrary() {
    if (!library) return;
    const wanted = search.value.trim().toLowerCase();
    const found = library.filter((monster) => (!challenge.value || monster.cr === challenge.value) && `${monster.name} ${monster.kind}`.toLowerCase().includes(wanted));
    refill($("library-list"), found.slice(0, SHOWN).map((monster) => libraryRow(monster, `srd ${monster.name}`)));
    $("library-note").textContent = found.length > SHOWN ? `Showing ${SHOWN} of ${found.length}. Search to narrow it down.` : found.length ? "" : "No monsters match. Try another word or challenge rating.";
  }
  function drawOwn() {
    const own = Object.values(game.monsters).filter((monster) => monster.saved).sort((a, b) => a.name.localeCompare(b.name));
    $("no-own").hidden = own.length > 0;
    refill($("own-list"), own.map((monster) => {
      const edit = make("button", { textContent: "Edit", onclick: () => openMonster(monster.id) });
      edit.dataset.key = `edit ${monster.id}`;
      edit.setAttribute("aria-label", `Edit ${monster.name}`);
      return libraryRow(monster, monster.id, edit);
    }));
  }
  function libraryRow(monster, key, ...more) {
    const add = make("button", { textContent: "Add", className: "primary", onclick: () => deploy(monster) });
    add.dataset.key = `add ${key}`;
    add.setAttribute("aria-label", `Add ${monster.name} to the map`);
    const facts = [monster.kind, monster.cr && `CR ${monster.cr}`, `${monster.maxHp} HP`].filter(Boolean);
    return make("li", {}, make("span", { className: "mob-name" }, monster.name, make("small", {}, facts.join(", "))), ...more, add);
  }
  function deploy(monster) {
    const how = Math.max(1, Math.min(20, Math.round(Number(count.value)) || 1));
    change({
      type: "deploy",
      fields: { ...monster, notes: monster.notes ?? "" },
      ...spot ?? viewCentre(),
      count: how,
      on: startHidden.checked
    });
    $("library-done").textContent = `Added ${how === 1 ? "" : `${how} \xD7 `}${monster.name}${startHidden.checked ? ", hidden from players" : ""}.`;
  }
  search.oninput = drawLibrary;
  challenge.onchange = drawLibrary;
  $("add-token").onclick = () => openLibrary();
  $("new-own").onclick = () => {
    openNext = true;
    change({ type: "add", collection: "monsters", fields: { name: "New monster" } });
  };
  var openNext = false;
  on("monsters", (message) => {
    if (openNext && message?.type === "added" && message.collection === "monsters" && message.by === game.you) {
      openNext = false;
      return openMonster(message.item.id);
    }
    draw3();
  });
  for (const topic of ["tokens", "selection", "online"]) on(topic, draw3);

  // web/src/movement.ts
  var FEET = 5;
  var freely = $("move-freely");
  var movesFreely = () => game.dm && freely.checked;
  var entryOf = (token) => game.combat?.order.find((entry) => entry.tokenId === token.id);
  var inFight = (token) => !!entryOf(token);
  function feetLeft(token) {
    const walker = game.characters[token.characterId] ?? game.monsters[token.monsterId];
    if (!walker) return null;
    const entry = entryOf(token);
    return entry ? Math.max(0, walker.speed + entry.dashed - entry.moved) : walker.speed;
  }
  var moveLimit = (token) => inFight(token) && !movesFreely() ? feetLeft(token) ?? 0 : Infinity;
  var canMoveNow = (token) => canEditToken(token) && moveLimit(token) > 0 && (game.dm || !inFight(token) || game.combat?.turnOf === token.id);
  function walkableFrom(token) {
    const { cols, rows, floor, image, sight } = game.map;
    const open2 = new Set(floor);
    const shut = new Set(game.map.things.filter((t) => t.kind === "door" && !t.open).map((t) => `${t.x},${t.y}`));
    const isOpen = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && !shut.has(`${x},${y}`) && (image ? sight?.[y][x] !== "0" : open2.has(`${x},${y}`));
    const fits = (x, y) => {
      for (let i = 0; i < token.size; i++) {
        for (let j = 0; j < token.size; j++) if (!isOpen(x + i, y + j)) return false;
      }
      return true;
    };
    const feet = /* @__PURE__ */ new Map([[`${token.x},${token.y}`, 0]]);
    let edge = [[token.x, token.y]];
    for (let away = FEET; edge.length; away += FEET) {
      const next = [];
      for (const [x, y] of edge) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const key = `${x + dx},${y + dy}`;
            if (feet.has(key) || !fits(x + dx, y + dy)) continue;
            if (dx && dy && (!fits(x + dx, y) || !fits(x, y + dy))) continue;
            feet.set(key, away);
            next.push([x + dx, y + dy]);
          }
        }
      }
      edge = next;
    }
    return feet;
  }

  // web/src/toast.ts
  function placeToasts() {
    const map = $("scroller").getBoundingClientRect();
    $("toasts").style.bottom = `${(map.height ? innerHeight - map.bottom : 0) + 14}px`;
  }
  function toast(...content) {
    const toasts = $("toasts");
    placeToasts();
    const message = make("p", {}, ...content);
    toasts.append(message);
    while (toasts.children.length > 4) toasts.firstChild.remove();
    setTimeout(() => message.remove(), 7e3);
  }

  // web/src/things.ts
  var layer = $("things");
  var thingAt = (square) => game.map.things.find((thing) => thing.x === square.x && thing.y === square.y);
  var isNextTo = (token, { x, y }) => x >= token.x - 1 && x <= token.x + token.size && y >= token.y - 1 && y <= token.y + token.size;
  function whatItDoes(thing) {
    if (thing.kind === "stairs") return `Take the ${thing.name}`;
    if (thing.kind === "light") return `${thing.lit ? "Put out" : "Light"} the ${thing.name}`;
    return `${thing.open ? "Close" : "Open"} the ${thing.name}`;
  }
  function draw4() {
    const open2 = new Set(game.map.floor);
    const isOpen = (x, y) => open2.has(`${x},${y}`);
    refill(layer, game.map.things.map((thing) => {
      const button = make("button", {
        className: `thing ${thing.kind}`,
        title: thing.name + (thing.locked ? " (locked)" : "") + (thing.secret ? " (secret)" : ""),
        // A mouse is handled by the map, see clickThing. This is for touch and keys.
        onclick: () => clickThing(thing)
      });
      button.dataset.key = thing.id;
      button.setAttribute("aria-label", whatItDoes(thing));
      button.style.setProperty("--x", String(thing.x));
      button.style.setProperty("--y", String(thing.y));
      button.classList.toggle("open", thing.open);
      button.classList.toggle("lit", thing.lit);
      button.classList.toggle("secret", thing.secret);
      button.classList.toggle("locked", thing.locked);
      button.classList.toggle("upright", isOpen(thing.x - 1, thing.y) || isOpen(thing.x + 1, thing.y));
      return button;
    }));
    drawNearby();
  }
  function drawNearby() {
    const tokens = Object.values(game.tokens).filter((token) => canEditToken(token) && (!game.dm || isSelected(token.id)));
    const buttons = tokens.flatMap((token) => game.map.things.filter((thing) => isNextTo(token, thing)).map((thing) => {
      const who = tokens.length > 1 ? `${game.characters[token.characterId]?.name || token.name}: ` : "";
      const button = make("button", { textContent: who + whatItDoes(thing), onclick: () => use(thing, token) });
      button.dataset.key = `${token.id} ${thing.id}`;
      return button;
    }));
    refill($("nearby"), buttons.slice(0, 8));
    $("nearby").hidden = buttons.length === 0;
  }
  function clickThing(thing) {
    const near = Object.values(game.tokens).filter((token2) => canEditToken(token2) && isNextTo(token2, thing));
    const token = near.find((other) => isSelected(other.id)) ?? (game.dm ? void 0 : near[0]);
    if (token) return use(thing, token);
    if (!game.dm) return toast("Move next to it first.");
    if (thing.kind === "stairs") editThing(thing);
    else change({ type: "useThing", id: thing.id, token: "", with: "" });
  }
  function use(thing, token) {
    let cost = "";
    if (thing.kind !== "stairs") {
      const paid = howToPay(token);
      if (paid === null) return;
      cost = paid;
    }
    change({ type: "useThing", id: thing.id, token: token.id, with: cost });
  }
  function howToPay(token) {
    const entry = game.combat?.order.find((other) => other.tokenId === token.id);
    if (!entry || game.dm) return "";
    if (game.combat?.turnOf !== token.id) {
      toast("Wait for your turn.");
      return null;
    }
    if (!entry.usedFree) return "";
    if (!entry.usedAction) {
      return confirm("You\u2019ve used your free interaction this turn. Use your action for this?") ? "action" : null;
    }
    if (!entry.usedBonus) {
      return confirm("Your action is gone too. Use your bonus action? Only some characters can, such as a Thief.") ? "bonus" : null;
    }
    toast("You have nothing left for that this turn.");
    return null;
  }
  var dialog = $("thing-dialog");
  var nameInput = $("thing-name");
  var mapSelect = $("thing-map");
  var spotSelect = $("thing-spot");
  var radiusInput = $("thing-radius");
  var editing = null;
  var waitingFor = null;
  var updateThing = (thing, fields2) => change({ type: "updateThing", id: thing.id, fields: fields2 });
  function addThing(kind, square) {
    if (kind === "stairs") waitingFor = square;
    change({ type: "addThing", kind, ...square });
  }
  function editThing(thing) {
    editing = thing;
    nameInput.value = thing.name;
    radiusInput.value = String(thing.radius);
    $("thing-stairs").hidden = thing.kind !== "stairs";
    $("thing-light").hidden = thing.kind !== "light";
    mapSelect.replaceChildren(new Option("Nowhere yet", ""), ...game.maps.map(({ id, name }) => new Option(name, id)));
    mapSelect.value = thing.toMap;
    fillSpots(thing.toThing);
    dialog.showModal();
  }
  function fillSpots(chosen) {
    const map = game.maps.find(({ id }) => id === mapSelect.value);
    spotSelect.closest("label").hidden = !map;
    const others = map?.stairs.filter(({ id }) => id !== editing?.id) ?? [];
    spotSelect.replaceChildren(
      new Option("The party\u2019s starting point", ""),
      ...others.map(({ id, name }, i) => {
        const same = others.filter((other) => other.name === name);
        return new Option(same.length > 1 ? `${name} ${same.findIndex((other) => other.id === id) + 1}` : name, id);
      })
    );
    spotSelect.value = chosen;
    if (spotSelect.selectedIndex < 0) spotSelect.value = "";
  }
  mapSelect.onchange = () => fillSpots("");
  $("thing-cancel").onclick = () => dialog.close();
  $("thing-form").addEventListener("submit", () => {
    if (!editing) return;
    updateThing(editing, {
      name: nameInput.value.trim() || editing.name,
      radius: Number(radiusInput.value) || editing.radius,
      toMap: mapSelect.value,
      toThing: mapSelect.value ? spotSelect.value : ""
    });
  });
  on("map", () => {
    draw4();
    const added = waitingFor && thingAt(waitingFor);
    if (added?.kind === "stairs") {
      waitingFor = null;
      editThing(added);
    }
  });
  for (const topic of ["tokens", "selection", "characters"]) on(topic, drawNearby);
  on("note", (message) => {
    if (message?.type === "note") toast(message.text);
  });

  // web/src/menu.ts
  var menu = $("menu");
  var cameFrom = null;
  function open(event, title, items) {
    cameFrom = document.activeElement;
    menu.replaceChildren(make("p", { textContent: title }), ...items);
    menu.hidden = false;
    const from = event.target.getBoundingClientRect();
    const x = event.clientX || from.right;
    const y = event.clientY || from.bottom;
    menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
    menu.querySelector("input, button")?.focus({ preventScroll: true });
  }
  function closeMenu() {
    if (menu.hidden) return;
    const hadFocus = menu.contains(document.activeElement);
    menu.hidden = true;
    if (hadFocus) cameFrom?.focus({ preventScroll: true });
  }
  var item = (text2, action, className = "") => make("button", { textContent: text2, className, onclick: () => {
    closeMenu();
    action();
  } });
  function openTokenMenu(event, ids) {
    const tokens = ids.map((id) => game.tokens[id]).filter((token) => token && canEditToken(token));
    if (!tokens.length) return closeMenu();
    const one = tokens.length === 1 ? tokens[0] : null;
    const character = one && game.characters[one.characterId];
    const items = [];
    const amount = make("input", { type: "number", min: "0", max: "9999", value: "1", inputMode: "numeric" });
    amount.setAttribute("aria-label", "Amount");
    const hurt2 = (sign) => () => hurtTokens(ids, sign * amountIn(amount));
    const damage = item("Damage", hurt2(1));
    amount.onkeydown = (e) => {
      if (e.key === "Enter") damage.click();
    };
    amount.onfocus = () => amount.select();
    items.push(make("div", { className: "menu-hp" }, amount, damage, item("Heal", hurt2(-1))));
    if (character) items.push(item("Open sheet", () => openCharacter(character.id)));
    if (one && game.monsters[one.monsterId]) items.push(item("Open sheet", () => openMonster(one.monsterId)));
    if (game.dm) {
      const monsters = tokens.filter((token) => game.monsters[token.monsterId]).map((token) => token.id);
      if (monsters.length) items.push(item("Duplicate", () => change({ type: "duplicate", ids: monsters })));
      const setHidden2 = (hidden) => () => {
        for (const { id } of tokens) change({ type: "update", collection: "tokens", id, fields: { hidden } });
      };
      if (tokens.some((token) => token.hidden)) items.push(item("Reveal to players", setHidden2(false)));
      if (tokens.some((token) => !token.hidden)) items.push(item("Hide from players", setHidden2(true)));
      if (game.combat) {
        const fighting = tokens.filter(inFight);
        const watching = tokens.filter((token) => !inFight(token));
        const send2 = (type, list3) => () => {
          for (const { id } of list3) change({ type, id });
        };
        if (watching.length) items.push(item("Add to the fight", send2("joinCombat", watching)));
        if (fighting.length) items.push(item("Take out of the fight", send2("leaveCombat", fighting)));
      }
      if (one && monsters.length) items.push(item("Save to my monsters", () => saveToList(one.monsterId)));
    }
    const title = one ? character?.name || one.name : `${tokens.length} tokens`;
    const what = one?.characterId ? "Remove from map" : "Delete";
    if (game.dm || !tokens.some(inFight)) items.push(item(what, () => {
      if (!confirm(`${what === "Delete" ? "Delete" : "Remove"} ${title}?`)) return;
      for (const { id } of tokens) change({ type: "remove", collection: "tokens", id });
    }, "danger"));
    open(event, one ? `${title}: ${describe(one)}` : title, items);
  }
  function openMapMenu(event, square) {
    const thing = thingAt(square);
    if (thing) return openThingMenu(event, thing);
    open(event, "This spot", [
      item("Add monsters here", () => openLibrary(square)),
      item("Add a door", () => addThing("door", square)),
      item("Add stairs or a portal", () => addThing("stairs", square)),
      item("Add a light", () => addThing("light", square)),
      item("The party starts here", () => change({ type: "setStart", ...square }))
    ]);
  }
  function openThingMenu(event, thing) {
    const items = [];
    const toggle = (text2, fields2) => items.push(item(text2, () => updateThing(thing, fields2)));
    if (thing.kind === "door") {
      toggle(thing.open ? "Close" : "Open", { open: !thing.open });
      toggle(thing.locked ? "Unlock" : "Lock", { locked: !thing.locked });
    } else if (thing.kind === "light") {
      toggle(thing.lit ? "Put out" : "Light", { lit: !thing.lit });
    } else {
      toggle(thing.locked ? "Let players through" : "Stop players going through", { locked: !thing.locked });
    }
    toggle(thing.secret ? "Show to players" : "Make it secret", { secret: !thing.secret });
    items.push(item(thing.kind === "stairs" ? "Name and where it leads" : "Settings", () => editThing(thing)));
    items.push(item("Remove", () => change({ type: "removeThing", id: thing.id }), "danger"));
    const to = game.maps.find(({ id }) => id === thing.toMap)?.name;
    open(event, thing.kind === "stairs" ? `${thing.name}: ${to ? `leads to \u201C${to}\u201D` : "leads nowhere yet"}` : thing.name, items);
  }
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const all = [...menu.querySelectorAll("input, button")];
    const next = all.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
    all[(next + all.length) % all.length].focus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target)) closeMenu();
  }, true);
  window.addEventListener("blur", closeMenu);
  $("scroller").addEventListener("wheel", closeMenu);

  // web/src/camera.ts
  var SMALLEST = 12;
  var LARGEST = 72;
  var limit = (size) => Math.max(SMALLEST, Math.min(LARGEST, size));
  function startCamera(rules) {
    const scroller = $("scroller");
    const board2 = $("board");
    const box = $("select-box");
    let gesture = null;
    scroller.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.target === scroller || gesture || rules.isBusy()) return;
      const middle = event.button === 1;
      if (!middle && (event.button !== 0 || !rules.canPan(event))) return;
      gesture = {
        kind: !middle && rules.canBoxSelect(event) ? "box" : "pan",
        pointer: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        scrollLeft: scroller.scrollLeft,
        scrollTop: scroller.scrollTop,
        moved: false
      };
      scroller.setPointerCapture(event.pointerId);
    });
    scroller.addEventListener("pointermove", (event) => {
      if (!gesture || event.pointerId !== gesture.pointer) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
      gesture.moved = true;
      if (gesture.kind === "pan") {
        scroller.classList.add("panning");
        scroller.scrollLeft = gesture.scrollLeft - dx;
        scroller.scrollTop = gesture.scrollTop - dy;
      } else {
        const { left, top, right, bottom } = boxFrom(gesture, event);
        box.hidden = false;
        Object.assign(box.style, {
          left: `${left}px`,
          top: `${top}px`,
          width: `${right - left}px`,
          height: `${bottom - top}px`
        });
      }
    });
    scroller.addEventListener("pointerup", (event) => {
      if (!gesture || event.pointerId !== gesture.pointer) return;
      if (gesture.kind === "box" && gesture.moved) {
        const cell2 = rules.getCell();
        const { left, top, right, bottom } = boxFrom(gesture, event);
        rules.onBox(left / cell2, top / cell2, right / cell2, bottom / cell2);
      } else if (gesture.kind === "pan" && !gesture.moved && event.button === 0) {
        rules.onEmptyClick(event);
      }
      stop();
    });
    scroller.addEventListener("pointercancel", stop);
    function stop() {
      gesture = null;
      box.hidden = true;
      scroller.classList.remove("panning");
    }
    function boxFrom(start, event) {
      const edge = board2.getBoundingClientRect();
      return {
        left: Math.min(start.startX, event.clientX) - edge.left,
        top: Math.min(start.startY, event.clientY) - edge.top,
        right: Math.max(start.startX, event.clientX) - edge.left,
        bottom: Math.max(start.startY, event.clientY) - edge.top
      };
    }
    scroller.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
    let exact = rules.getCell();
    function zoomTo(size, clientX, clientY) {
      exact = limit(size);
      const before = rules.getCell();
      const after = Math.round(exact);
      if (after === before) return;
      const old = board2.getBoundingClientRect();
      const x = (clientX - old.left) / before;
      const y = (clientY - old.top) / before;
      rules.setCell(after);
      const now = board2.getBoundingClientRect();
      scroller.scrollLeft += now.left + x * after - clientX;
      scroller.scrollTop += now.top + y * after - clientY;
    }
    scroller.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (gesture || rules.isBusy()) return;
      const amount = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
      const tiny = Math.abs(amount) < 50;
      const speed = !tiny ? 18e-4 : event.ctrlKey ? 0.015 : 5e-3;
      zoomTo(exact * Math.exp(-amount * speed), event.clientX, event.clientY);
    }, { passive: false });
    let pinchFrom = 0;
    scroller.addEventListener("gesturestart", (event) => {
      event.preventDefault();
      pinchFrom = exact;
    });
    scroller.addEventListener("gesturechange", (event) => {
      event.preventDefault();
      const { scale, clientX, clientY } = event;
      if (!gesture && !rules.isBusy()) zoomTo(pinchFrom * scale, clientX, clientY);
    });
    document.addEventListener("keydown", (event) => {
      const typing = event.target.closest("input, textarea, select");
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "+" || event.key === "=") zoomButton(1.25);
      if (event.key === "-") zoomButton(0.8);
    });
    function zoomButton(factor) {
      const view2 = scroller.getBoundingClientRect();
      zoomTo(rules.getCell() * factor, view2.left + view2.width / 2, view2.top + view2.height / 2);
    }
    $("zoom-in").onclick = () => zoomButton(1.25);
    $("zoom-out").onclick = () => zoomButton(0.8);
    let shown2 = "";
    function showWholeMap(id, cols, rows) {
      if (shown2 === id || !scroller.clientWidth) return false;
      shown2 = id;
      const fits = Math.min((scroller.clientWidth - 40) / cols, (scroller.clientHeight - 40) / rows);
      exact = Math.floor(Math.max(26, Math.min(48, fits)));
      rules.setCell(exact);
      scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
      return true;
    }
    function centreOn(x, y) {
      const cell2 = rules.getCell();
      const view2 = scroller.getBoundingClientRect();
      const map = board2.getBoundingClientRect();
      scroller.scrollLeft += map.left + (x + 0.5) * cell2 - (view2.left + view2.width / 2);
      scroller.scrollTop += map.top + (y + 0.5) * cell2 - (view2.top + view2.height / 2);
    }
    return { showWholeMap, centreOn };
  }

  // web/src/map.ts
  var board = $("board");
  var canvas = $("grid");
  var reachCanvas = $("reach");
  var visionBox = $("vision");
  var layer2 = $("tokens");
  var nameInput2 = $("token-name");
  var sizeInput = $("token-size");
  var colorInput = $("token-color");
  var colsInput = $("cols");
  var rowsInput = $("rows");
  var toolButtons = document.querySelectorAll("button[data-tool]");
  var cell = 40;
  var tool = "move";
  var selection = /* @__PURE__ */ new Set();
  var selected = "";
  var drag = null;
  var plan = null;
  var justDragged = false;
  var stroke = /* @__PURE__ */ new Set();
  var COLORS = { rock: "#2d6d9e", floor: "#fbfdfe", line: "#b5d3e6", wall: "#123a5a", dark: "#0d2233" };
  var seen = (x, y) => game.map.sight?.[y]?.[x] ?? "3";
  function drawMap() {
    const { cols, rows, image } = game.map;
    const floor = new Set(game.map.floor);
    for (const key of stroke) {
      if (tool === "dig") floor.add(key);
      else floor.delete(key);
    }
    board.style.width = `${cols * cell}px`;
    board.style.height = `${rows * cell}px`;
    board.style.setProperty("--cell", `${cell}px`);
    canvas.width = cols * cell;
    canvas.height = rows * cell;
    const pen = canvas.getContext("2d");
    const picture = $("map-image");
    picture.hidden = !image;
    if (image) {
      const src = `/map-image/${image.id}`;
      if (picture.getAttribute("src") !== src) picture.src = src;
      pen.strokeStyle = "rgba(18, 58, 90, .35)";
      for (let x = 0; x <= cols; x++) line(pen, x, 0, x, rows);
      for (let y = 0; y <= rows; y++) line(pen, 0, y, cols, y);
      drawShadows(pen);
      return;
    }
    pen.fillStyle = COLORS.rock;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    const open2 = [...floor].map((key) => key.split(",").map(Number)).filter(([x, y]) => x < cols && y < rows);
    for (const [x, y] of open2) {
      pen.fillStyle = COLORS.floor;
      pen.fillRect(x * cell, y * cell, cell, cell);
      pen.strokeStyle = COLORS.line;
      pen.lineWidth = 1;
      pen.strokeRect(x * cell + 0.5, y * cell + 0.5, cell, cell);
    }
    const isWall = (x, y) => !floor.has(`${x},${y}`) && (game.dm || seen(x, y) !== "0");
    pen.strokeStyle = COLORS.wall;
    pen.lineWidth = 3;
    pen.lineCap = "square";
    for (const [x, y] of open2) {
      if (isWall(x, y - 1)) line(pen, x, y, x + 1, y);
      if (isWall(x, y + 1)) line(pen, x, y + 1, x + 1, y + 1);
      if (isWall(x - 1, y)) line(pen, x, y, x, y + 1);
      if (isWall(x + 1, y)) line(pen, x + 1, y, x + 1, y + 1);
    }
    drawShadows(pen);
  }
  function drawShadows(pen) {
    if (!game.map.sight) return;
    const shade = game.dm ? { 0: 0.3, 1: 0.3 } : { 0: 1, 1: 0.6, 2: 0.22 };
    pen.fillStyle = COLORS.dark;
    for (let y = 0; y < game.map.rows; y++) {
      for (let x = 0; x < game.map.cols; x++) {
        pen.globalAlpha = shade[seen(x, y)] ?? 0;
        if (pen.globalAlpha) pen.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    pen.globalAlpha = 1;
  }
  function drawReach() {
    const { cols, rows } = game.map;
    reachCanvas.width = cols;
    reachCanvas.height = rows;
    const token = game.tokens[selected];
    const feet = token ? feetLeft(token) : null;
    if (feet === null) return;
    const pen = reachCanvas.getContext("2d");
    pen.fillStyle = "rgb(240 165 20 / .38)";
    for (const [key, away] of walkableFrom(token)) {
      if (away > feet) continue;
      const [x, y] = key.split(",").map(Number);
      for (let i = 0; i < token.size; i++) {
        for (let j = 0; j < token.size; j++) {
          pen.clearRect(x + i, y + j, 1, 1);
          pen.fillRect(x + i, y + j, 1, 1);
        }
      }
    }
  }
  function line(pen, x1, y1, x2, y2) {
    pen.beginPath();
    pen.moveTo(x1 * cell, y1 * cell);
    pen.lineTo(x2 * cell, y2 * cell);
    pen.stroke();
  }
  function initials(name) {
    const words2 = name.match(/[\p{L}\p{N}]+/gu);
    if (!words2) return [...name.trim()][0] ?? "?";
    const last = words2[words2.length - 1];
    const second = words2.length === 1 ? "" : /^\d/.test(last) ? last.slice(0, 2) : [...last][0];
    return ([...words2[0]][0] + second).toUpperCase();
  }
  function drawTokens() {
    for (const id of selection) if (!game.tokens[id]) selection.delete(id);
    selected = selection.size === 1 ? [...selection][0] : "";
    checkPlan();
    for (const el of [...layer2.children]) if (!game.tokens[el.dataset.id]) el.remove();
    for (const token of Object.values(game.tokens)) {
      let el = layer2.querySelector(`[data-id="${token.id}"]`);
      if (!el) {
        el = document.createElement("button");
        el.className = "token";
        el.dataset.id = token.id;
        el.append(document.createElement("span"), document.createElement("small"), document.createElement("i"));
        layer2.append(el);
      }
      const character = game.characters[token.characterId];
      const name = character?.name || token.name;
      const [face, label, hp] = [...el.children];
      face.textContent = initials(name);
      label.textContent = name;
      const numbers = numbersOf(token);
      hp.hidden = !numbers;
      if (numbers) hp.style.setProperty("--hp", String(Math.min(1, numbers.hp / numbers.maxHp)));
      else if (token.health && token.health !== "unhurt") label.textContent += `, ${token.health}`;
      el.dataset.health = numbers ? "" : token.health;
      el.setAttribute("aria-label", name + (describe(token) ? `, ${describe(token)}` : "") + (token.hidden ? ", hidden from players" : ""));
      el.classList.toggle("ghost", token.hidden);
      el.classList.toggle("mine", !game.dm && canEditToken(token));
      el.classList.toggle("selected", selection.has(token.id));
      el.classList.toggle("named", token.id === selected);
      el.classList.toggle("down", numbers ? numbers.hp === 0 : token.health === "down");
      el.style.setProperty("--color", token.color);
      el.style.setProperty("--size", String(token.size));
      el.classList.toggle("turn", game.combat?.turnOf === token.id);
      const at = placeOf(token);
      const square = `${at.x},${at.y}`;
      el.classList.toggle("planned", plan?.id === token.id);
      if (!drag?.group.includes(token.id)) {
        el.classList.toggle("glide", !!el.dataset.square && el.dataset.square !== square);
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
    tell("selection");
  }
  function drawStart() {
    const { start } = game.map;
    $("start").hidden = !start;
    if (start) place($("start"), start.x * cell, start.y * cell);
  }
  function drawDarkHint() {
    $("in-the-dark").hidden = game.dm || !game.map.vision || Object.values(game.tokens).some(canEditToken);
  }
  function showToken(id) {
    document.body.dataset.view = "map";
    selectOnly([id]);
    const el = layer2.querySelector(`[data-id="${id}"]`);
    el?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    const ring = (size) => ({ outline: `4px solid rgb(240 165 20 / ${size ? 0 : 1})`, outlineOffset: `${size}px` });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el?.animate([ring(60), ring(0)], { duration: 600, iterations: 3 });
    }
  }
  var place = (el, left, top) => {
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };
  function drawTokenBar() {
    const token = game.tokens[selected];
    const character = token && game.characters[token.characterId];
    const mine = !!token && canEditToken(token);
    $("token-bar").hidden = !token;
    if (!token) return;
    $("token-info").textContent = `${character?.name || token.name}: ${describe(token)}`;
    $("token-hp").hidden = !mine || !numbersOf(token);
    nameInput2.closest("label").hidden = !game.dm || !!character?.ownerId;
    sizeInput.closest("label").hidden = !game.dm;
    colorInput.closest("label").hidden = !mine;
    $("remove-token").hidden = !mine || !game.dm && inFight(token);
    $("open-sheet").hidden = !character && !game.monsters[token.monsterId];
    $("toggle-hidden").textContent = token.hidden ? "Reveal to players" : "Hide from players";
    if (document.activeElement !== nameInput2) nameInput2.value = token.name;
    sizeInput.value = String(token.size);
    colorInput.value = token.color;
  }
  function drawGroupBar() {
    const tokens = [...selection].map((id) => game.tokens[id]);
    $("group-bar").hidden = tokens.length < 2;
    $("group-count").textContent = `${tokens.length} tokens selected`;
    $("group-reveal").hidden = !tokens.some((token) => token.hidden);
    $("group-hide").hidden = !tokens.some((token) => !token.hidden);
  }
  var isSelected = (id) => selection.has(id);
  var selectedTokens = () => [...selection];
  function selectOnly(ids) {
    selection.clear();
    for (const id of ids) selection.add(id);
    drawTokens();
  }
  var isAdding = (event) => game.dm && (event.shiftKey || event.ctrlKey || event.metaKey);
  var updateToken = (id, fields2) => change({ type: "update", collection: "tokens", id, fields: fields2, on: movesFreely() });
  var placeOf = (token) => plan?.id === token.id ? plan : token;
  var mustPlan = (token) => !game.dm && inFight(token);
  var hasPlan = () => plan !== null;
  function checkPlan() {
    if (!plan) return;
    const token = game.tokens[plan.id];
    if (!token || !mustPlan(token) || !canMoveNow(token) || plan.from !== `${token.x},${token.y}` || plan.feet > moveLimit(token)) plan = null;
  }
  function moveTo(token, x, y, feet) {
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
    $("plan-bar").hidden = !token;
    const origin = $("origin");
    origin.hidden = !token;
    if (!plan || !token) return;
    place(origin, token.x * cell, token.y * cell);
    origin.style.setProperty("--size", String(token.size));
    const left = (feetLeft(token) ?? 0) - plan.feet;
    $("plan-text").textContent = `Move ${plan.feet} ft? You\u2019ll have ${left} ft left.`;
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
  $("plan-go").onclick = confirmPlan;
  $("plan-cancel").onclick = cancelPlan;
  var tokenAt = (event) => event.target.closest(".token");
  function squareAt(event) {
    const box = board.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(game.map.cols - 1, Math.floor((event.clientX - box.left) / cell))),
      y: Math.max(0, Math.min(game.map.rows - 1, Math.floor((event.clientY - box.top) / cell)))
    };
  }
  layer2.addEventListener("pointerdown", (event) => {
    const el = tokenAt(event);
    if (!el || tool !== "move" || event.button !== 0 || isAdding(event)) return;
    const token = game.tokens[el.dataset.id];
    const group = game.dm && selection.size > 1 && selection.has(token.id) ? [...selection] : [token.id];
    if (group.length === 1 && !canMoveNow(token)) return;
    const at = placeOf(token);
    justDragged = false;
    drag = {
      id: token.id,
      el,
      pointer: event.pointerId,
      grabX: event.clientX - at.x * cell,
      grabY: event.clientY - at.y * cell,
      x: at.x,
      y: at.y,
      allowed: true,
      walkable: walkableFrom(token),
      group
    };
    el.setPointerCapture(event.pointerId);
    if (!selection.has(token.id)) selectOnly([token.id]);
  });
  layer2.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const token = game.tokens[drag.id];
    if (!token) {
      drag = null;
      return;
    }
    const left = event.clientX - drag.grabX;
    const top = event.clientY - drag.grabY;
    for (const id of drag.group) {
      const other = game.tokens[id];
      const el = layer2.querySelector(`[data-id="${id}"]`);
      if (!other || !el) continue;
      el.classList.remove("glide");
      place(el, left + (other.x - token.x) * cell, top + (other.y - token.y) * cell);
    }
    justDragged = true;
    const x = Math.max(0, Math.min(game.map.cols - token.size, Math.round(left / cell)));
    const y = Math.max(0, Math.min(game.map.rows - token.size, Math.round(top / cell)));
    const straight = FEET * Math.max(Math.abs(x - token.x), Math.abs(y - token.y));
    if (drag.group.length > 1) {
      Object.assign(drag, { x, y, allowed: true });
      drag.el.dataset.feet = `${drag.group.length} tokens, ${straight} ft`;
      return;
    }
    const walks = !game.dm || inFight(token) && !movesFreely();
    const feet = walks ? drag.walkable.get(`${x},${y}`) : straight;
    const limit2 = moveLimit(token);
    Object.assign(drag, { x, y, allowed: feet !== void 0 && feet <= limit2 });
    drag.el.classList.toggle("blocked", !drag.allowed);
    if (feet === void 0) drag.el.dataset.feet = "Can\u2019t get there";
    else if (feet > limit2) drag.el.dataset.feet = `${feet} ft is too far`;
    else drag.el.dataset.feet = `${feet} ft`;
  });
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { id, el, x, y, allowed, walkable, group } = drag;
    const token = game.tokens[id];
    delete el.dataset.feet;
    el.classList.remove("blocked");
    delete el.dataset.square;
    drag = null;
    if (token && justDragged && allowed && event.type === "pointerup") {
      if (group.length > 1) moveGroup(group, x - token.x, y - token.y);
      else moveTo(token, x, y, walkable.get(`${x},${y}`) ?? 0);
    }
    drawTokens();
  }
  function moveGroup(ids, x, y) {
    if (!x && !y) return;
    change({ type: "moveGroup", ids, x, y, on: movesFreely() });
    for (const id of ids) {
      const token = game.tokens[id];
      if (token) Object.assign(token, { x: token.x + x, y: token.y + y });
    }
  }
  layer2.addEventListener("pointerup", endDrag);
  layer2.addEventListener("pointercancel", endDrag);
  layer2.addEventListener("click", (event) => {
    const el = tokenAt(event);
    const wasDrag = justDragged;
    justDragged = false;
    if (!el || tool !== "move" || wasDrag) return;
    const id = el.dataset.id;
    if (!isAdding(event)) return selectOnly([id]);
    if (selection.has(id)) selection.delete(id);
    else selection.add(id);
    drawTokens();
  });
  $("scroller").addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const el = tokenAt(event);
    if (el) {
      const id = el.dataset.id;
      if (!selection.has(id)) selectOnly([id]);
      openTokenMenu(event, [...selection]);
    } else if (game.dm && board.contains(event.target)) {
      openMapMenu(event, squareAt(event));
    }
  });
  var STEPS = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1]
  };
  layer2.addEventListener("keydown", (event) => {
    if (plan && (event.key === "Enter" || event.key === "Escape")) {
      event.preventDefault();
      if (event.key === "Enter") confirmPlan();
      else cancelPlan();
      return;
    }
    const token = game.tokens[tokenAt(event)?.dataset.id ?? ""];
    const step = STEPS[event.key];
    if (!token || !step || !canMoveNow(token)) return;
    event.preventDefault();
    const at = placeOf(token);
    const x = Math.max(0, at.x + step[0]);
    const y = Math.max(0, at.y + step[1]);
    const walks = !game.dm || inFight(token) && !movesFreely();
    const feet = walks ? walkableFrom(token).get(`${x},${y}`) ?? Infinity : FEET;
    if (feet > moveLimit(token) || feet === Infinity) return;
    moveTo(token, x, y, feet);
    drawTokens();
  });
  function isOnBoard({ clientX, clientY }) {
    const box = board.getBoundingClientRect();
    return clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom;
  }
  var digging = false;
  board.addEventListener("pointerdown", (event) => {
    if (tool === "move" || event.button !== 0) return;
    digging = true;
    board.setPointerCapture(event.pointerId);
    dig(event);
  });
  board.addEventListener("pointermove", (event) => {
    if (digging) dig(event);
  });
  function dig(event) {
    const { x, y } = squareAt(event);
    stroke.add(`${x},${y}`);
    drawMap();
  }
  function finishDigging() {
    if (!digging) return;
    digging = false;
    change({ type: "carve", cells: [...stroke], open: tool === "dig" });
    stroke.clear();
  }
  board.addEventListener("pointerup", finishDigging);
  board.addEventListener("pointercancel", finishDigging);
  for (const button of toolButtons) {
    button.onclick = () => {
      tool = button.dataset.tool;
      board.dataset.tool = tool;
      for (const b of toolButtons) b.setAttribute("aria-pressed", String(b === button));
      if (tool !== "move") selectOnly([]);
    };
  }
  var camera = startCamera({
    getCell: () => cell,
    setCell(size) {
      cell = size;
      drawMap();
      drawTokens();
    },
    isBusy: () => drag !== null || digging,
    canPan: (event) => tool === "move" && !tokenAt(event),
    canBoxSelect: isAdding,
    onEmptyClick(event) {
      const thing = isOnBoard(event) && thingAt(squareAt(event));
      if (thing) clickThing(thing);
      else selectOnly([]);
    },
    onBox(left, top, right, bottom) {
      for (const { id, x, y, size, characterId } of Object.values(game.tokens)) {
        if (game.characters[characterId]?.ownerId) continue;
        if (x < right && x + size > left && y < bottom && y + size > top) selection.add(id);
      }
      drawTokens();
    }
  });
  function setHidden(hidden) {
    for (const id of selection) {
      if (game.tokens[id].hidden !== hidden) updateToken(id, { hidden });
    }
  }
  $("group-reveal").onclick = () => setHidden(false);
  $("group-hide").onclick = () => setHidden(true);
  $("group-remove").onclick = () => {
    if (!confirm(`Remove ${selection.size} tokens from the map? This can't be undone.`)) return;
    for (const id of selection) change({ type: "remove", collection: "tokens", id });
  };
  function viewCentre() {
    const view2 = $("scroller").getBoundingClientRect();
    if (!view2.width) return { x: Math.floor(game.map.cols / 2), y: Math.floor(game.map.rows / 2) };
    return squareAt({ clientX: view2.left + view2.width / 2, clientY: view2.top + view2.height / 2 });
  }
  function freeSquare() {
    const middle = viewCentre();
    const { cols, rows, image } = game.map;
    const floor = new Set(game.map.floor);
    const covered = (x, y) => Object.values(game.tokens).some(
      (t) => x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size
    );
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
  function addToken(fields2) {
    change({ type: "add", collection: "tokens", fields: { ...freeSquare(), ...fields2 } });
  }
  nameInput2.oninput = () => updateToken(selected, { name: nameInput2.value });
  sizeInput.onchange = () => updateToken(selected, { size: Number(sizeInput.value) });
  colorInput.oninput = () => updateToken(selected, { color: colorInput.value });
  $("toggle-hidden").onclick = () => {
    const token = game.tokens[selected];
    updateToken(selected, { hidden: !token.hidden });
  };
  $("remove-token").onclick = () => change({ type: "remove", collection: "tokens", id: selected });
  $("open-sheet").onclick = () => {
    const token = game.tokens[selected];
    if (game.monsters[token.monsterId]) openMonster(token.monsterId);
    else openCharacter(token.characterId);
  };
  var amountBox2 = $("token-amount");
  $("token-damage").onclick = () => hurtTokens(selection, amountIn(amountBox2));
  $("token-heal").onclick = () => hurtTokens(selection, -amountIn(amountBox2));
  var resize = () => change({
    type: "resizeMap",
    cols: Math.round(Number(colsInput.value)) || game.map.cols,
    rows: Math.round(Number(rowsInput.value)) || game.map.rows
  });
  colsInput.onchange = resize;
  rowsInput.onchange = resize;
  visionBox.onchange = () => change({ type: "setVision", on: visionBox.checked });
  $("forget").onclick = () => change({ type: "forgetExplored" });
  $("remove-image").onclick = () => change({ type: "removeImage" });
  var imageInput = $("image");
  imageInput.onchange = async () => {
    const file = imageInput.files?.[0];
    imageInput.value = "";
    if (!file) return;
    $("image-error").textContent = "";
    try {
      if (file.size > 15 * 1024 * 1024) throw new Error("That picture is over 15 MB. Try a smaller one.");
      const { width, height } = await createImageBitmap(file);
      const answer = await fetch("/map-image", {
        method: "POST",
        headers: { "X-Room-Code": roomCode(), "X-Map-ID": game.map.id },
        body: file
      });
      if (!answer.ok) throw new Error(await answer.text());
      const { cols } = game.map;
      change({ type: "resizeMap", cols, rows: Math.round(cols * height / width) });
    } catch (error) {
      $("image-error").textContent = error instanceof DOMException ? "That file could not be read as a picture. Use a PNG, JPEG or WebP." : error.message;
    }
  };
  on("map", () => {
    colsInput.value = String(game.map.cols);
    rowsInput.value = String(game.map.rows);
    $("remove-image").hidden = !game.map.image;
    for (const button of toolButtons) button.disabled = !!game.map.image && button.dataset.tool !== "move";
    if (game.map.image && tool !== "move") toolButtons[0].click();
    visionBox.checked = game.map.vision;
    $("forget").hidden = !game.map.vision;
    drawMap();
    drawTokens();
    if (camera.showWholeMap(game.map.id, game.map.cols, game.map.rows) && !game.dm) {
      const mine = Object.values(game.tokens).find(canEditToken);
      if (mine) camera.centreOn(mine.x, mine.y);
    }
  });
  on("tokens", (message) => {
    if (message?.type === "added" && message.collection === "tokens" && message.by === game.you) {
      return selectOnly([message.item.id]);
    }
    drawTokens();
  });
  on("characters", drawTokens);
  on("monsters", drawTokens);
  on("combat", drawTokens);
  $("move-freely").onchange = drawTokens;

  // web/src/turns.ts
  var order = $("order");
  var startButton = $("start-combat");
  var nextButton = $("next-turn");
  var dashButton = $("dash");
  function draw5() {
    const { combat } = game;
    $("turns").hidden = !combat;
    startButton.hidden = !!combat;
    startButton.disabled = Object.keys(game.tokens).length === 0;
    document.title = "D&D table";
    if (!combat) return;
    const token = game.tokens[combat.turnOf];
    const entry = combat.order.find((item2) => item2.tokenId === combat.turnOf);
    const mine = !!token && canEditToken(token);
    const feet = token ? feetLeft(token) : null;
    let text2 = `Round ${combat.round}. `;
    if (!entry) text2 += "Waiting for the DM.";
    else if (mine && !game.dm) text2 += `Your turn, ${entry.name}!`;
    else text2 += `${entry.name}\u2019s turn.`;
    if (entry && feet !== null) text2 += ` ${feet} ft of movement left.`;
    $("turn-text").textContent = text2;
    if (mine && !game.dm) document.title = "Your turn!";
    nextButton.hidden = !mine;
    nextButton.textContent = game.dm ? "Next turn" : "End my turn";
    dashButton.hidden = !mine || feet === null;
    drawActions(entry, mine);
    if (!(document.activeElement instanceof HTMLInputElement && order.contains(document.activeElement))) {
      order.replaceChildren(...combat.order.map(drawEntry));
    }
  }
  function drawEntry(entry) {
    const item2 = document.createElement("li");
    item2.classList.toggle("current", entry.tokenId === game.combat?.turnOf);
    item2.classList.toggle("ghost", !!game.tokens[entry.tokenId]?.hidden);
    if (entry.canEdit) {
      const input = document.createElement("input");
      input.type = "number";
      input.value = String(entry.initiative);
      input.setAttribute("aria-label", `Initiative for ${entry.name}`);
      input.onchange = () => {
        const value = Math.round(Number(input.value)) || 0;
        input.blur();
        change({ type: "setInitiative", id: entry.tokenId, value });
      };
      input.onblur = () => setTimeout(draw5);
      item2.append(input);
    } else {
      const number2 = document.createElement("span");
      number2.textContent = String(entry.initiative);
      item2.append(number2);
    }
    const name = document.createElement("button");
    name.textContent = entry.name;
    name.disabled = !game.tokens[entry.tokenId];
    name.onclick = () => showToken(entry.tokenId);
    item2.append(name);
    if (game.dm) {
      const leave = document.createElement("button");
      leave.textContent = "\xD7";
      leave.setAttribute("aria-label", `Take ${entry.name} out of the fight`);
      leave.onclick = () => change({ type: "leaveCombat", id: entry.tokenId });
      item2.append(leave);
    }
    return item2;
  }
  startButton.onclick = () => change({ type: "startCombat" });
  $("end-combat").onclick = () => change({ type: "endCombat" });
  nextButton.onclick = () => {
    if (hasPlan() && !confirm("You haven\u2019t confirmed your move. End your turn without it?")) return;
    change({ type: "nextTurn", id: game.combat?.turnOf ?? "" });
  };
  dashButton.onclick = () => {
    const entry = game.combat?.order.find((item2) => item2.tokenId === game.combat?.turnOf);
    if (!entry) return;
    if (game.dm || !entry.usedAction) return change({ type: "dash", id: entry.tokenId, with: "action" });
    if (confirm("Your action is gone. Dash with your bonus action? Only some characters can, such as a rogue.")) {
      change({ type: "dash", id: entry.tokenId, with: "bonus" });
    }
  };
  function drawActions(entry, mine) {
    const box = $("actions");
    box.hidden = !entry || !mine;
    if (!entry || !mine) return;
    dashButton.disabled = !game.dm && entry.usedAction && entry.usedBonus;
    const button = (label, what, used) => {
      const element = make("button", {
        textContent: label,
        title: used ? "Used. Click to get it back." : "Click when you use it",
        onclick: () => change({ type: "spend", id: entry.tokenId, with: what, on: !used })
      });
      element.dataset.key = what;
      element.setAttribute("aria-pressed", String(used));
      element.setAttribute("aria-label", `${label}, ${used ? "used" : "not used yet"}`);
      return element;
    };
    refill(box, [
      button("Action", "action", entry.usedAction),
      button("Bonus action", "bonus", entry.usedBonus),
      button("Free interaction", "free", entry.usedFree)
    ]);
  }
  for (const topic of ["combat", "tokens", "characters"]) on(topic, draw5);

  // web/src/dice.ts
  var realBox = $("real-dice");
  var secretBox = $("secret-rolls");
  var text = $("roll-text");
  var modes = document.querySelectorAll("[data-mode]");
  var mode = "";
  var isDice = (dice) => /^\d*d\d+([+-](\d*d\d+|\d+))*$/i.test(dice);
  function roll(dice, name = "", token = "") {
    dice = dice.replace(/\s/g, "").replace(/−/g, "-");
    if (realBox.checked) return askRealDice(dice, name, token);
    send(dice, name, token, null);
  }
  function send(dice, name, token, shown2) {
    change({
      type: "roll",
      dice,
      name,
      id: token,
      mode,
      on: game.dm && secretBox.checked,
      real: shown2 !== null,
      value: shown2 ?? 0
    });
    if (/^1?d20([+-]\d+)?$/i.test(dice)) setMode("");
  }
  function setMode(next) {
    mode = next;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  for (const button of modes) button.onclick = () => setMode(button.dataset.mode);
  $("quick-dice").append(...[4, 6, 8, 10, 12, 20, 100].map((sides) => make("button", { textContent: `d${sides}`, onclick: () => roll(`1d${sides}`) })));
  $("roll-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const dice = text.value.replace(/\s/g, "").replace(/−/g, "-");
    $("roll-error").textContent = isDice(dice) ? "" : "Write dice like 2d6+3 or d20.";
    if (isDice(dice)) roll(dice);
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-roll]");
    if (button) roll(button.dataset.roll, button.dataset.label, button.dataset.token);
  });
  try {
    realBox.checked = localStorage.getItem("real-dice") === "yes";
  } catch {
  }
  realBox.onchange = () => {
    try {
      localStorage.setItem("real-dice", realBox.checked ? "yes" : "no");
    } catch {
    }
  };
  var dialog2 = $("real-dialog");
  var shown = $("real-value");
  var waitingFor2 = { dice: "", name: "", token: "" };
  function askRealDice(dice, name, token) {
    waitingFor2 = { dice, name, token };
    const onlyDice = dice.replace(/([+-])\d+(?!\d*d)/gi, "");
    $("real-title").textContent = name ? `${name}, ${dice}` : dice;
    $("real-label").textContent = onlyDice === dice ? `What does your ${dice} show?` : `What does your ${onlyDice} show, without the bonus?`;
    const groups = [...onlyDice.matchAll(/(\d*)d(\d+)/gi)].map((m) => [Number(m[1]) || 1, Number(m[2])]);
    const simple = !onlyDice.includes("-");
    shown.min = simple ? String(groups.reduce((sum, [count2]) => sum + count2, 0)) : "";
    shown.max = simple ? String(groups.reduce((sum, [count2, sides]) => sum + count2 * sides, 0)) : "";
    shown.value = "";
    dialog2.returnValue = "";
    dialog2.showModal();
  }
  $("real-cancel").onclick = () => dialog2.close();
  dialog2.addEventListener("close", () => {
    if (dialog2.returnValue !== "ok") return;
    send(waitingFor2.dice, waitingFor2.name, waitingFor2.token, Number(shown.value));
  });
  var list = $("log");
  function describe2(entry) {
    const details = [];
    if (entry.dice) details.push(entry.dice);
    if (entry.faces?.length && !entry.real) details.push(`rolled ${entry.faces.join(", ")}`);
    if (entry.mode) details.push(entry.mode);
    if (entry.real) details.push("real dice");
    if (entry.secret) details.push("secret");
    return details.join(", ");
  }
  function natural(entry) {
    if (entry.natural === 20) return make("strong", { className: "natural-20", textContent: "Natural 20!" });
    if (entry.natural === 1) return make("strong", { className: "natural-1", textContent: "Natural 1" });
    return "";
  }
  function drawEntry2(entry) {
    const time = new Date(entry.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const item2 = make("li");
    item2.classList.toggle("secret", !!entry.secret);
    if (entry.kind === "health") {
      item2.append(make("span", { className: "log-text" }, entry.text, make("small", {}, time)));
      return item2;
    }
    item2.append(
      make(
        "span",
        { className: "log-text" },
        entry.text || entry.who,
        " ",
        natural(entry),
        make("small", {}, [entry.text ? entry.who : "", describe2(entry), time].filter(Boolean).join(", "))
      ),
      make("b", { textContent: String(entry.total) })
    );
    if (game.dm && entry.total > 0 && entry.dice && !/^1?d20\b/i.test(entry.dice)) {
      const give = (label, amount) => make("button", {
        textContent: label,
        title: `Deal ${amount} damage to the selected tokens`,
        onclick: () => hurtTokens(selectedTokens(), amount)
      });
      const buttons = make("div", { className: "log-damage" }, give("Damage", entry.total), give("Half", Math.floor(entry.total / 2)));
      buttons.hidden = selectedTokens().length === 0;
      item2.append(buttons);
    }
    return item2;
  }
  function drawLog() {
    $("no-log").hidden = game.log.length > 0;
    list.replaceChildren(...[...game.log].reverse().map(drawEntry2));
  }
  on("selection", () => {
    placeToasts();
    const none = selectedTokens().length === 0;
    for (const buttons of list.querySelectorAll(".log-damage")) buttons.hidden = none;
  });
  on("log", (message) => {
    if (message?.type !== "log") return drawLog();
    $("no-log").hidden = true;
    list.prepend(drawEntry2(message.entry));
    while (list.children.length > 200) list.lastChild.remove();
    popUp(message.entry);
  });
  function popUp(entry) {
    if (list.offsetParent) return;
    if (entry.kind === "health") return toast(entry.text);
    toast(
      make("b", { textContent: String(entry.total) }),
      make("span", {}, entry.text || `${entry.who} rolled${entry.dice ? ` ${entry.dice}` : ""}`, " ", natural(entry))
    );
  }

  // web/src/maps.ts
  var list2 = $("map-list");
  var nameInput3 = $("map-name");
  var newName = $("new-map-name");
  var settings = $("map-settings");
  var nameOf = (id) => game.maps.find((map) => map.id === id)?.name ?? "";
  function draw6() {
    if (!game.dm) return;
    const here = game.map.id;
    refill(list2, game.maps.map(({ id, name, party }) => {
      const notes = [party.join(", "), id === here ? "you are here" : ""];
      const open2 = make("button", {
        className: "mob",
        disabled: id === here,
        onclick: () => change({ type: "viewMap", id })
      }, make("span", { className: "mob-name" }, name, make("small", {}, notes.filter(Boolean).join(", "))));
      open2.title = "Look at this map yourself";
      open2.dataset.key = `open ${id}`;
      const item2 = make("li", {}, open2);
      item2.classList.toggle("current", id === here);
      if (id !== game.live || game.maps.some((map) => map.id !== id && map.party.length)) {
        const show2 = make("button", { textContent: "Take everybody", onclick: () => takePlayers(id) });
        show2.dataset.key = `show ${id}`;
        show2.setAttribute("aria-label", `Take the players to ${name}`);
        item2.append(show2);
      }
      return item2;
    }));
    if (document.activeElement !== nameInput3) nameInput3.value = nameOf(here);
    $("delete-map").hidden = here === game.live || !!game.maps.find((map) => map.id === here)?.party.length;
    const away = game.maps.filter((map) => map.id !== here && map.party.length);
    const nobodyHere = !game.maps.find((map) => map.id === here)?.party.length;
    $("elsewhere").hidden = away.length === 0 && here === game.live;
    $("elsewhere-text").textContent = (nobodyHere ? `You\u2019re preparing \u201C${nameOf(here)}\u201D. ` : "") + (away.length ? "" : `New players start on \u201C${nameOf(game.live)}\u201D.`) + away.map((map) => `${map.party.join(" and ")} ${map.party.length > 1 ? "are" : "is"} on \u201C${map.name}\u201D.`).join(" ");
    refill($("elsewhere-buttons"), [
      ...(away.length ? away : game.maps.filter((map) => map.id === game.live && map.id !== here)).map((map) => {
        const go = make("button", {
          textContent: away.length > 1 ? `Go to \u201C${map.name}\u201D` : "Go there",
          onclick: () => change({ type: "viewMap", id: map.id })
        });
        go.dataset.key = map.id;
        return go;
      }),
      make("button", { textContent: "Take everybody here", className: "primary", onclick: () => takePlayers(here) })
    ]);
  }
  function takePlayers(id) {
    settings.open = false;
    change({ type: "showMap", id });
  }
  $("new-map").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!newName.value.trim()) return;
    change({ type: "addMap", name: newName.value });
    newName.value = "";
  });
  nameInput3.onchange = () => {
    if (nameInput3.value.trim()) change({ type: "renameMap", id: game.map.id, name: nameInput3.value });
  };
  nameInput3.onblur = () => setTimeout(draw6);
  $("delete-map").onclick = () => {
    if (confirm(`Delete \u201C${nameOf(game.map.id)}\u201D and all the monsters on it?`)) {
      change({ type: "deleteMap", id: game.map.id });
    }
  };
  document.addEventListener("pointerdown", (event) => {
    if (settings.open && !settings.contains(event.target)) settings.open = false;
  });
  on("maps", draw6);
  on("map", draw6);
  var undoButton = $("undo");
  undoButton.onclick = () => change({ type: "undo" });
  on("undo", () => {
    undoButton.disabled = !game.undo;
    undoButton.title = game.undo ? `Undo: ${game.undo} (Ctrl+Z)` : "Nothing to undo";
  });
  document.addEventListener("keydown", (event) => {
    const typing = event.target.closest("input, textarea, select");
    if (!game.dm || typing || event.key !== "z" || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    change({ type: "undo" });
  });
  on("code", () => {
    $("player-code").textContent = game.code;
  });
  $("copy-code").onclick = async () => {
    const text2 = `${location.origin}
Code: ${game.code}`;
    try {
      await navigator.clipboard.writeText(text2);
      $("copy-code").textContent = "Copied";
      setTimeout(() => {
        $("copy-code").textContent = "Copy the address and code";
      }, 2e3);
    } catch {
      prompt("Copy this:", text2.replace("\n", "  "));
    }
  };
  $("new-code").onclick = () => {
    if (confirm("Make a new player code? Everybody has to type the new one next time they join.")) {
      change({ type: "newCode" });
    }
  };

  // web/src/main.ts
  var codeForm = $("join-form");
  var codeInput = $("code");
  var whoForm = $("who-form");
  var newName2 = $("new-name");
  function remember(values) {
    try {
      if (values) localStorage.setItem("seat", JSON.stringify(values));
      else localStorage.removeItem("seat");
    } catch {
    }
  }
  function remembered() {
    try {
      return JSON.parse(localStorage.getItem("seat") ?? "null");
    } catch {
      return null;
    }
  }
  codeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    $("join-error").textContent = "";
    join(codeInput.value.trim().toLowerCase(), remembered()?.personId ?? "");
  });
  on("refused", () => {
    showOnly("join");
    codeForm.hidden = false;
    whoForm.hidden = true;
    $("join-error").textContent = "That code doesn\u2019t match. Check it with your DM.";
  });
  on("whoAreYou", (message) => {
    if (message?.type !== "whoAreYou") return;
    showOnly("join");
    codeForm.hidden = true;
    whoForm.hidden = false;
    $("known-people").hidden = message.people.length === 0;
    $("people").replaceChildren(...message.people.map((person) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = person.name;
      button.onclick = () => sayWho({ personId: person.id });
      return button;
    }));
  });
  whoForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (newName2.value.trim()) sayWho({ name: newName2.value.trim() });
  });
  function showOnly(part) {
    $("join").hidden = part !== "join";
    $("table").hidden = part !== "table";
  }
  on("online", () => {
    document.body.dataset.role = game.dm ? "dm" : "player";
    showOnly("table");
    $("status").textContent = "";
    remember({ code: roomCode(), personId: game.personId });
  });
  on("offline", () => {
    const message = "Connection lost. Trying again\u2026";
    $("status").textContent = message;
    if (!$("join").hidden) $("join-error").textContent = message;
  });
  on("players", () => {
    const me = game.dm ? "DM" : game.people.find((person) => person.id === game.personId)?.name;
    $("players").textContent = `At the table: ${game.online.map((name) => name === me ? `${name} (you)` : name).join(", ")}`;
  });
  $("leave").onclick = () => {
    remember(null);
    location.reload();
  };
  for (const button of document.querySelectorAll("nav [data-show]")) {
    button.onclick = () => {
      document.body.dataset.view = button.dataset.show;
    };
  }
  var seat = remembered();
  if (seat?.code) join(seat.code, seat.personId);
})();
