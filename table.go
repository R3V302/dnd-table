package main

// The table: who is here, and every change to the game.
//
// Each player has their own goroutine (see connection.go), so several can call
// in at once. The mutex makes them take turns. Functions that touch the room
// must run while it is locked.

import (
	"encoding/json"
	"fmt"
	"slices"
	"sync"
	"time"
)

const maxItems = 200

type Table struct {
	mu      sync.Mutex
	room    *Room
	players []*Player
	changed bool // true when there is something to save
	dataDir string

	casts   []Cast     // waiting for the DM, see spells.go
	undo    []undoStep // newest last, see undo.go
	undoing bool

	guard    guard    // see guard.go
	pictures pictures // see picture.go

	scene *Scene // the scene that the current message is about, see scenes.go
}

// Message is anything a browser can send. Each type uses only some fields.
type Message struct {
	Type string `json:"type"`

	Code     string `json:"code"` // join
	PersonID string `json:"personId"`
	Name     string `json:"name"`
	PIN      string `json:"pin"`
	Key      string `json:"key"` // instead of a PIN, see people.go

	Collection string          `json:"collection"` // add, update, remove
	ID         string          `json:"id"`
	Fields     json.RawMessage `json:"fields"`

	Cells []string `json:"cells"` // carve
	Open  bool     `json:"open"`

	Cols int `json:"cols"` // resizeMap
	Rows int `json:"rows"`

	On    bool `json:"on"`    // setVision, and a yes or no for others
	Value int  `json:"value"` // setInitiative, hurt

	Dice string `json:"dice"` // roll, such as "1d20+5"
	Mode string `json:"mode"` // advantage or disadvantage
	Real bool   `json:"real"` // Value is what real dice show

	Casting Casting        `json:"casting"` // aim, cast
	Amounts map[string]int `json:"amounts"` // settleCast: damage by token id

	Kind  string `json:"kind"`  // addThing, and the look for carve and paintAll
	Token string `json:"token"` // useThing
	With  string `json:"with"`  // what it costs: "", "action" or "bonus"

	Item string `json:"item"` // the id of something a character carries
	To   string `json:"to"`   // giveItem: a character. useItem: a token
	Hit  int    `json:"hit"`  // cast: what a real d20 shows, for an attack

	IDs   []string `json:"ids"`   // hurt, duplicate
	Count int      `json:"count"` // deploy
	X     int      `json:"x"`
	Y     int      `json:"y"`
}

// object is a shorter way to write a JSON object.
type object map[string]any

// handle makes one change to the game and tells everybody about it.
func (t *Table) handle(m Message, from *Player) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if from.gone {
		return
	}
	start := time.Now()
	defer func() { from.took = time.Since(start) }()
	t.scene = t.sceneOf(from)
	defer t.followCharacters()

	switch m.Type {
	case "add":
		t.add(m, from)
	case "update":
		t.update(m, from)
	case "remove":
		t.remove(m, from)
	case "startCombat", "endCombat", "nextTurn", "dash", "joinCombat", "leaveCombat", "setInitiative", "spend":
		t.combatMessage(m, from)
	case "roll":
		t.roll(m, from)
	case "aim":
		t.aim(m, from)
	case "cast":
		t.cast(m, from)
	case "useThing":
		t.useThing(m, from)
	case "hurt":
		t.hurt(m, from)
	case "endArea":
		t.endArea(m, from)
	case "learn", "levelUp", "longRest":
		t.sheetMessage(m, from)
	case "addItem", "changeItem", "giveItem", "useItem":
		t.itemMessage(m, from)
	}

	// The map and the monsters belong to the DM.
	if !from.dm {
		return
	}
	switch m.Type {
	case "undo":
		t.undoLast()
	case "giveXP", "dropSlain", "setStartLevel":
		t.progressMessage(m, from)
	case "resetPIN", "removePerson":
		t.personMessage(m)
	case "newCode":
		t.newPlayerCode()
	case "addMap", "renameMap", "viewMap", "showMap", "deleteMap":
		t.sceneMessage(m, from)
	case "setStart":
		t.scene.Map.Start = &Spot{clamp(m.X, 0, t.scene.Map.Cols-1), clamp(m.Y, 0, t.scene.Map.Rows-1)}
		t.mapChanged()
	case "settleCast":
		t.settleCast(m, from)
	case "addThing":
		t.addThing(m, from)
	case "updateThing":
		t.updateThing(m, from)
	case "removeThing":
		t.removeThing(m, from)
	case "deploy":
		t.deploy(m, from)
	case "moveGroup":
		t.moveGroup(m, from)
	case "duplicate":
		t.duplicate(m.IDs, from)
	case "carve":
		t.undoMap("digging", from)
		t.paint(m.Cells, m.Open, m.Kind)
		t.carve(m.Cells, m.Open)
	case "paintAll":
		t.undoMap("change the ground", from)
		t.paintAll(m.Open, m.Kind)
	case "resizeMap":
		t.undoMap("change the size", from)
		t.resizeMap(m.Cols, m.Rows)
	case "setVision":
		t.scene.Map.Vision = m.On
		t.mapChanged()
	case "forgetExplored":
		t.undoMap("forget explored rooms", from)
		t.scene.Map.Explored = nil
		t.mapChanged()
	case "removeImage":
		t.undoMap("remove the picture", from)
		t.scene.Map.Image = nil
		t.scene.Map.Explored = nil
		t.mapChanged()
	}
}

