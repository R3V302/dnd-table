// The server does three jobs:
//   1. sends the web page to each browser
//   2. keeps the one true copy of the game
//   3. tells everyone when something changes
//
// Read this file first. A change travels like this:
//   browser -> handle() -> room updated -> broadcast() -> every browser

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { room, saveNow, saveSoon, IMAGE_FILE } from './store.js';
import { clean, DEFAULTS } from './fields.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = new URL('./public', import.meta.url).pathname;
const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_ITEMS = 200;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
};

// ---------- Web page and map picture ----------

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'POST' && url === '/map-image') return receiveImage(req, res);
  if (req.method !== 'GET') return reply(res, 405, 'Not allowed');

  if (room.map.image && url === `/map-image/${room.map.image.id}`) {
    res.writeHead(200, { 'Content-Type': room.map.image.type, 'X-Content-Type-Options': 'nosniff' });
    return fs.createReadStream(IMAGE_FILE).on('error', () => res.destroy()).pipe(res);
  }

  // Only files that really are in public/ can be requested.
  const name = url === '/' ? 'index.html' : url.slice(1);
  if (!fs.readdirSync(PUBLIC).includes(name)) return reply(res, 404, 'Not found');
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(name)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(path.join(PUBLIC, name)).pipe(res);
});

function reply(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

// Look at the first bytes to see what kind of picture this really is.
function imageType(buf) {
  if (buf.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (buf.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function receiveImage(req, res) {
  if (req.headers['x-room-code'] !== room.code) return reply(res, 403, 'Wrong room code');
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size <= MAX_IMAGE) chunks.push(chunk); // otherwise stop keeping it
  });
  req.on('end', () => {
    if (size > MAX_IMAGE) return reply(res, 413, 'That picture is over 15 MB. Try a smaller one.');
    const data = Buffer.concat(chunks);
    const type = imageType(data);
    if (!type) return reply(res, 415, 'Use a PNG, JPEG or WebP picture.');
    fs.writeFileSync(IMAGE_FILE, data);
    room.map.image = { id: randomUUID(), type };
    mapChanged();
    reply(res, 200, 'OK');
  });
}

// ---------- Live connection ----------

const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });
const players = new Map(); // socket -> { id, name }

const send = (socket, message) => socket.send(JSON.stringify(message));

function broadcast(message) {
  for (const socket of players.keys()) send(socket, message);
}

function sendPlayers() {
  broadcast({ type: 'players', names: [...players.values()].map((p) => p.name) });
}

wss.on('connection', (socket) => {
  socket.alive = true;
  socket.on('pong', () => { socket.alive = true; });
  socket.on('error', () => socket.terminate());

  socket.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (!message || typeof message !== 'object') return;

    if (!players.has(socket)) {
      // The first message must be a "join" with the right code.
      if (message.type !== 'join') return;
      if (message.code !== room.code) {
        setTimeout(() => socket.close(4001, 'Wrong room code'), 700); // slows guessing
        return;
      }
      const player = { id: randomUUID(), name: String(message.name || 'Player').slice(0, 30) };
      players.set(socket, player);
      const { map, tokens, characters } = room;
      send(socket, { type: 'welcome', you: player.id, map, tokens, characters });
      return sendPlayers();
    }
    handle(message, players.get(socket));
  });

  socket.on('close', () => {
    if (players.delete(socket)) sendPlayers();
  });
});

// Every change to the game goes through here.
function handle(message, player) {
  const { type, collection, id } = message;

  if (type === 'add' || type === 'update' || type === 'remove') {
    if (!Object.hasOwn(DEFAULTS, collection)) return;
    const items = room[collection];

    if (type === 'add') {
      if (Object.keys(items).length >= MAX_ITEMS) return;
      const newId = randomUUID();
      items[newId] = { id: newId, ...DEFAULTS[collection], ...clean(collection, message.fields) };
      if (collection === 'tokens') keepOnMap(items[newId]);
      broadcast({ type: 'added', collection, item: items[newId], by: player.id });
    } else {
      if (!Object.hasOwn(items, id)) return;
      if (type === 'update') {
        Object.assign(items[id], clean(collection, message.fields));
        if (collection === 'tokens') keepOnMap(items[id]);
        // Send only the changed fields, so two people can edit one sheet.
        const fields = Object.fromEntries(
          Object.keys(clean(collection, message.fields)).map((key) => [key, items[id][key]]));
        broadcast({ type: 'updated', collection, id, fields, by: player.id });
      } else {
        delete items[id];
        broadcast({ type: 'removed', collection, id });
        if (collection === 'characters') {
          for (const token of Object.values(room.tokens)) {
            if (token.characterId === id) handle({ type: 'remove', collection: 'tokens', id: token.id }, player);
          }
        }
      }
    }
    return saveSoon();
  }

  if (type === 'carve' && Array.isArray(message.cells)) {
    const floor = new Set(room.map.floor);
    for (const cell of message.cells.slice(0, 2000)) {
      const match = /^(\d{1,2}),(\d{1,2})$/.exec(cell);
      if (!match || +match[1] >= room.map.cols || +match[2] >= room.map.rows) continue;
      const key = `${+match[1]},${+match[2]}`;
      if (message.open) floor.add(key); else floor.delete(key);
    }
    room.map.floor = [...floor];
    return mapChanged();
  }

  if (type === 'resizeMap') {
    const size = (v, old) => Math.min(80, Math.max(5, Math.round(Number(v)) || old));
    room.map.cols = size(message.cols, room.map.cols);
    room.map.rows = size(message.rows, room.map.rows);
    for (const token of Object.values(room.tokens)) {
      const { x, y } = token;
      keepOnMap(token);
      if (token.x !== x || token.y !== y) {
        broadcast({ type: 'updated', collection: 'tokens', id: token.id, fields: { x: token.x, y: token.y } });
      }
    }
    return mapChanged();
  }

  if (type === 'removeImage') {
    room.map.image = null;
    return mapChanged();
  }
}

function keepOnMap(token) {
  token.x = Math.max(0, Math.min(token.x, room.map.cols - token.size));
  token.y = Math.max(0, Math.min(token.y, room.map.rows - token.size));
}

function mapChanged() {
  broadcast({ type: 'map', map: room.map });
  saveSoon();
}

// Check every 30 seconds that each browser is still there. This also stops
// quiet connections from being closed while you talk on Discord.
setInterval(() => {
  for (const socket of wss.clients) {
    if (!socket.alive) { socket.terminate(); continue; }
    socket.alive = false;
    socket.ping();
  }
}, 30_000);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { saveNow(); process.exit(0); });
}

server.listen(PORT, () => {
  saveNow();
  console.log(`\n  Your table is ready: http://localhost:${PORT}`);
  console.log(`  Room code:           ${room.code}\n`);
});
