// What the browser and server say to each other.
// The Go version of these lives in types.go. Change both together.

export interface Token {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  size: number;
  characterId: string;
  monsterId: string;
  hidden: boolean; // only the DM can see it
  health: string;  // "bloodied" and so on, for monsters
  conditions: string[]; // such as "prone", see conditions.ts
  side: Side;
}

// How a creature feels about the party. Empty means hostile.
export type Side = '' | 'neutral' | 'friendly';

export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export interface Character extends Record<Ability, number> {
  id: string;
  ownerId: string; // the person who plays it, or empty
  name: string;
  className: string;
  species: string;
  background: string;
  level: number;
  ac: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  speed: number;
  darkvision: boolean;
  light: boolean; // carries a torch or something like it
  saves: Ability[];
  skills: string[];
  expertise: string[];
  status: string;      // such as "poisoned" or "concentrating"
  slots: number[];     // spell slots of level 1 to 9
  slotsUsed: number[]; // how many of those are used
  xp: number;
  known: string[];     // names of spells in spells.json
  items: Item[];
  gold: number;
  silver: number;
  copper: number;
  attacks: string;
  spells: string;
  equipment: string;
  features: string;
  notes: string;
}

// Something a character carries, and also an entry in items.json.
export interface Item {
  id: string;
  name: string;
  kind: string;
  count: number;
  weight: number;
  cost: string;
  uses: boolean; // it's gone after you use it
  heal: string;  // dice, for a healing potion
  dice: string;  // damage when you throw it
  damage: string;
  note: string;
}

// What a player changed by hand. Only the DM gets these.
export interface Change {
  id: string;
  time: number;
  who: string;
  character: string;
  text: string;
  flag: boolean; // worth a look
}

export interface Progress {
  startLevel: number;
  slain: { id: string; name: string; xp: number }[]; // no experience given yet
}

// A monster's numbers. Only the DM's browser ever gets these.
export interface Monster extends Record<Ability, number> {
  id: string;
  saved: boolean; // in the DM's own list, and not on the map
  name: string;
  kind: string;
  cr: string;
  color: string;
  size: number;
  side: Side; // for its token
  ac: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  speed: number;
  status: string;
  traits: string;
  actions: string;
  notes: string;
}

// What it takes to put one on the map. The entries in monsters.json have this.
export type LibraryMonster = Partial<Monster> & Pick<Monster, 'name' | 'kind' | 'cr' | 'maxHp'>;

// A player the server remembers between visits.
export interface Person {
  id: string;
  name: string;
  hasPin: boolean;
}

// A door, stairs or a light. Players don't get secret things, and can't see
// where stairs lead or what is locked.
export interface Thing {
  id: string;
  kind: 'door' | 'stairs' | 'light' | 'area';
  x: number;
  y: number;
  name: string;
  secret: boolean;
  locked: boolean;
  open: boolean;   // door
  lit: boolean;    // light
  radius: number;  // feet of bright light
  cells: string[]; // area: what a spell left behind
  damage: string;  // area: such as "fire"
  rounds: number;  // area: how long it still lasts, 0 for until it's removed
  about: string;   // area: what it does, in words
  mine: boolean;   // area: you can end it
  toMap: string;   // stairs
  toThing: string;
}

export type Shape = 'circle' | 'cube' | 'cone' | 'line' | 'around'
  | 'one'   // tokens that you choose
  | 'self'; // nobody, the DM just hears about it

// A spell or another area, on its way to the server.
export interface Casting {
  shape: Shape;
  size: number;
  width: number;
  range: number;
  x: number;
  y: number;
  name: string;
  level: number; // the slot it uses, 0 for none
  dice: string;
  kind: string;
  save: Ability | '';
  half: boolean;
  dc: number;
  stays: boolean;
  concentration: boolean;
  rounds: number;    // how long your own area stays
  targets: string[]; // for the shape "one"
  item: string;      // a scroll or a flask that it uses up
}

// A spell that waits for the DM's decision.
export interface Cast {
  id: string;
  title: string;
  total: number;
  kind: string;
  targets: { token: string; name: string; amount: number; why: string }[];
}

export interface GameMap {
  id: string;
  cols: number;
  rows: number;
  floor: string[]; // open squares, written as "x,y"
  image: { id: string; type: string } | null;
  floorLook: string; // names from looks.ts, or empty for plain
  rockLook: string;
  paint: Record<string, string> | null; // squares that look different, by "x,y"
  vision: boolean; // players only see what their character sees
  // How well each square is seen, one line of text per row, or null when vision
  // is off. 0 = never seen, 1 = remembered, 2 = dimly, 3 = clearly.
  sight: string[] | null;
  start: { x: number; y: number } | null; // where the party arrives, only for the DM
  things: Thing[];
}

export interface MapName {
  id: string;
  name: string;
  party: string[]; // names of the players' characters there
  stairs: { id: string; name: string }[];
}

export interface TurnEntry {
  tokenId: string;
  name: string;
  initiative: number;
  canEdit: boolean;
  moved: number;  // feet walked this round
  dashed: number; // extra feet from dashing this round
  usedAction: boolean; // spent this turn
  usedBonus: boolean;
  usedFree: boolean;   // the free interaction with an object
}

// One line in the log.
export interface LogEntry {
  id: string;
  time: number; // milliseconds since 1970
  kind: 'roll' | 'health';
  who: string;
  text: string;
  dice?: string;
  faces?: number[];
  bonus?: number;
  mode?: 'advantage' | 'disadvantage';
  natural?: number; // 20 or 1, when a d20 shows that
  real?: boolean;   // typed in from real dice
  total: number;
  byDm?: boolean;
  secret?: boolean; // only the DM can see it
}