func (t *Table) add(m Message, from *Player) {
	id := newID()
	switch m.Collection {
	case "tokens":
		token := newToken()
		if len(t.scene.Tokens) >= maxItems || json.Unmarshal(m.Fields, &token) != nil {
			return
		}
		token.ID = id
		if !from.dm {
			// Players can only place their own character, and only once.
			if !t.ownsToken(from, &token) || t.isOnMap(token.CharacterID) {
				return
			}
			token.Hidden = false
		}
		token.tidy(t.scene.Map)
		if !from.dm {
			token.Side = ""
			t.arrive(&token)
		}
		if token.CharacterID != "" {
			t.takeFromOtherMaps(token.CharacterID)
		}
		t.scene.Tokens[id] = &token
		if from.dm && token.CharacterID == "" {
			t.giveStats()
			t.tell("monsters", token.MonsterID, nil, "")
		}
		if t.scene.Combat != nil {
			t.joinCombat(id)
		}
	case "characters":
		character := newCharacter()
		if len(t.room.Characters) >= maxItems || json.Unmarshal(m.Fields, &character) != nil {
			return
		}
		mine := 0
		for _, other := range t.room.Characters {
			if other.OwnerID == from.personID {
				mine++
			}
		}
		if !from.dm && mine >= maxPerson {
			t.note(from, "You have too many characters. Delete one first.")
			return
		}
		character.ID = id
		character.OwnerID = from.personID // empty for the DM
		if !from.dm {
			// These come from playing, not from the browser.
			fresh := newCharacter()
			character.keepEarned(&fresh)
		}
		character.Level = clamp(t.room.StartLevel, 1, 20)
		character.tidy()
		t.room.Characters[id] = &character
		t.watch(from, &character, "", "is a new character", false)
	case "monsters": // a new one for the DM's own list
		monster := newMonster()
		if !from.dm || len(t.room.Monsters) >= 20*maxItems || json.Unmarshal(m.Fields, &monster) != nil {
			return
		}
		monster.ID, monster.Saved = id, true
		monster.tidy()
		t.room.Monsters[id] = &monster
	default:
		return
	}
	t.changed = true
	t.tell(m.Collection, id, nil, from.id)
	t.look()
}

func (t *Table) isOnMap(characterID string) bool {
	for _, token := range t.scene.Tokens {
		if token.CharacterID == characterID {
			return true
		}
	}
	return false
}

