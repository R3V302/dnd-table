// The browser's copy of the game, and its connection to the server.
//
//   game               what everyone sees right now
//   on('tokens', fn)   run fn when tokens change ('characters', 'map', ...)
//   change({...})      ask the server to change something

export const game = { you: null, map: null, tokens: {}, characters: {}, players: [] };

const listeners = {};
export function on(topic, fn) { (listeners[topic] ??= []).push(fn); }
function tell(topic, detail) { for (const fn of listeners[topic] ?? []) fn(detail); }

// Changes we sent that the server hasn't confirmed yet, counted per field.
// Until it has, our own value is the newest one, so we ignore older news about
// that field. Without this, tapping "Damage" fast could lose a tap.
const waiting = new Map();
const fieldKey = (id, field) => `${id}/${field}`;

let socket = null;
let login = null;

export const roomCode = () => login?.code;

export function join(name, code) {
  login = { name, code };
  connect();
}

function connect() {
  const secure = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${secure}://${location.host}`);
  socket.onopen = () => socket.send(JSON.stringify({ type: 'join', ...login }));
  socket.onmessage = (event) => receive(JSON.parse(event.data));
  socket.onclose = (event) => {
    if (event.code === 4001) return tell('refused');
    tell('offline');
    setTimeout(connect, 2000); // keep trying until the server is back
  };
}

export function change(message) {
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

function receive(message) {
  const { type, collection } = message;
  if (type === 'welcome') {
    const { you, map, tokens, characters } = message;
    Object.assign(game, { you, map, tokens, characters });
    waiting.clear();
    tell('online');
    for (const topic of ['map', 'characters', 'tokens']) tell(topic, message);
  } else if (type === 'players') {
    game.players = message.names;
    tell('players');
  } else if (type === 'map') {
    game.map = message.map;
    tell('map', message);
  } else if (type === 'added') {
    game[collection][message.item.id] = message.item;
    tell(collection, message);
  } else if (type === 'updated') {
    const item = game[collection][message.id];
    for (const [field, value] of Object.entries(message.fields)) {
      const key = fieldKey(message.id, field);
      if (message.by === game.you && waiting.has(key)) waiting.set(key, waiting.get(key) - 1);
      if (waiting.get(key)) continue; // our newer change is still on its way
      waiting.delete(key);
      if (item) item[field] = value;
    }
    tell(collection, message);
  } else if (type === 'removed') {
    delete game[collection][message.id];
    tell(collection, message);
  }
}
