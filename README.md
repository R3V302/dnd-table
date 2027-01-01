# D&D table

A shared battle map and character sheets for a D&D group. Use Discord for voice, and open this page next to it. The server is written in Go and the page in TypeScript.

## Run it

You need [Go](https://go.dev/dl/) 1.22 or newer.

```
go run .
```

Open http://localhost:3000 and enter one of the two codes shown in the terminal:

- The **DM code** lets you change everything. Keep it to yourself.
- The **player code** is for your friends. They pick a name and a PIN, and can change only their own characters.

To try both at once, open the second one in a private window. Your game is saved in `data/`. Copy that folder to make a backup.

## Getting around the map

| To do this | Do this |
| --- | --- |
| Move the view | Drag an empty part of the map. With the middle mouse button it works anywhere, also while digging. |
| Zoom | Scroll, pinch on a trackpad, or press + and - |
| Select several monsters (DM) | Hold Shift and drag a box around them. Players inside the box are left out. |
| Add one more, also a player (DM) | Shift-click it |
| Move them together (DM) | Drag any of the selected tokens |
| Clear the selection | Click an empty part of the map |

## Floors and walls (DM)

Click "Dig rooms" or "Fill with rock" and choose what it's made of: cobbles, grass, wood, water, forest and more. Then drag over the map. Digging over a room that is already open only changes its look. "Use on the whole map" does it everywhere at once.

It's only how things look. Water and lava don't slow or hurt anybody by themselves. Maps with your own picture don't use these.

## Several maps (DM)

Open "Map settings" to make more maps and switch between them. Each map keeps its own monsters, fight, picture and explored rooms.

- **Click a map** to look at it yourself. The players stay where they are and don't notice, so you can prepare the next room during the game. A yellow bar reminds you that you're somewhere else.
- **Take everybody** brings the whole party to that map, wherever they are.
- **Right-click a square** and choose "The party starts here" to say where they arrive. Otherwise it's the first room.

A character is only on one map at a time. Players never get the names of your maps.

## Players and PINs

Everybody chooses a PIN the first time, so nobody can sit down as somebody else. Their own browser remembers them, so they only need it on another device. After five wrong PINs, you have to wait.

The DM has a list of players in the Party tab:

- **Take off PIN** is for somebody who forgot it. They choose a new one when they join again. Until then, anybody with the player code could do that, so let them join right away.
- **Remove** ends somebody's game and makes a new player code. The DM keeps their characters. Everybody else stays logged in.

## Levels and experience

The DM chooses the starting level in the Party tab, and can set everybody to it at once. Players can't type in a level.

A monster that reaches 0 hit points is worth experience, by its challenge rating. After the fight, a yellow bar shows the total. Take off monsters that don't count, add something extra for a quest, choose who shares, and give it. "Level up" then appears on the sheets of those who have enough. It adds the average hit points and the new spell slots. Without experience, just raise the level in the Party tab or on a sheet.

## Spells

The sheet knows the 12 classes. Fill in the class, and the spell slots follow. "Choose spells" shows the spells of your class and level, from the 339 in the free basic rules. Going over the number your class gives is possible, because some subclasses get more, but the DM sees it. The DM can give anybody any spell.

Players cast only what is on their list, with a slot they still have. The server uses the numbers from the rules and the sheet, whatever the browser says.

1. Choose the spell and the slot.
2. Aim an area on the map, or click the tokens you choose. Walls and the range count.
3. Cast. This uses the slot and, in a fight, the action.

The server rolls attacks, damage and saving throws. The DM gets a list with the damage for everybody, already adjusted for resistances, and can change it before dealing it. Healing works at once. Players don't hear about monsters they can't see.

"Your own area" is for everything else, like a dragon's breath, a trap or burning oil. The DM decides about its damage too.

### Spells that stay

Fireball is over at once. Moonbeam, Web and others stay on the map and work by themselves:

- They hit whoever enters them, or starts or ends a turn inside, depending on the spell. The DM gets the damage to confirm, at most once per turn for each creature.
- They get one round shorter on each turn of the caster, and disappear when the time is up. Outside a fight, they stay until somebody ends them.
- They end when the caster stops concentrating, falls to 0 hit points or casts another spell to concentrate on.
- An aura like Spirit Guardians moves along with the caster and spares friends.

Click an area to read what it does. The DM ends it by right-clicking it, and the caster with the button below the map. Fog and difficult ground are only a reminder: they don't block sight or slow anybody down.

## Inventory

Add things from the basic rules, or type your own. Potions, flasks and scrolls have a button to use them, and are gone afterwards.

- **Healing potions** take a bonus action in a fight. Click the potion's name to give it to somebody next to you, such as a friend who is down.
- **Acid, alchemist's fire and holy water** are thrown at a token within 20 ft.
- **Scrolls** cast their spell without a slot. Type "scroll of" and any spell.

## The DM log

At 0 hit points, a character can't move, cast, drink, rest or heal without help. The DM log shows who tried, and everything players change by hand on a sheet: hit points, slots, ability scores, coins and items, with the date and time. Lines with a red mark are worth a look. Players can't see it.

## Conditions

Select a token and click "Conditions". The marks show on the token for everybody who sees it. Somebody who is grappled, paralyzed, petrified, restrained or unconscious can't move in a fight. When somebody who concentrates takes damage, the log says which save they need.

## Doors, stairs and lights

The DM adds them by right-clicking a square, and right-clicks them again for more. Players use them when they stand next to them, by clicking them or with the buttons below the map.

- **Doors** block sight and walking while they're closed. Players find out that a door is locked by trying it. A secret door looks like rock until the DM shows it.
- **Stairs and portals** take one character at a time, for 5 ft of movement. Each player's screen follows their own character, so whoever goes first sees first what is on the other side. "Stop players going through" holds the others back, for example during an ambush. Stairs lead to a map's starting point, or to other stairs.
- **Lights** light up the dark for everybody who can see them.

In a fight, using one thing per turn is free. A second one takes your action, or a bonus action for characters who can do that. The turn bar shows what you have left. Dashing and doors are ticked off for you, and you click the rest yourself.

## Undo (DM)

The Undo button, or Ctrl+Z, takes back your last changes one by one: moving, removing, damage, digging, adding monsters, ending a fight, and deleting a character or a whole map. It only touches what you changed, so what the players did in the meantime stays. The list is empty again after a restart.

## Codes and backups

The codes stay the same when the server restarts. You find them in three places: in the terminal, in `data/codes.txt`, and for the player code also under Map settings, where you can make a new one.

Every day, the game is copied to `data/backups`, and the last 14 days are kept.

## Dice

Everybody rolls from the Dice tab, or by clicking a skill, a save, an ability or an attack on their sheet. Write attacks like `Shortsword +7, 1d6+4 piercing`, one per line, and they get buttons. Monster sheets have them already.

- **Advantage** counts for the next d20.
- **I roll real dice** asks what your dice show, and adds the bonus for you.
- **Secret rolls** (DM) are never sent to the players.
- **Damage and Half** (DM) appear next to a damage roll when tokens are selected.

Rolls for a monster only go to players who can see it. They hear the result, but not its bonus.

## Vision

The DM's "Limit players' vision" box makes the dungeon dark. Players then see only what their own character can see, and rock blocks the view. On the character sheet, tick **Darkvision** or **Carrying a light**. A light also helps friends who can see the lit squares. Explored rooms stay on the map in shadow, without the monsters in them.

The DM always sees everything, with a light shade over the squares that no player sees right now.

With a picture as the map, the server doesn't know where the walls are. Distance and light still count, but walls don't block. The picture is also sent whole, so somebody looking inside their browser could find it. On maps you dig yourself, undiscovered rooms are never sent.

## Monsters and villagers (DM)

"Add creatures" opens the library: villagers, traders and animals, 341 monsters from the free basic rules, plus your own list. Choose how many, and whether they start hidden.

The Creatures tab lists everything on the map. Click a monster to find it, or open its sheet. Right-click a monster for damage, healing, duplicating, hiding, saving to your own list and deleting. With several selected, the menu works on all of them. Right-click an empty square to add monsters there.

A creature is hostile, neutral or friendly. Right-click it to change that at any moment, such as when the party talks a bandit round. Neutral and friendly ones have a square token, and friendly ones a green edge. Everybody sees this, so leave a traitor friendly until the truth comes out.

- **Neutral** creatures stay out of a fight until you right-click them and choose "Add to the fight".
- **Friendly** ones join in, and you play them. Healing for the whole party reaches them too.
- Neither gives experience, and spells like Spirit Guardians leave them alone when the party casts them. A Fireball doesn't.

You see exact hit points. Players only see one word: unhurt, hurt, bloodied (half or less), nearly dead (a quarter or less) or down. The numbers are never sent to them.

## The party

The Party tab shows everybody's hit points, armour class, status and spell slots. Set how many slots you have on your sheet, then click the circles to use them.

## Turns and movement

"Start combat" rolls initiative for every token on the map. Change a number if you rolled real dice. Click a character to see in yellow where it can still walk.

In a fight, everybody has their speed to spend each round, and then they're done:

- **Players** move on their own turn. They drag their token to plan a move, and press "Move here" to make it. Until then nothing is spent, and they see nothing new. They can split their movement over several moves.
- **The DM** has the same limits for monsters, but can move them on any turn. Tick "Move freely" to push or teleport somebody, which costs no movement.
- **Dash** adds the speed once more. It takes your action, or a bonus action for characters who can do that.
- **A group** that you drag goes as far as each monster can, and nobody ends up on top of somebody else.

Outside a fight, players can move freely, but not through rock.

## Work on it

You also need [Node.js](https://nodejs.org) 18 or newer, which is only used to turn TypeScript into JavaScript. Run `npm install` once, then keep two terminals open:

| Terminal | Command | What it does |
| --- | --- | --- |
| 1 | `npm run dev` | Rebuilds `web/app.js` whenever you save a `.ts` file |
| 2 | `go run . -dev` | Runs the server, reading the page from disk |

After changing TypeScript or CSS, refresh the browser. After changing Go, press Ctrl+C in terminal 2 and start it again.

`npm run dev` doesn't check types. Your editor does that while you type, and so does `npm run check`. Run the Go tests with `go test .`.

## Build it for a server

```
npm run build
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -o dnd-table .
```

To put it on your own server, follow [deploy/README.md](deploy/README.md).

`dnd-table` is then one file with the whole page inside it. The server it runs on needs neither Go nor Node.

## How it works

```
 your browser  --- "move token to 5,3" --->  server  --- "token moved" --->  every browser
                                               |
                                               v
                                         data/room.json
```

| File | What it does |
| --- | --- |
| `table.go` | Every change to the game. Start reading here, at `handle()`. |
| `access.go` | Who may see and change what |
| `undo.go` | Taking back what the DM did |
| `scenes.go` | Several maps, and which one everybody sees |
| `spells.go` | Casting, saving throws and conditions |
| `areas.go` | Which squares a circle, cone or line covers |
| `things.go` | Doors, stairs and lights |
| `vision.go` | What each player can see |
| `combat.go` | Turns, and how far a character can walk |
| `people.go` | Players, PINs and who is logged in |
| `guard.go` | Stops guessing and flooding, and sends the security headers |
| `picture.go` | Map pictures, and only the seen squares for players |
| `monsters.go` | Monsters, damage and healing |
| `dice.go` | Reading and rolling dice |
| `log.go` | The log, and who may read what |
| `types.go` | What a token and a character can have, and their limits |
| `connection.go` | One WebSocket connection per player |
| `store.go` | Saves and loads the game |
| `main.go` | Starts everything, and handles map pictures |
| `web/src/types.ts` | The TypeScript twin of `types.go` |
| `web/src/net.ts` | The browser's side of the connection |
| `web/src/map.ts` | The map and tokens |
| `web/src/spells.ts` | Choosing, aiming and settling spells |
| `web/src/conditions.ts` | Conditions and their marks |
| `web/spells.json` | The spells from the basic rules |
| `web/src/things.ts` | Doors, stairs and lights on the page |
| `web/src/toast.ts` | Short messages over the map |
| `web/src/maps.ts` | The DM's list of maps |
| `web/src/camera.ts` | Moving the view, zooming and the selection box |
| `web/src/movement.ts` | How far a token can walk, for showing it on the map |
| `web/src/turns.ts` | The bar with everybody's turns |
| `web/src/picture.ts` | Shows the map picture |
| `web/src/people-admin.ts` | The DM's list of players |
| `web/src/monsters.ts` | The monster panel and library |
| `web/src/menu.ts` | The right-click menu |
| `web/src/dice.ts` | The dice panel, the log and the pop-ups |
| `web/src/attacks.ts` | Finds the dice in written attacks |
| `web/src/party.ts` | The party panel |
| `web/src/health.ts` | Showing hit points and dealing damage |
| `web/monsters.json` | The monsters from the basic rules |
| `web/src/sheet.ts` | The character sheet and its rules |

Nothing checks that `types.go` and `types.ts` match, so change them together.

`web/app.js` is generated. Don't edit it by hand.

## Secrets

Hidden tokens, and character sheets that belong to nobody, are only sent to the DM. That happens in `tell()` and `sitDown()`. Never use `broadcast()` for tokens or characters, because it sends to everyone.

`canEditToken` and `canEditCharacter` in `web/src/net.ts` only decide which buttons to show. The rules that count are in `access.go`.

## Licenses

The monsters and spells come from the System Reference Document 5.2.1, see `MONSTERS-LICENSE.txt`. The page shows the required credit, so keep it there. The font has its own license in `FONT-LICENSE.txt`.