func (t *Table) update(m Message, from *Player) {
	switch m.Collection {
	case "tokens":
		token, found := t.scene.Tokens[m.ID]
		if !found || !t.canSeeToken(from, token) {
			return
		}
		if !t.canEditToken(from, token) {
			t.refuse(m, token, from)
			return
		}
		// Unmarshal only touches the fields that were sent. We change a copy,
		// and keep it only if every field made sense.
		next := *token
		next.Conditions = slices.Clone(token.Conditions)
		if json.Unmarshal(m.Fields, &next) == nil {
			next.ID, next.MonsterID, next.Health = token.ID, token.MonsterID, token.Health
			if !from.dm {
				next.keepSecretFields(*token)
			}
			next.tidy(t.scene.Map)
			t.checkConditions(&next, token, from)
			moved := next.X != token.X || next.Y != token.Y
			if moved && t.isDown(from, t.room.Characters[token.CharacterID], "move") {
				t.refuse(m, token, from)
				return
			}
			if moved {
				t.undoMove(token, from)
			}
			if moved && !t.walk(token, next.X, next.Y, from, m.On) {
				t.forgetUndo(from)
				t.refuse(m, token, from)
				return
			}
			stops := slices.Contains(token.Conditions, "concentrating") && !slices.Contains(next.Conditions, "concentrating")
			*token = next
			if stops {
				t.endSpellsOf(token)
			}
			if monster := t.room.Monsters[token.MonsterID]; monster != nil {
				t.countSlain(monster) // it may have changed sides
			}
		}
		t.look()
		t.tell(m.Collection, m.ID, pick(token, m.Fields), from.id)

	case "characters":
		character, found := t.room.Characters[m.ID]
		if !found || !t.canSeeCharacter(from, character) {
			return
		}
		if !t.canEditCharacter(from, character) {
			t.refuse(m, character, from)
			return
		}
		oldOwner := character.OwnerID
		next := *character
		next.Saves = slices.Clone(character.Saves)
		next.Skills = slices.Clone(character.Skills)
		next.Expertise = slices.Clone(character.Expertise)
		next.Slots = slices.Clone(character.Slots)
		next.SlotsUsed = slices.Clone(character.SlotsUsed)
		if json.Unmarshal(m.Fields, &next) == nil {
			next.ID = character.ID
			if _, exists := t.room.People[next.OwnerID]; !from.dm || (next.OwnerID != "" && !exists) {
				next.OwnerID = oldOwner
			}
			if !from.dm {
				next.keepEarned(character)
				if character.HP == 0 && next.HP > 0 {
					t.isDown(from, character, "type in new hit points")
					next.HP = 0
				}
			}
			next.tidy()
			t.watchSheet(character, &next, from)
			before := *character
			*character = next
			t.levelAndClass(character, &before)
		}
		t.tell(m.Collection, m.ID, pick(character, m.Fields), from.id)

		t.lookEverywhere() // a new owner, a torch or darkvision changes who sees what

	case "monsters":
		monster, found := t.room.Monsters[m.ID]
		if !found || !from.dm {
			return
		}
		next := *monster
		if json.Unmarshal(m.Fields, &next) == nil {
			next.ID, next.Saved = monster.ID, monster.Saved
			next.tidy()
			*monster = next
		}
		t.tell(m.Collection, m.ID, pick(monster, m.Fields), from.id)
		t.updateHealth(m.ID)
	default:
		return
	}
	t.changed = true
}

// refuse tells one browser what the values still are, because it has already
// shown the change on its own screen.
func (t *Table) refuse(m Message, item any, from *Player) {
	from.sendObject(object{
		"type": "updated", "collection": m.Collection, "id": m.ID,
		"fields": pick(item, m.Fields), "by": from.id,
	})
}