export interface Combat {
  round: number;
  turnOf: string; // token id, or empty when you can't see whose turn it is
  order: TurnEntry[];
}

export interface Collections {
  tokens: Token;
  characters: Character;
  monsters: Monster;
}
export type Collection = keyof Collections;

// One version of a message for tokens and one for characters, so TypeScript
// notices if you send a token field to a character.
type ForEach<Extra extends { [C in Collection]: object }> =
  { [C in Collection]: { collection: C } & Extra[C] }[Collection];

export type ClientMessage =
  | { type: 'join'; code: string; personId: string; name: string; pin: string; key: string }
  | { type: 'resetPIN' | 'removePerson'; id: string }
  | ({ type: 'add' } & ForEach<{ [C in Collection]: { fields: Partial<Collections[C]> } }>)
  | ({ type: 'update'; id: string; on?: boolean } & ForEach<{ [C in Collection]: { fields: Partial<Collections[C]> } }>)
  | { type: 'remove'; collection: Collection; id: string }
  | { type: 'carve'; cells: string[]; open: boolean; kind: string }
  | { type: 'paintAll'; open: boolean; kind: string }
  | { type: 'resizeMap'; cols: number; rows: number }
  | { type: 'removeImage' }
  | { type: 'setVision'; on: boolean }
  | { type: 'forgetExplored' | 'undo' | 'newCode' }
  | { type: 'addMap'; name: string }
  | { type: 'renameMap'; id: string; name: string }
  | { type: 'viewMap' | 'showMap' | 'deleteMap'; id: string }
  | { type: 'setStart'; x: number; y: number }
  | { type: 'startCombat' }
  | { type: 'endCombat' }
  | { type: 'aim'; casting: Casting; token: string }
  | { type: 'cast'; casting: Casting; token: string; with: 'action' | 'bonus'; real: boolean; value: number; hit: number }
  | { type: 'settleCast'; id: string; on: boolean; amounts: Record<string, number> }
  | { type: 'endArea' | 'longRest' | 'levelUp'; id: string }
  | { type: 'learn'; id: string; name: string; on: boolean }
  | { type: 'addItem'; id: string; name: string; count: number; fields: Partial<Item> }
  | { type: 'changeItem'; id: string; item: string; count: number }
  | { type: 'giveItem'; id: string; item: string; to: string; count: number }
  | { type: 'useItem'; id: string; item: string; to: string; real: boolean; value: number }
  | { type: 'giveXP'; ids: string[]; value: number }
  | { type: 'dropSlain'; id: string }
  | { type: 'setStartLevel'; value: number; on: boolean }
  | { type: 'addThing'; kind: Thing['kind']; x: number; y: number }
  | { type: 'updateThing'; id: string; fields: Partial<Thing> }
  | { type: 'removeThing'; id: string }
  | { type: 'useThing'; id: string; token: string; with: '' | 'action' | 'bonus' }
  | { type: 'spend'; id: string; with: 'free' | 'action' | 'bonus'; on: boolean }
  | { type: 'dash'; id: string; with: 'action' | 'bonus' }
  | { type: 'nextTurn' | 'joinCombat' | 'leaveCombat'; id: string }
  | { type: 'hurt'; collection: 'characters' | 'monsters'; ids: string[]; value: number }
  | { type: 'deploy'; fields: Partial<Monster>; x: number; y: number; count: number; on: boolean }
  | { type: 'duplicate'; ids: string[] }
  // How many squares to move. With on, it costs no movement.
  | { type: 'moveGroup'; ids: string[]; x: number; y: number; on: boolean }
  // id is the token that rolls, on is for a secret roll, and value is what real
  // dice show.
  | { type: 'roll'; dice: string; name: string; id: string; mode: string; on: boolean; real: boolean; value: number }
  | { type: 'setInitiative'; id: string; value: number };

export type ServerMessage =
  | { type: 'whoAreYou'; people: Person[]; problem: string }
  | { type: 'welcome'; version: string; you: string; personId: string; dm: boolean; key: string; pictureKey: string; map: GameMap;
      tokens: Record<string, Token>; characters: Record<string, Character>;
      monsters: Record<string, Monster>; combat: Combat | null; log: LogEntry[];
      maps: MapName[]; live: string; code: string; undo: string; casts: Cast[];
      progress: Progress; watch: Change[] }
  | { type: 'casts'; casts: Cast[] }
  | { type: 'aimed'; x: number; y: number; cells: string[]; hits: string[]; reaches: boolean }
  | { type: 'note'; text: string }
  | { type: 'progress'; progress: Progress }
  | { type: 'watch'; change: Change }
  | { type: 'undo'; label: string }
  | { type: 'code'; code: string }
  | { type: 'maps'; maps: MapName[]; live: string }
  | { type: 'log'; entry: LogEntry }
  | { type: 'combat'; combat: Combat | null }
  | { type: 'players'; online: string[]; people: Person[] }
  | { type: 'map'; map: GameMap }
  | ({ type: 'added'; by: string } & ForEach<{ [C in Collection]: { item: Collections[C] } }>)
  | ({ type: 'updated'; id: string; by: string } & ForEach<{ [C in Collection]: { fields: Partial<Collections[C]> } }>)
  | { type: 'removed'; collection: Collection; id: string };
