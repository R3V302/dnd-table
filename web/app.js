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
  function refill(list3, items2) {
    const active = document.activeElement;
    const key = active && list3.contains(active) ? active.dataset.key : void 0;
    list3.replaceChildren(...items2);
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
    map: { id: "", cols: 30, rows: 19, floor: [], image: null, floorLook: "", rockLook: "", paint: null, vision: false, sight: null, start: null, things: [] },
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
    casts: [],
    // waiting for the DM
    progress: { startLevel: 1, slain: [] },
    // only for the DM
    watch: [],
    // only for the DM
    online: [],
    people: []
  };
  var canEditCharacter = (c) => game.dm || c.ownerId !== "" && c.ownerId === game.personId;
  function canEditToken(token) {
    const character2 = game.characters[token.characterId];
    return game.dm || !!character2 && canEditCharacter(character2);
  }
  var listeners = {};
  function on(topic, fn) {
    (listeners[topic] ??= []).push(fn);
  }
  function tell(topic, message) {
    for (const fn of listeners[topic] ?? []) fn(message);
  }
  var waiting = /* @__PURE__ */ new Map();
  var fieldKey = (id, field2) => `${id}/${field2}`;
  var version = "";
  var socket = null;
  var login = { code: "", personId: "", name: "", pin: "", key: "" };
  var forPictures = "";
  var pictureKey = () => forPictures;
  var refusal = "";
  var seatOf = () => ({ code: login.code, personId: login.personId, key: login.key });
  function join(code, personId, key) {
    login = { code, personId, name: "", pin: "", key };
    connect();
  }
  function sayWho(who3) {
    login = { ...login, personId: "", name: "", key: "", ...who3 };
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
      if (event.code === 4001) {
        refusal = event.reason;
        return tell("refused");
      }
      tell("offline");
      setTimeout(connect, 2e3);
    };
  }
  function change(message) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (message.type === "update") {
      Object.assign(game[message.collection][message.id] ?? {}, message.fields);
      for (const field2 of Object.keys(message.fields)) {
        const key = fieldKey(message.id, field2);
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
        const { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo, casts, progress, watch } = message;
        Object.assign(game, { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo, casts, progress, watch });
        login = { ...login, personId, name: "", pin: "", key: message.key };
        forPictures = message.pictureKey;
        waiting.clear();
        tell("online");
        for (const topic of ["map", "characters", "monsters", "tokens", "combat", "log", "maps", "undo", "code", "casts", "progress", "watch"]) tell(topic, message);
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
      case "casts":
        game.casts = message.casts;
        tell("casts", message);
        break;
      case "progress":
        game.progress = message.progress;
        tell("progress", message);
        break;
      case "watch": {
        const at = game.watch.findIndex(({ id }) => id === message.change.id);
        if (at < 0) game.watch.push(message.change);
        else game.watch[at] = message.change;
        if (game.watch.length > 1e3) game.watch.shift();
        tell("watch", message);
        break;
      }
      case "note":
      case "aimed":
        tell(message.type, message);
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
        for (const [field2, value] of Object.entries(message.fields)) {
          const key = fieldKey(message.id, field2);
          const count4 = waiting.get(key) ?? 0;
          if (message.by === game.you && count4 > 0) waiting.set(key, count4 - 1);
          if (waiting.get(key)) continue;
          waiting.delete(key);
          if (item2) Object.assign(item2, { [field2]: value });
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
  function hurtTokens(ids2, amount) {
    if (!amount) return;
    const characters = [];
    const monsters = [];
    for (const id of ids2) {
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
    const party2 = Object.values(game.characters).filter((c) => c.ownerId).sort((a, b) => Number(b.ownerId === game.personId) - Number(a.ownerId === game.personId) || a.name.localeCompare(b.name));
    $("no-party").hidden = party2.length > 0;
    refill($("party-list"), party2.map((c) => {
      const player = game.people.find((person) => person.id === c.ownerId)?.name ?? "";
      const token = Object.values(game.tokens).find((t) => t.characterId === c.id);
      const about = [player, `${c.className || "Level"} ${c.level}`, `${c.xp} XP`].filter(Boolean).join(", ");
      const open4 = make(
        "button",
        { className: "mob", onclick: () => openCharacter(c.id) },
        make("span", { className: "mob-name" }, c.name || "Unnamed", make("small", {}, about))
      );
      open4.dataset.key = `open ${c.id}`;
      open4.title = "Open the sheet";
      const top = make("div", { className: "party-top" }, open4);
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
        const left2 = max - c.slotsUsed[i];
        const row2 = make("span", { className: "slots" }, `${ORDINALS[i]} `, "\u25CF".repeat(left2) + "\u25CB".repeat(max - left2));
        row2.setAttribute("role", "img");
        row2.setAttribute("aria-label", `${left2} of ${max} ${ORDINALS[i]} level slots left`);
        return [row2];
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
  function drawAttacks(box, text2, who3, tokenId = "") {
    const button = (key, label, dice, what) => {
      const element = make("button", { type: "button", textContent: label });
      Object.assign(element.dataset, { roll: dice, label: `${who3}: ${what}`, token: tokenId, key });
      element.setAttribute("aria-label", `Roll ${what}, ${dice}`);
      return element;
    };
    refillWhenNew(box, [text2, who3, tokenId], () => findAttacks(text2).map(({ name, toHit, damage }, row2) => make(
      "p",
      {},
      make("b", {}, name),
      ...toHit ? [button(`${row2} hit`, `${toHit} to hit`, `1d20${toHit}`, name)] : [],
      ...damage.map(({ dice, kind: kind2 }, i) => button(`${row2} ${i}`, `${dice} ${kind2}`.trim(), dice, kind2 ? `${name}, ${kind2} damage` : `${name} damage`)),
      ...toHit && damage.length ? [button(
        `${row2} crit`,
        "Critical",
        damage[0].dice.replace(/(\d*)d(\d+)/gi, (_, count4, sides) => `${(Number(count4) || 1) * 2}d${sides}`),
        `${name}, critical damage`
      )] : []
    )));
  }

  // web/src/rules.ts
  var classes = [];
  var spells = [];
  var items = [];
  var waiting2 = [];
  var loaded = false;
  function whenRulesLoad(fn) {
    if (loaded) fn();
    else waiting2.push(fn);
  }
  async function load(file) {
    const answer2 = await fetch(file);
    if (!answer2.ok) throw new Error(`${file} could not be loaded`);
    return answer2.json();
  }
  async function loadAll() {
    try {
      [classes, spells, items] = await Promise.all([load("classes.json"), load("spells.json"), load("items.json")]);
    } catch {
      setTimeout(loadAll, 5e3);
      return;
    }
    loaded = true;
    for (const fn of waiting2) fn();
  }
  loadAll();
  var XP = [
    0,
    300,
    900,
    2700,
    6500,
    14e3,
    23e3,
    34e3,
    48e3,
    64e3,
    85e3,
    1e5,
    12e4,
    14e4,
    165e3,
    195e3,
    225e3,
    265e3,
    305e3,
    355e3
  ];
  var modifier = (score) => Math.floor((score - 10) / 2);
  function classOf(text2) {
    const lower = text2.toLowerCase();
    const place2 = (item2) => lower.indexOf(item2.name.toLowerCase());
    return classes.filter((item2) => place2(item2) >= 0).sort((a, b) => place2(a) - place2(b))[0];
  }
  var spellNamed = (name) => spells.find((spell) => spell.name === name);
  function castingModifier(c) {
    const ability = classOf(c.className)?.ability;
    return modifier(ability ? c[ability] : Math.max(c.int, c.wis, c.cha));
  }
  var spellDC = (c) => 8 + 2 + Math.floor((c.level - 1) / 4) + castingModifier(c);
  function canLearn(c, spell) {
    const known = classOf(c.className);
    if (!known || !spell.classes.includes(known.name)) return false;
    if (!spell.level) return known.cantrips[c.level - 1] > 0;
    const highest = c.slots.reduce((best, count4, i) => count4 ? i + 1 : best, 0);
    return spell.level <= (known.name === "Warlock" ? Math.max(highest, Math.min(9, Math.floor((c.level + 1) / 2))) : highest);
  }
  function parse(dice) {
    const counts = /* @__PURE__ */ new Map();
    let bonus = 0;
    for (const [, count4, sides, flat] of dice.matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)) {
      if (sides) counts.set(Number(sides), (counts.get(Number(sides)) ?? 0) + (Number(count4) || 1));
      else bonus += Number(flat);
    }
    return { counts, bonus };
  }
  function write({ counts, bonus }) {
    const text2 = [...counts].map(([sides, count4]) => `${count4}d${sides}`).join("+");
    return text2 ? text2 + (bonus ? (bonus > 0 ? "+" : "") + bonus : "") : String(bonus);
  }
  function times(dice, count4, withBonus = true) {
    const { counts, bonus } = parse(dice);
    return write({ counts: new Map([...counts].map(([sides, n]) => [sides, n * count4])), bonus: withBonus ? bonus * count4 : bonus });
  }
  var cantripPower = (level2) => level2 >= 17 ? 4 : level2 >= 11 ? 3 : level2 >= 5 ? 2 : 1;
  function diceFor(spell, slot2, c) {
    if (!spell.dice) return "";
    const total = parse(spell.scales && !spell.rays && c ? times(spell.dice, cantripPower(c.level)) : spell.dice);
    const steps = Math.max(0, slot2 - spell.level);
    if (spell.up && steps) {
      const up = parse(times(spell.up, steps));
      for (const [sides, count4] of up.counts) total.counts.set(sides, (total.counts.get(sides) ?? 0) + count4);
      total.bonus += up.bonus;
    }
    if (spell.addMod && c) total.bonus += castingModifier(c);
    return write(total);
  }
  function raysFor(spell, slot2, c) {
    if (!spell.rays) return 0;
    return spell.moreRays ? spell.rays + Math.max(0, slot2 - spell.level) : cantripPower(c?.level ?? 1);
  }
  function targetsFor(spell, slot2, c) {
    return raysFor(spell, slot2, c) || (spell.many || 1) + (spell.moreMany ? Math.max(0, slot2 - spell.level) : 0);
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
  function send(dice, name, token, shown3) {
    change({
      type: "roll",
      dice,
      name,
      id: token,
      mode,
      on: game.dm && secretBox.checked,
      real: shown3 !== null,
      value: shown3 ?? 0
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
  var dialog = $("real-dialog");
  var shown = $("real-value");
  var answer = () => {
  };
  var usesRealDice = () => realBox.checked;
  async function askRealDice(dice, name, token) {
    const shown3 = await amountOnRealDice(dice, name);
    if (shown3 !== null) send(dice, name, token, shown3);
  }
  function amountOnRealDice(dice, name) {
    const onlyDice = dice.replace(/([+-])\d+(?!\d*d)/gi, "");
    $("real-title").textContent = name ? `${name}, ${dice}` : dice;
    $("real-label").textContent = onlyDice === dice ? `What does your ${dice} show?` : `What does your ${onlyDice} show, without the bonus?`;
    const groups = [...onlyDice.matchAll(/(\d*)d(\d+)/gi)].map((m) => [Number(m[1]) || 1, Number(m[2])]);
    const simple = !onlyDice.includes("-");
    shown.min = simple ? String(groups.reduce((sum, [count4]) => sum + count4, 0)) : "";
    shown.max = simple ? String(groups.reduce((sum, [count4, sides]) => sum + count4 * sides, 0)) : "";
    shown.value = "";
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) => {
      answer = resolve;
    });
  }
  $("real-cancel").onclick = () => dialog.close();
  dialog.addEventListener("close", () => answer(dialog.returnValue === "ok" ? Number(shown.value) : null));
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
  function drawEntry(entry) {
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
      const give2 = (label, amount) => make("button", {
        textContent: label,
        title: `Deal ${amount} damage to the selected tokens`,
        onclick: () => hurtTokens(selectedTokens(), amount)
      });
      const buttons = make("div", { className: "log-damage" }, give2("Damage", entry.total), give2("Half", Math.floor(entry.total / 2)));
      buttons.hidden = selectedTokens().length === 0;
      item2.append(buttons);
    }
    return item2;
  }
  function drawLog() {
    $("no-log").hidden = game.log.length > 0;
    list.replaceChildren(...[...game.log].reverse().map(drawEntry));
  }
  on("selection", () => {
    placeToasts();
    const none = selectedTokens().length === 0;
    for (const buttons of list.querySelectorAll(".log-damage")) buttons.hidden = none;
  });
  on("log", (message) => {
    if (message?.type !== "log") return drawLog();
    $("no-log").hidden = true;
    list.prepend(drawEntry(message.entry));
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

  // web/src/spells.ts
  var ABILITY_NAMES = {
    str: "Strength",
    dex: "Dexterity",
    con: "Constitution",
    int: "Intelligence",
    wis: "Wisdom",
    cha: "Charisma"
  };
  var dialog2 = $("spell-dialog");
  var search = $("spell-search");
  var form = $("spell-form");
  var field = (name) => form.elements.namedItem(name);
  var slotSelect = field("slot");
  var chosen = null;
  var caster = null;
  var scroll = "";
  var character = () => caster ? game.characters[caster.characterId] : void 0;
  var slotsLeft = (c, level2) => c.slots[level2 - 1] - c.slotsUsed[level2 - 1];
  function findCaster() {
    const selected2 = selectedTokens().map((id) => game.tokens[id]).find((token) => token && canEditToken(token));
    if (selected2 || game.dm) return selected2 ?? null;
    return Object.values(game.tokens).find(canEditToken) ?? null;
  }
  $("cast").onclick = () => {
    caster = findCaster();
    if (!caster && !game.dm) return toast("Put your character on the map first.");
    search.value = "";
    open(chosen && listed().includes(chosen) && canCast(chosen) ? chosen : listed()[0] ?? null);
  };
  function open(spell, item2 = "") {
    scroll = item2;
    $("spell-caster").textContent = caster ? `${character()?.name || caster.name} casts` : "Nobody is selected, so this comes from nowhere, like a trap";
    $("spell-choose").hidden = !!item2;
    $("spell-note").textContent = "";
    if (!dialog2.open) dialog2.showModal();
    choose(spell);
  }
  function castFromSheet(characterId, spell, item2 = "") {
    caster = Object.values(game.tokens).find((token) => token.characterId === characterId) ?? null;
    if (!caster) return toast("Put this character on the map first.");
    open(spell, item2);
  }
  function throwItem(characterId, item2) {
    caster = Object.values(game.tokens).find((token) => token.characterId === characterId) ?? null;
    if (!caster) return toast("Put this character on the map first.");
    startAiming({
      ...emptyCasting(),
      shape: "one",
      range: 20,
      name: item2.name,
      dice: item2.dice,
      kind: item2.damage,
      save: "dex",
      item: item2.id
    }, "action", 1);
  }
  $("spell-close").onclick = () => dialog2.close();
  search.oninput = drawList;
  function listed() {
    const c = character();
    return game.dm ? spells : c ? knownSpells(c) : [];
  }
  var isFighting = () => !!game.combat?.order.some((entry) => entry.tokenId === caster?.id);
  function canCast(spell) {
    const c = character();
    if (game.dm || !spell.level) return true;
    return !!c && (!!spell.ritual && !isFighting() || c.slots.some((_, i) => i + 1 >= spell.level && slotsLeft(c, i + 1) > 0));
  }
  function drawList() {
    const wanted = search.value.trim().toLowerCase();
    const all2 = listed();
    const found = all2.filter((spell) => spell.name.toLowerCase().includes(wanted)).sort((x, y) => Number(y.name.toLowerCase().startsWith(wanted)) - Number(x.name.toLowerCase().startsWith(wanted)) || (game.dm ? 0 : byLevel(x, y)));
    $("spell-none").hidden = game.dm || all2.length > 0;
    refill($("spell-list"), [...found, null].map((spell) => {
      const button = make(
        "button",
        { type: "button", className: "mob", disabled: !!spell && !canCast(spell), onclick: () => choose(spell) },
        make(
          "span",
          { className: "mob-name" },
          spell?.name ?? "Your own area",
          make("small", {}, spell ? [spell.level ? `Level ${spell.level}` : "Cantrip", shapeText(spell), !canCast(spell) && "no slots left"].filter(Boolean).join(", ") : "A breath, a flask of oil, a trap")
        )
      );
      button.dataset.key = spell?.name ?? "";
      const item2 = make("li", {}, button);
      item2.classList.toggle("current", spell === chosen);
      return item2;
    }));
  }
  function shapeText({ shape, size, width, range }) {
    if (shape === "self") return "";
    if (shape === "one") return range <= 5 ? "touch" : `${range} ft`;
    if (shape === "circle") return `${size} ft radius`;
    if (shape === "around") return `${size} ft around you`;
    if (shape === "line") return `${size} ft line, ${width} ft wide`;
    return `${size} ft ${shape}`;
  }
  function choose(spell) {
    chosen = spell;
    form.classList.toggle("simple", !!spell && (!game.dm || !!scroll));
    field("name").value = spell?.name ?? "";
    field("shape").value = spell?.shape ?? "circle";
    field("size").value = String(spell?.size || 10);
    field("width").value = String(spell?.width || 5);
    field("range").value = String(spell?.range ?? 30);
    field("kind").value = spell?.kind ?? "";
    field("save").value = spell ? spell.save : "dex";
    field("half").checked = spell?.half ?? true;
    field("stays").checked = spell?.stays ?? false;
    field("dc").value = String(saveDC());
    $("spell-text").textContent = spell?.text ?? "Fill in what it does. Leave the damage empty if it does none.";
    const c = character();
    const levels = spell?.level && c && !scroll ? Array.from({ length: 10 - spell.level }, (_, i) => spell.level + i) : [];
    const options = levels.filter((level2) => slotsLeft(c, level2) > 0).map((level2) => new Option(`Level ${level2}, ${slotsLeft(c, level2)} left`, String(level2)));
    if (spell?.ritual && !isFighting()) options.push(new Option("As a ritual, 10 minutes longer and no slot", "0"));
    else if (game.dm) options.push(new Option("None", "0"));
    slotSelect.replaceChildren(...options);
    slotSelect.selectedIndex = 0;
    slotSelect.closest("label").hidden = !levels.length || !options.length;
    $("spell-no-slots").hidden = !levels.length || options.length > 0;
    $("spell-aim").disabled = levels.length > 0 && !options.length;
    drawForm();
    upcast();
    drawList();
  }
  function saveDC() {
    const c = character();
    if (c) return spellDC(c);
    const actions = caster && game.monsters[caster.monsterId]?.actions;
    return Number(actions?.match(/DC (\d+)/)?.[1]) || 13;
  }
  var slot = () => Number(slotSelect.value) || chosen?.level || 0;
  function upcast() {
    const spell = chosen;
    field("dice").value = spell ? diceFor(spell, slot(), character()) : "";
    $("spell-facts").textContent = "";
    if (!spell) return;
    const dice = field("dice").value;
    const rays = raysFor(spell, slot(), character());
    const what = [rays > 1 ? `${rays} \xD7 ${dice}` : dice, spell.heal ? "healing" : spell.kind].filter(Boolean).join(" ");
    $("spell-facts").textContent = [
      dice && what,
      spell.attack && `+${saveDC() - 8} to hit`,
      spell.save && `${ABILITY_NAMES[spell.save]} save, DC ${saveDC()}`,
      shapeText(spell),
      spell.time === "bonus" && "bonus action",
      spell.time === "reaction" && "reaction",
      spell.time === "long" && "takes longer than a turn",
      spell.concentration && "concentration"
    ].filter(Boolean).join(", ");
  }
  slotSelect.onchange = upcast;
  function drawForm() {
    const shape = field("shape").value;
    const area = shape !== "one" && shape !== "self";
    const show2 = (name, visible) => {
      field(name).closest("label").hidden = !visible;
    };
    show2("size", area);
    show2("width", shape === "line");
    show2("range", shape === "circle" || shape === "cube" || shape === "one");
    show2("dc", !!field("save").value || !!chosen?.attack);
    show2("half", !!field("save").value);
    show2("stays", area && (!chosen || chosen.stays));
    show2("rounds", area && !chosen && field("stays").checked);
    $("spell-aim").textContent = shape === "self" ? "Cast" : shape === "one" ? "Choose who" : "Aim";
  }
  form.addEventListener("input", drawForm);
  var aiming = null;
  var isAiming = () => aiming !== null;
  var number = (name) => Math.round(Number(field(name).value)) || 0;
  var emptyCasting = () => ({
    shape: "one",
    size: 5,
    width: 5,
    range: 0,
    x: caster?.x ?? 0,
    y: caster?.y ?? 0,
    name: "",
    level: 0,
    dice: "",
    kind: "",
    save: "",
    half: false,
    dc: saveDC(),
    stays: false,
    concentration: false,
    rounds: 0,
    targets: [],
    item: ""
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const shape = field("shape").value;
    const anywhere = shape === "circle" || shape === "one" || shape === "self" || shape === "cube" && number("range") > 0;
    if (!caster && !anywhere) {
      $("spell-note").textContent = "This shape starts at somebody, so select a token first.";
      return;
    }
    const casting = {
      ...emptyCasting(),
      shape,
      size: number("size"),
      width: number("width"),
      range: shape === "circle" || shape === "cube" || shape === "one" ? number("range") : 0,
      name: field("name").value.trim() || "Area",
      level: Number(slotSelect.value) || 0,
      dice: field("dice").value.replace(/\s/g, ""),
      kind: field("kind").value,
      save: field("save").value,
      half: field("half").checked,
      dc: number("dc"),
      stays: field("stays").checked && (!chosen || chosen.stays),
      concentration: chosen?.concentration ?? false,
      rounds: number("rounds"),
      item: scroll
    };
    dialog2.close();
    startAiming(casting, chosen?.time ?? "action", chosen ? targetsFor(chosen, slot(), character()) : 1);
  });
  function startAiming(casting, time, most) {
    aiming = { casting, time, most: game.dm && !casting.item ? Math.max(most, 20) : most, fixed: casting.shape === "around", hits: [], reaches: true };
    if (casting.shape === "self") return void go();
    document.body.dataset.view = "map";
    drawBar();
    if (caster && innerWidth <= 900) centreOnToken(caster);
    if (casting.shape !== "one") ask();
  }
  var asked = "";
  function ask() {
    if (!aiming) return;
    const now = `${aiming.casting.x},${aiming.casting.y} ${aiming.casting.targets}`;
    if (now === asked) return;
    asked = now;
    change({ type: "aim", casting: aiming.casting, token: caster?.id ?? "" });
  }
  function aimAt(x, y, clicked) {
    if (!aiming || aiming.casting.shape === "around" || aiming.fixed && !clicked) return;
    const { casting } = aiming;
    if (casting.shape === "one") {
      if (clicked) chooseTarget(Math.floor(x), Math.floor(y));
      return;
    }
    const corner = casting.shape === "circle" || casting.shape === "cube" && casting.range > 0;
    casting.x = corner ? Math.round(x) : Math.floor(x);
    casting.y = corner ? Math.round(y) : Math.floor(y);
    if (clicked) aiming.fixed = true;
    ask();
    drawBar();
  }
  function chooseTarget(x, y) {
    if (!aiming) return;
    const under = Object.values(game.tokens).filter((token2) => x >= token2.x && x < token2.x + token2.size && y >= token2.y && y < token2.y + token2.size);
    const token = under.sort((a, b) => a.size - b.size)[0];
    if (!token) return;
    const { casting, most } = aiming;
    if (casting.targets.includes(token.id)) casting.targets = casting.targets.filter((id) => id !== token.id);
    else casting.targets = [...casting.targets, token.id].slice(-most);
    aiming.fixed = casting.targets.length > 0;
    if (!aiming.fixed) aiming.hits = [];
    ask();
    drawBar();
  }
  on("aimed", (message) => {
    if (message?.type !== "aimed" || !aiming) return;
    if (message.x !== aiming.casting.x || message.y !== aiming.casting.y) return;
    aiming.hits = message.hits;
    aiming.reaches = message.reaches;
    const { shape } = aiming.casting;
    drawPreview(shape !== "one" ? message.cells : message.hits.flatMap((id) => {
      const token = game.tokens[id];
      if (!token) return [];
      return Array.from({ length: token.size ** 2 }, (_, i) => `${token.x + i % token.size},${token.y + Math.floor(i / token.size)}`);
    }));
    drawBar();
  });
  function drawPreview(cells) {
    const canvas2 = $("aim");
    canvas2.width = game.map.cols;
    canvas2.height = game.map.rows;
    const pen = canvas2.getContext("2d");
    pen.fillStyle = aiming?.reaches ? "rgb(214 60 20 / .5)" : "rgb(90 90 90 / .5)";
    for (const cell2 of cells) {
      const [x, y] = cell2.split(",").map(Number);
      pen.fillRect(x, y, 1, 1);
    }
  }
  function drawBar() {
    $("aim-bar").hidden = !aiming;
    placeToasts();
    $("board").classList.toggle("aiming", !!aiming);
    if (!aiming) return;
    const names = aiming.hits.map((id) => {
      const token = game.tokens[id];
      return token && (game.characters[token.characterId]?.name || token.name);
    }).filter(Boolean);
    const one = aiming.casting.shape === "one";
    $("aim-text").textContent = one && !names.length ? `${aiming.casting.name}: ${aiming.most > 1 && !game.dm ? `choose up to ${aiming.most} targets` : "choose a target"}` : !aiming.reaches ? `${aiming.casting.name}: too far away, or something is in between` : `${aiming.casting.name}: ${names.length ? names.join(", ") : "nobody you can see is inside"}`;
    $("aim-go").disabled = !aiming.reaches || !aiming.fixed;
    $("aim-go").textContent = aiming.fixed ? aiming.casting.item && aiming.casting.dice ? "Throw" : "Cast" : one ? "Click a token" : "Click the map to aim";
  }
  function stopAiming() {
    aiming = null;
    asked = "";
    drawPreview([]);
    drawBar();
  }
  $("aim-cancel").onclick = stopAiming;
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && aiming) stopAiming();
  });
  $("aim-go").onclick = () => void go();
  async function go() {
    if (!aiming) return;
    const { casting, time } = aiming;
    let cost = time === "bonus" ? "bonus" : "action";
    const entry = game.combat?.order.find((other) => other.tokenId === caster?.id);
    const stop = (why) => {
      toast(why);
      if (casting.shape === "self") stopAiming();
    };
    if (entry && !game.dm && time !== "reaction") {
      if (time === "long") return stop(`${casting.name} takes too long to cast in a fight.`);
      if (game.combat?.turnOf !== entry.tokenId) return stop("Wait for your turn.");
      if (cost === "action" && entry.usedAction) {
        if (entry.usedBonus) return stop("Your action and bonus action are gone.");
        if (!confirm("Your action is gone. Cast it with your bonus action?")) return stop("Not cast.");
        cost = "bonus";
      } else if (cost === "bonus" && entry.usedBonus) return stop("Your bonus action is gone.");
    }
    let hit = 0;
    let value = null;
    const spell = spells.find(({ name }) => name === casting.name);
    const rays = spell ? raysFor(spell, casting.level, character()) : 0;
    if (casting.dice.includes("d") && usesRealDice() && rays <= 1 && !(spell?.attack && casting.targets.length > 1)) {
      let dice = casting.dice;
      if (spell?.attack) {
        const shown3 = await amountOnRealDice("1d20", `${casting.name}, to hit`);
        if (shown3 === null) return;
        hit = shown3;
        if (hit === 20) dice = times(dice, 2, false);
      }
      value = await amountOnRealDice(dice, casting.name);
      if (value === null) return;
    }
    change({ type: "cast", casting, token: caster?.id ?? "", with: cost, real: value !== null, value: value ?? 0, hit });
    stopAiming();
  }
  on("map", () => {
    if (aiming) {
      asked = "";
      ask();
    }
  });
  on("tokens", () => {
    if (caster && !game.tokens[caster.id]) {
      caster = null;
      stopAiming();
    }
  });
  function drawCasts() {
    const box = $("casts");
    box.hidden = game.casts.length === 0;
    refillWhenNew(box, game.casts, () => game.casts.map(drawCast));
  }
  function drawCast(cast) {
    const inputs = /* @__PURE__ */ new Map();
    const rows2 = cast.targets.map((target) => {
      const input = make("input", { type: "number", min: "0", max: "9999", value: String(target.amount), inputMode: "numeric" });
      input.setAttribute("aria-label", `Damage for ${target.name}`);
      inputs.set(target.token, input);
      return make("li", {}, make("span", { className: "mob-name" }, target.name, make("small", {}, target.why)), input);
    });
    const settle = (apply) => change({
      type: "settleCast",
      id: cast.id,
      on: apply,
      amounts: Object.fromEntries([...inputs].map(([id, input]) => [id, Math.max(0, Math.round(Number(input.value)) || 0)]))
    });
    const deals = cast.total > 0 || cast.targets.some((target) => target.amount > 0);
    return make(
      "section",
      {},
      make("p", {}, make("b", {}, cast.title), cast.total ? `, ${cast.total} ${cast.kind} damage`.replace("  ", " ") : ""),
      make("ul", { className: "mobs" }, ...rows2),
      make(
        "div",
        { className: "cast-buttons" },
        ...deals ? [make("button", { className: "primary", textContent: "Deal this damage", onclick: () => settle(true) })] : [],
        make("button", { textContent: deals ? "No damage" : "Done", onclick: () => settle(false) })
      )
    );
  }
  on("casts", drawCasts);
  field("save").append(
    new Option("No save", ""),
    ...Object.entries(ABILITY_NAMES).map(([key, name]) => new Option(name, key))
  );

  // web/src/learn.ts
  var levelName = (level2) => level2 ? `Level ${level2}` : "Cantrip";
  var byLevel = (a, b) => a.level - b.level || a.name.localeCompare(b.name);
  var knownSpells = (c) => c.known.map(spellNamed).filter((spell) => !!spell).sort(byLevel);
  function count(c) {
    const known = classOf(c.className);
    if (!known?.ability) return "";
    const mine = knownSpells(c);
    const cantrips = mine.filter((spell) => !spell.level).length;
    const parts2 = [];
    if (known.cantrips[c.level - 1]) parts2.push(`${cantrips} of ${known.cantrips[c.level - 1]} cantrips`);
    parts2.push(`${mine.length - cantrips} of ${known.prepared[c.level - 1]} other spells`);
    return `${parts2.join(", ")} for a level ${c.level} ${known.name}.`;
  }
  function drawKnown(box, c) {
    refillWhenNew(box, [c.id, c.known, c.className, c.level, spells.length, game.dm], () => {
      const mine = knownSpells(c);
      const known = classOf(c.className);
      const rows2 = mine.map((spell) => {
        const facts = [
          levelName(spell.level),
          spell.time === "bonus" && "bonus action",
          spell.time === "reaction" && "reaction",
          spell.concentration && "concentration",
          spell.ritual && "ritual"
        ].filter(Boolean).join(", ");
        const cast = make("button", { type: "button", textContent: "Cast", onclick: () => castFromSheet(c.id, spell) });
        cast.setAttribute("aria-label", `Cast ${spell.name}`);
        return make("li", {}, make("span", { className: "mob-name" }, spell.name, make("small", {}, facts)), cast);
      });
      const text2 = count(c) || (known ? `A ${known.name} doesn\u2019t get spells. Your DM can still give you some.` : "Fill in your class at the top to choose spells.");
      return [
        make("p", { className: "hint" }, text2),
        make("ul", { className: "mobs" }, ...rows2),
        ...game.dm || known?.ability ? [make("button", { type: "button", textContent: "Choose spells", onclick: () => open2(c.id) })] : []
      ];
    });
  }
  var dialog3 = $("learn-dialog");
  var search2 = $("learn-search");
  var level = $("learn-level");
  var all = $("learn-all");
  var who = "";
  var reading = "";
  level.append(new Option("All", ""), ...Array.from({ length: 10 }, (_, i) => new Option(levelName(i), String(i))));
  function open2(id) {
    who = id;
    reading = "";
    search2.value = "";
    level.value = "";
    all.checked = false;
    draw2();
    dialog3.showModal();
  }
  function draw2() {
    const c = game.characters[who];
    if (!c) return dialog3.close();
    $("learn-title").textContent = `Spells for ${c.name}`;
    $("learn-count").textContent = count(c);
    const wanted = search2.value.trim().toLowerCase();
    const found = spells.filter((spell) => (c.known.includes(spell.name) || canLearn(c, spell) || game.dm && all.checked) && spell.name.toLowerCase().includes(wanted) && (!level.value || spell.level === Number(level.value))).sort(byLevel);
    const scrolled = $("learn-list").scrollTop;
    refill($("learn-list"), found.map((spell) => {
      const box = make("input", { type: "checkbox", checked: c.known.includes(spell.name) });
      box.onchange = () => change({ type: "learn", id: who, name: spell.name, on: box.checked });
      box.dataset.key = `box ${spell.name}`;
      box.setAttribute("aria-label", `${c.name} knows ${spell.name}`);
      const read = make("button", {
        className: "mob",
        title: "Read what it does",
        onclick: () => {
          reading = reading === spell.name ? "" : spell.name;
          draw2();
        }
      }, make("span", { className: "mob-name" }, spell.name, make("small", {}, levelName(spell.level))));
      read.dataset.key = `read ${spell.name}`;
      read.setAttribute("aria-expanded", String(reading === spell.name));
      const row2 = make("li", {}, make("label", { className: "check" }, box), read);
      if (reading === spell.name) row2.append(make("p", { textContent: spell.text }));
      return row2;
    }));
    $("learn-list").scrollTop = scrolled;
  }
  search2.oninput = draw2;
  level.onchange = draw2;
  all.onchange = draw2;
  $("learn-done").onclick = () => dialog3.close();
  on("characters", () => {
    if (dialog3.open) draw2();
  });

  // web/src/items.ts
  var SCROLL = "Scroll of ";
  var scrollSpell = (item2) => item2.name.startsWith(SCROLL) ? spellNamed(item2.name.slice(SCROLL.length)) : void 0;
  function useLabel(item2) {
    if (item2.kind === "Potion") return "Drink";
    if (item2.dice) return "Throw";
    return scrollSpell(item2) ? "Cast" : "Use";
  }
  async function use(c, item2, to = "") {
    dialog4.close();
    const spell = scrollSpell(item2);
    if (spell) return castFromSheet(c.id, spell, item2.id);
    if (item2.dice) return throwItem(c.id, item2);
    let value = null;
    if (item2.heal && usesRealDice()) {
      value = await amountOnRealDice(item2.heal, item2.name);
      if (value === null) return;
    }
    change({ type: "useItem", id: c.id, item: item2.id, to, real: value !== null, value: value ?? 0 });
  }
  function drawItems(box, c) {
    refillWhenNew(box, [c.id, c.items, c.str, canEditCharacter(c)], () => {
      const rows2 = [...c.items].sort((a, b) => Number(b.uses) - Number(a.uses) || a.name.localeCompare(b.name)).map((item2) => {
        const open4 = make(
          "button",
          { type: "button", className: "mob", title: "More about this", onclick: () => openItem(c.id, item2.id) },
          make("span", { className: "mob-name" }, item2.count > 1 ? `${item2.name} \xD7 ${item2.count}` : item2.name, make("small", {}, item2.kind))
        );
        open4.dataset.key = `open ${item2.id}`;
        const row2 = make("li", {}, open4);
        if (item2.uses) {
          const button = make("button", { type: "button", textContent: useLabel(item2), onclick: () => use(c, item2) });
          button.dataset.key = `use ${item2.id}`;
          button.setAttribute("aria-label", `${useLabel(item2)} ${item2.name}`);
          row2.append(button);
        }
        return row2;
      });
      const weight = c.items.reduce((sum, item2) => sum + item2.weight * item2.count, 0);
      return [
        make("p", { className: "hint" }, c.items.length ? `Carrying ${Math.round(weight * 10) / 10} of ${c.str * 15} lb.` : "Nothing yet."),
        make("ul", { className: "mobs" }, ...rows2),
        make("button", { type: "button", textContent: "Add something", onclick: () => openAdd(c.id) })
      ];
    });
  }
  var dialog4 = $("item-dialog");
  var have = $("item-have");
  var giveTo = $("item-to");
  var who2 = "";
  var which = "";
  var current = () => game.characters[who2]?.items.find(({ id }) => id === which);
  function openItem(characterId, itemId) {
    who2 = characterId;
    which = itemId;
    draw3();
    dialog4.showModal();
  }
  function draw3() {
    const c = game.characters[who2];
    const item2 = current();
    if (!c || !item2) return dialog4.close();
    $("item-title").textContent = item2.name;
    $("item-facts").textContent = [item2.kind, item2.weight && `${item2.weight} lb`, item2.cost].filter(Boolean).join(", ");
    $("item-note").textContent = item2.note;
    if (have !== document.activeElement) have.value = String(item2.count);
    const others = Object.values(game.characters).filter((other) => other.id !== who2);
    $("item-give").hidden = !others.length;
    if (giveTo !== document.activeElement) {
      const chosen3 = giveTo.value;
      giveTo.replaceChildren(...others.map((other) => new Option(other.name || "Unnamed", other.id)));
      if (others.some(({ id }) => id === chosen3)) giveTo.value = chosen3;
    }
    const token = Object.values(game.tokens).find((other) => other.characterId === who2);
    const near = item2.kind === "Potion" && token ? Object.values(game.tokens).filter((other) => other.id !== token.id && other.x <= token.x + token.size && other.x + other.size >= token.x && other.y <= token.y + token.size && other.y + other.size >= token.y) : [];
    refill($("item-uses"), item2.uses ? [
      make("button", { textContent: item2.kind === "Potion" ? "Drink it" : `${useLabel(item2)} it`, onclick: () => use(c, item2) }),
      ...near.map((other) => make("button", {
        textContent: `Give it to ${game.characters[other.characterId]?.name || other.name} to drink`,
        onclick: () => use(c, item2, other.id)
      }))
    ] : []);
    for (const input of dialog4.querySelectorAll("#item-have, #item-give *, #item-uses button, #item-remove")) {
      input.disabled = !canEditCharacter(c);
    }
  }
  have.onchange = () => {
    if (have.value !== "" && have.checkValidity()) change({ type: "changeItem", id: who2, item: which, count: Math.round(Number(have.value)) });
  };
  $("item-give-go").onclick = () => {
    if (giveTo.value) change({ type: "giveItem", id: who2, item: which, to: giveTo.value, count: 1 });
  };
  $("item-remove").onclick = () => {
    if (confirm(`Throw away ${current()?.name}?`)) change({ type: "changeItem", id: who2, item: which, count: 0 });
  };
  $("item-close").onclick = () => dialog4.close();
  for (const topic of ["characters", "tokens"]) on(topic, () => {
    if (dialog4.open) draw3();
  });
  var adding = $("add-item-dialog");
  var search3 = $("item-search");
  var count2 = $("item-count");
  var SHOWN = 40;
  function openAdd(characterId) {
    who2 = characterId;
    search3.value = "";
    count2.value = "1";
    $("item-added").textContent = "";
    drawAdd();
    adding.showModal();
  }
  function drawAdd() {
    const wanted = search3.value.trim().toLowerCase();
    const all2 = [...items];
    if ("scroll of ".includes(wanted.slice(0, 10)) && wanted) {
      all2.push(...spells.map((spell) => ({ name: SCROLL + spell.name, kind: "Scroll", cost: "" })));
    }
    const words2 = wanted.split(/\s+/);
    const found = all2.filter((item2) => words2.every((word) => item2.name.toLowerCase().includes(word)));
    const starts = (item2) => Number(item2.name.toLowerCase().startsWith(wanted));
    found.sort((a, b) => starts(b) - starts(a) || a.name.localeCompare(b.name));
    refill($("item-list"), found.slice(0, SHOWN).map((item2) => {
      const button = make("button", { textContent: "Add", className: "primary", onclick: () => add(item2.name, {}) });
      button.dataset.key = item2.name;
      button.setAttribute("aria-label", `Add ${item2.name}`);
      return make("li", {}, make(
        "span",
        { className: "mob-name" },
        item2.name,
        make("small", {}, [item2.kind, item2.cost].filter(Boolean).join(", "))
      ), button);
    }));
    const own = search3.value.trim();
    $("item-own").hidden = !own || found.some((item2) => item2.name.toLowerCase() === own.toLowerCase());
    $("item-own").textContent = `Add \u201C${own}\u201D as your own thing`;
  }
  function add(name, fields2) {
    const how = Math.max(1, Math.min(9999, Math.round(Number(count2.value)) || 1));
    change({ type: "addItem", id: who2, name, count: how, fields: fields2 });
    $("item-added").textContent = `Added ${how > 1 ? `${how} \xD7 ` : ""}${name}.`;
  }
  search3.oninput = drawAdd;
  $("item-own").onclick = () => {
    const note = prompt(`What is ${search3.value.trim()}? You can leave this empty.`);
    if (note !== null) add(search3.value.trim(), { kind: "Own", note });
  };
  $("item-done").onclick = () => adding.close();

  // web/src/sheet.ts
  var sheet = $("sheet");
  var current2 = "";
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
    spells: "Notes about your spells",
    equipment: "Other things you carry",
    features: "Features and traits",
    notes: "Notes"
  };
  var TOKEN_COLORS = ["#1f7a5c", "#7a4a9e", "#b8860b", "#1d5fa8", "#a8446b", "#4d5b66"];
  var modifier2 = (score) => Math.floor((score - 10) / 2);
  var proficiency = (level2) => 2 + Math.floor((level2 - 1) / 4);
  var signed = (n) => n < 0 ? `\u2212${-n}` : `+${n}`;
  function skillBonus(c, skill) {
    const times2 = c.expertise.includes(skill) ? 2 : c.skills.includes(skill) ? 1 : 0;
    return modifier2(c[SKILLS[skill]]) + times2 * proficiency(c.level);
  }
  var saveBonus = (c, ability) => modifier2(c[ability]) + (c.saves.includes(ability) ? proficiency(c.level) : 0);
  var textField = (key, label) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
  var numberField = (key, label, min, max) => `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;
  var ORDINALS_HTML = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"].map((level2, i) => `<label>${level2}<input type="number" inputmode="numeric" min="0" max="9" data-slot="${i}"></label>`).join("");
  sheet.innerHTML = `<fieldset id="sheet-fields">
  <label class="dm-only">Played by<select id="owner"></select></label>
  <div class="name-row">${textField("name", "Name")}</div>
  <div class="row"><label>Class<input data-field="className" maxlength="60" list="class-names"></label>${textField("species", "Species")}</div>
  <div class="row">${textField("background", "Background")}${numberField("level", "Level", 1, 20)}</div>
  <datalist id="class-names"></datalist>
  <div id="experience">
    <p id="xp-text"></p>
    <progress id="xp-bar" max="1" aria-label="Experience to the next level"></progress>
    <button type="button" id="level-up" class="primary">Level up</button>
    <label class="dm-only">Experience<input type="number" inputmode="numeric" data-field="xp" min="0" max="999999"></label>
  </div>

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
    <button type="button" id="rules-hp"></button>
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

  <h2>Spells</h2>
  <div id="known"></div>

  <h2>Inventory</h2>
  <div id="items"></div>
  <div class="row three">
    ${numberField("gold", "Gold", 0, 999999)}${numberField("silver", "Silver", 0, 999999)}${numberField("copper", "Copper", 0, 999999)}
  </div>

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
  function draw4() {
    const list3 = Object.values(game.characters);
    if (!game.characters[current2]) {
      current2 = (list3.find((item2) => item2.ownerId === game.personId) ?? list3[0])?.id ?? "";
    }
    const c = game.characters[current2];
    picker.replaceChildren(...list3.map((item2) => new Option(pickerLabel(item2), item2.id)));
    picker.hidden = !list3.length;
    picker.value = current2;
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
    drawLevel(c);
    drawKnown($("known"), c);
    drawItems($("items"), c);
    drawAttacks($("attack-rolls"), c.attacks, c.name);
    for (const key of ABILITY_KEYS) {
      find(`[data-mod="${key}"]`).textContent = signed(modifier2(c[key]));
      canRoll(find(`[data-check="${key}"]`), modifier2(c[key]), `${ABILITIES[key]} check`);
      const save2 = find(`[data-save="${key}"]`);
      mark(save2, c.saves.includes(key) ? "proficient" : "none", saveBonus(c, key), `${ABILITIES[key]} save`);
    }
    for (const name of Object.keys(SKILLS)) {
      const level2 = c.expertise.includes(name) ? "expertise" : c.skills.includes(name) ? "proficient" : "none";
      mark(find(`[data-skill="${name}"]`), level2, skillBonus(c, name), name);
    }
    const show2 = {
      initiative: signed(modifier2(c.dex)),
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
  function drawLevel(c) {
    find('[data-field="level"]').readOnly = !game.dm;
    const next = XP[c.level];
    const from = XP[c.level - 1];
    $("xp-text").textContent = next === void 0 ? `${c.xp} XP, the highest level` : `${c.xp} of ${next} XP for level ${c.level + 1}`;
    $("xp-bar").value = next === void 0 ? 1 : Math.min(1, (c.xp - from) / (next - from));
    $("level-up").hidden = next === void 0 || c.xp < next;
    const known = classOf(c.className);
    $("slot-setup").hidden = !game.dm && !!known;
    const average = rulesHp(c);
    $("rules-hp").hidden = average === null || average === c.maxHp;
    $("rules-hp").textContent = `Set the maximum to ${average}, the average for a level ${c.level} ${known?.name}`;
  }
  function rulesHp(c) {
    const known = classOf(c.className);
    if (!known) return null;
    const con = modifier2(c.con);
    return Math.max(1, known.hitDie + con) + (c.level - 1) * Math.max(1, known.hitDie / 2 + 1 + con);
  }
  function drawSlots(c) {
    for (const input of sheet.querySelectorAll("[data-slot]")) {
      if (input !== document.activeElement) input.value = String(c.slots[Number(input.dataset.slot)]);
    }
    refillWhenNew($("slots"), [c.id, c.slots, c.slotsUsed], () => c.slots.flatMap((max, level2) => {
      if (!max) return [];
      const left2 = max - c.slotsUsed[level2];
      const circles = Array.from({ length: max }, (_, i) => {
        const full = i < left2;
        const circle = make("button", {
          type: "button",
          textContent: full ? "\u25CF" : "\u25CB",
          onclick: () => {
            const { slotsUsed } = game.characters[current2];
            save({ slotsUsed: slotsUsed.with(level2, slotsUsed[level2] + (full ? 1 : -1)) });
          }
        });
        circle.dataset.key = `${level2} ${i}`;
        circle.setAttribute("aria-label", full ? `Use a ${ORDINALS[level2]} level slot` : `Get a ${ORDINALS[level2]} level slot back`);
        return circle;
      });
      return [make("p", { className: "slot-row" }, make("span", {}, ORDINALS[level2]), ...circles)];
    }));
  }
  function mark(button, level2, bonus, name) {
    button.dataset.level = level2;
    button.querySelector("output").textContent = signed(bonus);
    button.querySelector(".circle").setAttribute("aria-label", `${name}: ${level2 === "none" ? "not proficient" : level2}`);
    canRoll(button.querySelector(".roll"), bonus, name);
  }
  function canRoll(button, bonus, what) {
    const c = game.characters[current2];
    button.dataset.roll = bonus ? `1d20${bonus < 0 ? "-" : "+"}${Math.abs(bonus)}` : "1d20";
    button.dataset.label = `${c.name}: ${what}`;
    button.setAttribute("aria-label", `Roll ${what} ${signed(bonus)}`);
  }
  function save(fields2) {
    change({ type: "update", collection: "characters", id: current2, fields: fields2 });
    draw4();
  }
  sheet.addEventListener("submit", (event) => event.preventDefault());
  sheet.addEventListener("input", (event) => {
    const input = event.target;
    const { field: field2, slot: slot2 } = input.dataset;
    if (input.readOnly) return;
    if (slot2 && input.value !== "" && input.checkValidity()) {
      const { slots, slotsUsed } = game.characters[current2];
      const level2 = Number(slot2);
      const max = Number(input.value);
      save({ slots: slots.with(level2, max), slotsUsed: slotsUsed.with(level2, Math.min(slotsUsed[level2], max)) });
    }
    if (!field2) return;
    if (input.type === "checkbox") return save({ [field2]: input.checked });
    const isNumber = input.type === "number";
    if (isNumber && (input.value === "" || !input.checkValidity())) return;
    save({ [field2]: isNumber ? Number(input.value) : input.value });
  });
  sheet.addEventListener("focusout", () => setTimeout(draw4));
  sheet.addEventListener("click", (event) => {
    const button = event.target.closest(".circle")?.closest(".mark");
    if (!button) return;
    const c = game.characters[current2];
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
  var hurt = (amount) => change({ type: "hurt", collection: "characters", ids: [current2], value: amount });
  $("damage").onclick = () => hurt(amountIn(amountInput));
  $("heal").onclick = () => hurt(-amountIn(amountInput));
  $("long-rest").onclick = () => {
    if (confirm("Take a long rest? This restores all hit points and spell slots.")) change({ type: "longRest", id: current2 });
  };
  $("level-up").onclick = () => change({ type: "levelUp", id: current2 });
  $("rules-hp").onclick = () => {
    const c = game.characters[current2];
    const maxHp = rulesHp(c);
    if (maxHp !== null) save({ maxHp, ...c.hp > 0 && { hp: c.hp >= c.maxHp ? maxHp : Math.min(c.hp, maxHp) } });
  };
  whenRulesLoad(() => {
    $("class-names").replaceChildren(...classes.map(({ name }) => new Option(name)));
    draw4();
  });
  $("new-character").onclick = () => change({ type: "add", collection: "characters", fields: {} });
  ownerSelect.onchange = () => save({ ownerId: ownerSelect.value });
  picker.onchange = () => {
    current2 = picker.value;
    draw4();
  };
  putOnMap.onclick = () => {
    const c = game.characters[current2];
    const index = Object.keys(game.characters).indexOf(current2);
    addToken({ name: c.name, characterId: c.id, color: TOKEN_COLORS[index % TOKEN_COLORS.length] });
    document.body.dataset.view = "map";
  };
  $("delete-character").onclick = () => {
    const { name, id } = game.characters[current2];
    if (confirm(`Delete ${name || "this character"} for everyone? This can't be undone.`)) {
      change({ type: "remove", collection: "characters", id });
    }
  };
  function openCharacter(id) {
    current2 = id;
    document.body.dataset.side = "characters";
    document.body.dataset.view = "characters";
    draw4();
  }
  on("characters", (message) => {
    if (message?.type === "added" && message.collection === "characters" && message.by === game.you) current2 = message.item.id;
    draw4();
  });
  on("tokens", draw4);
  on("players", draw4);

  // web/src/people.ts
  var PEOPLE = [
    { name: "Villager", like: "Commoner", color: "#8a6d3b", notes: "Knows the local gossip." },
    { name: "Trader", like: "Commoner", color: "#6b4aa0", notes: "Buys and sells. Write down what is for sale here." },
    { name: "Innkeeper", like: "Commoner", color: "#a0522d", notes: "A bed, a hot meal and the latest rumours." },
    { name: "Blacksmith", like: "Commoner", color: "#4d5b66", notes: "Weapons, armour and repairs." },
    { name: "Farmer", like: "Commoner", color: "#6b7a2a", notes: "Has trouble with something in the fields." },
    { name: "Sage", like: "Commoner", color: "#1d5fa8", notes: "Knows about old places and strange things." },
    { name: "Healer", like: "Priest Acolyte", color: "#2a8a86", notes: "Can patch the party up." },
    { name: "Priest", like: "Priest", color: "#b8860b", notes: "" },
    { name: "Town guard", like: "Guard", color: "#2f5d8a", notes: "Keeps the peace, and asks what you are doing here." },
    { name: "Noble", like: "Noble", color: "#8e2f6b", notes: "Has money, and wants something done quietly." },
    { name: "Guide", like: "Scout", color: "#3f6b3a", notes: "Knows the way." },
    { name: "Riding Horse", like: "Riding Horse", color: "#8a5a2b", notes: "" },
    { name: "Mule", like: "Mule", color: "#7a6a58", notes: "" },
    { name: "Dog", like: "Mastiff", color: "#a0703a", notes: "" },
    { name: "Cat", like: "Cat", color: "#55504a", notes: "" }
  ];
  var people = (library2) => PEOPLE.flatMap(({ like, ...person }) => {
    const same = library2.find((monster) => monster.name === like);
    return same ? [{ ...same, ...person, side: "neutral" }] : [];
  });

  // web/src/monsters.ts
  var view = "list";
  var current3 = "";
  var spot = null;
  function show(next) {
    view = next;
    document.body.dataset.side = "monsters";
    document.body.dataset.view = "characters";
    draw5();
  }
  var tokenOf = (monsterId) => Object.values(game.tokens).find((token) => token.monsterId === monsterId);
  function draw5() {
    if (!game.dm) return;
    if (view === "sheet" && !game.monsters[current3]) view = "list";
    $("monster-list-view").hidden = view !== "list";
    $("monster-sheet").hidden = view !== "sheet";
    $("monster-library").hidden = view !== "library";
    if (view === "list") drawList2();
    if (view === "sheet") drawSheet();
    if (view === "library") drawOwn();
  }
  for (const button of document.querySelectorAll(".back-to-monsters")) {
    button.onclick = () => {
      spot = null;
      show("list");
    };
  }
  function drawList2() {
    const tokens = Object.values(game.tokens).filter((token) => game.monsters[token.monsterId]).sort((a, b) => a.name.localeCompare(b.name, void 0, { numeric: true }));
    $("no-monsters").hidden = tokens.length > 0;
    refill($("monster-list"), tokens.map((token) => {
      const monster = game.monsters[token.monsterId];
      const notes = [token.side, token.hidden ? "hidden" : "", monster.status].filter(Boolean).join(", ");
      const dot = make("span", { className: "dot" });
      dot.style.background = token.color;
      dot.dataset.side = token.side;
      const find2 = make(
        "button",
        { className: "mob", title: "Show on the map", onclick: () => showToken(token.id) },
        dot,
        make("span", { className: "mob-name" }, token.name, make("small", {}, notes || monster.kind)),
        make("span", { className: "mob-hp" }, `${monster.hp}/${monster.maxHp}`, healthBar(monster))
      );
      find2.dataset.key = `find ${token.id}`;
      const open4 = make("button", { textContent: "Sheet", onclick: () => openMonster(monster.id) });
      open4.dataset.key = `open ${token.id}`;
      open4.setAttribute("aria-label", `Open the sheet of ${token.name}`);
      const item2 = make("li", {}, find2, open4);
      item2.classList.toggle("current", isSelected(token.id));
      item2.classList.toggle("ghost", token.hidden);
      item2.classList.toggle("down", monster.hp === 0);
      return item2;
    }));
  }
  $("open-library").onclick = () => openLibrary();
  function openMonster(id) {
    current3 = id;
    show("sheet");
  }
  var ABILITIES2 = ["str", "dex", "con", "int", "wis", "cha"];
  var modifier3 = (score) => Math.floor((score - 10) / 2);
  var signed2 = (n) => n < 0 ? `\u2212${-n}` : `+${n}`;
  var words = (key, label) => `<label>${label}<input data-field="${key}" maxlength="60"></label>`;
  var number2 = (key, label, min, max) => `<label>${label}<input type="number" inputmode="numeric" data-field="${key}" min="${min}" max="${max}"></label>`;
  var lines = (key, label) => `<label class="long">${label}<textarea data-field="${key}" rows="6"></textarea></label>`;
  var sheet2 = $("monster-form");
  sheet2.innerHTML = `
  <div class="name-row" id="mob-token-name"><label>Name players see<input id="mob-name" maxlength="40"></label></div>
  <div class="row">${words("name", "Creature")}${words("kind", "Kind")}</div>
  <div class="hit-points">
    <div class="hp-fields three">
      ${number2("hp", "Hit points", 0, 9999)}${number2("maxHp", "Maximum", 1, 9999)}${number2("tempHp", "Temporary", 0, 999)}
    </div>
    <div class="hp-change">
      <label>Amount<input id="mob-amount" type="number" inputmode="numeric" min="0" max="9999" value="1"></label>
      <button type="button" id="mob-damage">Damage</button>
      <button type="button" id="mob-heal">Heal</button>
    </div>
  </div>
  <div class="row three">
    ${number2("ac", "Armour Class", 0, 40)}${number2("speed", "Speed (ft)", 0, 200)}${words("cr", "Challenge")}
  </div>
  <label>Attitude to the party<select id="mob-side"><option value="">Hostile</option>
    <option value="neutral">Neutral</option><option value="friendly">Friendly</option></select></label>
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
    <button type="button" id="mob-save">Save to my creatures</button>
    <button type="button" id="mob-delete">Delete</button>
  </div>`;
  var nameBox = $("mob-name");
  var amountBox = $("mob-amount");
  var sideBox = $("mob-side");
  function drawSheet() {
    const monster = game.monsters[current3];
    const token = tokenOf(current3);
    $("mob-token-name").hidden = !token;
    if (token && document.activeElement !== nameBox) nameBox.value = token.name;
    sideBox.value = token?.side ?? monster.side;
    for (const input of sheet2.querySelectorAll("[data-field]")) {
      if (input !== document.activeElement) input.value = String(monster[input.dataset.field]);
    }
    for (const key of ABILITIES2) {
      const bonus = modifier3(monster[key]);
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
  sheet2.addEventListener("focusout", () => setTimeout(draw5));
  sheet2.addEventListener("input", (event) => {
    const input = event.target;
    const { field: field2 } = input.dataset;
    if (!field2) return;
    const isNumber = input.type === "number";
    if (isNumber && (input.value === "" || !input.checkValidity())) return;
    change({
      type: "update",
      collection: "monsters",
      id: current3,
      fields: { [field2]: isNumber ? Number(input.value) : input.value }
    });
    draw5();
  });
  nameBox.oninput = () => {
    const token = tokenOf(current3);
    if (token) change({ type: "update", collection: "tokens", id: token.id, fields: { name: nameBox.value } });
  };
  sideBox.onchange = () => {
    const token = tokenOf(current3);
    const fields2 = { side: sideBox.value };
    if (token) change({ type: "update", collection: "tokens", id: token.id, fields: fields2 });
    else change({ type: "update", collection: "monsters", id: current3, fields: fields2 });
  };
  var hurtCurrent = (amount) => {
    const token = tokenOf(current3);
    if (token) hurtTokens([token.id], amount);
  };
  $("mob-damage").onclick = () => hurtCurrent(amountIn(amountBox));
  $("mob-heal").onclick = () => hurtCurrent(-amountIn(amountBox));
  $("mob-save").onclick = () => saveToList(current3);
  $("mob-delete").onclick = () => {
    const token = tokenOf(current3);
    const name = token?.name ?? game.monsters[current3].name;
    if (!confirm(`Delete ${name}? This can't be undone.`)) return;
    if (token) change({ type: "remove", collection: "tokens", id: token.id });
    else change({ type: "remove", collection: "monsters", id: current3 });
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
        side: token?.side ?? monster.side,
        size: token?.size ?? monster.size,
        color: token?.color ?? monster.color
      }
    });
    openLibrary();
  }
  var SHOWN2 = 40;
  var library = null;
  var search4 = $("library-search");
  var challenge = $("library-cr");
  var count3 = $("library-count");
  var startHidden = $("library-hidden");
  var sideSelect = $("library-side");
  async function openLibrary(at = null) {
    spot = at;
    show("library");
    if (!library) {
      try {
        const answer2 = await fetch("monsters.json");
        if (!answer2.ok) throw new Error();
        library = await answer2.json();
        refill($("people-library"), people(library).map((person) => libraryRow(person, `people ${person.name}`)));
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
    const wanted = search4.value.trim().toLowerCase();
    const found = library.filter((monster) => (!challenge.value || monster.cr === challenge.value) && `${monster.name} ${monster.kind}`.toLowerCase().includes(wanted));
    refill($("library-list"), found.slice(0, SHOWN2).map((monster) => libraryRow(monster, `srd ${monster.name}`)));
    $("library-note").textContent = found.length > SHOWN2 ? `Showing ${SHOWN2} of ${found.length}. Search to narrow it down.` : found.length ? "" : "No monsters match. Try another word or challenge rating.";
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
    const add2 = make("button", { textContent: "Add", className: "primary", onclick: () => deploy(monster) });
    add2.dataset.key = `add ${key}`;
    add2.setAttribute("aria-label", `Add ${monster.name} to the map`);
    const facts = [monster.kind, monster.cr && `CR ${monster.cr}`, `${monster.maxHp} HP`].filter(Boolean);
    return make("li", {}, make("span", { className: "mob-name" }, monster.name, make("small", {}, facts.join(", "))), ...more, add2);
  }
  function deploy(monster) {
    const how = Math.max(1, Math.min(20, Math.round(Number(count3.value)) || 1));
    change({
      type: "deploy",
      fields: { ...monster, notes: monster.notes ?? "", ...sideSelect.value !== "usual" && { side: sideSelect.value } },
      ...spot ?? viewCentre(),
      count: how,
      on: startHidden.checked
    });
    $("library-done").textContent = `Added ${how === 1 ? "" : `${how} \xD7 `}${monster.name}${startHidden.checked ? ", hidden from players" : ""}.`;
  }
  search4.oninput = drawLibrary;
  challenge.onchange = drawLibrary;
  $("add-token").onclick = () => openLibrary();
  $("new-own").onclick = () => {
    openNext = true;
    change({ type: "add", collection: "monsters", fields: { name: "New creature" } });
  };
  var openNext = false;
  on("monsters", (message) => {
    if (openNext && message?.type === "added" && message.collection === "monsters" && message.by === game.you) {
      openNext = false;
      return openMonster(message.item.id);
    }
    draw5();
  });
  for (const topic of ["tokens", "selection", "online"]) on(topic, draw5);

  // web/src/conditions.ts
  var CONDITIONS = {
    concentrating: "\u{1F9E0}",
    blinded: "\u{1F648}",
    charmed: "\u{1F495}",
    deafened: "\u{1F649}",
    exhausted: "\u{1F971}",
    frightened: "\u{1F631}",
    grappled: "\u{1F93C}",
    incapacitated: "\u{1F4AB}",
    invisible: "\u{1F47B}",
    paralyzed: "\u26A1",
    petrified: "\u{1F5FF}",
    poisoned: "\u{1F922}",
    prone: "\u{1F6CC}",
    restrained: "\u{1F578}\uFE0F",
    stunned: "\u{1F635}",
    unconscious: "\u{1F4A4}"
  };
  var STOPS = ["grappled", "paralyzed", "petrified", "restrained", "unconscious"];
  var cannotMove = (token) => token.conditions.some((condition) => STOPS.includes(condition));
  function marks(token) {
    const all2 = token.conditions.map((condition) => CONDITIONS[condition] ?? "");
    return all2.length > 3 ? `${all2.slice(0, 2).join("")}+${all2.length - 2}` : all2.join("");
  }
  var dialog5 = $("condition-dialog");
  var ids = [];
  function openConditions(tokenIds) {
    ids = tokenIds.filter((id) => game.tokens[id]);
    if (!ids.length) return;
    draw6();
    dialog5.showModal();
  }
  function draw6() {
    const tokens = ids.map((id) => game.tokens[id]).filter(Boolean);
    if (!tokens.length) return dialog5.close();
    $("condition-title").textContent = tokens.length > 1 ? `${tokens.length} tokens` : game.characters[tokens[0].characterId]?.name || tokens[0].name;
    $("condition-list").replaceChildren(...Object.entries(CONDITIONS).map(([name, mark2]) => {
      const box = make("input", { type: "checkbox", checked: tokens.every((token) => token.conditions.includes(name)) });
      box.onchange = () => {
        for (const { id, conditions } of tokens) {
          const without = conditions.filter((other) => other !== name);
          change({
            type: "update",
            collection: "tokens",
            id,
            fields: { conditions: box.checked ? [...without, name] : without }
          });
        }
      };
      return make("label", { className: "check" }, box, ` ${mark2} ${name}${STOPS.includes(name) ? " (can\u2019t move)" : ""}`);
    }));
  }
  $("condition-done").onclick = () => dialog5.close();
  on("tokens", () => {
    if (dialog5.open && !dialog5.contains(document.activeElement)) draw6();
  });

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
    if (cannotMove(token)) return 0;
    return entry ? Math.max(0, walker.speed + entry.dashed - entry.moved) : walker.speed;
  }
  var moveLimit = (token) => inFight(token) && !movesFreely() ? feetLeft(token) ?? 0 : Infinity;
  var canMoveNow = (token) => canEditToken(token) && moveLimit(token) > 0 && (game.dm || !inFight(token) || game.combat?.turnOf === token.id);
  function walkableFrom(token) {
    const { cols, rows: rows2, floor, image, sight } = game.map;
    const open4 = new Set(floor);
    const shut = new Set(game.map.things.filter((t) => t.kind === "door" && !t.open).map((t) => `${t.x},${t.y}`));
    const isOpen = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows2 && !shut.has(`${x},${y}`) && (image ? sight?.[y][x] !== "0" : open4.has(`${x},${y}`));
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

  // web/src/things.ts
  var layer = $("things");
  var thingAt = (square) => game.map.things.find((thing) => thing.kind !== "area" && thing.x === square.x && thing.y === square.y);
  var areaAt = (square) => game.map.things.find((thing) => thing.kind === "area" && thing.cells.includes(`${square.x},${square.y}`));
  var areaText = (area) => area.about ? `${area.name}: ${area.about}` : area.name;
  var isNextTo = (token, { x, y }) => x >= token.x - 1 && x <= token.x + token.size && y >= token.y - 1 && y <= token.y + token.size;
  function whatItDoes(thing) {
    if (thing.kind === "stairs") return `Take the ${thing.name}`;
    if (thing.kind === "light") return `${thing.lit ? "Put out" : "Light"} the ${thing.name}`;
    return `${thing.open ? "Close" : "Open"} the ${thing.name}`;
  }
  function draw7() {
    const open4 = new Set(game.map.floor);
    const isOpen = (x, y) => open4.has(`${x},${y}`);
    drawAreas();
    refill(layer, game.map.things.filter((thing) => thing.kind !== "area").map((thing) => {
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
  var AREA_COLOURS = {
    fire: "#e8590c",
    cold: "#4dabf7",
    acid: "#82c91e",
    poison: "#5c940d",
    lightning: "#fab005",
    thunder: "#868e96",
    necrotic: "#495057",
    radiant: "#ffd43b",
    psychic: "#cc5de8",
    force: "#845ef7"
  };
  function drawAreas() {
    const canvas2 = $("areas");
    canvas2.width = game.map.cols;
    canvas2.height = game.map.rows;
    const pen = canvas2.getContext("2d");
    pen.globalAlpha = 0.45;
    const names = [];
    for (const area of game.map.things.filter((thing) => thing.kind === "area")) {
      pen.fillStyle = AREA_COLOURS[area.damage] ?? "#7048a8";
      const cells = area.cells.map((cell2) => cell2.split(",").map(Number));
      for (const [x, y] of cells) pen.fillRect(x, y, 1, 1);
      const top = Math.min(...cells.map(([, y]) => y));
      const row2 = cells.filter(([, y]) => y === top).map(([x]) => x);
      const label = make("span", { className: "area-name", textContent: area.name + (area.rounds > 0 && area.rounds <= 10 ? `, ${area.rounds} left` : ""), title: areaText(area) });
      label.style.setProperty("--x", String((Math.min(...row2) + Math.max(...row2) + 1) / 2));
      label.style.setProperty("--y", String(top));
      names.push(label);
    }
    $("area-names").replaceChildren(...names);
  }
  function drawNearby() {
    const tokens = Object.values(game.tokens).filter((token) => canEditToken(token) && (!game.dm || isSelected(token.id)));
    const buttons = tokens.flatMap((token) => game.map.things.filter((thing) => thing.kind !== "area" && isNextTo(token, thing)).map((thing) => {
      const who3 = tokens.length > 1 ? `${game.characters[token.characterId]?.name || token.name}: ` : "";
      const button = make("button", { textContent: who3 + whatItDoes(thing), onclick: () => use2(thing, token) });
      button.dataset.key = `${token.id} ${thing.id}`;
      return button;
    }));
    if (!game.dm) {
      for (const area of game.map.things.filter((thing) => thing.kind === "area" && thing.mine)) {
        const button = make("button", { textContent: `End ${area.name}`, onclick: () => change({ type: "endArea", id: area.id }) });
        button.dataset.key = `end ${area.id}`;
        buttons.push(button);
      }
    }
    refill($("nearby"), buttons.slice(0, 8));
    $("nearby").hidden = buttons.length === 0;
  }
  function clickThing(thing) {
    const near = Object.values(game.tokens).filter((token2) => canEditToken(token2) && isNextTo(token2, thing));
    const token = near.find((other) => isSelected(other.id)) ?? (game.dm ? void 0 : near[0]);
    if (token) return use2(thing, token);
    if (!game.dm) return toast("Move next to it first.");
    if (thing.kind === "stairs") editThing(thing);
    else change({ type: "useThing", id: thing.id, token: "", with: "" });
  }
  function use2(thing, token) {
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
  var dialog6 = $("thing-dialog");
  var nameInput = $("thing-name");
  var mapSelect = $("thing-map");
  var spotSelect = $("thing-spot");
  var radiusInput = $("thing-radius");
  var editing = null;
  var waitingFor = null;
  var updateThing = (thing, fields2) => change({ type: "updateThing", id: thing.id, fields: fields2 });
  function addThing(kind2, square) {
    if (kind2 === "stairs") waitingFor = square;
    change({ type: "addThing", kind: kind2, ...square });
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
    dialog6.showModal();
  }
  function fillSpots(chosen3) {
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
    spotSelect.value = chosen3;
    if (spotSelect.selectedIndex < 0) spotSelect.value = "";
  }
  mapSelect.onchange = () => fillSpots("");
  $("thing-cancel").onclick = () => dialog6.close();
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
    draw7();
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
  function open3(event, title, items2) {
    cameFrom = document.activeElement;
    menu.replaceChildren(make("p", { textContent: title }), ...items2);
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
  function openTokenMenu(event, ids2) {
    const tokens = ids2.map((id) => game.tokens[id]).filter((token) => token && canEditToken(token));
    if (!tokens.length) return closeMenu();
    const one = tokens.length === 1 ? tokens[0] : null;
    const character2 = one && game.characters[one.characterId];
    const items2 = [];
    const amount = make("input", { type: "number", min: "0", max: "9999", value: "1", inputMode: "numeric" });
    amount.setAttribute("aria-label", "Amount");
    const hurt2 = (sign) => () => hurtTokens(ids2, sign * amountIn(amount));
    const damage = item("Damage", hurt2(1));
    amount.onkeydown = (e) => {
      if (e.key === "Enter") damage.click();
    };
    amount.onfocus = () => amount.select();
    items2.push(make("div", { className: "menu-hp" }, amount, damage, item("Heal", hurt2(-1))));
    if (character2) items2.push(item("Open sheet", () => openCharacter(character2.id)));
    if (one && game.monsters[one.monsterId]) items2.push(item("Open sheet", () => openMonster(one.monsterId)));
    items2.push(item("Conditions", () => openConditions(tokens.map(({ id }) => id))));
    if (game.dm) {
      const monsters = tokens.filter((token) => game.monsters[token.monsterId]).map((token) => token.id);
      if (monsters.length) items2.push(item("Duplicate", () => change({ type: "duplicate", ids: monsters })));
      const sides = [["", "Make hostile"], ["neutral", "Make neutral"], ["friendly", "Make friendly"]];
      for (const [side, text2] of sides) {
        const others = tokens.filter((token) => monsters.includes(token.id) && token.side !== side);
        if (others.length) items2.push(item(text2, () => {
          for (const { id } of others) change({ type: "update", collection: "tokens", id, fields: { side } });
        }));
      }
      const setHidden2 = (hidden) => () => {
        for (const { id } of tokens) change({ type: "update", collection: "tokens", id, fields: { hidden } });
      };
      if (tokens.some((token) => token.hidden)) items2.push(item("Reveal to players", setHidden2(false)));
      if (tokens.some((token) => !token.hidden)) items2.push(item("Hide from players", setHidden2(true)));
      if (game.combat) {
        const fighting = tokens.filter(inFight);
        const watching = tokens.filter((token) => !inFight(token));
        const send2 = (type, list3) => () => {
          for (const { id } of list3) change({ type, id });
        };
        if (watching.length) items2.push(item("Add to the fight", send2("joinCombat", watching)));
        if (fighting.length) items2.push(item("Take out of the fight", send2("leaveCombat", fighting)));
      }
      if (one && monsters.length) items2.push(item("Save to my creatures", () => saveToList(one.monsterId)));
    }
    const title = one ? character2?.name || one.name : `${tokens.length} tokens`;
    const what = one?.characterId ? "Remove from map" : "Delete";
    if (game.dm || !tokens.some(inFight)) items2.push(item(what, () => {
      if (!confirm(`${what === "Delete" ? "Delete" : "Remove"} ${title}?`)) return;
      for (const { id } of tokens) change({ type: "remove", collection: "tokens", id });
    }, "danger"));
    open3(event, one ? `${title}: ${describe(one)}` : title, items2);
  }
  function openMapMenu(event, square) {
    const thing = thingAt(square) ?? areaAt(square);
    if (thing) return openThingMenu(event, thing);
    open3(event, "This spot", [
      item("Add creatures here", () => openLibrary(square)),
      item("Add a door", () => addThing("door", square)),
      item("Add stairs or a portal", () => addThing("stairs", square)),
      item("Add a light", () => addThing("light", square)),
      item("The party starts here", () => change({ type: "setStart", ...square }))
    ]);
  }
  function openThingMenu(event, thing) {
    const items2 = [];
    if (thing.kind === "area") {
      return open3(event, areaText(thing), [thing.mine ? item("End it", () => change({ type: "endArea", id: thing.id }), "danger") : item("Remove", () => change({ type: "removeThing", id: thing.id }), "danger")]);
    }
    const toggle = (text2, fields2) => items2.push(item(text2, () => updateThing(thing, fields2)));
    if (thing.kind === "door") {
      toggle(thing.open ? "Close" : "Open", { open: !thing.open });
      toggle(thing.locked ? "Unlock" : "Lock", { locked: !thing.locked });
    } else if (thing.kind === "light") {
      toggle(thing.lit ? "Put out" : "Light", { lit: !thing.lit });
    } else {
      toggle(thing.locked ? "Let players through" : "Stop players going through", { locked: !thing.locked });
    }
    toggle(thing.secret ? "Show to players" : "Make it secret", { secret: !thing.secret });
    items2.push(item(thing.kind === "stairs" ? "Name and where it leads" : "Settings", () => editThing(thing)));
    items2.push(item("Remove", () => change({ type: "removeThing", id: thing.id }), "danger"));
    const to = game.maps.find(({ id }) => id === thing.toMap)?.name;
    open3(event, thing.kind === "stairs" ? `${thing.name}: ${to ? `leads to \u201C${to}\u201D` : "leads nowhere yet"}` : thing.name, items2);
  }
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const all2 = [...menu.querySelectorAll("input, button")];
    const next = all2.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
    all2[(next + all2.length) % all2.length].focus();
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
        const { left: left2, top, right, bottom } = boxFrom(gesture, event);
        box.hidden = false;
        Object.assign(box.style, {
          left: `${left2}px`,
          top: `${top}px`,
          width: `${right - left2}px`,
          height: `${bottom - top}px`
        });
      }
    });
    scroller.addEventListener("pointerup", (event) => {
      if (!gesture || event.pointerId !== gesture.pointer) return;
      if (gesture.kind === "box" && gesture.moved) {
        const cell2 = rules.getCell();
        const { left: left2, top, right, bottom } = boxFrom(gesture, event);
        rules.onBox(left2 / cell2, top / cell2, right / cell2, bottom / cell2);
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
    let shown3 = "";
    function showWholeMap(id, cols, rows2) {
      if (shown3 === id || !scroller.clientWidth) return false;
      shown3 = id;
      const fits = Math.min((scroller.clientWidth - 40) / cols, (scroller.clientHeight - 40) / rows2);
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

  // web/src/picture.ts
  var whole = $("map-image");
  var parts = $("map-squares");
  var AT_ONCE = 400;
  var PER_ROW = 20;
  var shown2 = "";
  var busy = false;
  var sheet3 = "";
  var have2 = /* @__PURE__ */ new Set();
  var ask2 = (path, more = {}) => fetch(path, { ...more, headers: { "X-Picture-Key": pictureKey() } });
  function showPicture() {
    const { image, vision, cols, rows: rows2 } = game.map;
    const all2 = game.dm || !vision;
    whole.hidden = !image || !all2;
    parts.hidden = !image || all2;
    if (!image) return;
    if (all2) void getWhole(image.id);
    else void getSquares(image.id, `${image.id} ${cols} ${rows2}`);
  }
  async function getWhole(id) {
    if (shown2 === id) return;
    shown2 = id;
    whole.removeAttribute("src");
    try {
      const answer2 = await ask2(`/map-image/${id}`);
      if (!answer2.ok) throw new Error();
      const address = URL.createObjectURL(await answer2.blob());
      if (shown2 !== id) return URL.revokeObjectURL(address);
      whole.onload = whole.onerror = () => URL.revokeObjectURL(address);
      whole.src = address;
    } catch {
      if (shown2 === id) shown2 = "";
    }
  }
  async function getSquares(id, now) {
    if (sheet3 !== now) {
      sheet3 = now;
      have2.clear();
      parts.width = parts.height = 1;
    }
    if (busy) return;
    const { cols, rows: rows2, sight } = game.map;
    const cells = [];
    for (let y = 0; y < rows2 && cells.length < AT_ONCE; y++) {
      for (let x = 0; x < cols && cells.length < AT_ONCE; x++) {
        if (sight && sight[y][x] !== "0" && !have2.has(`${x},${y}`)) cells.push(`${x},${y}`);
      }
    }
    if (!cells.length) return;
    busy = true;
    let worked = false;
    try {
      const answer2 = await ask2(`/map-squares/${id}`, { method: "POST", body: JSON.stringify({ cells }) });
      if (!answer2.ok) throw new Error();
      const picture = await createImageBitmap(await answer2.blob());
      if (sheet3 === now) {
        put(picture, cells, cols, rows2, Number(answer2.headers.get("X-Picture-Width")), Number(answer2.headers.get("X-Picture-Height")));
        for (const cell2 of cells) have2.add(cell2);
      }
      worked = true;
    } catch {
    }
    busy = false;
    if (worked || sheet3 !== now) showPicture();
  }
  function put(picture, cells, cols, rows2, width, height) {
    if (parts.width !== width || parts.height !== height) {
      parts.width = width;
      parts.height = height;
    }
    const pen = parts.getContext("2d");
    const round = (n) => Math.ceil(n / 16) * 16;
    const placeW = round(Math.floor(width / cols) + 1);
    const placeH = round(Math.floor(height / rows2) + 1);
    cells.forEach((cell2, i) => {
      const [x, y] = cell2.split(",").map(Number);
      const left2 = Math.floor(x * width / cols);
      const top = Math.floor(y * height / rows2);
      const wide = Math.floor((x + 1) * width / cols) - left2;
      const tall = Math.floor((y + 1) * height / rows2) - top;
      if (wide > 0 && tall > 0) {
        pen.drawImage(picture, i % PER_ROW * placeW, Math.floor(i / PER_ROW) * placeH, wide, tall, left2, top, wide, tall);
      }
    });
  }
  async function prepare(file) {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, 6e3 / Math.max(picture.width, picture.height), Math.sqrt(16e6 / (picture.width * picture.height)));
    const canvas2 = document.createElement("canvas");
    canvas2.width = Math.max(1, Math.floor(picture.width * scale));
    canvas2.height = Math.max(1, Math.floor(picture.height * scale));
    const pen = canvas2.getContext("2d");
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas2.width, canvas2.height);
    pen.drawImage(picture, 0, 0, canvas2.width, canvas2.height);
    return new Promise((resolve, reject) => canvas2.toBlob((blob) => blob ? resolve(blob) : reject(new Error()), "image/jpeg", 0.95));
  }

  // web/src/looks.ts
  var SQUARES = 8;
  var DOTS = 48;
  var SIZE = SQUARES * DOTS;
  function random(x, y, seed) {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
    n = Math.imul(n ^ n >>> 13, 1103515245);
    return ((n ^ n >>> 16) >>> 0) / 4294967296;
  }
  var mod = (n, m) => (n % m + m) % m;
  var smooth = (t) => t * t * (3 - 2 * t);
  var step = (from, to, n) => smooth(Math.max(0, Math.min(1, (n - from) / (to - from))));
  function noise(u, v, across, down, seed) {
    const x = u * across;
    const y = v * down;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const at = (i, j) => random(mod(x0 + i, across), mod(y0 + j, down), seed);
    return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
  }
  function rough(u, v, hills, seed) {
    let sum = 0;
    let height = 0.5;
    for (let i = 0; i < 4; i++) {
      sum += noise(u, v, hills << i, hills << i, seed + i) * height;
      height /= 2;
    }
    return sum / 0.9375;
  }
  function stones(u, v, across, seed) {
    const x = u * across;
    const y = v * across;
    let near = 9;
    let next = 9;
    let id = 0;
    for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
      for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
        const a = mod(i, across);
        const b = mod(j, across);
        const away = Math.hypot(i + 0.15 + 0.7 * random(a, b, seed) - x, j + 0.15 + 0.7 * random(a, b, seed + 1) - y);
        if (away < near) {
          next = near;
          near = away;
          id = random(a, b, seed + 2);
        } else if (away < next) next = away;
      }
    }
    return { middle: near, edge: next - near, id };
  }
  function rows(u, v, across, down, shift, seed) {
    const row2 = Math.floor(v * down);
    const x = u * across + row2 * shift + (shift ? 0 : random(row2, 7, seed) * across);
    const column = Math.floor(x);
    return {
      id: random(mod(column, across), row2, seed),
      // In dots from the nearest side.
      side: Math.min(x - column, 1 - (x - column)) * SIZE / across,
      top: Math.min(v * down - row2, 1 - (v * down - row2)) * SIZE / down
    };
  }
  var mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  var light = (c, by) => [c[0] * by, c[1] * by, c[2] * by];
  var PLAIN = { floor: "#fbfdfe", rock: "#2d6d9e" };
  var FLOORS = [
    { name: "cobblestone", label: "Cobbles", paint(u, v) {
      const { middle, edge, id } = stones(u + (noise(u, v, 32, 32, 5) - 0.5) * 8e-3, v, 24, 1);
      const stone = light(mix([146, 143, 136], [176, 170, 158], id), 1.08 - middle * 0.32 + (rough(u, v, 32, 3) - 0.5) * 0.22);
      return mix([84, 79, 72], stone, step(0.03, 0.17, edge));
    } },
    { name: "tiles", label: "Stone tiles", paint(u, v) {
      const { id, side, top } = rows(u, v, 8, 8, 0.5, 11);
      const tile = light(mix([172, 168, 158], [196, 190, 177], id), 0.86 + rough(u, v, 8, 12) * 0.28);
      const crack = Math.abs(rough(u, v, 6, 17) - 0.5) < 6e-3 ? 0.35 : 0;
      return mix(tile, [94, 89, 80], Math.max(crack, 1 - step(0.7, 2.6, Math.min(side, top))));
    } },
    { name: "bricks", label: "Bricks", paint(u, v) {
      const { id, side, top } = rows(u, v, 16, 32, 0.5, 21);
      const brick = light(mix([164, 92, 70], [190, 122, 94], id), 0.84 + rough(u, v, 32, 22) * 0.32);
      return mix([186, 172, 154], brick, step(0.4, 1.5, Math.min(side, top)));
    } },
    { name: "wood", label: "Wood", paint(u, v) {
      const { id, side, top } = rows(u, v, 3, 24, 0, 31);
      const grain = noise(u, v + (noise(u, v, 12, 24, 34) - 0.5) * 0.015, 10, 192, 32) * 0.6 + noise(u, v, 24, 384, 33) * 0.4;
      const plank = light(mix([156, 111, 68], [186, 140, 90], id), 0.8 + grain * 0.36);
      return mix([74, 48, 28], plank, step(0.2, 1.3, Math.min(side, top)));
    } },
    { name: "dirt", label: "Dirt", paint(u, v) {
      const ground = mix([126, 93, 62], [168, 131, 91], step(0.25, 0.75, rough(u, v, 8, 41)));
      const { middle, id } = stones(u, v, 20, 45);
      const pebble = id > 0.8 ? 1 - step(0.1, 0.22, middle) : 0;
      return mix(light(ground, 0.9 + noise(u, v, 128, 128, 43) * 0.2), light([176, 160, 138], 1.1 - middle), pebble);
    } },
    { name: "grass", label: "Grass", paint(u, v) {
      const ground = mix([92, 132, 62], [136, 168, 84], step(0.25, 0.75, rough(u, v, 8, 51)));
      const blades = noise(u + (noise(u, v, 48, 48, 54) - 0.5) * 0.02, v, 160, 56, 52) * 0.6 + noise(u, v, 96, 40, 53) * 0.4;
      return light(ground, 0.72 + blades * 0.54);
    } },
    { name: "sand", label: "Sand", paint(u, v) {
      const wave = Math.sin((v * 40 + (rough(u, v, 6, 61) - 0.5) * 9) * Math.PI * 2);
      return light(mix([214, 188, 138], [231, 209, 163], rough(u, v, 8, 62)), 0.97 + wave * 0.025 + (noise(u, v, 192, 192, 63) - 0.5) * 0.07);
    } },
    { name: "snow", label: "Snow", paint(u, v) {
      return light(mix([206, 220, 233], [248, 251, 253], step(0.25, 0.7, rough(u, v, 6, 71))), 0.985 + noise(u, v, 160, 160, 72) * 0.03);
    } },
    { name: "water", label: "Water", paint(u, v) {
      const bend = (rough(u, v, 8, 81) - 0.5) * 0.06;
      const { edge } = stones(u + bend, v + bend, 10, 82);
      return mix(mix([66, 132, 164], [92, 160, 186], rough(u, v, 6, 83)), [176, 218, 228], (1 - step(0, 0.13, edge)) * 0.6);
    } },
    { name: "lava", label: "Lava", paint(u, v) {
      const bend = (rough(u, v, 8, 91) - 0.5) * 0.07;
      const { edge } = stones(u + bend, v - bend, 11, 92);
      const crust = light([92, 50, 40], 0.7 + rough(u, v, 32, 93) * 0.6);
      const glow = 1 - step(0.02, 0.32, edge);
      return mix(crust, mix([214, 72, 20], [255, 196, 70], glow), step(0.1, 0.7, glow));
    } }
  ];
  var ROCKS = [
    { name: "rock", label: "Rock", paint(u, v) {
      const bend = (rough(u, v, 12, 101) - 0.5) * 0.09;
      const { middle, edge, id } = stones(u + bend, v + bend, 7, 102);
      const stone = light(mix([84, 80, 76], [106, 101, 95], id), 1.1 - middle * 0.35 + (rough(u, v, 24, 103) - 0.5) * 0.5);
      return mix([48, 45, 43], stone, 0.35 + 0.65 * step(0, 0.12, edge));
    } },
    { name: "blocks", label: "Stone blocks", paint(u, v) {
      const { id, side, top } = rows(u, v, 12, 16, 0.5, 111);
      const block = light(mix([88, 84, 80], [118, 112, 104], id), 0.78 + rough(u, v, 24, 112) * 0.42);
      return mix([46, 43, 40], block, step(0.5, 2.6, Math.min(side, top)));
    } },
    { name: "earth", label: "Earth", paint(u, v) {
      const { middle, id } = stones(u, v, 18, 123);
      const pebble = id > 0.72 ? 1 - step(0.12, 0.28, middle) : 0;
      return mix(light(mix([66, 47, 34], [98, 72, 51], rough(u, v, 10, 121)), 0.86 + noise(u, v, 96, 96, 122) * 0.28), [122, 108, 92], pebble);
    } },
    { name: "forest", label: "Forest", paint(u, v) {
      const bend = (noise(u, v, 72, 72, 131) - 0.5) * 0.035;
      const { middle, edge, id } = stones(u + bend, v - bend, 9, 132);
      const tree = light(mix([44, 84, 44], [84, 120, 54], id), 1.28 - middle * 0.9 + (noise(u, v, 88, 88, 133) - 0.5) * 0.5);
      return mix([20, 38, 24], tree, step(0, 0.2, edge));
    } },
    { name: "sea", label: "Deep water", paint(u, v) {
      const bend = (rough(u, v, 8, 141) - 0.5) * 0.08;
      const { edge } = stones(u + bend, v + bend, 8, 142);
      return mix(mix([24, 66, 100], [38, 88, 124], rough(u, v, 6, 143)), [84, 142, 170], (1 - step(0, 0.1, edge)) * 0.45);
    } },
    { name: "dark", label: "Darkness", paint(u, v) {
      return light([26, 25, 32], 0.7 + rough(u, v, 6, 151) * 0.6);
    } }
  ];
  var finished = /* @__PURE__ */ new Map();
  function texture(look) {
    let canvas2 = finished.get(look.name);
    if (canvas2) return canvas2;
    canvas2 = make("canvas", { width: SIZE, height: SIZE });
    const pen = canvas2.getContext("2d");
    const dots = pen.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const at = (y * SIZE + x) * 4;
        dots.data.set(look.paint(x / SIZE, y / SIZE), at);
        dots.data[at + 3] = 255;
      }
    }
    pen.putImageData(dots, 0, 0);
    finished.set(look.name, canvas2);
    return canvas2;
  }
  var SOFT = ["water", "lava", "sand", "dirt", "grass", "snow"];
  function drawGround(pen, cell2, cols, tall, floor, lookAt) {
    const fill = (look, path) => {
      const pattern = pen.createPattern(texture(look), "repeat");
      pattern.setTransform(new DOMMatrix().scale(cell2 / DOTS));
      pen.fillStyle = pattern;
      pen.fill(path);
    };
    const squares = { floor: /* @__PURE__ */ new Map(), rock: /* @__PURE__ */ new Map() };
    const looks = /* @__PURE__ */ new Map();
    for (let y = 0; y < tall; y++) {
      for (let x = 0; x < cols; x++) {
        const key = `${x},${y}`;
        const open4 = floor.has(key);
        let name = lookAt(key, open4);
        if (!(open4 ? FLOORS : ROCKS).some((look) => look.name === name)) name = "";
        const list3 = squares[open4 ? "floor" : "rock"];
        if (!list3.has(name)) list3.set(name, []);
        list3.get(name).push([x, y]);
        if (open4) looks.set(key, name);
      }
    }
    const outline = (list3) => {
      const path = new Path2D();
      for (const [x, y] of list3) path.rect(x * cell2, y * cell2, cell2, cell2);
      return path;
    };
    pen.fillStyle = PLAIN.rock;
    pen.fillRect(0, 0, cols * cell2, tall * cell2);
    for (const look of ROCKS) if (squares.rock.has(look.name)) fill(look, outline(squares.rock.get(look.name)));
    pen.fillStyle = PLAIN.floor;
    pen.fill(outline(squares.floor.get("") ?? []));
    const order2 = (name) => SOFT.indexOf(name);
    for (const look of [...FLOORS].sort((a, b) => order2(a.name) - order2(b.name))) {
      const list3 = squares.floor.get(look.name);
      if (!list3) continue;
      const path = outline(list3);
      if (SOFT.includes(look.name)) {
        for (const [x, y] of list3) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const other = looks.get(`${x + dx},${y + dy}`);
            if (other === void 0 || other === look.name || order2(other) > order2(look.name)) continue;
            for (let i = 0; i < 5; i++) {
              const along = (i + 0.5) / 5;
              const middleX = (x + (dx ? dx > 0 ? 1 : 0 : along)) * cell2;
              const middleY = (y + (dy ? dy > 0 ? 1 : 0 : along)) * cell2;
              const size = (0.07 + 0.12 * random(x * 5 + i, y * 4 + dx + dy * 2, 9)) * cell2;
              path.moveTo(middleX + size, middleY);
              path.arc(middleX, middleY, size, 0, Math.PI * 2);
            }
          }
        }
      }
      fill(look, path);
    }
    pen.fillStyle = "rgb(20 14 8 / .13)";
    for (const [key, name] of looks) {
      if (!name) continue;
      const [x, y] = key.split(",").map(Number);
      for (const width of [0.08, 0.17]) {
        const side = width * cell2;
        if (!floor.has(`${x},${y - 1}`)) pen.fillRect(x * cell2, y * cell2, cell2, side * 1.4);
        if (!floor.has(`${x - 1},${y}`)) pen.fillRect(x * cell2, y * cell2, side, cell2);
        if (!floor.has(`${x + 1},${y}`)) pen.fillRect((x + 1) * cell2 - side, y * cell2, side, cell2);
        if (!floor.has(`${x},${y + 1}`)) pen.fillRect(x * cell2, (y + 1) * cell2 - side, cell2, side);
      }
    }
  }
  var chosen2 = { floor: "", rock: "" };
  var chosenLook = (open4) => chosen2[open4 ? "floor" : "rock"];
  var kind = null;
  function showLooks(tool2) {
    kind = tool2 === "move" ? null : tool2 === "dig" ? "floor" : "rock";
    draw8();
  }
  function draw8() {
    $("looks").hidden = !kind || !!game.map.image;
    if (!kind || game.map.image) return;
    const now = kind;
    const list3 = now === "floor" ? FLOORS : ROCKS;
    $("swatches").setAttribute("aria-label", now === "floor" ? "What the floor is made of" : "What the rock is made of");
    if ($("swatches").dataset.kind === now) {
      for (const button of $("swatches").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.value === chosen2[now]));
      return;
    }
    $("swatches").dataset.kind = now;
    $("swatches").replaceChildren(...[null, ...list3].map((look) => {
      const button = make("button", {
        value: look?.name ?? "",
        textContent: look?.label ?? "Plain",
        onclick: () => {
          chosen2[now] = look?.name ?? "";
          draw8();
        }
      });
      button.setAttribute("aria-pressed", String(button.value === chosen2[now]));
      button.style.setProperty("--look", look ? "none" : `linear-gradient(${PLAIN[now]}, ${PLAIN[now]})`);
      if (look) setTimeout(() => button.style.setProperty("--look", `url(${swatch(look)})`));
      return button;
    }));
  }
  function swatch(look) {
    const small = make("canvas", { width: DOTS * 3, height: DOTS * 3 });
    small.getContext("2d").drawImage(texture(look), 0, 0);
    return small.toDataURL();
  }
  $("look-all").onclick = () => {
    if (kind) change({ type: "paintAll", open: kind === "floor", kind: chosen2[kind] });
  };
  on("map", draw8);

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
  var COLORS = { line: "#b5d3e6", wall: "#123a5a", dark: "#0d2233" };
  var seen = (x, y) => game.map.sight?.[y]?.[x] ?? "3";
  function drawMap() {
    const { cols, rows: rows2, image } = game.map;
    const floor = new Set(game.map.floor);
    for (const key of stroke) {
      if (tool === "dig") floor.add(key);
      else floor.delete(key);
    }
    board.style.width = `${cols * cell}px`;
    board.style.height = `${rows2 * cell}px`;
    board.style.setProperty("--cell", `${cell}px`);
    canvas.width = cols * cell;
    canvas.height = rows2 * cell;
    const pen = canvas.getContext("2d");
    showPicture();
    if (image) {
      pen.strokeStyle = "rgba(18, 58, 90, .35)";
      for (let x = 0; x <= cols; x++) line(pen, x, 0, x, rows2);
      for (let y = 0; y <= rows2; y++) line(pen, 0, y, cols, y);
      drawShadows(pen);
      return;
    }
    const lookAt = (key, open5) => {
      if (stroke.has(key)) return chosenLook(open5);
      return game.map.paint?.[key] ?? (open5 ? game.map.floorLook : game.map.rockLook);
    };
    drawGround(pen, cell, cols, rows2, floor, lookAt);
    const open4 = [...floor].map((key) => key.split(",").map(Number)).filter(([x, y]) => x < cols && y < rows2);
    for (const [x, y] of open4) {
      pen.strokeStyle = lookAt(`${x},${y}`, true) ? "rgb(20 15 10 / .22)" : COLORS.line;
      pen.lineWidth = 1;
      pen.strokeRect(x * cell + 0.5, y * cell + 0.5, cell, cell);
    }
    const isWall = (x, y) => !floor.has(`${x},${y}`) && (game.dm || seen(x, y) !== "0");
    pen.strokeStyle = game.map.rockLook ? "#1b1714" : COLORS.wall;
    pen.lineWidth = 3;
    pen.lineCap = "square";
    for (const [x, y] of open4) {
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
    const { cols, rows: rows2 } = game.map;
    reachCanvas.width = cols;
    reachCanvas.height = rows2;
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
        el.append(document.createElement("span"), document.createElement("small"), document.createElement("i"), document.createElement("em"));
        layer2.append(el);
      }
      const character2 = game.characters[token.characterId];
      const name = character2?.name || token.name;
      const [face, label, hp, mark2] = [...el.children];
      face.textContent = initials(name);
      label.textContent = name;
      mark2.textContent = marks(token);
      const numbers = numbersOf(token);
      hp.hidden = !numbers;
      if (numbers) hp.style.setProperty("--hp", String(Math.min(1, numbers.hp / numbers.maxHp)));
      else if (token.health && token.health !== "unhurt") label.textContent += `, ${token.health}`;
      el.dataset.health = numbers ? "" : token.health;
      el.setAttribute("aria-label", name + (describe(token) ? `, ${describe(token)}` : "") + token.conditions.map((condition) => `, ${condition}`).join("") + (token.side && !token.characterId ? `, ${token.side}` : "") + (token.hidden ? ", hidden from players" : ""));
      el.dataset.side = token.characterId ? "" : token.side;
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
  var centreOnToken = (token) => camera.centreOn(token.x, token.y);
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
  var place = (el, left2, top) => {
    el.style.left = `${left2}px`;
    el.style.top = `${top}px`;
  };
  function drawTokenBar() {
    const token = game.tokens[selected];
    const character2 = token && game.characters[token.characterId];
    const mine = !!token && canEditToken(token);
    $("token-bar").hidden = !token;
    if (!token) return;
    $("token-info").textContent = `${character2?.name || token.name}: ${[describe(token), ...token.conditions].filter(Boolean).join(", ")}`;
    $("token-conditions").hidden = !mine;
    $("token-hp").hidden = !mine || !numbersOf(token);
    nameInput2.closest("label").hidden = !game.dm || !!character2?.ownerId;
    sizeInput.closest("label").hidden = !game.dm;
    colorInput.closest("label").hidden = !mine;
    $("remove-token").hidden = !mine || !game.dm && inFight(token);
    $("open-sheet").hidden = !character2 && !game.monsters[token.monsterId];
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
  function selectOnly(ids2) {
    selection.clear();
    for (const id of ids2) selection.add(id);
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
    const left2 = (feetLeft(token) ?? 0) - plan.feet;
    $("plan-text").textContent = `Move ${plan.feet} ft? You\u2019ll have ${left2} ft left.`;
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
    if (!el || tool !== "move" || event.button !== 0 || isAdding(event) || isAiming()) return;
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
    const left2 = event.clientX - drag.grabX;
    const top = event.clientY - drag.grabY;
    for (const id of drag.group) {
      const other = game.tokens[id];
      const el = layer2.querySelector(`[data-id="${id}"]`);
      if (!other || !el) continue;
      el.classList.remove("glide");
      place(el, left2 + (other.x - token.x) * cell, top + (other.y - token.y) * cell);
    }
    justDragged = true;
    const x = Math.max(0, Math.min(game.map.cols - token.size, Math.round(left2 / cell)));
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
  function moveGroup(ids2, x, y) {
    if (!x && !y) return;
    change({ type: "moveGroup", ids: ids2, x, y, on: movesFreely() });
    for (const id of ids2) {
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
    if (isAiming()) return aim(event, true);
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
    const step2 = STEPS[event.key];
    if (!token || !step2 || !canMoveNow(token)) return;
    event.preventDefault();
    const at = placeOf(token);
    const x = Math.max(0, at.x + step2[0]);
    const y = Math.max(0, at.y + step2[1]);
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
  function aim(event, clicked) {
    const box = board.getBoundingClientRect();
    const within = (value, most) => Math.max(0, Math.min(most, value));
    aimAt(
      within((event.clientX - box.left) / cell, game.map.cols - 0.01),
      within((event.clientY - box.top) / cell, game.map.rows - 0.01),
      clicked
    );
  }
  board.addEventListener("pointermove", (event) => {
    if (isAiming() && event.pointerType === "mouse" && !event.buttons) aim(event, false);
  });
  board.addEventListener("click", (event) => {
    if (isAiming() && event.pointerType !== "mouse" && !tokenAt(event)) aim(event, true);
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
    change({ type: "carve", cells: [...stroke], open: tool === "dig", kind: chosenLook(tool === "dig") });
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
      showLooks(tool);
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
      if (isAiming()) return aim(event, true);
      const thing = isOnBoard(event) && thingAt(squareAt(event));
      if (thing) return clickThing(thing);
      selectOnly([]);
      const area = isOnBoard(event) && areaAt(squareAt(event));
      if (area) toast(areaText(area));
    },
    onBox(left2, top, right, bottom) {
      for (const { id, x, y, size, characterId } of Object.values(game.tokens)) {
        if (game.characters[characterId]?.ownerId) continue;
        if (x < right && x + size > left2 && y < bottom && y + size > top) selection.add(id);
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
    const { cols, rows: rows2, image } = game.map;
    const floor = new Set(game.map.floor);
    const covered = (x, y) => Object.values(game.tokens).some(
      (t) => x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size
    );
    let best = middle, bestDistance = Infinity;
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows2; y++) {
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
  $("token-conditions").onclick = () => openConditions([...selection]);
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
      const picture = await prepare(file);
      const { width, height } = await createImageBitmap(picture);
      const answer2 = await fetch("/map-image", {
        method: "POST",
        headers: { "X-Room-Code": seatOf().code, "X-Map-ID": game.map.id },
        body: picture
      });
      if (!answer2.ok) throw new Error(await answer2.text());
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
  function draw9() {
    const { combat } = game;
    $("turns").hidden = !combat;
    startButton.hidden = !!combat;
    startButton.disabled = !Object.values(game.tokens).some((token2) => token2.characterId || token2.side !== "neutral");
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
      order.replaceChildren(...combat.order.map(drawEntry2));
    }
  }
  function drawEntry2(entry) {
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
      input.onblur = () => setTimeout(draw9);
      item2.append(input);
    } else {
      const number3 = document.createElement("span");
      number3.textContent = String(entry.initiative);
      item2.append(number3);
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
  for (const topic of ["combat", "tokens", "characters"]) on(topic, draw9);

  // web/src/maps.ts
  var list2 = $("map-list");
  var nameInput3 = $("map-name");
  var newName = $("new-map-name");
  var settings = $("map-settings");
  var nameOf = (id) => game.maps.find((map) => map.id === id)?.name ?? "";
  function draw10() {
    if (!game.dm) return;
    const here = game.map.id;
    refill(list2, game.maps.map(({ id, name, party: party2 }) => {
      const notes = [party2.join(", "), id === here ? "you are here" : ""];
      const open4 = make("button", {
        className: "mob",
        disabled: id === here,
        onclick: () => change({ type: "viewMap", id })
      }, make("span", { className: "mob-name" }, name, make("small", {}, notes.filter(Boolean).join(", "))));
      open4.title = "Look at this map yourself";
      open4.dataset.key = `open ${id}`;
      const item2 = make("li", {}, open4);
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
        const go2 = make("button", {
          textContent: away.length > 1 ? `Go to \u201C${map.name}\u201D` : "Go there",
          onclick: () => change({ type: "viewMap", id: map.id })
        });
        go2.dataset.key = map.id;
        return go2;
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
  nameInput3.onblur = () => setTimeout(draw10);
  $("delete-map").onclick = () => {
    if (confirm(`Delete \u201C${nameOf(game.map.id)}\u201D and all the monsters on it?`)) {
      change({ type: "deleteMap", id: game.map.id });
    }
  };
  document.addEventListener("pointerdown", (event) => {
    if (settings.open && !settings.contains(event.target)) settings.open = false;
  });
  on("maps", draw10);
  on("map", draw10);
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
    if (confirm("Make a new player code? New players need the new one. Everybody who has played before stays logged in on their own device. To get rid of somebody, use Remove in the Party tab.")) {
      change({ type: "newCode" });
    }
  };

  // web/src/progress.ts
  var extra = $("xp-extra");
  var startLevel = $("start-level");
  var give = $("xp-give");
  var left = /* @__PURE__ */ new Set();
  var party = () => Object.values(game.characters).filter((c) => c.ownerId).sort((a, b) => a.name.localeCompare(b.name));
  var slainXP = () => game.progress.slain.reduce((sum, monster) => sum + monster.xp, 0);
  function draw11() {
    if (!game.dm) return;
    const { slain } = game.progress;
    const many = slain.length === 1 ? slain[0].name : `${slain.length} monsters`;
    $("xp-bar-dm").hidden = !slain.length || !!game.combat;
    $("xp-waiting").textContent = `${many} slain, worth ${slainXP()} XP.`;
    $("no-slain").hidden = slain.length > 0;
    refill($("slain"), slain.map((monster) => {
      const drop = make("button", { textContent: "\xD7", title: "No XP for this one", onclick: () => change({ type: "dropSlain", id: monster.id }) });
      drop.dataset.key = monster.id;
      drop.setAttribute("aria-label", `No XP for ${monster.name}`);
      return make("li", {}, make("span", { className: "mob-name" }, monster.name), `${monster.xp} XP`, drop);
    }));
    const boxes = party().map((c) => {
      const box = make("input", { type: "checkbox", checked: !left.has(c.id) });
      box.dataset.key = c.id;
      box.onchange = () => {
        if (box.checked) left.delete(c.id);
        else left.add(c.id);
        drawTotal();
      };
      return make("label", { className: "check" }, box, ` ${c.name || "Unnamed"}`);
    });
    refill($("xp-party"), [make("legend", { textContent: "Share between" }), ...boxes]);
    if (startLevel !== document.activeElement) startLevel.value = String(game.progress.startLevel);
    drawTotal();
  }
  function drawTotal() {
    const sharing = party().filter((c) => !left.has(c.id)).length;
    const total = slainXP() + (Math.round(Number(extra.value)) || 0);
    give.disabled = !sharing || !total;
    give.textContent = sharing && total ? `Give ${Math.trunc(total / sharing)} XP each` : "Give XP";
  }
  extra.oninput = drawTotal;
  $("xp-form").addEventListener("submit", (event) => {
    event.preventDefault();
    change({ type: "giveXP", ids: party().filter((c) => !left.has(c.id)).map((c) => c.id), value: Math.round(Number(extra.value)) || 0 });
    extra.value = "0";
  });
  $("xp-open").onclick = () => {
    document.body.dataset.side = "party";
    document.body.dataset.view = "characters";
    $("progress").scrollIntoView();
  };
  startLevel.onchange = () => {
    if (startLevel.value !== "" && startLevel.checkValidity()) change({ type: "setStartLevel", value: Number(startLevel.value), on: false });
  };
  $("level-all").onclick = () => {
    if (!startLevel.checkValidity() || startLevel.value === "") return;
    if (confirm(`Set every player\u2019s character to level ${startLevel.value}? This also changes their XP, hit points and spell slots.`)) {
      change({ type: "setStartLevel", value: Number(startLevel.value), on: true });
    }
  };
  for (const topic of ["progress", "combat", "characters"]) on(topic, draw11);

  // web/src/watch.ts
  var onlyFlagged = $("watch-flagged");
  function row(change2) {
    const time = new Date(change2.time).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const item2 = make("li", {}, make("b", {}, change2.character || "Unnamed"), ` ${change2.text}`, make("small", {}, `${change2.who}, ${time}`));
    item2.classList.toggle("flag", change2.flag);
    return item2;
  }
  function draw12() {
    if (!game.dm) return;
    const list3 = game.watch.filter((change2) => change2.flag || !onlyFlagged.checked);
    $("no-watch").hidden = list3.length > 0;
    $("watch-list").replaceChildren(...list3.slice(-300).reverse().map(row));
  }
  onlyFlagged.onchange = draw12;
  on("watch", (message) => {
    draw12();
    if (message?.type === "watch" && message.change.flag && !$("side-watch").offsetParent) {
      toast(`${message.change.character} ${message.change.text}`);
    }
  });

  // web/src/people-admin.ts
  function draw13() {
    if (!game.dm) return;
    $("no-people").hidden = game.people.length > 0;
    refill($("people-list"), game.people.map(({ id, name, hasPin }) => {
      const notes = [game.online.includes(name) && "here now", !hasPin && "no PIN yet"].filter(Boolean).join(", ");
      const row2 = make("li", {}, make("span", { className: "mob-name" }, name, make("small", {}, notes)));
      if (hasPin) {
        const reset = make("button", { textContent: "Take off PIN", onclick: () => {
          if (confirm(`Take off ${name}\u2019s PIN? They are logged out everywhere, and choose a new one when they join. Ask them to do that right away, because until then anybody with the player code can.`)) {
            change({ type: "resetPIN", id });
          }
        } });
        reset.dataset.key = `pin ${id}`;
        reset.setAttribute("aria-label", `Take off the PIN of ${name}`);
        row2.append(reset);
      }
      const remove = make("button", { textContent: "Remove", onclick: () => {
        if (confirm(`Remove ${name} from the table? You keep their characters. This also makes a new player code. Everybody else stays logged in.`)) {
          change({ type: "removePerson", id });
        }
      } });
      remove.dataset.key = `remove ${id}`;
      remove.setAttribute("aria-label", `Remove ${name}`);
      row2.append(remove);
      return row2;
    }));
  }
  on("players", draw13);
  on("online", draw13);

  // web/src/main.ts
  var codeForm = $("join-form");
  var codeInput = $("code");
  var whoForm = $("who-form");
  var newName2 = $("new-name");
  var pin = $("pin");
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
    join(codeInput.value.trim().toLowerCase(), remembered()?.personId ?? "", remembered()?.key ?? "");
  });
  on("refused", () => {
    showOnly("join");
    codeForm.hidden = false;
    whoForm.hidden = true;
    $("join-error").textContent = refusal || "That code doesn\u2019t match. Check it with your DM.";
  });
  var me = null;
  function drawWho() {
    $("known-people").hidden = me !== null || $("people").childElementCount === 0;
    $("name-label").hidden = me !== null;
    newName2.required = me === null;
    $("who-title").textContent = me ? me.name : "Who are you?";
    $("pin-text").textContent = me?.hasPin ? "Your PIN" : "Choose a PIN, at least 4 characters";
    $("pin-help").hidden = !!me?.hasPin;
    pin.autocomplete = me?.hasPin ? "current-password" : "new-password";
    $("who-go").textContent = me ? "Join the table" : "Join as a new player";
    $("who-back").hidden = me === null;
  }
  on("whoAreYou", (message) => {
    if (message?.type !== "whoAreYou") return;
    showOnly("join");
    codeForm.hidden = true;
    whoForm.hidden = false;
    const typed = newName2.value.trim().toLowerCase();
    const before = me?.id ?? remembered()?.personId;
    me = message.people.find((person) => person.id === before) ?? (message.problem && typed ? message.people.find((person) => person.name.toLowerCase() === typed) : void 0) ?? null;
    $("people").replaceChildren(...message.people.map((person) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = person.name;
      button.onclick = () => {
        me = person;
        $("who-error").textContent = "";
        drawWho();
        pin.focus();
      };
      return button;
    }));
    $("who-error").textContent = message.problem;
    pin.value = "";
    drawWho();
  });
  $("who-back").onclick = () => {
    me = null;
    $("who-error").textContent = "";
    drawWho();
  };
  whoForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sayWho(me ? { personId: me.id, pin: pin.value } : { name: newName2.value.trim(), pin: pin.value });
  });
  function showOnly(part) {
    $("join").hidden = part !== "join";
    $("table").hidden = part !== "table";
  }
  on("online", () => {
    document.body.dataset.role = game.dm ? "dm" : "player";
    showOnly("table");
    $("status").textContent = "";
    remember(seatOf());
    pin.value = "";
  });
  on("offline", () => {
    const message = "Connection lost. Trying again\u2026";
    $("status").textContent = message;
    if (!$("join").hidden) $("join-error").textContent = message;
  });
  on("players", () => {
    const me2 = game.dm ? "DM" : game.people.find((person) => person.id === game.personId)?.name;
    $("players").textContent = `At the table: ${game.online.map((name) => name === me2 ? `${name} (you)` : name).join(", ")}`;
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
  if (seat?.code) join(seat.code, seat.personId, seat.key ?? "");
})();