func (t *Table) remove(m Message, from *Player) {
	switch m.Collection {
	case "tokens":
		token, found := t.scene.Tokens[m.ID]
		if !found || !t.canEditToken(from, token) {
			return
		}
		// Or a player could get new movement by leaving and coming back.
		if !from.dm && t.turnEntry(m.ID) != nil {
			return
		}
		if c := t.room.Characters[token.CharacterID]; c != nil {
			if t.isDown(from, c, "leave the map") {
				return
			}
			t.watch(from, c, "", "is taken off the map", false)
		}
		t.undoRemoveToken(m.ID, from)
		t.removeToken(m.ID)
	case "characters":
		character, found := t.room.Characters[m.ID]
		if !found || !t.canEditCharacter(from, character) {
			return
		}
		// A new character would have all its hit points back.
		if t.isDown(from, character, "delete the character") {
			return
		}
		if !from.dm && t.isFighting(character.ID) {
			t.note(from, "You can’t delete a character in the middle of a fight.")
			return
		}
		t.watch(from, character, "", fmt.Sprintf("is deleted, with %d of %d hit points", character.HP, character.MaxHP), true)
		t.canUndo(from, "delete "+character.Name, func() {
			t.room.Characters[character.ID] = character
			t.tell("characters", character.ID, nil, "")
		})
		t.removeCharacterToken(m.ID)
		t.takeFromOtherMaps(m.ID)
		delete(t.room.Characters, m.ID)
		t.tell("characters", m.ID, nil, from.id)
		t.look()
	case "monsters": // only from the saved list, others go with their token
		if monster, found := t.room.Monsters[m.ID]; !found || !monster.Saved || !from.dm {
			return
		}
		monster := t.room.Monsters[m.ID]
		t.canUndo(from, "delete "+monster.Name, func() {
			t.room.Monsters[monster.ID] = monster
			t.tell("monsters", monster.ID, nil, "")
		})
		delete(t.room.Monsters, m.ID)
		t.tell("monsters", m.ID, nil, from.id)
	default:
		return
	}
	t.changed = true
}

func (t *Table) removeToken(id string) {
	t.endSpellsOf(t.scene.Tokens[id])
	t.leaveCombat(id)
	if monsterID := t.scene.Tokens[id].MonsterID; monsterID != "" {
		delete(t.room.Monsters, monsterID)
		t.tell("monsters", monsterID, nil, "")
	}
	delete(t.scene.Tokens, id)
	t.tell("tokens", id, nil, "")
	t.look()
}

// carve opens squares up, or fills them with rock.
func (t *Table) carve(cells []string, open bool) {
	floor := map[string]bool{}
	for _, cell := range t.scene.Map.Floor {
		floor[cell] = true
	}
	for _, cell := range cells {
		x, y, ok := parseCell(cell)
		if !ok || x >= t.scene.Map.Cols || y >= t.scene.Map.Rows {
			continue
		}
		key := cellKey(x, y)
		if open {
			floor[key] = true
		} else {
			delete(floor, key)
		}
	}
	list := make([]string, 0, len(floor))
	for cell := range floor {
		list = append(list, cell)
	}
	slices.Sort(list)
	t.scene.Map.Floor = list
	t.mapChanged()
}

func (t *Table) resizeMap(cols, rows int) {
	t.scene.Map.Cols = clamp(cols, 5, 80)
	t.scene.Map.Rows = clamp(rows, 5, 80)
	for _, token := range t.scene.Tokens {
		x, y := token.X, token.Y
		token.tidy(t.scene.Map) // moves it back if it fell off the edge
		if token.X != x || token.Y != y {
			t.tell("tokens", token.ID, object{"x": token.X, "y": token.Y}, "")
		}
	}
	t.mapChanged()
}

func (t *Table) mapChanged() {
	t.changed = true
	t.look()
}

// broadcast sends the same message to everyone. Only use it for things that
// are no secret. Tokens and characters go through tell() instead.
func (t *Table) broadcast(message any) {
	for _, player := range t.players {
		player.sendObject(message)
	}
}

// pick returns only the fields of item that were named in the change, with
// their tidied values. Sending just those lets two people edit one sheet.
func pick(item any, change json.RawMessage) map[string]json.RawMessage {
	var all, wanted map[string]json.RawMessage
	data, _ := json.Marshal(item)
	json.Unmarshal(data, &all)
	json.Unmarshal(change, &wanted)

	result := map[string]json.RawMessage{}
	for name := range wanted {
		if value, known := all[name]; known {
			result[name] = value
		}
	}
	return result
}
