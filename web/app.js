"use strict";
(() => {
  // web/src/dom.ts
  function $(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error(`There is no element with id "${id}"`);
    return element;
  }

  // web/src/net.ts
  var game = {
    you: "",
    // this browser tab
    personId: "",
    // which person you are, or empty for the DM
    dm: false,
    map: { cols: 30, rows: 19, floor: [], image: null, vision: false, sight: null },
    tokens: {},
    characters: {},
    combat: null,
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
        const { you, personId, dm, map, tokens, characters, combat } = message;
        Object.assign(game, { you, personId, dm, map, tokens, characters, combat });
        login = { ...login, personId, name: "" };
        waiting.clear();
        tell("online");
        for (const topic of ["map", "characters", "tokens", "combat"]) tell(topic, message);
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
      case "combat":
        game.combat = message.combat;
        tell("combat", message);
        break;
      case "added":
        if (message.collection === "tokens") game.tokens[message.item.id] = message.item;
        else game.characters[message.item.id] = message.item;
        tell(message.collection, message);
        break;
      case "updated": {
        const item = game[message.collection][message.id];
        for (const [field, value] of Object.entries(message.fields)) {
          const key = fieldKey(message.id, field);
          const count = waiting.get(key) ?? 0;
          if (message.by === game.you && count > 0) waiting.set(key, count - 1);
          if (waiting.get(key)) continue;
          waiting.delete(key);
          if (item) Object.assign(item, { [field]: value });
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
  sheet.innerHTML = `<fieldset id="sheet-fields">
  <label class="dm-only">Played by<select id="owner"></select></label>
  <div class="name-row">${textField("name", "Name")}</div>
  <div class="row">${textField("className", "Class")}${textField("species", "Species")}</div>
  <div class="row">${textField("background", "Background")}${numberField("level", "Level", 1, 20)}</div>

  <div class="hit-points">
    <div class="hp-fields">
      ${numberField("hp", "Hit points", 0, 999)}
      ${numberField("maxHp", "Maximum", 1, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="hp-amount" type="number" inputmode="numeric" min="0" max="999" value="1"></label>
      <button type="button" id="damage">Damage</button>
      <button type="button" id="heal">Heal</button>
    </div>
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

  <h2>Abilities</h2>
  <div class="abilities">
    ${Object.entries(ABILITIES).map(([key, name]) => `
      <div>
        <b>${name}</b>
        <output data-mod="${key}"></output>
        <input type="number" inputmode="numeric" data-field="${key}" min="1" max="30" aria-label="${name} score">
        <button type="button" class="mark" data-save="${key}"><span>Save</span><output></output></button>
      </div>`).join("")}
  </div>

  <h2>Skills</h2>
  <p class="hint">Tap a skill once for proficiency, twice for expertise. Passive Perception <output data-show="passive"></output></p>
  <div class="skills">
    ${Object.entries(SKILLS).map(([name, ability]) => `
      <button type="button" class="mark" data-skill="${name}">
        <span>${name} <small>${ABILITIES[ability].slice(0, 3)}</small></span><output></output>
      </button>`).join("")}
  </div>

  ${Object.entries(LONG_TEXT).map(([key, label]) => `<label class="long">${label}<textarea data-field="${key}" rows="4"></textarea></label>`).join("")}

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
  function draw() {
    const list = Object.values(game.characters);
    if (!game.characters[current]) {
      current = (list.find((item) => item.ownerId === game.personId) ?? list[0])?.id ?? "";
    }
    const c = game.characters[current];
    picker.replaceChildren(...list.map((item) => new Option(pickerLabel(item), item.id)));
    picker.hidden = !list.length;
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
    for (const key of ABILITY_KEYS) {
      find(`[data-mod="${key}"]`).textContent = signed(modifier(c[key]));
      const save2 = find(`[data-save="${key}"]`);
      mark(save2, c.saves.includes(key) ? "proficient" : "none", saveBonus(c, key), `${ABILITIES[key]} save`);
    }
    for (const name of Object.keys(SKILLS)) {
      const level = c.expertise.includes(name) ? "expertise" : c.skills.includes(name) ? "proficient" : "none";
      mark(find(`[data-skill="${name}"]`), level, skillBonus(c, name), name);
    }
    const show = {
      initiative: signed(modifier(c.dex)),
      proficiency: signed(proficiency(c.level)),
      passive: 10 + skillBonus(c, "Perception")
    };
    for (const [key, value] of Object.entries(show)) {
      find(`[data-show="${key}"]`).textContent = String(value);
    }
    const onMap = Object.values(game.tokens).some((t) => t.characterId === c.id);
    putOnMap.disabled = onMap;
    putOnMap.textContent = onMap ? "Already on the map" : "Put on the map";
  }
  function mark(button, level, bonus, name) {
    button.dataset.level = level;
    button.querySelector("output").textContent = signed(bonus);
    button.setAttribute("aria-label", `${name} ${signed(bonus)}, ${level === "none" ? "not proficient" : level}`);
  }
  function save(fields2) {
    change({ type: "update", collection: "characters", id: current, fields: fields2 });
    draw();
  }
  sheet.addEventListener("submit", (event) => event.preventDefault());
  sheet.addEventListener("input", (event) => {
    const input = event.target;
    const { field } = input.dataset;
    if (!field) return;
    if (input.type === "checkbox") return save({ [field]: input.checked });
    const isNumber = input.type === "number";
    if (isNumber && (input.value === "" || !input.checkValidity())) return;
    save({ [field]: isNumber ? Number(input.value) : input.value });
  });
  sheet.addEventListener("focusout", () => setTimeout(draw));
  sheet.addEventListener("click", (event) => {
    const button = event.target.closest(".mark");
    if (!button) return;
    const c = game.characters[current];
    const without = (list, item) => list.filter((other) => other !== item);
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
  var amount = () => Math.max(0, Math.round(Number(amountInput.value) || 0));
  $("damage").onclick = () => save({ hp: Math.max(0, game.characters[current].hp - amount()) });
  $("heal").onclick = () => {
    const { hp, maxHp } = game.characters[current];
    save({ hp: Math.max(hp, Math.min(maxHp, hp + amount())) });
  };
  $("new-character").onclick = () => change({ type: "add", collection: "characters", fields: {} });
  ownerSelect.onchange = () => save({ ownerId: ownerSelect.value });
  picker.onchange = () => {
    current = picker.value;
    draw();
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
    document.body.dataset.view = "characters";
    draw();
  }
  on("characters", (message) => {
    if (message?.type === "added" && message.collection === "characters" && message.by === game.you) current = message.item.id;
    draw();
  });
  on("tokens", draw);
  on("players", draw);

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
        rules.onEmptyClick();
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
      const amount2 = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
      const tiny = Math.abs(amount2) < 50;
      const speed = !tiny ? 18e-4 : event.ctrlKey ? 0.015 : 5e-3;
      zoomTo(exact * Math.exp(-amount2 * speed), event.clientX, event.clientY);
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
      const view = scroller.getBoundingClientRect();
      zoomTo(rules.getCell() * factor, view.left + view.width / 2, view.top + view.height / 2);
    }
    $("zoom-in").onclick = () => zoomButton(1.25);
    $("zoom-out").onclick = () => zoomButton(0.8);
    let shown = false;
    function showWholeMap(cols, rows) {
      if (shown || !scroller.clientWidth) return;
      shown = true;
      const fits = Math.min((scroller.clientWidth - 40) / cols, (scroller.clientHeight - 40) / rows);
      exact = Math.floor(Math.max(26, Math.min(48, fits)));
      rules.setCell(exact);
      scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
    }
    return { showWholeMap };
  }

  // web/src/movement.ts
  var FEET = 5;
  var inFight = (token) => !!game.combat?.order.some((entry) => entry.tokenId === token.id);
  var isTheirTurn = (token) => game.combat?.turnOf === token.id;
  function feetLeft(token) {
    const character = game.characters[token.characterId];
    if (!character) return null;
    if (!game.combat || !isTheirTurn(token)) return character.speed;
    return Math.max(0, character.speed + game.combat.dashed - game.combat.moved);
  }
  var canMoveNow = (token) => canEditToken(token) && (game.dm || !inFight(token) || isTheirTurn(token));
  var moveLimit = (token) => !game.dm && inFight(token) ? feetLeft(token) ?? 0 : Infinity;
  function walkableFrom(token) {
    const { cols, rows, floor, image, sight } = game.map;
    const open = new Set(floor);
    const isOpen = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && (image ? sight?.[y][x] !== "0" : open.has(`${x},${y}`));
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

  // web/src/map.ts
  var board = $("board");
  var canvas = $("grid");
  var reachCanvas = $("reach");
  var visionBox = $("vision");
  var layer = $("tokens");
  var nameInput = $("token-name");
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
    const open = [...floor].map((key) => key.split(",").map(Number)).filter(([x, y]) => x < cols && y < rows);
    for (const [x, y] of open) {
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
    for (const [x, y] of open) {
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
    const words = name.trim().split(/\s+/);
    const last = words[words.length - 1];
    return ((words[0]?.[0] ?? "?") + (words.length > 1 ? last.slice(0, 2).replace(/\D.*/, last[0]) : "")).toUpperCase();
  }
  function drawTokens() {
    for (const id of selection) if (!game.tokens[id]) selection.delete(id);
    selected = selection.size === 1 ? [...selection][0] : "";
    for (const el of [...layer.children]) if (!game.tokens[el.dataset.id]) el.remove();
    for (const token of Object.values(game.tokens)) {
      let el = layer.querySelector(`[data-id="${token.id}"]`);
      if (!el) {
        el = document.createElement("button");
        el.className = "token";
        el.dataset.id = token.id;
        el.append(document.createElement("span"), document.createElement("small"), document.createElement("i"));
        layer.append(el);
      }
      const character = game.characters[token.characterId];
      const name = character?.name || token.name;
      const [face, label, hp] = [...el.children];
      face.textContent = initials(name);
      label.textContent = name;
      hp.hidden = !character;
      if (character) hp.style.setProperty("--hp", String(Math.min(1, character.hp / character.maxHp)));
      el.setAttribute("aria-label", name + (character ? `, ${character.hp} of ${character.maxHp} hit points` : "") + (token.hidden ? ", hidden from players" : ""));
      el.classList.toggle("ghost", token.hidden);
      el.classList.toggle("mine", !game.dm && canEditToken(token));
      el.classList.toggle("selected", selection.has(token.id));
      el.classList.toggle("named", token.id === selected);
      el.classList.toggle("down", !!character && character.hp === 0);
      el.style.setProperty("--color", token.color);
      el.style.setProperty("--size", String(token.size));
      el.classList.toggle("turn", game.combat?.turnOf === token.id);
      const square = `${token.x},${token.y}`;
      if (drag?.id !== token.id) {
        el.classList.toggle("glide", !!el.dataset.square && el.dataset.square !== square);
        el.dataset.square = square;
        place(el, token.x * cell, token.y * cell);
      }
    }
    drawTokenBar();
    drawGroupBar();
    drawReach();
    drawDarkHint();
  }
  function drawDarkHint() {
    $("in-the-dark").hidden = game.dm || !game.map.vision || Object.values(game.tokens).some(canEditToken);
  }
  function showToken(id) {
    document.body.dataset.view = "map";
    selectOnly([id]);
    layer.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  }
  var place = (el, left, top) => {
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };
  function drawTokenBar() {
    const token = game.tokens[selected];
    const character = token && game.characters[token.characterId];
    const mine = !!token && canEditToken(token);
    $("token-bar").hidden = !mine && !character;
    if (!token) return;
    $("toggle-hidden").textContent = token.hidden ? "Reveal to players" : "Hide from players";
    nameInput.closest("label").hidden = !game.dm || !!character?.ownerId;
    sizeInput.closest("label").hidden = !mine;
    colorInput.closest("label").hidden = !mine;
    $("remove-token").hidden = !mine;
    $("open-sheet").hidden = !character;
    if (document.activeElement !== nameInput) nameInput.value = token.name;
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
  function selectOnly(ids) {
    selection.clear();
    for (const id of ids) selection.add(id);
    drawTokens();
  }
  var isAdding = (event) => game.dm && (event.shiftKey || event.ctrlKey || event.metaKey);
  var updateToken = (id, fields2) => change({ type: "update", collection: "tokens", id, fields: fields2 });
  var tokenAt = (event) => event.target.closest(".token");
  function squareAt(event) {
    const box = board.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(game.map.cols - 1, Math.floor((event.clientX - box.left) / cell))),
      y: Math.max(0, Math.min(game.map.rows - 1, Math.floor((event.clientY - box.top) / cell)))
    };
  }
  layer.addEventListener("pointerdown", (event) => {
    const el = tokenAt(event);
    if (!el || tool !== "move" || event.button !== 0 || isAdding(event)) return;
    const token = game.tokens[el.dataset.id];
    if (!canMoveNow(token)) return;
    justDragged = false;
    drag = {
      id: token.id,
      el,
      pointer: event.pointerId,
      grabX: event.clientX - token.x * cell,
      grabY: event.clientY - token.y * cell,
      x: token.x,
      y: token.y,
      allowed: true,
      walkable: walkableFrom(token)
    };
    el.setPointerCapture(event.pointerId);
    if (!selection.has(token.id)) selectOnly([token.id]);
  });
  layer.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const token = game.tokens[drag.id];
    if (!token) {
      drag = null;
      return;
    }
    const left = event.clientX - drag.grabX;
    const top = event.clientY - drag.grabY;
    place(drag.el, left, top);
    justDragged = true;
    const x = Math.max(0, Math.min(game.map.cols - token.size, Math.round(left / cell)));
    const y = Math.max(0, Math.min(game.map.rows - token.size, Math.round(top / cell)));
    const feet = game.dm ? FEET * Math.max(Math.abs(x - token.x), Math.abs(y - token.y)) : drag.walkable.get(`${x},${y}`);
    const limit2 = moveLimit(token);
    Object.assign(drag, { x, y, allowed: feet !== void 0 && feet <= limit2 });
    drag.el.classList.toggle("blocked", !drag.allowed);
    if (feet === void 0) drag.el.dataset.feet = "Can\u2019t get there";
    else if (feet > limit2) drag.el.dataset.feet = `${feet} ft is too far`;
    else drag.el.dataset.feet = `${feet} ft`;
  });
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { id, el, x, y, allowed } = drag;
    const token = game.tokens[id];
    delete el.dataset.feet;
    el.classList.remove("blocked");
    delete el.dataset.square;
    drag = null;
    if (token && allowed && event.type === "pointerup" && (x !== token.x || y !== token.y)) {
      updateToken(id, { x, y });
    }
    drawTokens();
  }
  layer.addEventListener("pointerup", endDrag);
  layer.addEventListener("pointercancel", endDrag);
  layer.addEventListener("click", (event) => {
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
  var STEPS = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1]
  };
  layer.addEventListener("keydown", (event) => {
    const token = game.tokens[tokenAt(event)?.dataset.id ?? ""];
    const step = STEPS[event.key];
    if (!token || !step || !canMoveNow(token)) return;
    event.preventDefault();
    const x = Math.max(0, token.x + step[0]);
    const y = Math.max(0, token.y + step[1]);
    if (!game.dm && (walkableFrom(token).get(`${x},${y}`) ?? Infinity) > moveLimit(token)) return;
    updateToken(token.id, { x, y });
  });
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
    onEmptyClick: () => selectOnly([]),
    onBox(left, top, right, bottom) {
      for (const { id, x, y, size } of Object.values(game.tokens)) {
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
  function freeSquare() {
    const view = $("scroller").getBoundingClientRect();
    const middle = squareAt({ clientX: view.left + view.width / 2, clientY: view.top + view.height / 2 });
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
  $("add-token").onclick = () => {
    const count = Object.values(game.tokens).filter((t) => !t.characterId).length;
    addToken({ name: `Monster ${count + 1}`, color: "#b3362b" });
  };
  nameInput.oninput = () => updateToken(selected, { name: nameInput.value });
  sizeInput.onchange = () => updateToken(selected, { size: Number(sizeInput.value) });
  colorInput.oninput = () => updateToken(selected, { color: colorInput.value });
  $("toggle-hidden").onclick = () => {
    const token = game.tokens[selected];
    updateToken(selected, { hidden: !token.hidden });
  };
  $("remove-token").onclick = () => change({ type: "remove", collection: "tokens", id: selected });
  $("open-sheet").onclick = () => openCharacter(game.tokens[selected].characterId);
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
        headers: { "X-Room-Code": roomCode() },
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
    camera.showWholeMap(game.map.cols, game.map.rows);
  });
  on("tokens", (message) => {
    if (message?.type === "added" && message.collection === "tokens" && message.by === game.you) {
      return selectOnly([message.item.id]);
    }
    drawTokens();
  });
  on("characters", drawTokens);
  on("combat", drawTokens);

  // web/src/turns.ts
  var order = $("order");
  var startButton = $("start-combat");
  var nextButton = $("next-turn");
  var dashButton = $("dash");
  function draw2() {
    const { combat } = game;
    $("turns").hidden = !combat;
    startButton.hidden = !!combat;
    startButton.disabled = Object.keys(game.tokens).length === 0;
    document.title = "D&D table";
    if (!combat) return;
    const token = game.tokens[combat.turnOf];
    const entry = combat.order.find((item) => item.tokenId === combat.turnOf);
    const mine = !!token && canEditToken(token);
    const feet = token ? feetLeft(token) : null;
    let text = `Round ${combat.round}. `;
    if (!entry) text += "Waiting for the DM.";
    else if (mine && !game.dm) text += `Your turn, ${entry.name}!`;
    else text += `${entry.name}\u2019s turn.`;
    if (entry && feet !== null) text += ` ${feet} ft of movement left.`;
    $("turn-text").textContent = text;
    if (mine && !game.dm) document.title = "Your turn!";
    nextButton.hidden = !mine;
    nextButton.textContent = game.dm ? "Next turn" : "End my turn";
    dashButton.hidden = !mine || feet === null;
    if (!(document.activeElement instanceof HTMLInputElement && order.contains(document.activeElement))) {
      order.replaceChildren(...combat.order.map(drawEntry));
    }
  }
  function drawEntry(entry) {
    const item = document.createElement("li");
    item.classList.toggle("current", entry.tokenId === game.combat?.turnOf);
    item.classList.toggle("ghost", !!game.tokens[entry.tokenId]?.hidden);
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
      input.onblur = () => setTimeout(draw2);
      item.append(input);
    } else {
      const number = document.createElement("span");
      number.textContent = String(entry.initiative);
      item.append(number);
    }
    const name = document.createElement("button");
    name.textContent = entry.name;
    name.disabled = !game.tokens[entry.tokenId];
    name.onclick = () => showToken(entry.tokenId);
    item.append(name);
    if (game.dm) {
      const leave = document.createElement("button");
      leave.textContent = "\xD7";
      leave.setAttribute("aria-label", `Take ${entry.name} out of the fight`);
      leave.onclick = () => change({ type: "leaveCombat", id: entry.tokenId });
      item.append(leave);
    }
    return item;
  }
  startButton.onclick = () => change({ type: "startCombat" });
  $("end-combat").onclick = () => change({ type: "endCombat" });
  nextButton.onclick = () => change({ type: "nextTurn", id: game.combat?.turnOf ?? "" });
  dashButton.onclick = () => change({ type: "dash", id: game.combat?.turnOf ?? "" });
  for (const topic of ["combat", "tokens", "characters"]) on(topic, draw2);

  // web/src/main.ts
  var codeForm = $("join-form");
  var codeInput = $("code");
  var whoForm = $("who-form");
  var newName = $("new-name");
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
    if (newName.value.trim()) sayWho({ name: newName.value.trim() });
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsic3JjL2RvbS50cyIsICJzcmMvbmV0LnRzIiwgInNyYy9zaGVldC50cyIsICJzcmMvY2FtZXJhLnRzIiwgInNyYy9tb3ZlbWVudC50cyIsICJzcmMvbWFwLnRzIiwgInNyYy90dXJucy50cyIsICJzcmMvbWFpbi50cyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiLy8gRmluZCBhbiBlbGVtZW50IGJ5IGl0cyBpZCwgYW5kIHNheSB3aGF0IGtpbmQgaXQgaXM6ICAkPEhUTUxJbnB1dEVsZW1lbnQ+KCdjb2xzJylcbmV4cG9ydCBmdW5jdGlvbiAkPFQgZXh0ZW5kcyBIVE1MRWxlbWVudCA9IEhUTUxFbGVtZW50PihpZDogc3RyaW5nKTogVCB7XG4gIGNvbnN0IGVsZW1lbnQgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZChpZCk7XG4gIGlmICghZWxlbWVudCkgdGhyb3cgbmV3IEVycm9yKGBUaGVyZSBpcyBubyBlbGVtZW50IHdpdGggaWQgXCIke2lkfVwiYCk7XG4gIHJldHVybiBlbGVtZW50IGFzIFQ7XG59XG4iLCAiLy8gVGhlIGJyb3dzZXIncyBjb3B5IG9mIHRoZSBnYW1lLCBhbmQgaXRzIGNvbm5lY3Rpb24gdG8gdGhlIHNlcnZlci5cbi8vXG4vLyAgIGdhbWUgICAgICAgICAgICAgICB3aGF0IGV2ZXJ5b25lIHNlZXMgcmlnaHQgbm93XG4vLyAgIG9uKCd0b2tlbnMnLCBmbikgICBydW4gZm4gd2hlbiB0b2tlbnMgY2hhbmdlICgnY2hhcmFjdGVycycsICdtYXAnLCAuLi4pXG4vLyAgIGNoYW5nZSh7Li4ufSkgICAgICBhc2sgdGhlIHNlcnZlciB0byBjaGFuZ2Ugc29tZXRoaW5nXG5cbmltcG9ydCB0eXBlIHsgQ2hhcmFjdGVyLCBDbGllbnRNZXNzYWdlLCBDb21iYXQsIEdhbWVNYXAsIFBlcnNvbiwgU2VydmVyTWVzc2FnZSwgVG9rZW4gfSBmcm9tICcuL3R5cGVzJztcblxuZXhwb3J0IGNvbnN0IGdhbWUgPSB7XG4gIHlvdTogJycsICAgICAgICAvLyB0aGlzIGJyb3dzZXIgdGFiXG4gIHBlcnNvbklkOiAnJywgICAvLyB3aGljaCBwZXJzb24geW91IGFyZSwgb3IgZW1wdHkgZm9yIHRoZSBETVxuICBkbTogZmFsc2UsXG4gIG1hcDogeyBjb2xzOiAzMCwgcm93czogMTksIGZsb29yOiBbXSwgaW1hZ2U6IG51bGwsIHZpc2lvbjogZmFsc2UsIHNpZ2h0OiBudWxsIH0gYXMgR2FtZU1hcCxcbiAgdG9rZW5zOiB7fSBhcyBSZWNvcmQ8c3RyaW5nLCBUb2tlbj4sXG4gIGNoYXJhY3RlcnM6IHt9IGFzIFJlY29yZDxzdHJpbmcsIENoYXJhY3Rlcj4sXG4gIGNvbWJhdDogbnVsbCBhcyBDb21iYXQgfCBudWxsLFxuICBvbmxpbmU6IFtdIGFzIHN0cmluZ1tdLFxuICBwZW9wbGU6IFtdIGFzIFBlcnNvbltdLFxufTtcblxuLy8gVGhlIHNlcnZlciBjaGVja3MgdGhlc2UgcnVsZXMgdG9vLiBIZXJlIHRoZXkgb25seSBkZWNpZGUgd2hhdCB0byBzaG93LlxuZXhwb3J0IGNvbnN0IGNhbkVkaXRDaGFyYWN0ZXIgPSAoYzogQ2hhcmFjdGVyKSA9PlxuICBnYW1lLmRtIHx8IChjLm93bmVySWQgIT09ICcnICYmIGMub3duZXJJZCA9PT0gZ2FtZS5wZXJzb25JZCk7XG5leHBvcnQgZnVuY3Rpb24gY2FuRWRpdFRva2VuKHRva2VuOiBUb2tlbikge1xuICBjb25zdCBjaGFyYWN0ZXIgPSBnYW1lLmNoYXJhY3RlcnNbdG9rZW4uY2hhcmFjdGVySWRdO1xuICByZXR1cm4gZ2FtZS5kbSB8fCAoISFjaGFyYWN0ZXIgJiYgY2FuRWRpdENoYXJhY3RlcihjaGFyYWN0ZXIpKTtcbn1cblxudHlwZSBUb3BpYyA9ICdvbmxpbmUnIHwgJ29mZmxpbmUnIHwgJ3JlZnVzZWQnIHwgJ3dob0FyZVlvdScgfCAncGxheWVycycgfCAnbWFwJyB8ICdjb21iYXQnIHwgJ3Rva2VucycgfCAnY2hhcmFjdGVycyc7XG50eXBlIExpc3RlbmVyID0gKG1lc3NhZ2U/OiBTZXJ2ZXJNZXNzYWdlKSA9PiB2b2lkO1xuXG5jb25zdCBsaXN0ZW5lcnM6IFBhcnRpYWw8UmVjb3JkPFRvcGljLCBMaXN0ZW5lcltdPj4gPSB7fTtcbmV4cG9ydCBmdW5jdGlvbiBvbih0b3BpYzogVG9waWMsIGZuOiBMaXN0ZW5lcikgeyAobGlzdGVuZXJzW3RvcGljXSA/Pz0gW10pLnB1c2goZm4pOyB9XG5mdW5jdGlvbiB0ZWxsKHRvcGljOiBUb3BpYywgbWVzc2FnZT86IFNlcnZlck1lc3NhZ2UpIHtcbiAgZm9yIChjb25zdCBmbiBvZiBsaXN0ZW5lcnNbdG9waWNdID8/IFtdKSBmbihtZXNzYWdlKTtcbn1cblxuLy8gQ2hhbmdlcyB3ZSBzZW50IHRoYXQgdGhlIHNlcnZlciBoYXNuJ3QgY29uZmlybWVkIHlldCwgY291bnRlZCBwZXIgZmllbGQuXG4vLyBVbnRpbCBpdCBoYXMsIG91ciBvd24gdmFsdWUgaXMgdGhlIG5ld2VzdCBvbmUsIHNvIHdlIGlnbm9yZSBvbGRlciBuZXdzIGFib3V0XG4vLyB0aGF0IGZpZWxkLiBXaXRob3V0IHRoaXMsIHRhcHBpbmcgXCJEYW1hZ2VcIiBmYXN0IGNvdWxkIGxvc2UgYSB0YXAuXG5jb25zdCB3YWl0aW5nID0gbmV3IE1hcDxzdHJpbmcsIG51bWJlcj4oKTtcbmNvbnN0IGZpZWxkS2V5ID0gKGlkOiBzdHJpbmcsIGZpZWxkOiBzdHJpbmcpID0+IGAke2lkfS8ke2ZpZWxkfWA7XG5cbmxldCBzb2NrZXQ6IFdlYlNvY2tldCB8IG51bGwgPSBudWxsO1xubGV0IGxvZ2luID0geyBjb2RlOiAnJywgcGVyc29uSWQ6ICcnLCBuYW1lOiAnJyB9O1xuXG5leHBvcnQgY29uc3Qgcm9vbUNvZGUgPSAoKSA9PiBsb2dpbi5jb2RlO1xuXG5leHBvcnQgZnVuY3Rpb24gam9pbihjb2RlOiBzdHJpbmcsIHBlcnNvbklkOiBzdHJpbmcpIHtcbiAgbG9naW4gPSB7IGNvZGUsIHBlcnNvbklkLCBuYW1lOiAnJyB9O1xuICBjb25uZWN0KCk7XG59XG5cbi8vIEFuc3dlciB0aGUgc2VydmVyJ3MgXCJ3aG8gYXJlIHlvdT9cIiB3aXRoIGEga25vd24gcGVyc29uIG9yIGEgbmV3IG5hbWUuXG5leHBvcnQgZnVuY3Rpb24gc2F5V2hvKHdobzogeyBwZXJzb25JZD86IHN0cmluZzsgbmFtZT86IHN0cmluZyB9KSB7XG4gIGxvZ2luID0geyAuLi5sb2dpbiwgcGVyc29uSWQ6ICcnLCBuYW1lOiAnJywgLi4ud2hvIH07XG4gIHNlbmRMb2dpbigpO1xufVxuXG5mdW5jdGlvbiBzZW5kTG9naW4oKSB7XG4gIGlmIChzb2NrZXQ/LnJlYWR5U3RhdGUgPT09IFdlYlNvY2tldC5PUEVOKSBzb2NrZXQuc2VuZChKU09OLnN0cmluZ2lmeSh7IHR5cGU6ICdqb2luJywgLi4ubG9naW4gfSkpO1xufVxuXG5mdW5jdGlvbiBjb25uZWN0KCkge1xuICBjb25zdCBzZWN1cmUgPSBsb2NhdGlvbi5wcm90b2NvbCA9PT0gJ2h0dHBzOicgPyAnd3NzJyA6ICd3cyc7XG4gIGNvbnN0IHdzID0gbmV3IFdlYlNvY2tldChgJHtzZWN1cmV9Oi8vJHtsb2NhdGlvbi5ob3N0fS93c2ApO1xuICBzb2NrZXQgPSB3cztcbiAgd3Mub25vcGVuID0gc2VuZExvZ2luO1xuICB3cy5vbm1lc3NhZ2UgPSAoZXZlbnQpID0+IHJlY2VpdmUoSlNPTi5wYXJzZShldmVudC5kYXRhKSBhcyBTZXJ2ZXJNZXNzYWdlKTtcbiAgd3Mub25jbG9zZSA9IChldmVudCkgPT4ge1xuICAgIGlmIChldmVudC5jb2RlID09PSA0MDAxKSByZXR1cm4gdGVsbCgncmVmdXNlZCcpO1xuICAgIHRlbGwoJ29mZmxpbmUnKTtcbiAgICBzZXRUaW1lb3V0KGNvbm5lY3QsIDIwMDApOyAvLyBrZWVwIHRyeWluZyB1bnRpbCB0aGUgc2VydmVyIGlzIGJhY2tcbiAgfTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGNoYW5nZShtZXNzYWdlOiBDbGllbnRNZXNzYWdlKSB7XG4gIGlmIChzb2NrZXQ/LnJlYWR5U3RhdGUgIT09IFdlYlNvY2tldC5PUEVOKSByZXR1cm47XG4gIC8vIFVwZGF0ZSBvdXIgb3duIGNvcHkgYXQgb25jZSwgc28gdGhlIHBhZ2UgZmVlbHMgcXVpY2suXG4gIGlmIChtZXNzYWdlLnR5cGUgPT09ICd1cGRhdGUnKSB7XG4gICAgT2JqZWN0LmFzc2lnbihnYW1lW21lc3NhZ2UuY29sbGVjdGlvbl1bbWVzc2FnZS5pZF0gPz8ge30sIG1lc3NhZ2UuZmllbGRzKTtcbiAgICBmb3IgKGNvbnN0IGZpZWxkIG9mIE9iamVjdC5rZXlzKG1lc3NhZ2UuZmllbGRzKSkge1xuICAgICAgY29uc3Qga2V5ID0gZmllbGRLZXkobWVzc2FnZS5pZCwgZmllbGQpO1xuICAgICAgd2FpdGluZy5zZXQoa2V5LCAod2FpdGluZy5nZXQoa2V5KSA/PyAwKSArIDEpO1xuICAgIH1cbiAgfVxuICBzb2NrZXQuc2VuZChKU09OLnN0cmluZ2lmeShtZXNzYWdlKSk7XG59XG5cbmZ1bmN0aW9uIHJlY2VpdmUobWVzc2FnZTogU2VydmVyTWVzc2FnZSkge1xuICBzd2l0Y2ggKG1lc3NhZ2UudHlwZSkge1xuICAgIGNhc2UgJ3dob0FyZVlvdSc6XG4gICAgICB0ZWxsKCd3aG9BcmVZb3UnLCBtZXNzYWdlKTtcbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ3dlbGNvbWUnOiB7XG4gICAgICBjb25zdCB7IHlvdSwgcGVyc29uSWQsIGRtLCBtYXAsIHRva2VucywgY2hhcmFjdGVycywgY29tYmF0IH0gPSBtZXNzYWdlO1xuICAgICAgT2JqZWN0LmFzc2lnbihnYW1lLCB7IHlvdSwgcGVyc29uSWQsIGRtLCBtYXAsIHRva2VucywgY2hhcmFjdGVycywgY29tYmF0IH0pO1xuICAgICAgbG9naW4gPSB7IC4uLmxvZ2luLCBwZXJzb25JZCwgbmFtZTogJycgfTsgLy8gc28gcmVjb25uZWN0aW5nIGlzIGF1dG9tYXRpY1xuICAgICAgd2FpdGluZy5jbGVhcigpO1xuICAgICAgdGVsbCgnb25saW5lJyk7XG4gICAgICBmb3IgKGNvbnN0IHRvcGljIG9mIFsnbWFwJywgJ2NoYXJhY3RlcnMnLCAndG9rZW5zJywgJ2NvbWJhdCddIGFzIGNvbnN0KSB0ZWxsKHRvcGljLCBtZXNzYWdlKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdwbGF5ZXJzJzpcbiAgICAgIGdhbWUub25saW5lID0gbWVzc2FnZS5vbmxpbmU7XG4gICAgICBnYW1lLnBlb3BsZSA9IG1lc3NhZ2UucGVvcGxlO1xuICAgICAgdGVsbCgncGxheWVycycsIG1lc3NhZ2UpO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAnbWFwJzpcbiAgICAgIGdhbWUubWFwID0gbWVzc2FnZS5tYXA7XG4gICAgICB0ZWxsKCdtYXAnLCBtZXNzYWdlKTtcbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ2NvbWJhdCc6XG4gICAgICBnYW1lLmNvbWJhdCA9IG1lc3NhZ2UuY29tYmF0O1xuICAgICAgdGVsbCgnY29tYmF0JywgbWVzc2FnZSk7XG4gICAgICBicmVhaztcbiAgICBjYXNlICdhZGRlZCc6XG4gICAgICBpZiAobWVzc2FnZS5jb2xsZWN0aW9uID09PSAndG9rZW5zJykgZ2FtZS50b2tlbnNbbWVzc2FnZS5pdGVtLmlkXSA9IG1lc3NhZ2UuaXRlbTtcbiAgICAgIGVsc2UgZ2FtZS5jaGFyYWN0ZXJzW21lc3NhZ2UuaXRlbS5pZF0gPSBtZXNzYWdlLml0ZW07XG4gICAgICB0ZWxsKG1lc3NhZ2UuY29sbGVjdGlvbiwgbWVzc2FnZSk7XG4gICAgICBicmVhaztcbiAgICBjYXNlICd1cGRhdGVkJzoge1xuICAgICAgY29uc3QgaXRlbSA9IGdhbWVbbWVzc2FnZS5jb2xsZWN0aW9uXVttZXNzYWdlLmlkXTtcbiAgICAgIGZvciAoY29uc3QgW2ZpZWxkLCB2YWx1ZV0gb2YgT2JqZWN0LmVudHJpZXMobWVzc2FnZS5maWVsZHMpKSB7XG4gICAgICAgIGNvbnN0IGtleSA9IGZpZWxkS2V5KG1lc3NhZ2UuaWQsIGZpZWxkKTtcbiAgICAgICAgY29uc3QgY291bnQgPSB3YWl0aW5nLmdldChrZXkpID8/IDA7XG4gICAgICAgIGlmIChtZXNzYWdlLmJ5ID09PSBnYW1lLnlvdSAmJiBjb3VudCA+IDApIHdhaXRpbmcuc2V0KGtleSwgY291bnQgLSAxKTtcbiAgICAgICAgaWYgKHdhaXRpbmcuZ2V0KGtleSkpIGNvbnRpbnVlOyAvLyBvdXIgbmV3ZXIgY2hhbmdlIGlzIHN0aWxsIG9uIGl0cyB3YXlcbiAgICAgICAgd2FpdGluZy5kZWxldGUoa2V5KTtcbiAgICAgICAgaWYgKGl0ZW0pIE9iamVjdC5hc3NpZ24oaXRlbSwgeyBbZmllbGRdOiB2YWx1ZSB9KTtcbiAgICAgIH1cbiAgICAgIHRlbGwobWVzc2FnZS5jb2xsZWN0aW9uLCBtZXNzYWdlKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdyZW1vdmVkJzpcbiAgICAgIGRlbGV0ZSBnYW1lW21lc3NhZ2UuY29sbGVjdGlvbl1bbWVzc2FnZS5pZF07XG4gICAgICB0ZWxsKG1lc3NhZ2UuY29sbGVjdGlvbiwgbWVzc2FnZSk7XG4gICAgICBicmVhaztcbiAgfVxufVxuIiwgIi8vIFRoZSBjaGFyYWN0ZXIgc2hlZXQuIEl0IGlzIGJ1aWx0IG9uY2UgZnJvbSB0aGUgbGlzdHMgYmVsb3csIHRoZW4gZmlsbGVkIGluLlxuLy8gQW55IGlucHV0IHdpdGggYSBkYXRhLWZpZWxkIGF0dHJpYnV0ZSBzYXZlcyBpdHNlbGYuXG5cbmltcG9ydCB7ICQgfSBmcm9tICcuL2RvbSc7XG5pbXBvcnQgdHlwZSB7IEFiaWxpdHksIENoYXJhY3RlciB9IGZyb20gJy4vdHlwZXMnO1xuaW1wb3J0IHsgZ2FtZSwgb24sIGNoYW5nZSwgY2FuRWRpdENoYXJhY3RlciB9IGZyb20gJy4vbmV0JztcbmltcG9ydCB7IGFkZFRva2VuIH0gZnJvbSAnLi9tYXAnO1xuXG5jb25zdCBzaGVldCA9ICQoJ3NoZWV0Jyk7XG5sZXQgY3VycmVudCA9ICcnOyAvLyBpZCBvZiB0aGUgb3BlbiBjaGFyYWN0ZXIsIG9yIGVtcHR5XG5cbmNvbnN0IEFCSUxJVElFUzogUmVjb3JkPEFiaWxpdHksIHN0cmluZz4gPSB7XG4gIHN0cjogJ1N0cmVuZ3RoJywgZGV4OiAnRGV4dGVyaXR5JywgY29uOiAnQ29uc3RpdHV0aW9uJyxcbiAgaW50OiAnSW50ZWxsaWdlbmNlJywgd2lzOiAnV2lzZG9tJywgY2hhOiAnQ2hhcmlzbWEnLFxufTtcbmNvbnN0IEFCSUxJVFlfS0VZUyA9IE9iamVjdC5rZXlzKEFCSUxJVElFUykgYXMgQWJpbGl0eVtdO1xuY29uc3QgU0tJTExTOiBSZWNvcmQ8c3RyaW5nLCBBYmlsaXR5PiA9IHtcbiAgQWNyb2JhdGljczogJ2RleCcsICdBbmltYWwgSGFuZGxpbmcnOiAnd2lzJywgQXJjYW5hOiAnaW50JywgQXRobGV0aWNzOiAnc3RyJyxcbiAgRGVjZXB0aW9uOiAnY2hhJywgSGlzdG9yeTogJ2ludCcsIEluc2lnaHQ6ICd3aXMnLCBJbnRpbWlkYXRpb246ICdjaGEnLFxuICBJbnZlc3RpZ2F0aW9uOiAnaW50JywgTWVkaWNpbmU6ICd3aXMnLCBOYXR1cmU6ICdpbnQnLCBQZXJjZXB0aW9uOiAnd2lzJyxcbiAgUGVyZm9ybWFuY2U6ICdjaGEnLCBQZXJzdWFzaW9uOiAnY2hhJywgUmVsaWdpb246ICdpbnQnLCAnU2xlaWdodCBvZiBIYW5kJzogJ2RleCcsXG4gIFN0ZWFsdGg6ICdkZXgnLCBTdXJ2aXZhbDogJ3dpcycsXG59O1xuY29uc3QgTE9OR19URVhUID0ge1xuICBhdHRhY2tzOiAnQXR0YWNrcycsIHNwZWxsczogJ1NwZWxscycsIGVxdWlwbWVudDogJ0VxdWlwbWVudCcsXG4gIGZlYXR1cmVzOiAnRmVhdHVyZXMgYW5kIHRyYWl0cycsIG5vdGVzOiAnTm90ZXMnLFxufTtcbmNvbnN0IFRPS0VOX0NPTE9SUyA9IFsnIzFmN2E1YycsICcjN2E0YTllJywgJyNiODg2MGInLCAnIzFkNWZhOCcsICcjYTg0NDZiJywgJyM0ZDViNjYnXTtcblxuLy8gLS0tLS0tLS0tLSBUaGUgcnVsZXMgLS0tLS0tLS0tLVxuXG5jb25zdCBtb2RpZmllciA9IChzY29yZTogbnVtYmVyKSA9PiBNYXRoLmZsb29yKChzY29yZSAtIDEwKSAvIDIpO1xuY29uc3QgcHJvZmljaWVuY3kgPSAobGV2ZWw6IG51bWJlcikgPT4gMiArIE1hdGguZmxvb3IoKGxldmVsIC0gMSkgLyA0KTtcbmNvbnN0IHNpZ25lZCA9IChuOiBudW1iZXIpID0+IChuIDwgMCA/IGBcdTIyMTIkey1ufWAgOiBgKyR7bn1gKTtcblxuZnVuY3Rpb24gc2tpbGxCb251cyhjOiBDaGFyYWN0ZXIsIHNraWxsOiBzdHJpbmcpIHtcbiAgY29uc3QgdGltZXMgPSBjLmV4cGVydGlzZS5pbmNsdWRlcyhza2lsbCkgPyAyIDogYy5za2lsbHMuaW5jbHVkZXMoc2tpbGwpID8gMSA6IDA7XG4gIHJldHVybiBtb2RpZmllcihjW1NLSUxMU1tza2lsbF1dKSArIHRpbWVzICogcHJvZmljaWVuY3koYy5sZXZlbCk7XG59XG5jb25zdCBzYXZlQm9udXMgPSAoYzogQ2hhcmFjdGVyLCBhYmlsaXR5OiBBYmlsaXR5KSA9PlxuICBtb2RpZmllcihjW2FiaWxpdHldKSArIChjLnNhdmVzLmluY2x1ZGVzKGFiaWxpdHkpID8gcHJvZmljaWVuY3koYy5sZXZlbCkgOiAwKTtcblxuLy8gLS0tLS0tLS0tLSBCdWlsZGluZyB0aGUgcGFnZSAtLS0tLS0tLS0tXG5cbmNvbnN0IHRleHRGaWVsZCA9IChrZXk6IGtleW9mIENoYXJhY3RlciwgbGFiZWw6IHN0cmluZykgPT4gYDxsYWJlbD4ke2xhYmVsfTxpbnB1dCBkYXRhLWZpZWxkPVwiJHtrZXl9XCIgbWF4bGVuZ3RoPVwiNjBcIj48L2xhYmVsPmA7XG5jb25zdCBudW1iZXJGaWVsZCA9IChrZXk6IGtleW9mIENoYXJhY3RlciwgbGFiZWw6IHN0cmluZywgbWluOiBudW1iZXIsIG1heDogbnVtYmVyKSA9PlxuICBgPGxhYmVsPiR7bGFiZWx9PGlucHV0IHR5cGU9XCJudW1iZXJcIiBpbnB1dG1vZGU9XCJudW1lcmljXCIgZGF0YS1maWVsZD1cIiR7a2V5fVwiIG1pbj1cIiR7bWlufVwiIG1heD1cIiR7bWF4fVwiPjwvbGFiZWw+YDtcblxuc2hlZXQuaW5uZXJIVE1MID0gYDxmaWVsZHNldCBpZD1cInNoZWV0LWZpZWxkc1wiPlxuICA8bGFiZWwgY2xhc3M9XCJkbS1vbmx5XCI+UGxheWVkIGJ5PHNlbGVjdCBpZD1cIm93bmVyXCI+PC9zZWxlY3Q+PC9sYWJlbD5cbiAgPGRpdiBjbGFzcz1cIm5hbWUtcm93XCI+JHt0ZXh0RmllbGQoJ25hbWUnLCAnTmFtZScpfTwvZGl2PlxuICA8ZGl2IGNsYXNzPVwicm93XCI+JHt0ZXh0RmllbGQoJ2NsYXNzTmFtZScsICdDbGFzcycpfSR7dGV4dEZpZWxkKCdzcGVjaWVzJywgJ1NwZWNpZXMnKX08L2Rpdj5cbiAgPGRpdiBjbGFzcz1cInJvd1wiPiR7dGV4dEZpZWxkKCdiYWNrZ3JvdW5kJywgJ0JhY2tncm91bmQnKX0ke251bWJlckZpZWxkKCdsZXZlbCcsICdMZXZlbCcsIDEsIDIwKX08L2Rpdj5cblxuICA8ZGl2IGNsYXNzPVwiaGl0LXBvaW50c1wiPlxuICAgIDxkaXYgY2xhc3M9XCJocC1maWVsZHNcIj5cbiAgICAgICR7bnVtYmVyRmllbGQoJ2hwJywgJ0hpdCBwb2ludHMnLCAwLCA5OTkpfVxuICAgICAgJHtudW1iZXJGaWVsZCgnbWF4SHAnLCAnTWF4aW11bScsIDEsIDk5OSl9XG4gICAgPC9kaXY+XG4gICAgPGRpdiBjbGFzcz1cImhwLWNoYW5nZVwiPlxuICAgICAgPGxhYmVsPkFtb3VudDxpbnB1dCBpZD1cImhwLWFtb3VudFwiIHR5cGU9XCJudW1iZXJcIiBpbnB1dG1vZGU9XCJudW1lcmljXCIgbWluPVwiMFwiIG1heD1cIjk5OVwiIHZhbHVlPVwiMVwiPjwvbGFiZWw+XG4gICAgICA8YnV0dG9uIHR5cGU9XCJidXR0b25cIiBpZD1cImRhbWFnZVwiPkRhbWFnZTwvYnV0dG9uPlxuICAgICAgPGJ1dHRvbiB0eXBlPVwiYnV0dG9uXCIgaWQ9XCJoZWFsXCI+SGVhbDwvYnV0dG9uPlxuICAgIDwvZGl2PlxuICA8L2Rpdj5cblxuICA8ZGl2IGNsYXNzPVwicm93IGZvdXJcIj5cbiAgICAke251bWJlckZpZWxkKCdhYycsICdBcm1vdXIgQ2xhc3MnLCAwLCA0MCl9XG4gICAgJHtudW1iZXJGaWVsZCgnc3BlZWQnLCAnU3BlZWQgKGZ0KScsIDAsIDIwMCl9XG4gICAgPHA+SW5pdGlhdGl2ZSA8b3V0cHV0IGRhdGEtc2hvdz1cImluaXRpYXRpdmVcIj48L291dHB1dD48L3A+XG4gICAgPHA+UHJvZmljaWVuY3kgPG91dHB1dCBkYXRhLXNob3c9XCJwcm9maWNpZW5jeVwiPjwvb3V0cHV0PjwvcD5cbiAgPC9kaXY+XG5cbiAgPGRpdiBjbGFzcz1cImNoZWNrc1wiPlxuICAgIDxsYWJlbCBjbGFzcz1cImNoZWNrXCI+PGlucHV0IHR5cGU9XCJjaGVja2JveFwiIGRhdGEtZmllbGQ9XCJkYXJrdmlzaW9uXCI+IERhcmt2aXNpb24gKDYwIGZ0KTwvbGFiZWw+XG4gICAgPGxhYmVsIGNsYXNzPVwiY2hlY2tcIj48aW5wdXQgdHlwZT1cImNoZWNrYm94XCIgZGF0YS1maWVsZD1cImxpZ2h0XCI+IENhcnJ5aW5nIGEgbGlnaHQgKDQwIGZ0KTwvbGFiZWw+XG4gIDwvZGl2PlxuXG4gIDxoMj5BYmlsaXRpZXM8L2gyPlxuICA8ZGl2IGNsYXNzPVwiYWJpbGl0aWVzXCI+XG4gICAgJHtPYmplY3QuZW50cmllcyhBQklMSVRJRVMpLm1hcCgoW2tleSwgbmFtZV0pID0+IGBcbiAgICAgIDxkaXY+XG4gICAgICAgIDxiPiR7bmFtZX08L2I+XG4gICAgICAgIDxvdXRwdXQgZGF0YS1tb2Q9XCIke2tleX1cIj48L291dHB1dD5cbiAgICAgICAgPGlucHV0IHR5cGU9XCJudW1iZXJcIiBpbnB1dG1vZGU9XCJudW1lcmljXCIgZGF0YS1maWVsZD1cIiR7a2V5fVwiIG1pbj1cIjFcIiBtYXg9XCIzMFwiIGFyaWEtbGFiZWw9XCIke25hbWV9IHNjb3JlXCI+XG4gICAgICAgIDxidXR0b24gdHlwZT1cImJ1dHRvblwiIGNsYXNzPVwibWFya1wiIGRhdGEtc2F2ZT1cIiR7a2V5fVwiPjxzcGFuPlNhdmU8L3NwYW4+PG91dHB1dD48L291dHB1dD48L2J1dHRvbj5cbiAgICAgIDwvZGl2PmApLmpvaW4oJycpfVxuICA8L2Rpdj5cblxuICA8aDI+U2tpbGxzPC9oMj5cbiAgPHAgY2xhc3M9XCJoaW50XCI+VGFwIGEgc2tpbGwgb25jZSBmb3IgcHJvZmljaWVuY3ksIHR3aWNlIGZvciBleHBlcnRpc2UuIFBhc3NpdmUgUGVyY2VwdGlvbiA8b3V0cHV0IGRhdGEtc2hvdz1cInBhc3NpdmVcIj48L291dHB1dD48L3A+XG4gIDxkaXYgY2xhc3M9XCJza2lsbHNcIj5cbiAgICAke09iamVjdC5lbnRyaWVzKFNLSUxMUykubWFwKChbbmFtZSwgYWJpbGl0eV0pID0+IGBcbiAgICAgIDxidXR0b24gdHlwZT1cImJ1dHRvblwiIGNsYXNzPVwibWFya1wiIGRhdGEtc2tpbGw9XCIke25hbWV9XCI+XG4gICAgICAgIDxzcGFuPiR7bmFtZX0gPHNtYWxsPiR7QUJJTElUSUVTW2FiaWxpdHldLnNsaWNlKDAsIDMpfTwvc21hbGw+PC9zcGFuPjxvdXRwdXQ+PC9vdXRwdXQ+XG4gICAgICA8L2J1dHRvbj5gKS5qb2luKCcnKX1cbiAgPC9kaXY+XG5cbiAgJHtPYmplY3QuZW50cmllcyhMT05HX1RFWFQpLm1hcCgoW2tleSwgbGFiZWxdKSA9PlxuICAgIGA8bGFiZWwgY2xhc3M9XCJsb25nXCI+JHtsYWJlbH08dGV4dGFyZWEgZGF0YS1maWVsZD1cIiR7a2V5fVwiIHJvd3M9XCI0XCI+PC90ZXh0YXJlYT48L2xhYmVsPmApLmpvaW4oJycpfVxuXG4gIDxkaXYgY2xhc3M9XCJzaGVldC1lbmRcIj5cbiAgICA8YnV0dG9uIHR5cGU9XCJidXR0b25cIiBpZD1cInB1dC1vbi1tYXBcIiBjbGFzcz1cInByaW1hcnlcIj5QdXQgb24gdGhlIG1hcDwvYnV0dG9uPlxuICAgIDxidXR0b24gdHlwZT1cImJ1dHRvblwiIGlkPVwiZGVsZXRlLWNoYXJhY3RlclwiPkRlbGV0ZSBjaGFyYWN0ZXI8L2J1dHRvbj5cbiAgPC9kaXY+XG48L2ZpZWxkc2V0PmA7XG5cbi8vIFRoZXNlIGV4aXN0IG5vdyB0aGF0IHRoZSBzaGVldCBpcyBidWlsdC5cbmNvbnN0IHBpY2tlciA9ICQ8SFRNTFNlbGVjdEVsZW1lbnQ+KCdjaGFyYWN0ZXItc2VsZWN0Jyk7XG5jb25zdCBwdXRPbk1hcCA9ICQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCdwdXQtb24tbWFwJyk7XG5jb25zdCBmaWVsZHMgPSAkPEhUTUxGaWVsZFNldEVsZW1lbnQ+KCdzaGVldC1maWVsZHMnKTtcbmNvbnN0IG93bmVyU2VsZWN0ID0gJDxIVE1MU2VsZWN0RWxlbWVudD4oJ293bmVyJyk7XG5jb25zdCBhbW91bnRJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ2hwLWFtb3VudCcpO1xuY29uc3QgZmluZCA9IDxUIGV4dGVuZHMgSFRNTEVsZW1lbnQgPSBIVE1MRWxlbWVudD4oc2VsZWN0b3I6IHN0cmluZykgPT4gc2hlZXQucXVlcnlTZWxlY3RvcjxUPihzZWxlY3RvcikhO1xuXG4vLyAtLS0tLS0tLS0tIEZpbGxpbmcgaXQgaW4gLS0tLS0tLS0tLVxuXG4vLyBcIk1pcmEgVGhvcm5cIiwgb3IgXCJNaXJhIFRob3JuIChTYW0pXCIgd2hlbiBzb21lYm9keSBlbHNlIHBsYXlzIGhlci5cbmZ1bmN0aW9uIHBpY2tlckxhYmVsKGM6IENoYXJhY3Rlcikge1xuICBjb25zdCBuYW1lID0gYy5uYW1lIHx8ICdVbm5hbWVkJztcbiAgaWYgKCFjLm93bmVySWQpIHJldHVybiBgJHtuYW1lfSAob25seSB5b3UgY2FuIHNlZSB0aGlzKWA7XG4gIGlmIChjLm93bmVySWQgPT09IGdhbWUucGVyc29uSWQpIHJldHVybiBuYW1lO1xuICByZXR1cm4gYCR7bmFtZX0gKCR7Z2FtZS5wZW9wbGUuZmluZCgocGVyc29uKSA9PiBwZXJzb24uaWQgPT09IGMub3duZXJJZCk/Lm5hbWUgPz8gJ1x1MjAyNid9KWA7XG59XG5cbmZ1bmN0aW9uIGRyYXcoKSB7XG4gIGNvbnN0IGxpc3QgPSBPYmplY3QudmFsdWVzKGdhbWUuY2hhcmFjdGVycyk7XG4gIGlmICghZ2FtZS5jaGFyYWN0ZXJzW2N1cnJlbnRdKSB7XG4gICAgY3VycmVudCA9IChsaXN0LmZpbmQoKGl0ZW0pID0+IGl0ZW0ub3duZXJJZCA9PT0gZ2FtZS5wZXJzb25JZCkgPz8gbGlzdFswXSk/LmlkID8/ICcnO1xuICB9XG4gIGNvbnN0IGMgPSBnYW1lLmNoYXJhY3RlcnNbY3VycmVudF07XG5cbiAgcGlja2VyLnJlcGxhY2VDaGlsZHJlbiguLi5saXN0Lm1hcCgoaXRlbSkgPT4gbmV3IE9wdGlvbihwaWNrZXJMYWJlbChpdGVtKSwgaXRlbS5pZCkpKTtcbiAgcGlja2VyLmhpZGRlbiA9ICFsaXN0Lmxlbmd0aDtcbiAgcGlja2VyLnZhbHVlID0gY3VycmVudDtcbiAgJCgnbm8tY2hhcmFjdGVyJykuaGlkZGVuID0gISFjO1xuICBzaGVldC5oaWRkZW4gPSAhYztcbiAgaWYgKCFjKSByZXR1cm47XG5cbiAgLy8gT3RoZXIgcGVvcGxlJ3Mgc2hlZXRzIGNhbiBiZSByZWFkLCBidXQgbm90IGNoYW5nZWQuXG4gIGZpZWxkcy5kaXNhYmxlZCA9ICFjYW5FZGl0Q2hhcmFjdGVyKGMpO1xuICBpZiAob3duZXJTZWxlY3QgIT09IGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQpIHtcbiAgICBvd25lclNlbGVjdC5yZXBsYWNlQ2hpbGRyZW4oXG4gICAgICBuZXcgT3B0aW9uKCdOb2JvZHkgKG9ubHkgdGhlIERNIGNhbiBzZWUgaXQpJywgJycpLFxuICAgICAgLi4uZ2FtZS5wZW9wbGUubWFwKChwZXJzb24pID0+IG5ldyBPcHRpb24ocGVyc29uLm5hbWUsIHBlcnNvbi5pZCkpKTtcbiAgICBvd25lclNlbGVjdC52YWx1ZSA9IGMub3duZXJJZDtcbiAgfVxuXG4gIGZvciAoY29uc3QgaW5wdXQgb2Ygc2hlZXQucXVlcnlTZWxlY3RvckFsbDxIVE1MSW5wdXRFbGVtZW50IHwgSFRNTFRleHRBcmVhRWxlbWVudD4oJ1tkYXRhLWZpZWxkXScpKSB7XG4gICAgLy8gTGVhdmUgdGhlIGJveCB5b3UgYXJlIHR5cGluZyBpbiBhbG9uZS5cbiAgICBjb25zdCB2YWx1ZSA9IGNbaW5wdXQuZGF0YXNldC5maWVsZCBhcyBrZXlvZiBDaGFyYWN0ZXJdO1xuICAgIGlmIChpbnB1dC50eXBlID09PSAnY2hlY2tib3gnKSAoaW5wdXQgYXMgSFRNTElucHV0RWxlbWVudCkuY2hlY2tlZCA9IHZhbHVlID09PSB0cnVlO1xuICAgIGVsc2UgaWYgKGlucHV0ICE9PSBkb2N1bWVudC5hY3RpdmVFbGVtZW50KSBpbnB1dC52YWx1ZSA9IFN0cmluZyh2YWx1ZSk7XG4gIH1cbiAgZm9yIChjb25zdCBrZXkgb2YgQUJJTElUWV9LRVlTKSB7XG4gICAgZmluZChgW2RhdGEtbW9kPVwiJHtrZXl9XCJdYCkudGV4dENvbnRlbnQgPSBzaWduZWQobW9kaWZpZXIoY1trZXldKSk7XG4gICAgY29uc3Qgc2F2ZSA9IGZpbmQoYFtkYXRhLXNhdmU9XCIke2tleX1cIl1gKTtcbiAgICBtYXJrKHNhdmUsIGMuc2F2ZXMuaW5jbHVkZXMoa2V5KSA/ICdwcm9maWNpZW50JyA6ICdub25lJywgc2F2ZUJvbnVzKGMsIGtleSksIGAke0FCSUxJVElFU1trZXldfSBzYXZlYCk7XG4gIH1cbiAgZm9yIChjb25zdCBuYW1lIG9mIE9iamVjdC5rZXlzKFNLSUxMUykpIHtcbiAgICBjb25zdCBsZXZlbCA9IGMuZXhwZXJ0aXNlLmluY2x1ZGVzKG5hbWUpID8gJ2V4cGVydGlzZScgOiBjLnNraWxscy5pbmNsdWRlcyhuYW1lKSA/ICdwcm9maWNpZW50JyA6ICdub25lJztcbiAgICBtYXJrKGZpbmQoYFtkYXRhLXNraWxsPVwiJHtuYW1lfVwiXWApLCBsZXZlbCwgc2tpbGxCb251cyhjLCBuYW1lKSwgbmFtZSk7XG4gIH1cbiAgY29uc3Qgc2hvdyA9IHtcbiAgICBpbml0aWF0aXZlOiBzaWduZWQobW9kaWZpZXIoYy5kZXgpKSxcbiAgICBwcm9maWNpZW5jeTogc2lnbmVkKHByb2ZpY2llbmN5KGMubGV2ZWwpKSxcbiAgICBwYXNzaXZlOiAxMCArIHNraWxsQm9udXMoYywgJ1BlcmNlcHRpb24nKSxcbiAgfTtcbiAgZm9yIChjb25zdCBba2V5LCB2YWx1ZV0gb2YgT2JqZWN0LmVudHJpZXMoc2hvdykpIHtcbiAgICBmaW5kKGBbZGF0YS1zaG93PVwiJHtrZXl9XCJdYCkudGV4dENvbnRlbnQgPSBTdHJpbmcodmFsdWUpO1xuICB9XG4gIGNvbnN0IG9uTWFwID0gT2JqZWN0LnZhbHVlcyhnYW1lLnRva2Vucykuc29tZSgodCkgPT4gdC5jaGFyYWN0ZXJJZCA9PT0gYy5pZCk7XG4gIHB1dE9uTWFwLmRpc2FibGVkID0gb25NYXA7XG4gIHB1dE9uTWFwLnRleHRDb250ZW50ID0gb25NYXAgPyAnQWxyZWFkeSBvbiB0aGUgbWFwJyA6ICdQdXQgb24gdGhlIG1hcCc7XG59XG5cbmZ1bmN0aW9uIG1hcmsoYnV0dG9uOiBIVE1MRWxlbWVudCwgbGV2ZWw6IHN0cmluZywgYm9udXM6IG51bWJlciwgbmFtZTogc3RyaW5nKSB7XG4gIGJ1dHRvbi5kYXRhc2V0LmxldmVsID0gbGV2ZWw7XG4gIGJ1dHRvbi5xdWVyeVNlbGVjdG9yKCdvdXRwdXQnKSEudGV4dENvbnRlbnQgPSBzaWduZWQoYm9udXMpO1xuICBidXR0b24uc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYCR7bmFtZX0gJHtzaWduZWQoYm9udXMpfSwgJHtsZXZlbCA9PT0gJ25vbmUnID8gJ25vdCBwcm9maWNpZW50JyA6IGxldmVsfWApO1xufVxuXG4vLyAtLS0tLS0tLS0tIFNhdmluZyBjaGFuZ2VzIC0tLS0tLS0tLS1cblxuZnVuY3Rpb24gc2F2ZShmaWVsZHM6IFBhcnRpYWw8Q2hhcmFjdGVyPikge1xuICBjaGFuZ2UoeyB0eXBlOiAndXBkYXRlJywgY29sbGVjdGlvbjogJ2NoYXJhY3RlcnMnLCBpZDogY3VycmVudCwgZmllbGRzIH0pO1xuICBkcmF3KCk7XG59XG5cbnNoZWV0LmFkZEV2ZW50TGlzdGVuZXIoJ3N1Ym1pdCcsIChldmVudCkgPT4gZXZlbnQucHJldmVudERlZmF1bHQoKSk7XG5cbnNoZWV0LmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKGV2ZW50KSA9PiB7XG4gIGNvbnN0IGlucHV0ID0gZXZlbnQudGFyZ2V0IGFzIEhUTUxJbnB1dEVsZW1lbnQ7XG4gIGNvbnN0IHsgZmllbGQgfSA9IGlucHV0LmRhdGFzZXQ7XG4gIGlmICghZmllbGQpIHJldHVybjtcbiAgaWYgKGlucHV0LnR5cGUgPT09ICdjaGVja2JveCcpIHJldHVybiBzYXZlKHsgW2ZpZWxkXTogaW5wdXQuY2hlY2tlZCB9KTtcbiAgY29uc3QgaXNOdW1iZXIgPSBpbnB1dC50eXBlID09PSAnbnVtYmVyJztcbiAgLy8gV2FpdCB3aGlsZSBhIG51bWJlciBib3ggaXMgZW1wdHkgb3Igb3V0IG9mIHJhbmdlLlxuICBpZiAoaXNOdW1iZXIgJiYgKGlucHV0LnZhbHVlID09PSAnJyB8fCAhaW5wdXQuY2hlY2tWYWxpZGl0eSgpKSkgcmV0dXJuO1xuICBzYXZlKHsgW2ZpZWxkXTogaXNOdW1iZXIgPyBOdW1iZXIoaW5wdXQudmFsdWUpIDogaW5wdXQudmFsdWUgfSk7XG59KTtcbnNoZWV0LmFkZEV2ZW50TGlzdGVuZXIoJ2ZvY3Vzb3V0JywgKCkgPT4gc2V0VGltZW91dChkcmF3KSk7IC8vIHNob3cgdGhlIHNhdmVkIHZhbHVlIGFnYWluXG5cbnNoZWV0LmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKGV2ZW50KSA9PiB7XG4gIGNvbnN0IGJ1dHRvbiA9IChldmVudC50YXJnZXQgYXMgRWxlbWVudCkuY2xvc2VzdDxIVE1MRWxlbWVudD4oJy5tYXJrJyk7XG4gIGlmICghYnV0dG9uKSByZXR1cm47XG4gIGNvbnN0IGMgPSBnYW1lLmNoYXJhY3RlcnNbY3VycmVudF07XG4gIGNvbnN0IHdpdGhvdXQgPSA8VD4obGlzdDogVFtdLCBpdGVtOiBUKSA9PiBsaXN0LmZpbHRlcigob3RoZXIpID0+IG90aGVyICE9PSBpdGVtKTtcbiAgY29uc3QgYWJpbGl0eSA9IGJ1dHRvbi5kYXRhc2V0LnNhdmUgYXMgQWJpbGl0eSB8IHVuZGVmaW5lZDtcbiAgY29uc3Qgc2tpbGwgPSBidXR0b24uZGF0YXNldC5za2lsbCE7XG4gIGlmIChhYmlsaXR5KSB7XG4gICAgc2F2ZSh7IHNhdmVzOiBjLnNhdmVzLmluY2x1ZGVzKGFiaWxpdHkpID8gd2l0aG91dChjLnNhdmVzLCBhYmlsaXR5KSA6IFsuLi5jLnNhdmVzLCBhYmlsaXR5XSB9KTtcbiAgfSBlbHNlIGlmIChjLmV4cGVydGlzZS5pbmNsdWRlcyhza2lsbCkpIHtcbiAgICBzYXZlKHsgc2tpbGxzOiB3aXRob3V0KGMuc2tpbGxzLCBza2lsbCksIGV4cGVydGlzZTogd2l0aG91dChjLmV4cGVydGlzZSwgc2tpbGwpIH0pO1xuICB9IGVsc2UgaWYgKGMuc2tpbGxzLmluY2x1ZGVzKHNraWxsKSkge1xuICAgIHNhdmUoeyBleHBlcnRpc2U6IFsuLi5jLmV4cGVydGlzZSwgc2tpbGxdIH0pO1xuICB9IGVsc2Uge1xuICAgIHNhdmUoeyBza2lsbHM6IFsuLi5jLnNraWxscywgc2tpbGxdIH0pO1xuICB9XG59KTtcblxuY29uc3QgYW1vdW50ID0gKCkgPT4gTWF0aC5tYXgoMCwgTWF0aC5yb3VuZChOdW1iZXIoYW1vdW50SW5wdXQudmFsdWUpIHx8IDApKTtcbiQoJ2RhbWFnZScpLm9uY2xpY2sgPSAoKSA9PiBzYXZlKHsgaHA6IE1hdGgubWF4KDAsIGdhbWUuY2hhcmFjdGVyc1tjdXJyZW50XS5ocCAtIGFtb3VudCgpKSB9KTtcbiQoJ2hlYWwnKS5vbmNsaWNrID0gKCkgPT4ge1xuICBjb25zdCB7IGhwLCBtYXhIcCB9ID0gZ2FtZS5jaGFyYWN0ZXJzW2N1cnJlbnRdO1xuICBzYXZlKHsgaHA6IE1hdGgubWF4KGhwLCBNYXRoLm1pbihtYXhIcCwgaHAgKyBhbW91bnQoKSkpIH0pO1xufTtcblxuJCgnbmV3LWNoYXJhY3RlcicpLm9uY2xpY2sgPSAoKSA9PiBjaGFuZ2UoeyB0eXBlOiAnYWRkJywgY29sbGVjdGlvbjogJ2NoYXJhY3RlcnMnLCBmaWVsZHM6IHt9IH0pO1xub3duZXJTZWxlY3Qub25jaGFuZ2UgPSAoKSA9PiBzYXZlKHsgb3duZXJJZDogb3duZXJTZWxlY3QudmFsdWUgfSk7XG5waWNrZXIub25jaGFuZ2UgPSAoKSA9PiB7IGN1cnJlbnQgPSBwaWNrZXIudmFsdWU7IGRyYXcoKTsgfTtcbnB1dE9uTWFwLm9uY2xpY2sgPSAoKSA9PiB7XG4gIGNvbnN0IGMgPSBnYW1lLmNoYXJhY3RlcnNbY3VycmVudF07XG4gIGNvbnN0IGluZGV4ID0gT2JqZWN0LmtleXMoZ2FtZS5jaGFyYWN0ZXJzKS5pbmRleE9mKGN1cnJlbnQpO1xuICBhZGRUb2tlbih7IG5hbWU6IGMubmFtZSwgY2hhcmFjdGVySWQ6IGMuaWQsIGNvbG9yOiBUT0tFTl9DT0xPUlNbaW5kZXggJSBUT0tFTl9DT0xPUlMubGVuZ3RoXSB9KTtcbiAgZG9jdW1lbnQuYm9keS5kYXRhc2V0LnZpZXcgPSAnbWFwJztcbn07XG4kKCdkZWxldGUtY2hhcmFjdGVyJykub25jbGljayA9ICgpID0+IHtcbiAgY29uc3QgeyBuYW1lLCBpZCB9ID0gZ2FtZS5jaGFyYWN0ZXJzW2N1cnJlbnRdO1xuICBpZiAoY29uZmlybShgRGVsZXRlICR7bmFtZSB8fCAndGhpcyBjaGFyYWN0ZXInfSBmb3IgZXZlcnlvbmU/IFRoaXMgY2FuJ3QgYmUgdW5kb25lLmApKSB7XG4gICAgY2hhbmdlKHsgdHlwZTogJ3JlbW92ZScsIGNvbGxlY3Rpb246ICdjaGFyYWN0ZXJzJywgaWQgfSk7XG4gIH1cbn07XG5cbmV4cG9ydCBmdW5jdGlvbiBvcGVuQ2hhcmFjdGVyKGlkOiBzdHJpbmcpIHtcbiAgY3VycmVudCA9IGlkO1xuICBkb2N1bWVudC5ib2R5LmRhdGFzZXQudmlldyA9ICdjaGFyYWN0ZXJzJztcbiAgZHJhdygpO1xufVxuXG5vbignY2hhcmFjdGVycycsIChtZXNzYWdlKSA9PiB7XG4gIGlmIChtZXNzYWdlPy50eXBlID09PSAnYWRkZWQnICYmIG1lc3NhZ2UuY29sbGVjdGlvbiA9PT0gJ2NoYXJhY3RlcnMnICYmIG1lc3NhZ2UuYnkgPT09IGdhbWUueW91KSBjdXJyZW50ID0gbWVzc2FnZS5pdGVtLmlkO1xuICBkcmF3KCk7XG59KTtcbm9uKCd0b2tlbnMnLCBkcmF3KTtcbm9uKCdwbGF5ZXJzJywgZHJhdyk7XG4iLCAiLy8gTG9va2luZyBhcm91bmQgdGhlIG1hcDogZHJhZyB0byBtb3ZlIHRoZSB2aWV3LCBzY3JvbGwgdG8gem9vbSwgYW5kIGhvbGQgU2hpZnRcbi8vIHdoaWxlIGRyYWdnaW5nIHRvIGRyYXcgYSBib3ggYXJvdW5kIHRva2Vucy5cbi8vXG4vLyBUaGlzIGZpbGUga25vd3Mgbm90aGluZyBhYm91dCBEJkQuIG1hcC50cyB0ZWxscyBpdCB3aGF0IGl0IG1heSBkbywgdGhyb3VnaFxuLy8gdGhlIFJ1bGVzIGJlbG93LlxuXG5pbXBvcnQgeyAkIH0gZnJvbSAnLi9kb20nO1xuXG5jb25zdCBTTUFMTEVTVCA9IDEyOyAvLyBzaXplIG9mIGEgc3F1YXJlIG9uIHNjcmVlbiwgaW4gcGl4ZWxzXG5jb25zdCBMQVJHRVNUID0gNzI7XG5cbmludGVyZmFjZSBSdWxlcyB7XG4gIGdldENlbGwoKTogbnVtYmVyO1xuICBzZXRDZWxsKHNpemU6IG51bWJlcik6IHZvaWQ7ICAgICAgICAgICAgICAvLyByZWRyYXcgdGhlIG1hcCBhdCBhIG5ldyBzaXplXG4gIGlzQnVzeSgpOiBib29sZWFuOyAgICAgICAgICAgICAgICAgICAgICAgIC8vIG1vdmluZyBhIHRva2VuIG9yIGRpZ2dpbmdcbiAgY2FuUGFuKGV2ZW50OiBQb2ludGVyRXZlbnQpOiBib29sZWFuO1xuICBjYW5Cb3hTZWxlY3QoZXZlbnQ6IFBvaW50ZXJFdmVudCk6IGJvb2xlYW47XG4gIG9uRW1wdHlDbGljaygpOiB2b2lkO1xuICAvLyBUaGUgYm94LCBjb3VudGVkIGluIHNxdWFyZXMuXG4gIG9uQm94KGxlZnQ6IG51bWJlciwgdG9wOiBudW1iZXIsIHJpZ2h0OiBudW1iZXIsIGJvdHRvbTogbnVtYmVyKTogdm9pZDtcbn1cblxuaW50ZXJmYWNlIEdlc3R1cmUge1xuICBraW5kOiAncGFuJyB8ICdib3gnO1xuICBwb2ludGVyOiBudW1iZXI7XG4gIHN0YXJ0WDogbnVtYmVyOyBzdGFydFk6IG51bWJlcjsgICAgICAgICAgIC8vIHdoZXJlIHRoZSBtb3VzZSB3ZW50IGRvd25cbiAgc2Nyb2xsTGVmdDogbnVtYmVyOyBzY3JvbGxUb3A6IG51bWJlcjsgICAgLy8gd2hlcmUgdGhlIHZpZXcgd2FzIHRoZW5cbiAgbW92ZWQ6IGJvb2xlYW47XG59XG5cbmNvbnN0IGxpbWl0ID0gKHNpemU6IG51bWJlcikgPT4gTWF0aC5tYXgoU01BTExFU1QsIE1hdGgubWluKExBUkdFU1QsIHNpemUpKTtcblxuZXhwb3J0IGZ1bmN0aW9uIHN0YXJ0Q2FtZXJhKHJ1bGVzOiBSdWxlcykge1xuICBjb25zdCBzY3JvbGxlciA9ICQoJ3Njcm9sbGVyJyk7XG4gIGNvbnN0IGJvYXJkID0gJCgnYm9hcmQnKTtcbiAgY29uc3QgYm94ID0gJCgnc2VsZWN0LWJveCcpO1xuICBsZXQgZ2VzdHVyZTogR2VzdHVyZSB8IG51bGwgPSBudWxsO1xuXG4gIC8vIC0tLS0tLS0tLS0gRHJhZ2dpbmcgLS0tLS0tLS0tLVxuXG4gIHNjcm9sbGVyLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgKGV2ZW50KSA9PiB7XG4gICAgLy8gRmluZ2VycyBhbHJlYWR5IHNjcm9sbCB0aGUgbWFwIGJ5IHRoZW1zZWx2ZXMuIFByZXNzaW5nIHRoZSBzY3JvbGxlclxuICAgIC8vIGl0c2VsZiwgYW5kIG5vdCB3aGF0J3MgaW5zaWRlLCBtZWFucyBpdHMgc2Nyb2xsIGJhcnMuXG4gICAgaWYgKGV2ZW50LnBvaW50ZXJUeXBlICE9PSAnbW91c2UnIHx8IGV2ZW50LnRhcmdldCA9PT0gc2Nyb2xsZXIgfHwgZ2VzdHVyZSB8fCBydWxlcy5pc0J1c3koKSkgcmV0dXJuO1xuICAgIGNvbnN0IG1pZGRsZSA9IGV2ZW50LmJ1dHRvbiA9PT0gMTsgLy8gbW92ZXMgdGhlIHZpZXcgd2l0aCBhbnkgdG9vbFxuICAgIGlmICghbWlkZGxlICYmIChldmVudC5idXR0b24gIT09IDAgfHwgIXJ1bGVzLmNhblBhbihldmVudCkpKSByZXR1cm47XG5cbiAgICBnZXN0dXJlID0ge1xuICAgICAga2luZDogIW1pZGRsZSAmJiBydWxlcy5jYW5Cb3hTZWxlY3QoZXZlbnQpID8gJ2JveCcgOiAncGFuJyxcbiAgICAgIHBvaW50ZXI6IGV2ZW50LnBvaW50ZXJJZCxcbiAgICAgIHN0YXJ0WDogZXZlbnQuY2xpZW50WCwgc3RhcnRZOiBldmVudC5jbGllbnRZLFxuICAgICAgc2Nyb2xsTGVmdDogc2Nyb2xsZXIuc2Nyb2xsTGVmdCwgc2Nyb2xsVG9wOiBzY3JvbGxlci5zY3JvbGxUb3AsXG4gICAgICBtb3ZlZDogZmFsc2UsXG4gICAgfTtcbiAgICBzY3JvbGxlci5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICB9KTtcblxuICBzY3JvbGxlci5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIChldmVudCkgPT4ge1xuICAgIGlmICghZ2VzdHVyZSB8fCBldmVudC5wb2ludGVySWQgIT09IGdlc3R1cmUucG9pbnRlcikgcmV0dXJuO1xuICAgIGNvbnN0IGR4ID0gZXZlbnQuY2xpZW50WCAtIGdlc3R1cmUuc3RhcnRYO1xuICAgIGNvbnN0IGR5ID0gZXZlbnQuY2xpZW50WSAtIGdlc3R1cmUuc3RhcnRZO1xuICAgIC8vIEEgaGFuZCBpcyBuZXZlciBwZXJmZWN0bHkgc3RpbGwsIHNvIGlnbm9yZSB0aGUgZmlyc3QgZmV3IHBpeGVscy5cbiAgICBpZiAoIWdlc3R1cmUubW92ZWQgJiYgTWF0aC5oeXBvdChkeCwgZHkpIDwgNCkgcmV0dXJuO1xuICAgIGdlc3R1cmUubW92ZWQgPSB0cnVlO1xuICAgIGlmIChnZXN0dXJlLmtpbmQgPT09ICdwYW4nKSB7XG4gICAgICBzY3JvbGxlci5jbGFzc0xpc3QuYWRkKCdwYW5uaW5nJyk7XG4gICAgICBzY3JvbGxlci5zY3JvbGxMZWZ0ID0gZ2VzdHVyZS5zY3JvbGxMZWZ0IC0gZHg7XG4gICAgICBzY3JvbGxlci5zY3JvbGxUb3AgPSBnZXN0dXJlLnNjcm9sbFRvcCAtIGR5O1xuICAgIH0gZWxzZSB7XG4gICAgICBjb25zdCB7IGxlZnQsIHRvcCwgcmlnaHQsIGJvdHRvbSB9ID0gYm94RnJvbShnZXN0dXJlLCBldmVudCk7XG4gICAgICBib3guaGlkZGVuID0gZmFsc2U7XG4gICAgICBPYmplY3QuYXNzaWduKGJveC5zdHlsZSwge1xuICAgICAgICBsZWZ0OiBgJHtsZWZ0fXB4YCwgdG9wOiBgJHt0b3B9cHhgLCB3aWR0aDogYCR7cmlnaHQgLSBsZWZ0fXB4YCwgaGVpZ2h0OiBgJHtib3R0b20gLSB0b3B9cHhgLFxuICAgICAgfSk7XG4gICAgfVxuICB9KTtcblxuICBzY3JvbGxlci5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVydXAnLCAoZXZlbnQpID0+IHtcbiAgICBpZiAoIWdlc3R1cmUgfHwgZXZlbnQucG9pbnRlcklkICE9PSBnZXN0dXJlLnBvaW50ZXIpIHJldHVybjtcbiAgICBpZiAoZ2VzdHVyZS5raW5kID09PSAnYm94JyAmJiBnZXN0dXJlLm1vdmVkKSB7XG4gICAgICBjb25zdCBjZWxsID0gcnVsZXMuZ2V0Q2VsbCgpO1xuICAgICAgY29uc3QgeyBsZWZ0LCB0b3AsIHJpZ2h0LCBib3R0b20gfSA9IGJveEZyb20oZ2VzdHVyZSwgZXZlbnQpO1xuICAgICAgcnVsZXMub25Cb3gobGVmdCAvIGNlbGwsIHRvcCAvIGNlbGwsIHJpZ2h0IC8gY2VsbCwgYm90dG9tIC8gY2VsbCk7XG4gICAgfSBlbHNlIGlmIChnZXN0dXJlLmtpbmQgPT09ICdwYW4nICYmICFnZXN0dXJlLm1vdmVkICYmIGV2ZW50LmJ1dHRvbiA9PT0gMCkge1xuICAgICAgcnVsZXMub25FbXB0eUNsaWNrKCk7XG4gICAgfVxuICAgIHN0b3AoKTtcbiAgfSk7XG4gIHNjcm9sbGVyLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJjYW5jZWwnLCBzdG9wKTtcblxuICBmdW5jdGlvbiBzdG9wKCkge1xuICAgIGdlc3R1cmUgPSBudWxsO1xuICAgIGJveC5oaWRkZW4gPSB0cnVlO1xuICAgIHNjcm9sbGVyLmNsYXNzTGlzdC5yZW1vdmUoJ3Bhbm5pbmcnKTtcbiAgfVxuXG4gIC8vIFRoZSBjb3JuZXJzIG9mIHRoZSBib3gsIGluIHBpeGVscyBmcm9tIHRoZSBjb3JuZXIgb2YgdGhlIG1hcC5cbiAgZnVuY3Rpb24gYm94RnJvbShzdGFydDogR2VzdHVyZSwgZXZlbnQ6IFBvaW50ZXJFdmVudCkge1xuICAgIGNvbnN0IGVkZ2UgPSBib2FyZC5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICByZXR1cm4ge1xuICAgICAgbGVmdDogTWF0aC5taW4oc3RhcnQuc3RhcnRYLCBldmVudC5jbGllbnRYKSAtIGVkZ2UubGVmdCxcbiAgICAgIHRvcDogTWF0aC5taW4oc3RhcnQuc3RhcnRZLCBldmVudC5jbGllbnRZKSAtIGVkZ2UudG9wLFxuICAgICAgcmlnaHQ6IE1hdGgubWF4KHN0YXJ0LnN0YXJ0WCwgZXZlbnQuY2xpZW50WCkgLSBlZGdlLmxlZnQsXG4gICAgICBib3R0b206IE1hdGgubWF4KHN0YXJ0LnN0YXJ0WSwgZXZlbnQuY2xpZW50WSkgLSBlZGdlLnRvcCxcbiAgICB9O1xuICB9XG5cbiAgLy8gU3RvcCB0aGUgbWlkZGxlIGJ1dHRvbidzIG93biBzY3JvbGxpbmcgbW9kZSBpbiBzb21lIGJyb3dzZXJzLlxuICBzY3JvbGxlci5hZGRFdmVudExpc3RlbmVyKCdtb3VzZWRvd24nLCAoZXZlbnQpID0+IHsgaWYgKGV2ZW50LmJ1dHRvbiA9PT0gMSkgZXZlbnQucHJldmVudERlZmF1bHQoKTsgfSk7XG5cbiAgLy8gLS0tLS0tLS0tLSBab29taW5nIC0tLS0tLS0tLS1cblxuICAvLyBUaGUgZXhhY3Qgem9vbS4gU3F1YXJlcyBhcmUgZHJhd24gaW4gd2hvbGUgcGl4ZWxzLCBidXQgc21hbGwgdHJhY2twYWRcbiAgLy8gbW92ZW1lbnRzIG11c3QgYWRkIHVwLCBzbyB3ZSByZW1lbWJlciB0aGUgZnJhY3Rpb24gaGVyZS5cbiAgbGV0IGV4YWN0ID0gcnVsZXMuZ2V0Q2VsbCgpO1xuXG4gIC8vIFpvb20gd2hpbGUga2VlcGluZyB0aGUgc3BvdCB1bmRlciAoY2xpZW50WCwgY2xpZW50WSkgd2hlcmUgaXQgaXMuXG4gIGZ1bmN0aW9uIHpvb21UbyhzaXplOiBudW1iZXIsIGNsaWVudFg6IG51bWJlciwgY2xpZW50WTogbnVtYmVyKSB7XG4gICAgZXhhY3QgPSBsaW1pdChzaXplKTtcbiAgICBjb25zdCBiZWZvcmUgPSBydWxlcy5nZXRDZWxsKCk7XG4gICAgY29uc3QgYWZ0ZXIgPSBNYXRoLnJvdW5kKGV4YWN0KTtcbiAgICBpZiAoYWZ0ZXIgPT09IGJlZm9yZSkgcmV0dXJuO1xuICAgIGNvbnN0IG9sZCA9IGJvYXJkLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgIGNvbnN0IHggPSAoY2xpZW50WCAtIG9sZC5sZWZ0KSAvIGJlZm9yZTtcbiAgICBjb25zdCB5ID0gKGNsaWVudFkgLSBvbGQudG9wKSAvIGJlZm9yZTtcbiAgICBydWxlcy5zZXRDZWxsKGFmdGVyKTtcbiAgICBjb25zdCBub3cgPSBib2FyZC5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICBzY3JvbGxlci5zY3JvbGxMZWZ0ICs9IG5vdy5sZWZ0ICsgeCAqIGFmdGVyIC0gY2xpZW50WDtcbiAgICBzY3JvbGxlci5zY3JvbGxUb3AgKz0gbm93LnRvcCArIHkgKiBhZnRlciAtIGNsaWVudFk7XG4gIH1cblxuICBzY3JvbGxlci5hZGRFdmVudExpc3RlbmVyKCd3aGVlbCcsIChldmVudCkgPT4ge1xuICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7IC8vIG90aGVyd2lzZSB0aGUgcGFnZSB3b3VsZCBzY3JvbGwgb3Igem9vbSB0b29cbiAgICBpZiAoZ2VzdHVyZSB8fCBydWxlcy5pc0J1c3koKSkgcmV0dXJuO1xuICAgIC8vIFNvbWUgbWljZSBjb3VudCBpbiBsaW5lcyBpbnN0ZWFkIG9mIHBpeGVscy5cbiAgICBjb25zdCBhbW91bnQgPSBldmVudC5kZWx0YVkgKiAoZXZlbnQuZGVsdGFNb2RlID09PSBXaGVlbEV2ZW50LkRPTV9ERUxUQV9MSU5FID8gMzMgOiAxKTtcbiAgICAvLyBBIG1vdXNlIHdoZWVsIG1vdmVzIGluIGJpZyBzdGVwcy4gQSB0cmFja3BhZCBzZW5kcyBtYW55IHRpbnkgb25lcywgc28gZWFjaFxuICAgIC8vIG11c3QgY291bnQgZm9yIG1vcmUuIEJyb3dzZXJzIHJlcG9ydCBhIHBpbmNoIGFzIEN0cmwgKyBzY3JvbGwuXG4gICAgY29uc3QgdGlueSA9IE1hdGguYWJzKGFtb3VudCkgPCA1MDtcbiAgICBjb25zdCBzcGVlZCA9ICF0aW55ID8gMC4wMDE4IDogZXZlbnQuY3RybEtleSA/IDAuMDE1IDogMC4wMDU7XG4gICAgem9vbVRvKGV4YWN0ICogTWF0aC5leHAoLWFtb3VudCAqIHNwZWVkKSwgZXZlbnQuY2xpZW50WCwgZXZlbnQuY2xpZW50WSk7XG4gIH0sIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG5cbiAgLy8gU2FmYXJpIHJlcG9ydHMgYSBwaW5jaCBpbiBpdHMgb3duIHdheSwgYXMgYSBzY2FsZSBzaW5jZSB0aGUgcGluY2ggYmVnYW4uXG4gIGxldCBwaW5jaEZyb20gPSAwO1xuICBzY3JvbGxlci5hZGRFdmVudExpc3RlbmVyKCdnZXN0dXJlc3RhcnQnLCAoZXZlbnQpID0+IHtcbiAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgIHBpbmNoRnJvbSA9IGV4YWN0O1xuICB9KTtcbiAgc2Nyb2xsZXIuYWRkRXZlbnRMaXN0ZW5lcignZ2VzdHVyZWNoYW5nZScsIChldmVudCkgPT4ge1xuICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgY29uc3QgeyBzY2FsZSwgY2xpZW50WCwgY2xpZW50WSB9ID0gZXZlbnQgYXMgTW91c2VFdmVudCAmIHsgc2NhbGU6IG51bWJlciB9O1xuICAgIGlmICghZ2VzdHVyZSAmJiAhcnVsZXMuaXNCdXN5KCkpIHpvb21UbyhwaW5jaEZyb20gKiBzY2FsZSwgY2xpZW50WCwgY2xpZW50WSk7XG4gIH0pO1xuXG4gIC8vIFRoZSArIGFuZCAtIGtleXMgd29yayBldmVyeXdoZXJlLCBhbHNvIHdoZXJlIGEgYnJvd3NlciBpZ25vcmVzIHBpbmNoaW5nLlxuICBkb2N1bWVudC5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGV2ZW50KSA9PiB7XG4gICAgY29uc3QgdHlwaW5nID0gKGV2ZW50LnRhcmdldCBhcyBFbGVtZW50KS5jbG9zZXN0KCdpbnB1dCwgdGV4dGFyZWEsIHNlbGVjdCcpO1xuICAgIGlmICh0eXBpbmcgfHwgZXZlbnQuY3RybEtleSB8fCBldmVudC5tZXRhS2V5IHx8IGV2ZW50LmFsdEtleSkgcmV0dXJuO1xuICAgIGlmIChldmVudC5rZXkgPT09ICcrJyB8fCBldmVudC5rZXkgPT09ICc9Jykgem9vbUJ1dHRvbigxLjI1KTtcbiAgICBpZiAoZXZlbnQua2V5ID09PSAnLScpIHpvb21CdXR0b24oMC44KTtcbiAgfSk7XG5cbiAgZnVuY3Rpb24gem9vbUJ1dHRvbihmYWN0b3I6IG51bWJlcikge1xuICAgIGNvbnN0IHZpZXcgPSBzY3JvbGxlci5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICB6b29tVG8ocnVsZXMuZ2V0Q2VsbCgpICogZmFjdG9yLCB2aWV3LmxlZnQgKyB2aWV3LndpZHRoIC8gMiwgdmlldy50b3AgKyB2aWV3LmhlaWdodCAvIDIpO1xuICB9XG4gICQoJ3pvb20taW4nKS5vbmNsaWNrID0gKCkgPT4gem9vbUJ1dHRvbigxLjI1KTtcbiAgJCgnem9vbS1vdXQnKS5vbmNsaWNrID0gKCkgPT4gem9vbUJ1dHRvbigwLjgpO1xuXG4gIC8vIC0tLS0tLS0tLS0gVGhlIGZpcnN0IGxvb2sgLS0tLS0tLS0tLVxuXG4gIGxldCBzaG93biA9IGZhbHNlO1xuXG4gIC8vIFN0YXJ0IHdpdGggdGhlIG1hcCBpbiB0aGUgbWlkZGxlLCBhbmQgYXMgbXVjaCBvZiBpdCBpbiB2aWV3IGFzIGlzIHJlYWRhYmxlLlxuICBmdW5jdGlvbiBzaG93V2hvbGVNYXAoY29sczogbnVtYmVyLCByb3dzOiBudW1iZXIpIHtcbiAgICBpZiAoc2hvd24gfHwgIXNjcm9sbGVyLmNsaWVudFdpZHRoKSByZXR1cm47XG4gICAgc2hvd24gPSB0cnVlO1xuICAgIGNvbnN0IGZpdHMgPSBNYXRoLm1pbigoc2Nyb2xsZXIuY2xpZW50V2lkdGggLSA0MCkgLyBjb2xzLCAoc2Nyb2xsZXIuY2xpZW50SGVpZ2h0IC0gNDApIC8gcm93cyk7XG4gICAgZXhhY3QgPSBNYXRoLmZsb29yKE1hdGgubWF4KDI2LCBNYXRoLm1pbig0OCwgZml0cykpKTtcbiAgICBydWxlcy5zZXRDZWxsKGV4YWN0KTtcbiAgICBzY3JvbGxlci5zY3JvbGxMZWZ0ID0gKHNjcm9sbGVyLnNjcm9sbFdpZHRoIC0gc2Nyb2xsZXIuY2xpZW50V2lkdGgpIC8gMjtcbiAgICBzY3JvbGxlci5zY3JvbGxUb3AgPSAoc2Nyb2xsZXIuc2Nyb2xsSGVpZ2h0IC0gc2Nyb2xsZXIuY2xpZW50SGVpZ2h0KSAvIDI7XG4gIH1cblxuICByZXR1cm4geyBzaG93V2hvbGVNYXAgfTtcbn1cbiIsICIvLyBIb3cgZmFyIGEgdG9rZW4gY2FuIHdhbGsuIFRoZSBzZXJ2ZXIgY2hlY2tzIGV2ZXJ5IG1vdmUgYWdhaW4gKHNlZSByb3V0ZSgpIGFuZFxuLy8gd2FsaygpIGluIGNvbWJhdC5nbykuIFRoaXMgY29weSBpcyBvbmx5IGZvciBzaG93aW5nIGl0IG9uIHRoZSBtYXAuXG5cbmltcG9ydCB7IGdhbWUsIGNhbkVkaXRUb2tlbiB9IGZyb20gJy4vbmV0JztcbmltcG9ydCB0eXBlIHsgVG9rZW4gfSBmcm9tICcuL3R5cGVzJztcblxuZXhwb3J0IGNvbnN0IEZFRVQgPSA1OyAvLyBvbmUgc3F1YXJlXG5cbmV4cG9ydCBjb25zdCBpbkZpZ2h0ID0gKHRva2VuOiBUb2tlbikgPT5cbiAgISFnYW1lLmNvbWJhdD8ub3JkZXIuc29tZSgoZW50cnkpID0+IGVudHJ5LnRva2VuSWQgPT09IHRva2VuLmlkKTtcbmNvbnN0IGlzVGhlaXJUdXJuID0gKHRva2VuOiBUb2tlbikgPT4gZ2FtZS5jb21iYXQ/LnR1cm5PZiA9PT0gdG9rZW4uaWQ7XG5cbi8vIEZlZXQgbGVmdCB0aGlzIHR1cm4uIFdoZW4gaXQgaXNuJ3QgdGhlaXIgdHVybiwgaG93IGZhciB0aGV5IGNvdWxkIGdvIG9uIGl0LlxuLy8gTW9uc3RlcnMgd2l0aG91dCBhIHNoZWV0IGhhdmUgbm8gc3BlZWQsIHNvIGZvciB0aGVtIGl0J3MgbnVsbC5cbmV4cG9ydCBmdW5jdGlvbiBmZWV0TGVmdCh0b2tlbjogVG9rZW4pOiBudW1iZXIgfCBudWxsIHtcbiAgY29uc3QgY2hhcmFjdGVyID0gZ2FtZS5jaGFyYWN0ZXJzW3Rva2VuLmNoYXJhY3RlcklkXTtcbiAgaWYgKCFjaGFyYWN0ZXIpIHJldHVybiBudWxsO1xuICBpZiAoIWdhbWUuY29tYmF0IHx8ICFpc1RoZWlyVHVybih0b2tlbikpIHJldHVybiBjaGFyYWN0ZXIuc3BlZWQ7XG4gIHJldHVybiBNYXRoLm1heCgwLCBjaGFyYWN0ZXIuc3BlZWQgKyBnYW1lLmNvbWJhdC5kYXNoZWQgLSBnYW1lLmNvbWJhdC5tb3ZlZCk7XG59XG5cbmV4cG9ydCBjb25zdCBjYW5Nb3ZlTm93ID0gKHRva2VuOiBUb2tlbikgPT5cbiAgY2FuRWRpdFRva2VuKHRva2VuKSAmJiAoZ2FtZS5kbSB8fCAhaW5GaWdodCh0b2tlbikgfHwgaXNUaGVpclR1cm4odG9rZW4pKTtcblxuLy8gVGhlIG1vc3QgZmVldCBhIHBsYXllciBtYXkgbW92ZSB0aGUgdG9rZW4gbm93LiBOb3RoaW5nIGxpbWl0cyB0aGUgRE0sIG9yXG4vLyBhbnlib2R5IG91dHNpZGUgYSBmaWdodC5cbmV4cG9ydCBjb25zdCBtb3ZlTGltaXQgPSAodG9rZW46IFRva2VuKSA9PlxuICAoIWdhbWUuZG0gJiYgaW5GaWdodCh0b2tlbikgPyBmZWV0TGVmdCh0b2tlbikgPz8gMCA6IEluZmluaXR5KTtcblxuLy8gRXZlcnkgc3F1YXJlIGEgdG9rZW4gY2FuIHdhbGsgdG8sIGFuZCBob3cgbWFueSBmZWV0IGF3YXkgaXQgaXMuIEl0IHNwcmVhZHNcbi8vIG91dCBmcm9tIHRoZSB0b2tlbiBsaWtlIHdhdGVyLCBvbmUgc3RlcCBhdCBhIHRpbWUsIGFuZCByb2NrIHN0b3BzIGl0LlxuZXhwb3J0IGZ1bmN0aW9uIHdhbGthYmxlRnJvbSh0b2tlbjogVG9rZW4pOiBNYXA8c3RyaW5nLCBudW1iZXI+IHtcbiAgY29uc3QgeyBjb2xzLCByb3dzLCBmbG9vciwgaW1hZ2UsIHNpZ2h0IH0gPSBnYW1lLm1hcDtcbiAgY29uc3Qgb3BlbiA9IG5ldyBTZXQoZmxvb3IpO1xuICBjb25zdCBpc09wZW4gPSAoeDogbnVtYmVyLCB5OiBudW1iZXIpID0+XG4gICAgeCA+PSAwICYmIHkgPj0gMCAmJiB4IDwgY29scyAmJiB5IDwgcm93c1xuICAgICYmIChpbWFnZSA/IHNpZ2h0Py5beV1beF0gIT09ICcwJyA6IG9wZW4uaGFzKGAke3h9LCR7eX1gKSk7XG4gIGNvbnN0IGZpdHMgPSAoeDogbnVtYmVyLCB5OiBudW1iZXIpID0+IHtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHRva2VuLnNpemU7IGkrKykge1xuICAgICAgZm9yIChsZXQgaiA9IDA7IGogPCB0b2tlbi5zaXplOyBqKyspIGlmICghaXNPcGVuKHggKyBpLCB5ICsgaikpIHJldHVybiBmYWxzZTtcbiAgICB9XG4gICAgcmV0dXJuIHRydWU7XG4gIH07XG5cbiAgY29uc3QgZmVldCA9IG5ldyBNYXAoW1tgJHt0b2tlbi54fSwke3Rva2VuLnl9YCwgMF1dKTtcbiAgbGV0IGVkZ2UgPSBbW3Rva2VuLngsIHRva2VuLnldXTtcbiAgZm9yIChsZXQgYXdheSA9IEZFRVQ7IGVkZ2UubGVuZ3RoOyBhd2F5ICs9IEZFRVQpIHtcbiAgICBjb25zdCBuZXh0OiBudW1iZXJbXVtdID0gW107XG4gICAgZm9yIChjb25zdCBbeCwgeV0gb2YgZWRnZSkge1xuICAgICAgZm9yIChsZXQgZHggPSAtMTsgZHggPD0gMTsgZHgrKykge1xuICAgICAgICBmb3IgKGxldCBkeSA9IC0xOyBkeSA8PSAxOyBkeSsrKSB7XG4gICAgICAgICAgY29uc3Qga2V5ID0gYCR7eCArIGR4fSwke3kgKyBkeX1gO1xuICAgICAgICAgIGlmIChmZWV0LmhhcyhrZXkpIHx8ICFmaXRzKHggKyBkeCwgeSArIGR5KSkgY29udGludWU7XG4gICAgICAgICAgLy8gTm8gc3F1ZWV6aW5nIGRpYWdvbmFsbHkgcGFzdCB0aGUgY29ybmVyIG9mIGEgd2FsbC5cbiAgICAgICAgICBpZiAoZHggJiYgZHkgJiYgKCFmaXRzKHggKyBkeCwgeSkgfHwgIWZpdHMoeCwgeSArIGR5KSkpIGNvbnRpbnVlO1xuICAgICAgICAgIGZlZXQuc2V0KGtleSwgYXdheSk7XG4gICAgICAgICAgbmV4dC5wdXNoKFt4ICsgZHgsIHkgKyBkeV0pO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfVxuICAgIGVkZ2UgPSBuZXh0O1xuICB9XG4gIHJldHVybiBmZWV0O1xufVxuIiwgIi8vIFRoZSBiYXR0bGUgbWFwOiBkcmF3aW5nIHRoZSBncmlkLCBkaWdnaW5nIHJvb21zLCBhbmQgbW92aW5nIHRva2Vucy5cblxuaW1wb3J0IHsgJCB9IGZyb20gJy4vZG9tJztcbmltcG9ydCB0eXBlIHsgVG9rZW4gfSBmcm9tICcuL3R5cGVzJztcbmltcG9ydCB7IGdhbWUsIG9uLCBjaGFuZ2UsIHJvb21Db2RlLCBjYW5FZGl0VG9rZW4gfSBmcm9tICcuL25ldCc7XG5pbXBvcnQgeyBvcGVuQ2hhcmFjdGVyIH0gZnJvbSAnLi9zaGVldCc7XG5pbXBvcnQgeyBzdGFydENhbWVyYSB9IGZyb20gJy4vY2FtZXJhJztcbmltcG9ydCB7IEZFRVQsIGNhbk1vdmVOb3csIGZlZXRMZWZ0LCBtb3ZlTGltaXQsIHdhbGthYmxlRnJvbSB9IGZyb20gJy4vbW92ZW1lbnQnO1xuXG5jb25zdCBib2FyZCA9ICQoJ2JvYXJkJyk7XG5jb25zdCBjYW52YXMgPSAkPEhUTUxDYW52YXNFbGVtZW50PignZ3JpZCcpO1xuY29uc3QgcmVhY2hDYW52YXMgPSAkPEhUTUxDYW52YXNFbGVtZW50PigncmVhY2gnKTtcbmNvbnN0IHZpc2lvbkJveCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ3Zpc2lvbicpO1xuY29uc3QgbGF5ZXIgPSAkKCd0b2tlbnMnKTtcbmNvbnN0IG5hbWVJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ3Rva2VuLW5hbWUnKTtcbmNvbnN0IHNpemVJbnB1dCA9ICQ8SFRNTFNlbGVjdEVsZW1lbnQ+KCd0b2tlbi1zaXplJyk7XG5jb25zdCBjb2xvcklucHV0ID0gJDxIVE1MSW5wdXRFbGVtZW50PigndG9rZW4tY29sb3InKTtcbmNvbnN0IGNvbHNJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ2NvbHMnKTtcbmNvbnN0IHJvd3NJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ3Jvd3MnKTtcbmNvbnN0IHRvb2xCdXR0b25zID0gZG9jdW1lbnQucXVlcnlTZWxlY3RvckFsbDxIVE1MQnV0dG9uRWxlbWVudD4oJ2J1dHRvbltkYXRhLXRvb2xdJyk7XG5cbnR5cGUgVG9vbCA9ICdtb3ZlJyB8ICdkaWcnIHwgJ2ZpbGwnO1xuaW50ZXJmYWNlIERyYWcge1xuICBpZDogc3RyaW5nOyBlbDogSFRNTEVsZW1lbnQ7IHBvaW50ZXI6IG51bWJlcjtcbiAgZ3JhYlg6IG51bWJlcjsgZ3JhYlk6IG51bWJlcjtcbiAgeDogbnVtYmVyOyB5OiBudW1iZXI7ICAgICAgICAgICAvLyB0aGUgc3F1YXJlIGl0IGlzIG92ZXIgbm93XG4gIGFsbG93ZWQ6IGJvb2xlYW47ICAgICAgICAgICAgICAgLy8gbWF5IGl0IGJlIHB1dCBkb3duIHRoZXJlP1xuICB3YWxrYWJsZTogTWFwPHN0cmluZywgbnVtYmVyPjsgIC8vIGZlZXQgdG8gZWFjaCBzcXVhcmUsIGZvciBwbGF5ZXJzXG59XG5cbmxldCBjZWxsID0gNDA7ICAgICAgICAvLyBzaXplIG9mIG9uZSBzcXVhcmUgb24gc2NyZWVuLCBpbiBwaXhlbHNcbmxldCB0b29sOiBUb29sID0gJ21vdmUnO1xuY29uc3Qgc2VsZWN0aW9uID0gbmV3IFNldDxzdHJpbmc+KCk7IC8vIGlkcyBvZiBhbGwgc2VsZWN0ZWQgdG9rZW5zXG5sZXQgc2VsZWN0ZWQgPSAnJzsgICAgLy8gdGhlIHNlbGVjdGVkIHRva2VuLCBvciBlbXB0eSBpZiB0aGVyZSBhcmUgbm9uZSBvciBzZXZlcmFsXG5sZXQgZHJhZzogRHJhZyB8IG51bGwgPSBudWxsOyAvLyB0aGUgdG9rZW4gYmVpbmcgZHJhZ2dlZCByaWdodCBub3dcbmxldCBqdXN0RHJhZ2dlZCA9IGZhbHNlOyAvLyBzbyBsZXR0aW5nIGdvIG9mIGEgdG9rZW4gZG9lc24ndCBjb3VudCBhcyBhIGNsaWNrXG5jb25zdCBzdHJva2UgPSBuZXcgU2V0PHN0cmluZz4oKTsgLy8gc3F1YXJlcyB0b3VjaGVkIHdoaWxlIGRpZ2dpbmdcblxuLy8gLS0tLS0tLS0tLSBEcmF3aW5nIHRoZSBtYXAgLS0tLS0tLS0tLVxuXG5jb25zdCBDT0xPUlMgPSB7IHJvY2s6ICcjMmQ2ZDllJywgZmxvb3I6ICcjZmJmZGZlJywgbGluZTogJyNiNWQzZTYnLCB3YWxsOiAnIzEyM2E1YScsIGRhcms6ICcjMGQyMjMzJyB9O1xuXG4vLyBIb3cgd2VsbCBhIHNxdWFyZSBpcyBzZWVuOiAnMCcgbmV2ZXIsICcxJyByZW1lbWJlcmVkLCAnMicgZGltbHksICczJyBjbGVhcmx5LlxuY29uc3Qgc2VlbiA9ICh4OiBudW1iZXIsIHk6IG51bWJlcikgPT4gZ2FtZS5tYXAuc2lnaHQ/Llt5XT8uW3hdID8/ICczJztcblxuZnVuY3Rpb24gZHJhd01hcCgpIHtcbiAgY29uc3QgeyBjb2xzLCByb3dzLCBpbWFnZSB9ID0gZ2FtZS5tYXA7XG4gIGNvbnN0IGZsb29yID0gbmV3IFNldChnYW1lLm1hcC5mbG9vcik7XG4gIGZvciAoY29uc3Qga2V5IG9mIHN0cm9rZSkge1xuICAgIGlmICh0b29sID09PSAnZGlnJykgZmxvb3IuYWRkKGtleSk7IGVsc2UgZmxvb3IuZGVsZXRlKGtleSk7XG4gIH1cblxuICBib2FyZC5zdHlsZS53aWR0aCA9IGAke2NvbHMgKiBjZWxsfXB4YDtcbiAgYm9hcmQuc3R5bGUuaGVpZ2h0ID0gYCR7cm93cyAqIGNlbGx9cHhgO1xuICBib2FyZC5zdHlsZS5zZXRQcm9wZXJ0eSgnLS1jZWxsJywgYCR7Y2VsbH1weGApO1xuICBjYW52YXMud2lkdGggPSBjb2xzICogY2VsbDtcbiAgY2FudmFzLmhlaWdodCA9IHJvd3MgKiBjZWxsO1xuICBjb25zdCBwZW4gPSBjYW52YXMuZ2V0Q29udGV4dCgnMmQnKSE7XG5cbiAgY29uc3QgcGljdHVyZSA9ICQ8SFRNTEltYWdlRWxlbWVudD4oJ21hcC1pbWFnZScpO1xuICBwaWN0dXJlLmhpZGRlbiA9ICFpbWFnZTtcbiAgaWYgKGltYWdlKSB7XG4gICAgY29uc3Qgc3JjID0gYC9tYXAtaW1hZ2UvJHtpbWFnZS5pZH1gO1xuICAgIGlmIChwaWN0dXJlLmdldEF0dHJpYnV0ZSgnc3JjJykgIT09IHNyYykgcGljdHVyZS5zcmMgPSBzcmM7XG4gICAgcGVuLnN0cm9rZVN0eWxlID0gJ3JnYmEoMTgsIDU4LCA5MCwgLjM1KSc7XG4gICAgZm9yIChsZXQgeCA9IDA7IHggPD0gY29sczsgeCsrKSBsaW5lKHBlbiwgeCwgMCwgeCwgcm93cyk7XG4gICAgZm9yIChsZXQgeSA9IDA7IHkgPD0gcm93czsgeSsrKSBsaW5lKHBlbiwgMCwgeSwgY29scywgeSk7XG4gICAgZHJhd1NoYWRvd3MocGVuKTtcbiAgICByZXR1cm47XG4gIH1cblxuICBwZW4uZmlsbFN0eWxlID0gQ09MT1JTLnJvY2s7XG4gIHBlbi5maWxsUmVjdCgwLCAwLCBjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQpO1xuICBjb25zdCBvcGVuID0gWy4uLmZsb29yXS5tYXAoKGtleSkgPT4ga2V5LnNwbGl0KCcsJykubWFwKE51bWJlcikpLmZpbHRlcigoW3gsIHldKSA9PiB4IDwgY29scyAmJiB5IDwgcm93cyk7XG4gIGZvciAoY29uc3QgW3gsIHldIG9mIG9wZW4pIHtcbiAgICBwZW4uZmlsbFN0eWxlID0gQ09MT1JTLmZsb29yO1xuICAgIHBlbi5maWxsUmVjdCh4ICogY2VsbCwgeSAqIGNlbGwsIGNlbGwsIGNlbGwpO1xuICAgIHBlbi5zdHJva2VTdHlsZSA9IENPTE9SUy5saW5lO1xuICAgIHBlbi5saW5lV2lkdGggPSAxO1xuICAgIHBlbi5zdHJva2VSZWN0KHggKiBjZWxsICsgMC41LCB5ICogY2VsbCArIDAuNSwgY2VsbCwgY2VsbCk7XG4gIH1cbiAgLy8gQSB3YWxsIGdvZXMgd2hlcmV2ZXIgYW4gb3BlbiBzcXVhcmUgbWVldHMgcm9jay4gQSBwbGF5ZXIgbWF5IG5vdCBrbm93IHlldFxuICAvLyB3aGF0IGlzIG9uIHRoZSBvdGhlciBzaWRlLCBhbmQgdGhlbiB3ZSBkb24ndCBkcmF3IG9uZS5cbiAgY29uc3QgaXNXYWxsID0gKHg6IG51bWJlciwgeTogbnVtYmVyKSA9PiAhZmxvb3IuaGFzKGAke3h9LCR7eX1gKSAmJiAoZ2FtZS5kbSB8fCBzZWVuKHgsIHkpICE9PSAnMCcpO1xuICBwZW4uc3Ryb2tlU3R5bGUgPSBDT0xPUlMud2FsbDtcbiAgcGVuLmxpbmVXaWR0aCA9IDM7XG4gIHBlbi5saW5lQ2FwID0gJ3NxdWFyZSc7XG4gIGZvciAoY29uc3QgW3gsIHldIG9mIG9wZW4pIHtcbiAgICBpZiAoaXNXYWxsKHgsIHkgLSAxKSkgbGluZShwZW4sIHgsIHksIHggKyAxLCB5KTtcbiAgICBpZiAoaXNXYWxsKHgsIHkgKyAxKSkgbGluZShwZW4sIHgsIHkgKyAxLCB4ICsgMSwgeSArIDEpO1xuICAgIGlmIChpc1dhbGwoeCAtIDEsIHkpKSBsaW5lKHBlbiwgeCwgeSwgeCwgeSArIDEpO1xuICAgIGlmIChpc1dhbGwoeCArIDEsIHkpKSBsaW5lKHBlbiwgeCArIDEsIHksIHggKyAxLCB5ICsgMSk7XG4gIH1cbiAgZHJhd1NoYWRvd3MocGVuKTtcbn1cblxuLy8gQ292ZXIgd2hhdCBjYW4ndCBiZSBzZWVuLiBUaGUgRE0gc3RpbGwgc2VlcyBldmVyeXRoaW5nLCB3aXRoIGEgbGlnaHQgc2hhZGVcbi8vIG92ZXIgdGhlIHNxdWFyZXMgdGhhdCBubyBwbGF5ZXIgc2VlcyByaWdodCBub3cuXG5mdW5jdGlvbiBkcmF3U2hhZG93cyhwZW46IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCkge1xuICBpZiAoIWdhbWUubWFwLnNpZ2h0KSByZXR1cm47XG4gIGNvbnN0IHNoYWRlOiBSZWNvcmQ8c3RyaW5nLCBudW1iZXI+ID0gZ2FtZS5kbSA/IHsgMDogMC4zLCAxOiAwLjMgfSA6IHsgMDogMSwgMTogMC42LCAyOiAwLjIyIH07XG4gIHBlbi5maWxsU3R5bGUgPSBDT0xPUlMuZGFyaztcbiAgZm9yIChsZXQgeSA9IDA7IHkgPCBnYW1lLm1hcC5yb3dzOyB5KyspIHtcbiAgICBmb3IgKGxldCB4ID0gMDsgeCA8IGdhbWUubWFwLmNvbHM7IHgrKykge1xuICAgICAgcGVuLmdsb2JhbEFscGhhID0gc2hhZGVbc2Vlbih4LCB5KV0gPz8gMDtcbiAgICAgIGlmIChwZW4uZ2xvYmFsQWxwaGEpIHBlbi5maWxsUmVjdCh4ICogY2VsbCwgeSAqIGNlbGwsIGNlbGwsIGNlbGwpO1xuICAgIH1cbiAgfVxuICBwZW4uZ2xvYmFsQWxwaGEgPSAxO1xufVxuXG4vLyBDb2xvdXIgdGhlIHNxdWFyZXMgdGhlIHNlbGVjdGVkIGNoYXJhY3RlciBjYW4gd2FsayB0byB0aGlzIHR1cm4uIFRoZSBjYW52YXNcbi8vIGhhcyBvbmUgcGl4ZWwgcGVyIHNxdWFyZSwgYW5kIHRoZSBzdHlsZSBzaGVldCBzdHJldGNoZXMgaXQgb3ZlciB0aGUgbWFwLlxuZnVuY3Rpb24gZHJhd1JlYWNoKCkge1xuICBjb25zdCB7IGNvbHMsIHJvd3MgfSA9IGdhbWUubWFwO1xuICByZWFjaENhbnZhcy53aWR0aCA9IGNvbHM7XG4gIHJlYWNoQ2FudmFzLmhlaWdodCA9IHJvd3M7XG4gIGNvbnN0IHRva2VuID0gZ2FtZS50b2tlbnNbc2VsZWN0ZWRdO1xuICBjb25zdCBmZWV0ID0gdG9rZW4gPyBmZWV0TGVmdCh0b2tlbikgOiBudWxsO1xuICBpZiAoZmVldCA9PT0gbnVsbCkgcmV0dXJuO1xuICBjb25zdCBwZW4gPSByZWFjaENhbnZhcy5nZXRDb250ZXh0KCcyZCcpITtcbiAgcGVuLmZpbGxTdHlsZSA9ICdyZ2IoMjQwIDE2NSAyMCAvIC4zOCknO1xuICBmb3IgKGNvbnN0IFtrZXksIGF3YXldIG9mIHdhbGthYmxlRnJvbSh0b2tlbikpIHtcbiAgICBpZiAoYXdheSA+IGZlZXQpIGNvbnRpbnVlO1xuICAgIGNvbnN0IFt4LCB5XSA9IGtleS5zcGxpdCgnLCcpLm1hcChOdW1iZXIpO1xuICAgIC8vIEJpZyB0b2tlbnMgY292ZXIgc2V2ZXJhbCBzcXVhcmVzIHdoZXJldmVyIHRoZXkgc3RvcC5cbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHRva2VuLnNpemU7IGkrKykge1xuICAgICAgZm9yIChsZXQgaiA9IDA7IGogPCB0b2tlbi5zaXplOyBqKyspIHtcbiAgICAgICAgcGVuLmNsZWFyUmVjdCh4ICsgaSwgeSArIGosIDEsIDEpO1xuICAgICAgICBwZW4uZmlsbFJlY3QoeCArIGksIHkgKyBqLCAxLCAxKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cbn1cblxuZnVuY3Rpb24gbGluZShwZW46IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCwgeDE6IG51bWJlciwgeTE6IG51bWJlciwgeDI6IG51bWJlciwgeTI6IG51bWJlcikge1xuICBwZW4uYmVnaW5QYXRoKCk7XG4gIHBlbi5tb3ZlVG8oeDEgKiBjZWxsLCB5MSAqIGNlbGwpO1xuICBwZW4ubGluZVRvKHgyICogY2VsbCwgeTIgKiBjZWxsKTtcbiAgcGVuLnN0cm9rZSgpO1xufVxuXG4vLyAtLS0tLS0tLS0tIERyYXdpbmcgdG9rZW5zIC0tLS0tLS0tLS1cblxuZnVuY3Rpb24gaW5pdGlhbHMobmFtZTogc3RyaW5nKSB7XG4gIGNvbnN0IHdvcmRzID0gbmFtZS50cmltKCkuc3BsaXQoL1xccysvKTtcbiAgY29uc3QgbGFzdCA9IHdvcmRzW3dvcmRzLmxlbmd0aCAtIDFdO1xuICAvLyBcIkdvYmxpbiAyXCIgYmVjb21lcyBHMiwgXCJNaXJhIFRob3JuXCIgYmVjb21lcyBNVFxuICByZXR1cm4gKCh3b3Jkc1swXT8uWzBdID8/ICc/JykgKyAod29yZHMubGVuZ3RoID4gMSA/IGxhc3Quc2xpY2UoMCwgMikucmVwbGFjZSgvXFxELiovLCBsYXN0WzBdKSA6ICcnKSkudG9VcHBlckNhc2UoKTtcbn1cblxuZnVuY3Rpb24gZHJhd1Rva2VucygpIHtcbiAgZm9yIChjb25zdCBpZCBvZiBzZWxlY3Rpb24pIGlmICghZ2FtZS50b2tlbnNbaWRdKSBzZWxlY3Rpb24uZGVsZXRlKGlkKTtcbiAgc2VsZWN0ZWQgPSBzZWxlY3Rpb24uc2l6ZSA9PT0gMSA/IFsuLi5zZWxlY3Rpb25dWzBdIDogJyc7XG4gIGZvciAoY29uc3QgZWwgb2YgWy4uLmxheWVyLmNoaWxkcmVuXSBhcyBIVE1MRWxlbWVudFtdKSBpZiAoIWdhbWUudG9rZW5zW2VsLmRhdGFzZXQuaWQhXSkgZWwucmVtb3ZlKCk7XG5cbiAgZm9yIChjb25zdCB0b2tlbiBvZiBPYmplY3QudmFsdWVzKGdhbWUudG9rZW5zKSkge1xuICAgIGxldCBlbCA9IGxheWVyLnF1ZXJ5U2VsZWN0b3I8SFRNTEVsZW1lbnQ+KGBbZGF0YS1pZD1cIiR7dG9rZW4uaWR9XCJdYCk7XG4gICAgaWYgKCFlbCkge1xuICAgICAgZWwgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdidXR0b24nKTtcbiAgICAgIGVsLmNsYXNzTmFtZSA9ICd0b2tlbic7XG4gICAgICBlbC5kYXRhc2V0LmlkID0gdG9rZW4uaWQ7XG4gICAgICBlbC5hcHBlbmQoZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc3BhbicpLCBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzbWFsbCcpLCBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdpJykpO1xuICAgICAgbGF5ZXIuYXBwZW5kKGVsKTtcbiAgICB9XG4gICAgY29uc3QgY2hhcmFjdGVyID0gZ2FtZS5jaGFyYWN0ZXJzW3Rva2VuLmNoYXJhY3RlcklkXTtcbiAgICBjb25zdCBuYW1lID0gY2hhcmFjdGVyPy5uYW1lIHx8IHRva2VuLm5hbWU7XG4gICAgY29uc3QgW2ZhY2UsIGxhYmVsLCBocF0gPSBbLi4uZWwuY2hpbGRyZW5dIGFzIEhUTUxFbGVtZW50W107XG4gICAgZmFjZS50ZXh0Q29udGVudCA9IGluaXRpYWxzKG5hbWUpO1xuICAgIGxhYmVsLnRleHRDb250ZW50ID0gbmFtZTtcbiAgICBocC5oaWRkZW4gPSAhY2hhcmFjdGVyO1xuICAgIGlmIChjaGFyYWN0ZXIpIGhwLnN0eWxlLnNldFByb3BlcnR5KCctLWhwJywgU3RyaW5nKE1hdGgubWluKDEsIGNoYXJhY3Rlci5ocCAvIGNoYXJhY3Rlci5tYXhIcCkpKTtcbiAgICBlbC5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBuYW1lXG4gICAgICArIChjaGFyYWN0ZXIgPyBgLCAke2NoYXJhY3Rlci5ocH0gb2YgJHtjaGFyYWN0ZXIubWF4SHB9IGhpdCBwb2ludHNgIDogJycpXG4gICAgICArICh0b2tlbi5oaWRkZW4gPyAnLCBoaWRkZW4gZnJvbSBwbGF5ZXJzJyA6ICcnKSk7XG4gICAgZWwuY2xhc3NMaXN0LnRvZ2dsZSgnZ2hvc3QnLCB0b2tlbi5oaWRkZW4pO1xuICAgIGVsLmNsYXNzTGlzdC50b2dnbGUoJ21pbmUnLCAhZ2FtZS5kbSAmJiBjYW5FZGl0VG9rZW4odG9rZW4pKTtcbiAgICBlbC5jbGFzc0xpc3QudG9nZ2xlKCdzZWxlY3RlZCcsIHNlbGVjdGlvbi5oYXModG9rZW4uaWQpKTtcbiAgICBlbC5jbGFzc0xpc3QudG9nZ2xlKCduYW1lZCcsIHRva2VuLmlkID09PSBzZWxlY3RlZCk7IC8vIG5hbWVzIHdvdWxkIG92ZXJsYXAgaW4gYSBncm91cFxuICAgIGVsLmNsYXNzTGlzdC50b2dnbGUoJ2Rvd24nLCAhIWNoYXJhY3RlciAmJiBjaGFyYWN0ZXIuaHAgPT09IDApO1xuICAgIGVsLnN0eWxlLnNldFByb3BlcnR5KCctLWNvbG9yJywgdG9rZW4uY29sb3IpO1xuICAgIGVsLnN0eWxlLnNldFByb3BlcnR5KCctLXNpemUnLCBTdHJpbmcodG9rZW4uc2l6ZSkpO1xuICAgIGVsLmNsYXNzTGlzdC50b2dnbGUoJ3R1cm4nLCBnYW1lLmNvbWJhdD8udHVybk9mID09PSB0b2tlbi5pZCk7XG4gICAgLy8gU2xpZGUgdG8gYSBuZXcgc3F1YXJlLCBidXQgZG9uJ3Qgc2xpZGUgd2hlbiB0aGUgbWFwIGlzIG9ubHkgem9vbWluZy5cbiAgICBjb25zdCBzcXVhcmUgPSBgJHt0b2tlbi54fSwke3Rva2VuLnl9YDtcbiAgICBpZiAoZHJhZz8uaWQgIT09IHRva2VuLmlkKSB7XG4gICAgICBlbC5jbGFzc0xpc3QudG9nZ2xlKCdnbGlkZScsICEhZWwuZGF0YXNldC5zcXVhcmUgJiYgZWwuZGF0YXNldC5zcXVhcmUgIT09IHNxdWFyZSk7XG4gICAgICBlbC5kYXRhc2V0LnNxdWFyZSA9IHNxdWFyZTtcbiAgICAgIHBsYWNlKGVsLCB0b2tlbi54ICogY2VsbCwgdG9rZW4ueSAqIGNlbGwpO1xuICAgIH1cbiAgfVxuICBkcmF3VG9rZW5CYXIoKTtcbiAgZHJhd0dyb3VwQmFyKCk7XG4gIGRyYXdSZWFjaCgpO1xuICBkcmF3RGFya0hpbnQoKTtcbn1cblxuLy8gV2l0aCBsaW1pdGVkIHZpc2lvbiwgeW91IG5lZWQgYSBjaGFyYWN0ZXIgb24gdGhlIG1hcCB0byBzZWUgYW55dGhpbmcuXG5mdW5jdGlvbiBkcmF3RGFya0hpbnQoKSB7XG4gICQoJ2luLXRoZS1kYXJrJykuaGlkZGVuID0gZ2FtZS5kbSB8fCAhZ2FtZS5tYXAudmlzaW9uXG4gICAgfHwgT2JqZWN0LnZhbHVlcyhnYW1lLnRva2Vucykuc29tZShjYW5FZGl0VG9rZW4pO1xufVxuXG4vLyBVc2VkIGJ5IHRoZSB0dXJuIGJhci5cbmV4cG9ydCBmdW5jdGlvbiBzaG93VG9rZW4oaWQ6IHN0cmluZykge1xuICBkb2N1bWVudC5ib2R5LmRhdGFzZXQudmlldyA9ICdtYXAnO1xuICBzZWxlY3RPbmx5KFtpZF0pO1xuICBsYXllci5xdWVyeVNlbGVjdG9yKGBbZGF0YS1pZD1cIiR7aWR9XCJdYCk/LnNjcm9sbEludG9WaWV3KHsgYmxvY2s6ICdjZW50ZXInLCBpbmxpbmU6ICdjZW50ZXInLCBiZWhhdmlvcjogJ3Ntb290aCcgfSk7XG59XG5cbmNvbnN0IHBsYWNlID0gKGVsOiBIVE1MRWxlbWVudCwgbGVmdDogbnVtYmVyLCB0b3A6IG51bWJlcikgPT4geyBlbC5zdHlsZS5sZWZ0ID0gYCR7bGVmdH1weGA7IGVsLnN0eWxlLnRvcCA9IGAke3RvcH1weGA7IH07XG5cbmZ1bmN0aW9uIGRyYXdUb2tlbkJhcigpIHtcbiAgY29uc3QgdG9rZW4gPSBnYW1lLnRva2Vuc1tzZWxlY3RlZF07XG4gIGNvbnN0IGNoYXJhY3RlciA9IHRva2VuICYmIGdhbWUuY2hhcmFjdGVyc1t0b2tlbi5jaGFyYWN0ZXJJZF07XG4gIGNvbnN0IG1pbmUgPSAhIXRva2VuICYmIGNhbkVkaXRUb2tlbih0b2tlbik7XG4gICQoJ3Rva2VuLWJhcicpLmhpZGRlbiA9ICFtaW5lICYmICFjaGFyYWN0ZXI7IC8vIG5vdGhpbmcgdG8gb2ZmZXJcbiAgaWYgKCF0b2tlbikgcmV0dXJuO1xuICAvLyBBIHBsYXllcidzIGNoYXJhY3RlciB0YWtlcyBpdHMgbmFtZSBmcm9tIHRoZSBzaGVldC4gRm9yIGV2ZXJ5dGhpbmcgZWxzZSxcbiAgLy8gdGhpcyBpcyB0aGUgbmFtZSB0aGF0IHBsYXllcnMgc2VlLlxuICAkKCd0b2dnbGUtaGlkZGVuJykudGV4dENvbnRlbnQgPSB0b2tlbi5oaWRkZW4gPyAnUmV2ZWFsIHRvIHBsYXllcnMnIDogJ0hpZGUgZnJvbSBwbGF5ZXJzJztcbiAgbmFtZUlucHV0LmNsb3Nlc3QoJ2xhYmVsJykhLmhpZGRlbiA9ICFnYW1lLmRtIHx8ICEhY2hhcmFjdGVyPy5vd25lcklkO1xuICBzaXplSW5wdXQuY2xvc2VzdCgnbGFiZWwnKSEuaGlkZGVuID0gIW1pbmU7XG4gIGNvbG9ySW5wdXQuY2xvc2VzdCgnbGFiZWwnKSEuaGlkZGVuID0gIW1pbmU7XG4gICQoJ3JlbW92ZS10b2tlbicpLmhpZGRlbiA9ICFtaW5lO1xuICAkKCdvcGVuLXNoZWV0JykuaGlkZGVuID0gIWNoYXJhY3RlcjtcbiAgaWYgKGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQgIT09IG5hbWVJbnB1dCkgbmFtZUlucHV0LnZhbHVlID0gdG9rZW4ubmFtZTtcbiAgc2l6ZUlucHV0LnZhbHVlID0gU3RyaW5nKHRva2VuLnNpemUpO1xuICBjb2xvcklucHV0LnZhbHVlID0gdG9rZW4uY29sb3I7XG59XG5cbi8vIFNldmVyYWwgdG9rZW5zIGF0IG9uY2U6IHRoZSBETSBjYW4gcmV2ZWFsIG9yIGhpZGUgdGhlbSB0b2dldGhlci5cbmZ1bmN0aW9uIGRyYXdHcm91cEJhcigpIHtcbiAgY29uc3QgdG9rZW5zID0gWy4uLnNlbGVjdGlvbl0ubWFwKChpZCkgPT4gZ2FtZS50b2tlbnNbaWRdKTtcbiAgJCgnZ3JvdXAtYmFyJykuaGlkZGVuID0gdG9rZW5zLmxlbmd0aCA8IDI7XG4gICQoJ2dyb3VwLWNvdW50JykudGV4dENvbnRlbnQgPSBgJHt0b2tlbnMubGVuZ3RofSB0b2tlbnMgc2VsZWN0ZWRgO1xuICAkKCdncm91cC1yZXZlYWwnKS5oaWRkZW4gPSAhdG9rZW5zLnNvbWUoKHRva2VuKSA9PiB0b2tlbi5oaWRkZW4pO1xuICAkKCdncm91cC1oaWRlJykuaGlkZGVuID0gIXRva2Vucy5zb21lKCh0b2tlbikgPT4gIXRva2VuLmhpZGRlbik7XG59XG5cbi8vIFNlbGVjdCB0aGVzZSB0b2tlbnMgYW5kIG5vdGhpbmcgZWxzZS4gQW4gZW1wdHkgbGlzdCBjbGVhcnMgdGhlIHNlbGVjdGlvbi5cbmZ1bmN0aW9uIHNlbGVjdE9ubHkoaWRzOiBzdHJpbmdbXSkge1xuICBzZWxlY3Rpb24uY2xlYXIoKTtcbiAgZm9yIChjb25zdCBpZCBvZiBpZHMpIHNlbGVjdGlvbi5hZGQoaWQpO1xuICBkcmF3VG9rZW5zKCk7XG59XG5cbi8vIEhvbGRpbmcgU2hpZnQgKG9yIEN0cmwsIG9yIENtZCBvbiBhIE1hYykgbWVhbnMgXCJhZGQgdG8gdGhlIHNlbGVjdGlvblwiLlxuY29uc3QgaXNBZGRpbmcgPSAoZXZlbnQ6IE1vdXNlRXZlbnQpID0+XG4gIGdhbWUuZG0gJiYgKGV2ZW50LnNoaWZ0S2V5IHx8IGV2ZW50LmN0cmxLZXkgfHwgZXZlbnQubWV0YUtleSk7XG5cbmNvbnN0IHVwZGF0ZVRva2VuID0gKGlkOiBzdHJpbmcsIGZpZWxkczogUGFydGlhbDxUb2tlbj4pID0+XG4gIGNoYW5nZSh7IHR5cGU6ICd1cGRhdGUnLCBjb2xsZWN0aW9uOiAndG9rZW5zJywgaWQsIGZpZWxkcyB9KTtcblxuLy8gLS0tLS0tLS0tLSBNb3ZpbmcgdG9rZW5zIC0tLS0tLS0tLS1cblxuY29uc3QgdG9rZW5BdCA9IChldmVudDogRXZlbnQpID0+IChldmVudC50YXJnZXQgYXMgRWxlbWVudCkuY2xvc2VzdDxIVE1MRWxlbWVudD4oJy50b2tlbicpO1xuXG5mdW5jdGlvbiBzcXVhcmVBdChldmVudDogeyBjbGllbnRYOiBudW1iZXI7IGNsaWVudFk6IG51bWJlciB9KSB7XG4gIGNvbnN0IGJveCA9IGJvYXJkLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICByZXR1cm4ge1xuICAgIHg6IE1hdGgubWF4KDAsIE1hdGgubWluKGdhbWUubWFwLmNvbHMgLSAxLCBNYXRoLmZsb29yKChldmVudC5jbGllbnRYIC0gYm94LmxlZnQpIC8gY2VsbCkpKSxcbiAgICB5OiBNYXRoLm1heCgwLCBNYXRoLm1pbihnYW1lLm1hcC5yb3dzIC0gMSwgTWF0aC5mbG9vcigoZXZlbnQuY2xpZW50WSAtIGJveC50b3ApIC8gY2VsbCkpKSxcbiAgfTtcbn1cblxubGF5ZXIuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmRvd24nLCAoZXZlbnQpID0+IHtcbiAgY29uc3QgZWwgPSB0b2tlbkF0KGV2ZW50KTtcbiAgaWYgKCFlbCB8fCB0b29sICE9PSAnbW92ZScgfHwgZXZlbnQuYnV0dG9uICE9PSAwIHx8IGlzQWRkaW5nKGV2ZW50KSkgcmV0dXJuO1xuICBjb25zdCB0b2tlbiA9IGdhbWUudG9rZW5zW2VsLmRhdGFzZXQuaWQhXTtcbiAgaWYgKCFjYW5Nb3ZlTm93KHRva2VuKSkgcmV0dXJuOyAvLyB0aGUgY2xpY2sgYmVsb3cgc3RpbGwgc2VsZWN0cyBpdFxuICBqdXN0RHJhZ2dlZCA9IGZhbHNlO1xuICBkcmFnID0ge1xuICAgIGlkOiB0b2tlbi5pZCwgZWwsIHBvaW50ZXI6IGV2ZW50LnBvaW50ZXJJZCxcbiAgICBncmFiWDogZXZlbnQuY2xpZW50WCAtIHRva2VuLnggKiBjZWxsLCBncmFiWTogZXZlbnQuY2xpZW50WSAtIHRva2VuLnkgKiBjZWxsLFxuICAgIHg6IHRva2VuLngsIHk6IHRva2VuLnksIGFsbG93ZWQ6IHRydWUsIHdhbGthYmxlOiB3YWxrYWJsZUZyb20odG9rZW4pLFxuICB9O1xuICBlbC5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICBpZiAoIXNlbGVjdGlvbi5oYXModG9rZW4uaWQpKSBzZWxlY3RPbmx5KFt0b2tlbi5pZF0pO1xufSk7XG5cbmxheWVyLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJtb3ZlJywgKGV2ZW50KSA9PiB7XG4gIGlmICghZHJhZyB8fCBldmVudC5wb2ludGVySWQgIT09IGRyYWcucG9pbnRlcikgcmV0dXJuO1xuICBjb25zdCB0b2tlbiA9IGdhbWUudG9rZW5zW2RyYWcuaWRdO1xuICBpZiAoIXRva2VuKSB7IGRyYWcgPSBudWxsOyByZXR1cm47IH1cbiAgY29uc3QgbGVmdCA9IGV2ZW50LmNsaWVudFggLSBkcmFnLmdyYWJYO1xuICBjb25zdCB0b3AgPSBldmVudC5jbGllbnRZIC0gZHJhZy5ncmFiWTtcbiAgcGxhY2UoZHJhZy5lbCwgbGVmdCwgdG9wKTtcbiAganVzdERyYWdnZWQgPSB0cnVlO1xuICBjb25zdCB4ID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oZ2FtZS5tYXAuY29scyAtIHRva2VuLnNpemUsIE1hdGgucm91bmQobGVmdCAvIGNlbGwpKSk7XG4gIGNvbnN0IHkgPSBNYXRoLm1heCgwLCBNYXRoLm1pbihnYW1lLm1hcC5yb3dzIC0gdG9rZW4uc2l6ZSwgTWF0aC5yb3VuZCh0b3AgLyBjZWxsKSkpO1xuICAvLyBQbGF5ZXJzIHdhbGsgYXJvdW5kIHdhbGxzLiBUaGUgRE0gbWF5IHB1dCB0b2tlbnMgYW55d2hlcmUsIHNvIGZvciB0aGUgRE0gd2VcbiAgLy8ganVzdCBtZWFzdXJlLiBEaWFnb25hbHMgY291bnQgdGhlIHNhbWUgYXMgc3RyYWlnaHQgbGluZXMuXG4gIGNvbnN0IGZlZXQgPSBnYW1lLmRtXG4gICAgPyBGRUVUICogTWF0aC5tYXgoTWF0aC5hYnMoeCAtIHRva2VuLngpLCBNYXRoLmFicyh5IC0gdG9rZW4ueSkpXG4gICAgOiBkcmFnLndhbGthYmxlLmdldChgJHt4fSwke3l9YCk7XG4gIGNvbnN0IGxpbWl0ID0gbW92ZUxpbWl0KHRva2VuKTtcbiAgT2JqZWN0LmFzc2lnbihkcmFnLCB7IHgsIHksIGFsbG93ZWQ6IGZlZXQgIT09IHVuZGVmaW5lZCAmJiBmZWV0IDw9IGxpbWl0IH0pO1xuICBkcmFnLmVsLmNsYXNzTGlzdC50b2dnbGUoJ2Jsb2NrZWQnLCAhZHJhZy5hbGxvd2VkKTtcbiAgaWYgKGZlZXQgPT09IHVuZGVmaW5lZCkgZHJhZy5lbC5kYXRhc2V0LmZlZXQgPSAnQ2FuXHUyMDE5dCBnZXQgdGhlcmUnO1xuICBlbHNlIGlmIChmZWV0ID4gbGltaXQpIGRyYWcuZWwuZGF0YXNldC5mZWV0ID0gYCR7ZmVldH0gZnQgaXMgdG9vIGZhcmA7XG4gIGVsc2UgZHJhZy5lbC5kYXRhc2V0LmZlZXQgPSBgJHtmZWV0fSBmdGA7XG59KTtcblxuZnVuY3Rpb24gZW5kRHJhZyhldmVudDogUG9pbnRlckV2ZW50KSB7XG4gIGlmICghZHJhZyB8fCBldmVudC5wb2ludGVySWQgIT09IGRyYWcucG9pbnRlcikgcmV0dXJuO1xuICBjb25zdCB7IGlkLCBlbCwgeCwgeSwgYWxsb3dlZCB9ID0gZHJhZztcbiAgY29uc3QgdG9rZW4gPSBnYW1lLnRva2Vuc1tpZF07XG4gIGRlbGV0ZSBlbC5kYXRhc2V0LmZlZXQ7XG4gIGVsLmNsYXNzTGlzdC5yZW1vdmUoJ2Jsb2NrZWQnKTtcbiAgZGVsZXRlIGVsLmRhdGFzZXQuc3F1YXJlOyAvLyBpdCBpcyB1bmRlciB0aGUgbW91c2UsIHNvIGRvbid0IHNsaWRlXG4gIGRyYWcgPSBudWxsO1xuICAvLyBUaGUgbW92ZSBoYXBwZW5zIHdoZW4geW91IGxldCBnbywgc28gbm9ib2R5IGNhbiBwZWVrIGFyb3VuZCBhIGNvcm5lciBmaXJzdC5cbiAgaWYgKHRva2VuICYmIGFsbG93ZWQgJiYgZXZlbnQudHlwZSA9PT0gJ3BvaW50ZXJ1cCcgJiYgKHggIT09IHRva2VuLnggfHwgeSAhPT0gdG9rZW4ueSkpIHtcbiAgICB1cGRhdGVUb2tlbihpZCwgeyB4LCB5IH0pO1xuICB9XG4gIGRyYXdUb2tlbnMoKTtcbn1cbmxheWVyLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJ1cCcsIGVuZERyYWcpO1xubGF5ZXIuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmNhbmNlbCcsIGVuZERyYWcpO1xuXG5sYXllci5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIChldmVudCkgPT4ge1xuICBjb25zdCBlbCA9IHRva2VuQXQoZXZlbnQpO1xuICBjb25zdCB3YXNEcmFnID0ganVzdERyYWdnZWQ7XG4gIGp1c3REcmFnZ2VkID0gZmFsc2U7XG4gIGlmICghZWwgfHwgdG9vbCAhPT0gJ21vdmUnIHx8IHdhc0RyYWcpIHJldHVybjtcbiAgY29uc3QgaWQgPSBlbC5kYXRhc2V0LmlkITtcbiAgaWYgKCFpc0FkZGluZyhldmVudCkpIHJldHVybiBzZWxlY3RPbmx5KFtpZF0pO1xuICBpZiAoc2VsZWN0aW9uLmhhcyhpZCkpIHNlbGVjdGlvbi5kZWxldGUoaWQpOyBlbHNlIHNlbGVjdGlvbi5hZGQoaWQpO1xuICBkcmF3VG9rZW5zKCk7XG59KTtcblxuY29uc3QgU1RFUFM6IFJlY29yZDxzdHJpbmcsIFtudW1iZXIsIG51bWJlcl0gfCB1bmRlZmluZWQ+ID0ge1xuICBBcnJvd0xlZnQ6IFstMSwgMF0sIEFycm93UmlnaHQ6IFsxLCAwXSwgQXJyb3dVcDogWzAsIC0xXSwgQXJyb3dEb3duOiBbMCwgMV0sXG59O1xuXG5sYXllci5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGV2ZW50KSA9PiB7XG4gIGNvbnN0IHRva2VuID0gZ2FtZS50b2tlbnNbdG9rZW5BdChldmVudCk/LmRhdGFzZXQuaWQgPz8gJyddO1xuICBjb25zdCBzdGVwID0gU1RFUFNbZXZlbnQua2V5XTtcbiAgaWYgKCF0b2tlbiB8fCAhc3RlcCB8fCAhY2FuTW92ZU5vdyh0b2tlbikpIHJldHVybjtcbiAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgY29uc3QgeCA9IE1hdGgubWF4KDAsIHRva2VuLnggKyBzdGVwWzBdKTtcbiAgY29uc3QgeSA9IE1hdGgubWF4KDAsIHRva2VuLnkgKyBzdGVwWzFdKTtcbiAgaWYgKCFnYW1lLmRtICYmICh3YWxrYWJsZUZyb20odG9rZW4pLmdldChgJHt4fSwke3l9YCkgPz8gSW5maW5pdHkpID4gbW92ZUxpbWl0KHRva2VuKSkgcmV0dXJuO1xuICB1cGRhdGVUb2tlbih0b2tlbi5pZCwgeyB4LCB5IH0pO1xufSk7XG5cbi8vIC0tLS0tLS0tLS0gRGlnZ2luZyByb29tcyAtLS0tLS0tLS0tXG5cbmxldCBkaWdnaW5nID0gZmFsc2U7XG5cbmJvYXJkLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgKGV2ZW50KSA9PiB7XG4gIGlmICh0b29sID09PSAnbW92ZScgfHwgZXZlbnQuYnV0dG9uICE9PSAwKSByZXR1cm47XG4gIGRpZ2dpbmcgPSB0cnVlO1xuICBib2FyZC5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICBkaWcoZXZlbnQpO1xufSk7XG5ib2FyZC5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIChldmVudCkgPT4geyBpZiAoZGlnZ2luZykgZGlnKGV2ZW50KTsgfSk7XG5cbmZ1bmN0aW9uIGRpZyhldmVudDogUG9pbnRlckV2ZW50KSB7XG4gIGNvbnN0IHsgeCwgeSB9ID0gc3F1YXJlQXQoZXZlbnQpO1xuICBzdHJva2UuYWRkKGAke3h9LCR7eX1gKTtcbiAgZHJhd01hcCgpO1xufVxuXG5mdW5jdGlvbiBmaW5pc2hEaWdnaW5nKCkge1xuICBpZiAoIWRpZ2dpbmcpIHJldHVybjtcbiAgZGlnZ2luZyA9IGZhbHNlO1xuICBjaGFuZ2UoeyB0eXBlOiAnY2FydmUnLCBjZWxsczogWy4uLnN0cm9rZV0sIG9wZW46IHRvb2wgPT09ICdkaWcnIH0pO1xuICBzdHJva2UuY2xlYXIoKTtcbn1cbmJvYXJkLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJ1cCcsIGZpbmlzaERpZ2dpbmcpO1xuYm9hcmQuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmNhbmNlbCcsIGZpbmlzaERpZ2dpbmcpO1xuXG4vLyAtLS0tLS0tLS0tIEJ1dHRvbnMgLS0tLS0tLS0tLVxuXG5mb3IgKGNvbnN0IGJ1dHRvbiBvZiB0b29sQnV0dG9ucykge1xuICBidXR0b24ub25jbGljayA9ICgpID0+IHtcbiAgICB0b29sID0gYnV0dG9uLmRhdGFzZXQudG9vbCBhcyBUb29sO1xuICAgIGJvYXJkLmRhdGFzZXQudG9vbCA9IHRvb2w7XG4gICAgZm9yIChjb25zdCBiIG9mIHRvb2xCdXR0b25zKSBiLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKGIgPT09IGJ1dHRvbikpO1xuICAgIGlmICh0b29sICE9PSAnbW92ZScpIHNlbGVjdE9ubHkoW10pO1xuICB9O1xufVxuXG4vLyBEcmFnZ2luZywgem9vbWluZyBhbmQgdGhlIHNlbGVjdGlvbiBib3ggbGl2ZSBpbiBjYW1lcmEudHMuXG5jb25zdCBjYW1lcmEgPSBzdGFydENhbWVyYSh7XG4gIGdldENlbGw6ICgpID0+IGNlbGwsXG4gIHNldENlbGwoc2l6ZSkge1xuICAgIGNlbGwgPSBzaXplO1xuICAgIGRyYXdNYXAoKTtcbiAgICBkcmF3VG9rZW5zKCk7XG4gIH0sXG4gIGlzQnVzeTogKCkgPT4gZHJhZyAhPT0gbnVsbCB8fCBkaWdnaW5nLFxuICBjYW5QYW46IChldmVudCkgPT4gdG9vbCA9PT0gJ21vdmUnICYmICF0b2tlbkF0KGV2ZW50KSxcbiAgY2FuQm94U2VsZWN0OiBpc0FkZGluZyxcbiAgb25FbXB0eUNsaWNrOiAoKSA9PiBzZWxlY3RPbmx5KFtdKSxcbiAgb25Cb3gobGVmdCwgdG9wLCByaWdodCwgYm90dG9tKSB7XG4gICAgZm9yIChjb25zdCB7IGlkLCB4LCB5LCBzaXplIH0gb2YgT2JqZWN0LnZhbHVlcyhnYW1lLnRva2VucykpIHtcbiAgICAgIGlmICh4IDwgcmlnaHQgJiYgeCArIHNpemUgPiBsZWZ0ICYmIHkgPCBib3R0b20gJiYgeSArIHNpemUgPiB0b3ApIHNlbGVjdGlvbi5hZGQoaWQpO1xuICAgIH1cbiAgICBkcmF3VG9rZW5zKCk7XG4gIH0sXG59KTtcblxuLy8gLS0tLS0tLS0tLSBCdXR0b25zIGZvciBzZXZlcmFsIHRva2VucyAtLS0tLS0tLS0tXG5cbmZ1bmN0aW9uIHNldEhpZGRlbihoaWRkZW46IGJvb2xlYW4pIHtcbiAgZm9yIChjb25zdCBpZCBvZiBzZWxlY3Rpb24pIHtcbiAgICBpZiAoZ2FtZS50b2tlbnNbaWRdLmhpZGRlbiAhPT0gaGlkZGVuKSB1cGRhdGVUb2tlbihpZCwgeyBoaWRkZW4gfSk7XG4gIH1cbn1cbiQoJ2dyb3VwLXJldmVhbCcpLm9uY2xpY2sgPSAoKSA9PiBzZXRIaWRkZW4oZmFsc2UpO1xuJCgnZ3JvdXAtaGlkZScpLm9uY2xpY2sgPSAoKSA9PiBzZXRIaWRkZW4odHJ1ZSk7XG4kKCdncm91cC1yZW1vdmUnKS5vbmNsaWNrID0gKCkgPT4ge1xuICBpZiAoIWNvbmZpcm0oYFJlbW92ZSAke3NlbGVjdGlvbi5zaXplfSB0b2tlbnMgZnJvbSB0aGUgbWFwPyBUaGlzIGNhbid0IGJlIHVuZG9uZS5gKSkgcmV0dXJuO1xuICBmb3IgKGNvbnN0IGlkIG9mIHNlbGVjdGlvbikgY2hhbmdlKHsgdHlwZTogJ3JlbW92ZScsIGNvbGxlY3Rpb246ICd0b2tlbnMnLCBpZCB9KTtcbn07XG5cbi8vIC0tLS0tLS0tLS0gQWRkaW5nIHRva2VucyAtLS0tLS0tLS0tXG5cbi8vIEZpbmQgYSBmcmVlIHNxdWFyZSBuZWFyIHRoZSBtaWRkbGUgb2Ygd2hhdCBpcyBvbiBzY3JlZW4uXG5mdW5jdGlvbiBmcmVlU3F1YXJlKCkge1xuICBjb25zdCB2aWV3ID0gJCgnc2Nyb2xsZXInKS5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgY29uc3QgbWlkZGxlID0gc3F1YXJlQXQoeyBjbGllbnRYOiB2aWV3LmxlZnQgKyB2aWV3LndpZHRoIC8gMiwgY2xpZW50WTogdmlldy50b3AgKyB2aWV3LmhlaWdodCAvIDIgfSk7XG4gIGNvbnN0IHsgY29scywgcm93cywgaW1hZ2UgfSA9IGdhbWUubWFwO1xuICBjb25zdCBmbG9vciA9IG5ldyBTZXQoZ2FtZS5tYXAuZmxvb3IpO1xuICBjb25zdCBjb3ZlcmVkID0gKHg6IG51bWJlciwgeTogbnVtYmVyKSA9PiBPYmplY3QudmFsdWVzKGdhbWUudG9rZW5zKS5zb21lKFxuICAgICh0KSA9PiB4ID49IHQueCAmJiB4IDwgdC54ICsgdC5zaXplICYmIHkgPj0gdC55ICYmIHkgPCB0LnkgKyB0LnNpemUpO1xuICBsZXQgYmVzdCA9IG1pZGRsZSwgYmVzdERpc3RhbmNlID0gSW5maW5pdHk7XG4gIGZvciAobGV0IHggPSAwOyB4IDwgY29sczsgeCsrKSB7XG4gICAgZm9yIChsZXQgeSA9IDA7IHkgPCByb3dzOyB5KyspIHtcbiAgICAgIGNvbnN0IGRpc3RhbmNlID0gTWF0aC5oeXBvdCh4IC0gbWlkZGxlLngsIHkgLSBtaWRkbGUueSk7XG4gICAgICBpZiAoZGlzdGFuY2UgPCBiZXN0RGlzdGFuY2UgJiYgIWNvdmVyZWQoeCwgeSkgJiYgKGltYWdlIHx8IGZsb29yLmhhcyhgJHt4fSwke3l9YCkpKSB7XG4gICAgICAgIGJlc3QgPSB7IHgsIHkgfTtcbiAgICAgICAgYmVzdERpc3RhbmNlID0gZGlzdGFuY2U7XG4gICAgICB9XG4gICAgfVxuICB9XG4gIHJldHVybiBiZXN0O1xufVxuXG5leHBvcnQgZnVuY3Rpb24gYWRkVG9rZW4oZmllbGRzOiBQYXJ0aWFsPFRva2VuPikge1xuICBjaGFuZ2UoeyB0eXBlOiAnYWRkJywgY29sbGVjdGlvbjogJ3Rva2VucycsIGZpZWxkczogeyAuLi5mcmVlU3F1YXJlKCksIC4uLmZpZWxkcyB9IH0pO1xufVxuXG4kKCdhZGQtdG9rZW4nKS5vbmNsaWNrID0gKCkgPT4ge1xuICBjb25zdCBjb3VudCA9IE9iamVjdC52YWx1ZXMoZ2FtZS50b2tlbnMpLmZpbHRlcigodCkgPT4gIXQuY2hhcmFjdGVySWQpLmxlbmd0aDtcbiAgYWRkVG9rZW4oeyBuYW1lOiBgTW9uc3RlciAke2NvdW50ICsgMX1gLCBjb2xvcjogJyNiMzM2MmInIH0pO1xufTtcblxubmFtZUlucHV0Lm9uaW5wdXQgPSAoKSA9PiB1cGRhdGVUb2tlbihzZWxlY3RlZCwgeyBuYW1lOiBuYW1lSW5wdXQudmFsdWUgfSk7XG5zaXplSW5wdXQub25jaGFuZ2UgPSAoKSA9PiB1cGRhdGVUb2tlbihzZWxlY3RlZCwgeyBzaXplOiBOdW1iZXIoc2l6ZUlucHV0LnZhbHVlKSB9KTtcbmNvbG9ySW5wdXQub25pbnB1dCA9ICgpID0+IHVwZGF0ZVRva2VuKHNlbGVjdGVkLCB7IGNvbG9yOiBjb2xvcklucHV0LnZhbHVlIH0pO1xuJCgndG9nZ2xlLWhpZGRlbicpLm9uY2xpY2sgPSAoKSA9PiB7XG4gIGNvbnN0IHRva2VuID0gZ2FtZS50b2tlbnNbc2VsZWN0ZWRdO1xuICB1cGRhdGVUb2tlbihzZWxlY3RlZCwgeyBoaWRkZW46ICF0b2tlbi5oaWRkZW4gfSk7XG59O1xuJCgncmVtb3ZlLXRva2VuJykub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICdyZW1vdmUnLCBjb2xsZWN0aW9uOiAndG9rZW5zJywgaWQ6IHNlbGVjdGVkIH0pO1xuJCgnb3Blbi1zaGVldCcpLm9uY2xpY2sgPSAoKSA9PiBvcGVuQ2hhcmFjdGVyKGdhbWUudG9rZW5zW3NlbGVjdGVkXS5jaGFyYWN0ZXJJZCk7XG5cbmNvbnN0IHJlc2l6ZSA9ICgpID0+IGNoYW5nZSh7XG4gIHR5cGU6ICdyZXNpemVNYXAnLFxuICBjb2xzOiBNYXRoLnJvdW5kKE51bWJlcihjb2xzSW5wdXQudmFsdWUpKSB8fCBnYW1lLm1hcC5jb2xzLFxuICByb3dzOiBNYXRoLnJvdW5kKE51bWJlcihyb3dzSW5wdXQudmFsdWUpKSB8fCBnYW1lLm1hcC5yb3dzLFxufSk7XG5jb2xzSW5wdXQub25jaGFuZ2UgPSByZXNpemU7XG5yb3dzSW5wdXQub25jaGFuZ2UgPSByZXNpemU7XG52aXNpb25Cb3gub25jaGFuZ2UgPSAoKSA9PiBjaGFuZ2UoeyB0eXBlOiAnc2V0VmlzaW9uJywgb246IHZpc2lvbkJveC5jaGVja2VkIH0pO1xuJCgnZm9yZ2V0Jykub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICdmb3JnZXRFeHBsb3JlZCcgfSk7XG4kKCdyZW1vdmUtaW1hZ2UnKS5vbmNsaWNrID0gKCkgPT4gY2hhbmdlKHsgdHlwZTogJ3JlbW92ZUltYWdlJyB9KTtcblxuY29uc3QgaW1hZ2VJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ2ltYWdlJyk7XG5pbWFnZUlucHV0Lm9uY2hhbmdlID0gYXN5bmMgKCkgPT4ge1xuICBjb25zdCBmaWxlID0gaW1hZ2VJbnB1dC5maWxlcz8uWzBdO1xuICBpbWFnZUlucHV0LnZhbHVlID0gJyc7XG4gIGlmICghZmlsZSkgcmV0dXJuO1xuICAkKCdpbWFnZS1lcnJvcicpLnRleHRDb250ZW50ID0gJyc7XG4gIHRyeSB7XG4gICAgaWYgKGZpbGUuc2l6ZSA+IDE1ICogMTAyNCAqIDEwMjQpIHRocm93IG5ldyBFcnJvcignVGhhdCBwaWN0dXJlIGlzIG92ZXIgMTUgTUIuIFRyeSBhIHNtYWxsZXIgb25lLicpO1xuICAgIGNvbnN0IHsgd2lkdGgsIGhlaWdodCB9ID0gYXdhaXQgY3JlYXRlSW1hZ2VCaXRtYXAoZmlsZSk7XG4gICAgY29uc3QgYW5zd2VyID0gYXdhaXQgZmV0Y2goJy9tYXAtaW1hZ2UnLCB7XG4gICAgICBtZXRob2Q6ICdQT1NUJywgaGVhZGVyczogeyAnWC1Sb29tLUNvZGUnOiByb29tQ29kZSgpIH0sIGJvZHk6IGZpbGUsXG4gICAgfSk7XG4gICAgaWYgKCFhbnN3ZXIub2spIHRocm93IG5ldyBFcnJvcihhd2FpdCBhbnN3ZXIudGV4dCgpKTtcbiAgICAvLyBLZWVwIHRoZSBudW1iZXIgb2YgY29sdW1ucywgYW5kIG1hdGNoIHRoZSByb3dzIHRvIHRoZSBwaWN0dXJlJ3Mgc2hhcGUuXG4gICAgY29uc3QgeyBjb2xzIH0gPSBnYW1lLm1hcDtcbiAgICBjaGFuZ2UoeyB0eXBlOiAncmVzaXplTWFwJywgY29scywgcm93czogTWF0aC5yb3VuZCgoY29scyAqIGhlaWdodCkgLyB3aWR0aCkgfSk7XG4gIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgJCgnaW1hZ2UtZXJyb3InKS50ZXh0Q29udGVudCA9IGVycm9yIGluc3RhbmNlb2YgRE9NRXhjZXB0aW9uXG4gICAgICA/ICdUaGF0IGZpbGUgY291bGQgbm90IGJlIHJlYWQgYXMgYSBwaWN0dXJlLiBVc2UgYSBQTkcsIEpQRUcgb3IgV2ViUC4nXG4gICAgICA6IChlcnJvciBhcyBFcnJvcikubWVzc2FnZTtcbiAgfVxufTtcblxuLy8gLS0tLS0tLS0tLSBXaGVuIHNvbWV0aGluZyBjaGFuZ2VzIC0tLS0tLS0tLS1cblxub24oJ21hcCcsICgpID0+IHtcbiAgY29sc0lucHV0LnZhbHVlID0gU3RyaW5nKGdhbWUubWFwLmNvbHMpO1xuICByb3dzSW5wdXQudmFsdWUgPSBTdHJpbmcoZ2FtZS5tYXAucm93cyk7XG4gICQoJ3JlbW92ZS1pbWFnZScpLmhpZGRlbiA9ICFnYW1lLm1hcC5pbWFnZTtcbiAgZm9yIChjb25zdCBidXR0b24gb2YgdG9vbEJ1dHRvbnMpIGJ1dHRvbi5kaXNhYmxlZCA9ICEhZ2FtZS5tYXAuaW1hZ2UgJiYgYnV0dG9uLmRhdGFzZXQudG9vbCAhPT0gJ21vdmUnO1xuICBpZiAoZ2FtZS5tYXAuaW1hZ2UgJiYgdG9vbCAhPT0gJ21vdmUnKSB0b29sQnV0dG9uc1swXS5jbGljaygpO1xuICB2aXNpb25Cb3guY2hlY2tlZCA9IGdhbWUubWFwLnZpc2lvbjtcbiAgJCgnZm9yZ2V0JykuaGlkZGVuID0gIWdhbWUubWFwLnZpc2lvbjtcbiAgZHJhd01hcCgpO1xuICBkcmF3VG9rZW5zKCk7XG4gIGNhbWVyYS5zaG93V2hvbGVNYXAoZ2FtZS5tYXAuY29scywgZ2FtZS5tYXAucm93cyk7XG59KTtcbm9uKCd0b2tlbnMnLCAobWVzc2FnZSkgPT4ge1xuICBpZiAobWVzc2FnZT8udHlwZSA9PT0gJ2FkZGVkJyAmJiBtZXNzYWdlLmNvbGxlY3Rpb24gPT09ICd0b2tlbnMnICYmIG1lc3NhZ2UuYnkgPT09IGdhbWUueW91KSB7XG4gICAgcmV0dXJuIHNlbGVjdE9ubHkoW21lc3NhZ2UuaXRlbS5pZF0pO1xuICB9XG4gIGRyYXdUb2tlbnMoKTtcbn0pO1xub24oJ2NoYXJhY3RlcnMnLCBkcmF3VG9rZW5zKTtcbm9uKCdjb21iYXQnLCBkcmF3VG9rZW5zKTtcbiIsICIvLyBUaGUgYmFyIHdpdGggZXZlcnlib2R5J3MgdHVybnMsIHNob3duIGR1cmluZyBhIGZpZ2h0LlxuXG5pbXBvcnQgeyAkIH0gZnJvbSAnLi9kb20nO1xuaW1wb3J0IHsgZ2FtZSwgb24sIGNoYW5nZSwgY2FuRWRpdFRva2VuIH0gZnJvbSAnLi9uZXQnO1xuaW1wb3J0IHsgZmVldExlZnQgfSBmcm9tICcuL21vdmVtZW50JztcbmltcG9ydCB7IHNob3dUb2tlbiB9IGZyb20gJy4vbWFwJztcbmltcG9ydCB0eXBlIHsgVHVybkVudHJ5IH0gZnJvbSAnLi90eXBlcyc7XG5cbmNvbnN0IG9yZGVyID0gJCgnb3JkZXInKTtcbmNvbnN0IHN0YXJ0QnV0dG9uID0gJDxIVE1MQnV0dG9uRWxlbWVudD4oJ3N0YXJ0LWNvbWJhdCcpO1xuY29uc3QgbmV4dEJ1dHRvbiA9ICQoJ25leHQtdHVybicpO1xuY29uc3QgZGFzaEJ1dHRvbiA9ICQoJ2Rhc2gnKTtcblxuZnVuY3Rpb24gZHJhdygpIHtcbiAgY29uc3QgeyBjb21iYXQgfSA9IGdhbWU7XG4gICQoJ3R1cm5zJykuaGlkZGVuID0gIWNvbWJhdDtcbiAgc3RhcnRCdXR0b24uaGlkZGVuID0gISFjb21iYXQ7XG4gIHN0YXJ0QnV0dG9uLmRpc2FibGVkID0gT2JqZWN0LmtleXMoZ2FtZS50b2tlbnMpLmxlbmd0aCA9PT0gMDtcbiAgZG9jdW1lbnQudGl0bGUgPSAnRCZEIHRhYmxlJztcbiAgaWYgKCFjb21iYXQpIHJldHVybjtcblxuICBjb25zdCB0b2tlbiA9IGdhbWUudG9rZW5zW2NvbWJhdC50dXJuT2ZdO1xuICBjb25zdCBlbnRyeSA9IGNvbWJhdC5vcmRlci5maW5kKChpdGVtKSA9PiBpdGVtLnRva2VuSWQgPT09IGNvbWJhdC50dXJuT2YpO1xuICBjb25zdCBtaW5lID0gISF0b2tlbiAmJiBjYW5FZGl0VG9rZW4odG9rZW4pO1xuICBjb25zdCBmZWV0ID0gdG9rZW4gPyBmZWV0TGVmdCh0b2tlbikgOiBudWxsO1xuXG4gIGxldCB0ZXh0ID0gYFJvdW5kICR7Y29tYmF0LnJvdW5kfS4gYDtcbiAgaWYgKCFlbnRyeSkgdGV4dCArPSAnV2FpdGluZyBmb3IgdGhlIERNLic7XG4gIGVsc2UgaWYgKG1pbmUgJiYgIWdhbWUuZG0pIHRleHQgKz0gYFlvdXIgdHVybiwgJHtlbnRyeS5uYW1lfSFgO1xuICBlbHNlIHRleHQgKz0gYCR7ZW50cnkubmFtZX1cdTIwMTlzIHR1cm4uYDtcbiAgaWYgKGVudHJ5ICYmIGZlZXQgIT09IG51bGwpIHRleHQgKz0gYCAke2ZlZXR9IGZ0IG9mIG1vdmVtZW50IGxlZnQuYDtcbiAgJCgndHVybi10ZXh0JykudGV4dENvbnRlbnQgPSB0ZXh0O1xuICBpZiAobWluZSAmJiAhZ2FtZS5kbSkgZG9jdW1lbnQudGl0bGUgPSAnWW91ciB0dXJuISc7XG5cbiAgbmV4dEJ1dHRvbi5oaWRkZW4gPSAhbWluZTtcbiAgbmV4dEJ1dHRvbi50ZXh0Q29udGVudCA9IGdhbWUuZG0gPyAnTmV4dCB0dXJuJyA6ICdFbmQgbXkgdHVybic7XG4gIGRhc2hCdXR0b24uaGlkZGVuID0gIW1pbmUgfHwgZmVldCA9PT0gbnVsbDtcblxuICAvLyBEb24ndCByZWJ1aWxkIHRoZSBsaXN0IHdoaWxlIHNvbWVib2R5IGlzIHR5cGluZyBhIG51bWJlciBpbiBpdC5cbiAgaWYgKCEoZG9jdW1lbnQuYWN0aXZlRWxlbWVudCBpbnN0YW5jZW9mIEhUTUxJbnB1dEVsZW1lbnQgJiYgb3JkZXIuY29udGFpbnMoZG9jdW1lbnQuYWN0aXZlRWxlbWVudCkpKSB7XG4gICAgb3JkZXIucmVwbGFjZUNoaWxkcmVuKC4uLmNvbWJhdC5vcmRlci5tYXAoZHJhd0VudHJ5KSk7XG4gIH1cbn1cblxuZnVuY3Rpb24gZHJhd0VudHJ5KGVudHJ5OiBUdXJuRW50cnkpIHtcbiAgY29uc3QgaXRlbSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2xpJyk7XG4gIGl0ZW0uY2xhc3NMaXN0LnRvZ2dsZSgnY3VycmVudCcsIGVudHJ5LnRva2VuSWQgPT09IGdhbWUuY29tYmF0Py50dXJuT2YpO1xuICBpdGVtLmNsYXNzTGlzdC50b2dnbGUoJ2dob3N0JywgISFnYW1lLnRva2Vuc1tlbnRyeS50b2tlbklkXT8uaGlkZGVuKTtcblxuICBpZiAoZW50cnkuY2FuRWRpdCkge1xuICAgIGNvbnN0IGlucHV0ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnaW5wdXQnKTtcbiAgICBpbnB1dC50eXBlID0gJ251bWJlcic7XG4gICAgaW5wdXQudmFsdWUgPSBTdHJpbmcoZW50cnkuaW5pdGlhdGl2ZSk7XG4gICAgaW5wdXQuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYEluaXRpYXRpdmUgZm9yICR7ZW50cnkubmFtZX1gKTtcbiAgICBpbnB1dC5vbmNoYW5nZSA9ICgpID0+IHtcbiAgICAgIGNvbnN0IHZhbHVlID0gTWF0aC5yb3VuZChOdW1iZXIoaW5wdXQudmFsdWUpKSB8fCAwO1xuICAgICAgaW5wdXQuYmx1cigpO1xuICAgICAgY2hhbmdlKHsgdHlwZTogJ3NldEluaXRpYXRpdmUnLCBpZDogZW50cnkudG9rZW5JZCwgdmFsdWUgfSk7XG4gICAgfTtcbiAgICBpbnB1dC5vbmJsdXIgPSAoKSA9PiBzZXRUaW1lb3V0KGRyYXcpO1xuICAgIGl0ZW0uYXBwZW5kKGlucHV0KTtcbiAgfSBlbHNlIHtcbiAgICBjb25zdCBudW1iZXIgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XG4gICAgbnVtYmVyLnRleHRDb250ZW50ID0gU3RyaW5nKGVudHJ5LmluaXRpYXRpdmUpO1xuICAgIGl0ZW0uYXBwZW5kKG51bWJlcik7XG4gIH1cblxuICBjb25zdCBuYW1lID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnYnV0dG9uJyk7XG4gIG5hbWUudGV4dENvbnRlbnQgPSBlbnRyeS5uYW1lO1xuICBuYW1lLmRpc2FibGVkID0gIWdhbWUudG9rZW5zW2VudHJ5LnRva2VuSWRdOyAvLyBhIGZyaWVuZCB3aG8gaXMgb3V0IG9mIHNpZ2h0XG4gIG5hbWUub25jbGljayA9ICgpID0+IHNob3dUb2tlbihlbnRyeS50b2tlbklkKTtcbiAgaXRlbS5hcHBlbmQobmFtZSk7XG5cbiAgaWYgKGdhbWUuZG0pIHtcbiAgICBjb25zdCBsZWF2ZSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2J1dHRvbicpO1xuICAgIGxlYXZlLnRleHRDb250ZW50ID0gJ1x1MDBENyc7XG4gICAgbGVhdmUuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYFRha2UgJHtlbnRyeS5uYW1lfSBvdXQgb2YgdGhlIGZpZ2h0YCk7XG4gICAgbGVhdmUub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICdsZWF2ZUNvbWJhdCcsIGlkOiBlbnRyeS50b2tlbklkIH0pO1xuICAgIGl0ZW0uYXBwZW5kKGxlYXZlKTtcbiAgfVxuICByZXR1cm4gaXRlbTtcbn1cblxuc3RhcnRCdXR0b24ub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICdzdGFydENvbWJhdCcgfSk7XG4kKCdlbmQtY29tYmF0Jykub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICdlbmRDb21iYXQnIH0pO1xuLy8gU2F5IHdob3NlIHR1cm4gd2UgbWVhbiwgc28gYSBkb3VibGUgY2xpY2sgY2FuJ3Qgc2tpcCBzb21lYm9keS5cbm5leHRCdXR0b24ub25jbGljayA9ICgpID0+IGNoYW5nZSh7IHR5cGU6ICduZXh0VHVybicsIGlkOiBnYW1lLmNvbWJhdD8udHVybk9mID8/ICcnIH0pO1xuZGFzaEJ1dHRvbi5vbmNsaWNrID0gKCkgPT4gY2hhbmdlKHsgdHlwZTogJ2Rhc2gnLCBpZDogZ2FtZS5jb21iYXQ/LnR1cm5PZiA/PyAnJyB9KTtcblxuZm9yIChjb25zdCB0b3BpYyBvZiBbJ2NvbWJhdCcsICd0b2tlbnMnLCAnY2hhcmFjdGVycyddIGFzIGNvbnN0KSBvbih0b3BpYywgZHJhdyk7XG4iLCAiLy8gU3RhcnRpbmcgcG9pbnQgaW4gdGhlIGJyb3dzZXI6IGpvaW5pbmcgdGhlIHRhYmxlIGFuZCB0aGUgYmFyIGF0IHRoZSB0b3AuXG5cbmltcG9ydCB7ICQgfSBmcm9tICcuL2RvbSc7XG5pbXBvcnQgeyBnYW1lLCBvbiwgam9pbiwgcm9vbUNvZGUsIHNheVdobyB9IGZyb20gJy4vbmV0JztcbmltcG9ydCAnLi9tYXAnO1xuaW1wb3J0ICcuL3NoZWV0JztcbmltcG9ydCAnLi90dXJucyc7XG5cbmNvbnN0IGNvZGVGb3JtID0gJDxIVE1MRm9ybUVsZW1lbnQ+KCdqb2luLWZvcm0nKTtcbmNvbnN0IGNvZGVJbnB1dCA9ICQ8SFRNTElucHV0RWxlbWVudD4oJ2NvZGUnKTtcbmNvbnN0IHdob0Zvcm0gPSAkPEhUTUxGb3JtRWxlbWVudD4oJ3doby1mb3JtJyk7XG5jb25zdCBuZXdOYW1lID0gJDxIVE1MSW5wdXRFbGVtZW50PignbmV3LW5hbWUnKTtcblxuLy8gV2hhdCB0aGlzIGJyb3dzZXIgcmVtZW1iZXJzLCBzbyB5b3Ugb25seSBoYXZlIHRvIGRvIHRoaXMgb25jZS5cbmZ1bmN0aW9uIHJlbWVtYmVyKHZhbHVlczogeyBjb2RlOiBzdHJpbmc7IHBlcnNvbklkOiBzdHJpbmcgfSB8IG51bGwpIHtcbiAgdHJ5IHtcbiAgICBpZiAodmFsdWVzKSBsb2NhbFN0b3JhZ2Uuc2V0SXRlbSgnc2VhdCcsIEpTT04uc3RyaW5naWZ5KHZhbHVlcykpO1xuICAgIGVsc2UgbG9jYWxTdG9yYWdlLnJlbW92ZUl0ZW0oJ3NlYXQnKTtcbiAgfSBjYXRjaCB7IC8qIHN0b3JhZ2UgY2FuIGJlIHN3aXRjaGVkIG9mZiAqLyB9XG59XG5mdW5jdGlvbiByZW1lbWJlcmVkKCk6IHsgY29kZTogc3RyaW5nOyBwZXJzb25JZDogc3RyaW5nIH0gfCBudWxsIHtcbiAgdHJ5IHtcbiAgICByZXR1cm4gSlNPTi5wYXJzZShsb2NhbFN0b3JhZ2UuZ2V0SXRlbSgnc2VhdCcpID8/ICdudWxsJyk7XG4gIH0gY2F0Y2gge1xuICAgIHJldHVybiBudWxsO1xuICB9XG59XG5cbi8vIC0tLS0tLS0tLS0gU3RlcCAxOiB0aGUgY29kZSAtLS0tLS0tLS0tXG5cbmNvZGVGb3JtLmFkZEV2ZW50TGlzdGVuZXIoJ3N1Ym1pdCcsIChldmVudCkgPT4ge1xuICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAkKCdqb2luLWVycm9yJykudGV4dENvbnRlbnQgPSAnJztcbiAgam9pbihjb2RlSW5wdXQudmFsdWUudHJpbSgpLnRvTG93ZXJDYXNlKCksIHJlbWVtYmVyZWQoKT8ucGVyc29uSWQgPz8gJycpO1xufSk7XG5cbm9uKCdyZWZ1c2VkJywgKCkgPT4ge1xuICBzaG93T25seSgnam9pbicpO1xuICBjb2RlRm9ybS5oaWRkZW4gPSBmYWxzZTtcbiAgd2hvRm9ybS5oaWRkZW4gPSB0cnVlO1xuICAkKCdqb2luLWVycm9yJykudGV4dENvbnRlbnQgPSAnVGhhdCBjb2RlIGRvZXNuXHUyMDE5dCBtYXRjaC4gQ2hlY2sgaXQgd2l0aCB5b3VyIERNLic7XG59KTtcblxuLy8gLS0tLS0tLS0tLSBTdGVwIDI6IHdobyB5b3UgYXJlICh0aGUgRE0gc2tpcHMgdGhpcykgLS0tLS0tLS0tLVxuXG5vbignd2hvQXJlWW91JywgKG1lc3NhZ2UpID0+IHtcbiAgaWYgKG1lc3NhZ2U/LnR5cGUgIT09ICd3aG9BcmVZb3UnKSByZXR1cm47XG4gIHNob3dPbmx5KCdqb2luJyk7XG4gIGNvZGVGb3JtLmhpZGRlbiA9IHRydWU7XG4gIHdob0Zvcm0uaGlkZGVuID0gZmFsc2U7XG4gICQoJ2tub3duLXBlb3BsZScpLmhpZGRlbiA9IG1lc3NhZ2UucGVvcGxlLmxlbmd0aCA9PT0gMDtcbiAgJCgncGVvcGxlJykucmVwbGFjZUNoaWxkcmVuKC4uLm1lc3NhZ2UucGVvcGxlLm1hcCgocGVyc29uKSA9PiB7XG4gICAgY29uc3QgYnV0dG9uID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnYnV0dG9uJyk7XG4gICAgYnV0dG9uLnR5cGUgPSAnYnV0dG9uJztcbiAgICBidXR0b24udGV4dENvbnRlbnQgPSBwZXJzb24ubmFtZTtcbiAgICBidXR0b24ub25jbGljayA9ICgpID0+IHNheVdobyh7IHBlcnNvbklkOiBwZXJzb24uaWQgfSk7XG4gICAgcmV0dXJuIGJ1dHRvbjtcbiAgfSkpO1xufSk7XG5cbndob0Zvcm0uYWRkRXZlbnRMaXN0ZW5lcignc3VibWl0JywgKGV2ZW50KSA9PiB7XG4gIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gIGlmIChuZXdOYW1lLnZhbHVlLnRyaW0oKSkgc2F5V2hvKHsgbmFtZTogbmV3TmFtZS52YWx1ZS50cmltKCkgfSk7XG59KTtcblxuLy8gLS0tLS0tLS0tLSBBdCB0aGUgdGFibGUgLS0tLS0tLS0tLVxuXG5mdW5jdGlvbiBzaG93T25seShwYXJ0OiAnam9pbicgfCAndGFibGUnKSB7XG4gICQoJ2pvaW4nKS5oaWRkZW4gPSBwYXJ0ICE9PSAnam9pbic7XG4gICQoJ3RhYmxlJykuaGlkZGVuID0gcGFydCAhPT0gJ3RhYmxlJztcbn1cblxub24oJ29ubGluZScsICgpID0+IHtcbiAgLy8gVGhlIHN0eWxlIHNoZWV0IGhpZGVzIGV2ZXJ5dGhpbmcgbWFya2VkIGRtLW9ubHkgZnJvbSBwbGF5ZXJzLlxuICBkb2N1bWVudC5ib2R5LmRhdGFzZXQucm9sZSA9IGdhbWUuZG0gPyAnZG0nIDogJ3BsYXllcic7XG4gIHNob3dPbmx5KCd0YWJsZScpO1xuICAkKCdzdGF0dXMnKS50ZXh0Q29udGVudCA9ICcnO1xuICByZW1lbWJlcih7IGNvZGU6IHJvb21Db2RlKCksIHBlcnNvbklkOiBnYW1lLnBlcnNvbklkIH0pO1xufSk7XG5cbm9uKCdvZmZsaW5lJywgKCkgPT4ge1xuICBjb25zdCBtZXNzYWdlID0gJ0Nvbm5lY3Rpb24gbG9zdC4gVHJ5aW5nIGFnYWluXHUyMDI2JztcbiAgJCgnc3RhdHVzJykudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICBpZiAoISQoJ2pvaW4nKS5oaWRkZW4pICQoJ2pvaW4tZXJyb3InKS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG59KTtcblxub24oJ3BsYXllcnMnLCAoKSA9PiB7XG4gIGNvbnN0IG1lID0gZ2FtZS5kbSA/ICdETScgOiBnYW1lLnBlb3BsZS5maW5kKChwZXJzb24pID0+IHBlcnNvbi5pZCA9PT0gZ2FtZS5wZXJzb25JZCk/Lm5hbWU7XG4gICQoJ3BsYXllcnMnKS50ZXh0Q29udGVudCA9XG4gICAgYEF0IHRoZSB0YWJsZTogJHtnYW1lLm9ubGluZS5tYXAoKG5hbWUpID0+IChuYW1lID09PSBtZSA/IGAke25hbWV9ICh5b3UpYCA6IG5hbWUpKS5qb2luKCcsICcpfWA7XG59KTtcblxuJCgnbGVhdmUnKS5vbmNsaWNrID0gKCkgPT4ge1xuICByZW1lbWJlcihudWxsKTtcbiAgbG9jYXRpb24ucmVsb2FkKCk7XG59O1xuXG4vLyBPbiBhIHBob25lLCBvbmx5IG9uZSBzaWRlIHNob3dzIGF0IGEgdGltZS5cbmZvciAoY29uc3QgYnV0dG9uIG9mIGRvY3VtZW50LnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEJ1dHRvbkVsZW1lbnQ+KCduYXYgW2RhdGEtc2hvd10nKSkge1xuICBidXR0b24ub25jbGljayA9ICgpID0+IHsgZG9jdW1lbnQuYm9keS5kYXRhc2V0LnZpZXcgPSBidXR0b24uZGF0YXNldC5zaG93OyB9O1xufVxuXG5jb25zdCBzZWF0ID0gcmVtZW1iZXJlZCgpO1xuaWYgKHNlYXQ/LmNvZGUpIGpvaW4oc2VhdC5jb2RlLCBzZWF0LnBlcnNvbklkKTtcbiJdLAogICJtYXBwaW5ncyI6ICI7OztBQUNPLFdBQVMsRUFBdUMsSUFBZTtBQUNwRSxVQUFNLFVBQVUsU0FBUyxlQUFlLEVBQUU7QUFDMUMsUUFBSSxDQUFDLFFBQVMsT0FBTSxJQUFJLE1BQU0sZ0NBQWdDLEVBQUUsR0FBRztBQUNuRSxXQUFPO0FBQUEsRUFDVDs7O0FDR08sTUFBTSxPQUFPO0FBQUEsSUFDbEIsS0FBSztBQUFBO0FBQUEsSUFDTCxVQUFVO0FBQUE7QUFBQSxJQUNWLElBQUk7QUFBQSxJQUNKLEtBQUssRUFBRSxNQUFNLElBQUksTUFBTSxJQUFJLE9BQU8sQ0FBQyxHQUFHLE9BQU8sTUFBTSxRQUFRLE9BQU8sT0FBTyxLQUFLO0FBQUEsSUFDOUUsUUFBUSxDQUFDO0FBQUEsSUFDVCxZQUFZLENBQUM7QUFBQSxJQUNiLFFBQVE7QUFBQSxJQUNSLFFBQVEsQ0FBQztBQUFBLElBQ1QsUUFBUSxDQUFDO0FBQUEsRUFDWDtBQUdPLE1BQU0sbUJBQW1CLENBQUMsTUFDL0IsS0FBSyxNQUFPLEVBQUUsWUFBWSxNQUFNLEVBQUUsWUFBWSxLQUFLO0FBQzlDLFdBQVMsYUFBYSxPQUFjO0FBQ3pDLFVBQU0sWUFBWSxLQUFLLFdBQVcsTUFBTSxXQUFXO0FBQ25ELFdBQU8sS0FBSyxNQUFPLENBQUMsQ0FBQyxhQUFhLGlCQUFpQixTQUFTO0FBQUEsRUFDOUQ7QUFLQSxNQUFNLFlBQWdELENBQUM7QUFDaEQsV0FBUyxHQUFHLE9BQWMsSUFBYztBQUFFLEtBQUMsVUFBVSxLQUFLLE1BQU0sQ0FBQyxHQUFHLEtBQUssRUFBRTtBQUFBLEVBQUc7QUFDckYsV0FBUyxLQUFLLE9BQWMsU0FBeUI7QUFDbkQsZUFBVyxNQUFNLFVBQVUsS0FBSyxLQUFLLENBQUMsRUFBRyxJQUFHLE9BQU87QUFBQSxFQUNyRDtBQUtBLE1BQU0sVUFBVSxvQkFBSSxJQUFvQjtBQUN4QyxNQUFNLFdBQVcsQ0FBQyxJQUFZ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QUFLLFFBQVEsT0FBTyxLQUFLLEtBQUssT0FBTztBQUM5QyxhQUFTLE9BQU87QUFDaEIsTUFBRSxRQUFRLEVBQUUsY0FBYztBQUMxQixhQUFTLEVBQUUsTUFBTSxTQUFTLEdBQUcsVUFBVSxLQUFLLFNBQVMsQ0FBQztBQUFBLEVBQ3hELENBQUM7QUFFRCxLQUFHLFdBQVcsTUFBTTtBQUNsQixVQUFNLFVBQVU7QUFDaEIsTUFBRSxRQUFRLEVBQUUsY0FBYztBQUMxQixRQUFJLENBQUMsRUFBRSxNQUFNLEVBQUUsT0FBUSxHQUFFLFlBQVksRUFBRSxjQUFjO0FBQUEsRUFDdkQsQ0FBQztBQUVELEtBQUcsV0FBVyxNQUFNO0FBQ2xCLFVBQU0sS0FBSyxLQUFLLEtBQUssT0FBTyxLQUFLLE9BQU8sS0FBSyxDQUFDLFdBQVcsT0FBTyxPQUFPLEtBQUssUUFBUSxHQUFHO0FBQ3ZGLE1BQUUsU0FBUyxFQUFFLGNBQ1gsaUJBQWlCLEtBQUssT0FBTyxJQUFJLENBQUMsU0FBVSxTQUFTLEtBQUssR0FBRyxJQUFJLFdBQVcsSUFBSyxFQUFFLEtBQUssSUFBSSxDQUFDO0FBQUEsRUFDakcsQ0FBQztBQUVELElBQUUsT0FBTyxFQUFFLFVBQVUsTUFBTTtBQUN6QixhQUFTLElBQUk7QUFDYixhQUFTLE9BQU87QUFBQSxFQUNsQjtBQUdBLGFBQVcsVUFBVSxTQUFTLGlCQUFvQyxpQkFBaUIsR0FBRztBQUNwRixXQUFPLFVBQVUsTUFBTTtBQUFFLGVBQVMsS0FBSyxRQUFRLE9BQU8sT0FBTyxRQUFRO0FBQUEsSUFBTTtBQUFBLEVBQzdFO0FBRUEsTUFBTSxPQUFPLFdBQVc7QUFDeEIsTUFBSSxNQUFNLEtBQU0sTUFBSyxLQUFLLE1BQU0sS0FBSyxRQUFROyIsCiAgIm5hbWVzIjogWyJzYXZlIiwgImZpZWxkcyIsICJib2FyZCIsICJjZWxsIiwgImFtb3VudCIsICJmaWVsZHMiLCAibGltaXQiLCAiZHJhdyJdCn0K
