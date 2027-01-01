// The browser's copy of the game, and its connection to the server.
//
//   game               what everyone sees right now
//   on('tokens', fn)   run fn when tokens change ('characters', 'map', ...)
//   change({...})      ask the server to change something

import type { Cast, Change, Character, ClientMessage, Combat, GameMap, LogEntry, MapName, Monster, Person, Progress, ServerMessage, Token } from './types';

export const game = {
  you: '',        // this browser tab
  personId: '',   // which person you are, or empty for the DM
  dm: false,
  map: { id: '', cols: 30, rows: 19, floor: [], image: null, floorLook: '', rockLook: '', paint: null, vision: false, sight: null, start: null, things: [] } as GameMap,
  tokens: {} as Record<string, Token>,
  characters: {} as Record<string, Character>,
  monsters: {} as Record<string, Monster>, // always empty for players
  combat: null as Combat | null,
  log: [] as LogEntry[],
  maps: [] as MapName[], // always empty for players
  live: '',              // id of the map where the players are
  code: '',              // the player code, only for the DM
  undo: '',              // what the DM can undo, or empty
  casts: [] as Cast[],   // waiting for the DM
  progress: { startLevel: 1, slain: [] } as Progress, // only for the DM
  watch: [] as Change[], // only for the DM
  online: [] as string[],
  people: [] as Person[],
};

// The server checks these rules too. Here they only decide what to show.
export const canEditCharacter = (c: Character) =>
  game.dm || (c.ownerId !== '' && c.ownerId === game.personId);
export function canEditToken(token: Token) {
  const character = game.characters[token.characterId];
  return game.dm || (!!character && canEditCharacter(character));
}

type Topic = 'online' | 'offline' | 'refused' | 'whoAreYou' | 'players' | 'map' | 'combat' | 'tokens' | 'characters' | 'monsters' | 'log' | 'maps' | 'undo' | 'code' | 'note' | 'casts' | 'aimed' | 'progress' | 'watch'
  | 'selection'; // from map.ts, when other tokens are selected
type Listener = (message?: ServerMessage) => void;

const listeners: Partial<Record<Topic, Listener[]>> = {};
export function on(topic: Topic, fn: Listener) { (listeners[topic] ??= []).push(fn); }
export function tell(topic: Topic, message?: ServerMessage) {
  for (const fn of listeners[topic] ?? []) fn(message);
}

// Changes we sent that the server hasn't confirmed yet, counted per field.
// Until it has, our own value is the newest one, so we ignore older news about
// that field. Without this, tapping "Damage" fast could lose a tap.
const waiting = new Map<string, number>();
const fieldKey = (id: string, field: string) => `${id}/${field}`;

let version = '';
let socket: WebSocket | null = null;
let login = { code: '', personId: '', name: '', pin: '', key: '' };
let forPictures = '';

export const pictureKey = () => forPictures;
export let refusal = ''; // why we couldn't join

// What to remember, so this browser can come back without asking again.
export const seatOf = () => ({ code: login.code, personId: login.personId, key: login.key });

export function join(code: string, personId: string, key: string) {
  login = { code, personId, name: '', pin: '', key };
  connect();
}

// Answer the server's "who are you?" with a known person or a new name.
export function sayWho(who: { personId?: string; name?: string; pin: string }) {
  login = { ...login, personId: '', name: '', key: '', ...who };
  sendLogin();
}

function sendLogin() {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'join', ...login }));
}

function connect() {
  const secure = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${secure}://${location.host}/ws`);
  socket = ws;
  ws.onopen = sendLogin;
  ws.onmessage = (event) => receive(JSON.parse(event.data) as ServerMessage);
  ws.onclose = (event) => {
    if (event.code === 4001) {
      refusal = event.reason;
      return tell('refused');
    }
    tell('offline');
    setTimeout(connect, 2000); // keep trying until the server is back
  };
}

export function change(message: ClientMessage) {
  if (socket?.readyState !== WebSocket.OPEN) return;
  // Update our own copy at once, so the page feels quick.
  if (message.type === 'update') {
    Object.assign(game[message.collection][message.id] ?? {}, message.fields);
    for (const field of Object.keys(message.fields)) {
      const key = fieldKey(message.id, field);
      waiting.set(key, (waiting.get(key) ?? 0) + 1);
    }
  }
  socket.send(JSON.stringify(message));
}

function receive(message: ServerMessage) {
  switch (message.type) {
    case 'whoAreYou':
      tell('whoAreYou', message);
      break;
    case 'welcome': {
      // The server was updated while this page was open, so get the new page.
      if (version && version !== message.version) return location.reload();
      version = message.version;
      const { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo, casts, progress, watch } = message;
      Object.assign(game, { you, personId, dm, map, tokens, characters, monsters, combat, log, maps, live, code, undo, casts, progress, watch });
      login = { ...login, personId, name: '', pin: '', key: message.key }; // so reconnecting is automatic
      forPictures = message.pictureKey;
      waiting.clear();
      tell('online');
      for (const topic of ['map', 'characters', 'monsters', 'tokens', 'combat', 'log', 'maps', 'undo', 'code', 'casts', 'progress', 'watch'] as const) tell(topic, message);
      break;
    }
    case 'players':
      game.online = message.online;
      game.people = message.people;
      tell('players', message);
      break;
    case 'map':
      game.map = message.map;
      tell('map', message);
      break;
    case 'casts':
      game.casts = message.casts;
      tell('casts', message);
      break;
    case 'progress':
      game.progress = message.progress;
      tell('progress', message);
      break;
    case 'watch': {
      // While somebody types, the newest line changes and keeps its id.
      const at = game.watch.findIndex(({ id }) => id === message.change.id);
      if (at < 0) game.watch.push(message.change); else game.watch[at] = message.change;
      if (game.watch.length > 1000) game.watch.shift();
      tell('watch', message);
      break;
    }
    case 'note':
    case 'aimed':
      tell(message.type, message);
      break;
    case 'undo':
      game.undo = message.label;
      tell('undo', message);
      break;
    case 'code':
      game.code = message.code;
      tell('code', message);
      break;
    case 'maps':
      game.maps = message.maps;
      game.live = message.live;
      tell('maps', message);
      break;
    case 'log':
      game.log.push(message.entry);
      if (game.log.length > 200) game.log.shift();
      tell('log', message);
      break;
    case 'combat':
      game.combat = message.combat;
      tell('combat', message);
      break;
    case 'added':
      if (message.collection === 'tokens') game.tokens[message.item.id] = message.item;
      else if (message.collection === 'characters') game.characters[message.item.id] = message.item;
      else game.monsters[message.item.id] = message.item;
      tell(message.collection, message);
      break;
    case 'updated': {
      const item = game[message.collection][message.id];
      for (const [field, value] of Object.entries(message.fields)) {
        const key = fieldKey(message.id, field);
        const count = waiting.get(key) ?? 0;
        if (message.by === game.you && count > 0) waiting.set(key, count - 1);
        if (waiting.get(key)) continue; // our newer change is still on its way
        waiting.delete(key);
        if (item) Object.assign(item, { [field]: value });
      }
      tell(message.collection, message);
      break;
    }
    case 'removed':
      delete game[message.collection][message.id];
      tell(message.collection, message);
      break;
  }
}
