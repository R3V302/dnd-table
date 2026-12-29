package main

// Things on the map that characters can use: doors, stairs and lights.

import (
	"encoding/json"
	"fmt"
	"slices"
)

const maxThings = 300

type Thing struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"` // "door", "stairs", "light" or "area"
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Name   string `json:"name"`
	Secret bool   `json:"secret"` // players don't see it. A secret door looks like rock.
	Locked bool   `json:"locked"` // for stairs: nobody can go through right now

	Open bool `json:"open"` // door

	Lit    bool `json:"lit"`    // light
	Radius int  `json:"radius"` // feet of bright light, and as much dim light after that

	Cells  []string `json:"cells"`  // area: the squares it covers, left behind by a spell
	Damage string   `json:"damage"` // such as "fire", for its colour

	// An area that keeps working, see lasting.go.
	Rounds int      `json:"rounds"`           // how long it still lasts, 0 for until somebody ends it
	Caster string   `json:"caster"`           // the token that made it
	Side   string   `json:"side,omitempty"`   // "party" or "monsters", whoever made it
	Effect *Casting `json:"effect,omitempty"` // what it does to those inside
	Hit    []string `json:"hit,omitempty"`    // the tokens it has hit this turn
	About  string   `json:"about"`            // all of this in words, made for each player
	Mine   bool     `json:"mine"`             // this player can end it

	ToMap   string `json:"toMap"`   // stairs: the map they lead to
	ToThing string `json:"toThing"` // and the stairs you come out of, or empty for its start
}

var thingNames = map[string]string{"door": "door", "stairs": "stairs", "light": "torch"}

func (m Map) blocks(thing Thing) bool { return thing.Kind == "door" && !thing.Open }

// thing finds a thing on this map, or nil.
func (t *Table) thing(id string) *Thing {
	for i := range t.scene.Map.Things {
		if t.scene.Map.Things[i].ID == id {
			return &t.scene.Map.Things[i]
		}
	}
	return nil
}

// note tells one player something, such as why it didn't work.
func (t *Table) note(p *Player, text string) {
	p.sendObject(object{"type": "note", "text": text})
}

// ---------- The DM builds ----------

func (t *Table) addThing(m Message, from *Player) {
	name, known := thingNames[m.Kind]
	here := &t.scene.Map
	if !known || len(here.Things) >= maxThings || m.X < 0 || m.Y < 0 || m.X >= here.Cols || m.Y >= here.Rows {
		return
	}
	t.undoMap("add a "+m.Kind, from)
	here.Things = slices.DeleteFunc(slices.Clone(here.Things), func(other Thing) bool {
		return other.X == m.X && other.Y == m.Y && other.Kind != "area"
	})
	here.Things = append(here.Things, Thing{
		ID: newID(), Kind: m.Kind, X: m.X, Y: m.Y, Name: name, Lit: true, Radius: 20,
	})
	if key := cellKey(m.X, m.Y); !slices.Contains(here.Floor, key) {
		here.Floor = append(slices.Clone(here.Floor), key)
	}
	t.mapChanged()
}

func (t *Table) updateThing(m Message, from *Player) {
	thing := t.thing(m.ID)
	if thing == nil {
		return
	}
	next := *thing
	next.Effect, next.Hit = nil, nil // or this would write in the old ones
	if json.Unmarshal(m.Fields, &next) != nil {
		return
	}
	next.ID, next.Kind, next.X, next.Y, next.Cells = thing.ID, thing.Kind, thing.X, thing.Y, thing.Cells
	next.Rounds, next.Caster, next.Side, next.Effect, next.Hit = thing.Rounds, thing.Caster, thing.Side, thing.Effect, thing.Hit
	next.Name = shorten(next.Name, 40)
	next.Radius = clamp(next.Radius, 5, 60)
	if thing.Open && !next.Open && t.isTaken(thing.X, thing.Y, 1, "") {
		t.note(from, "Somebody is standing in the doorway.")
		return
	}
	target := t.room.Scenes[next.ToMap]
	if target == nil {
		next.ToMap, next.ToThing = "", ""
	}
	t.undoMap("change a "+thing.Kind, from)
	t.scene.Map.Things = slices.Clone(t.scene.Map.Things)
	*t.thing(m.ID) = next

	// Stairs work both ways, so link the other end back if it leads nowhere yet.
	if target != nil && next.ToThing != "" {
		here := t.scene
		t.in(target, func() {
			if other := t.thing(next.ToThing); other != nil && other.ToMap == "" {
				other.ToMap, other.ToThing = here.ID, next.ID
			}
		})
	}
	t.mapChanged()
}

func (t *Table) removeThing(m Message, from *Player) {
	thing := t.thing(m.ID)
	if thing == nil {
		return
	}
	t.undoMap("remove a "+thing.Kind, from)
	t.scene.Map.Things = slices.DeleteFunc(slices.Clone(t.scene.Map.Things), func(other Thing) bool {
		return other.ID == m.ID
	})
	t.mapChanged()
}

// ---------- Characters use them ----------

// pay spends what a character needs to do something in a fight. The rules give
// one free interaction with an object each turn. A second one takes an action,
// and some characters can use their bonus action instead. Outside a fight, and
// for the DM, everything is free.
func (t *Table) pay(token *Token, with string, from *Player) bool {
	entry := t.turnEntry(token.ID)
	if entry == nil || from.dm {
		return true
	}
	if t.scene.Combat.TurnOf != token.ID {
		return false
	}
	used := entry.used(with)
	if *used {
		return false
	}
	*used = true
	return true
}

// used points to what an entry has spent, so it can be read and changed.
func (e *TurnEntry) used(what string) *bool {
	switch what {
	case "action":
		return &e.UsedAction
	case "bonus":
		return &e.UsedBonus
	}
	return &e.UsedFree
}

func (token *Token) isNextTo(x, y int) bool {
	return x >= token.X-1 && x <= token.X+token.Size && y >= token.Y-1 && y <= token.Y+token.Size
}

func (t *Table) useThing(m Message, from *Player) {
	thing, token := t.thing(m.ID), t.scene.Tokens[m.Token]
	if thing == nil || thing.Kind == "area" || (thing.Secret && !from.dm) {
		return
	}
	// The DM can open doors without anybody standing there.
	if token == nil && (!from.dm || thing.Kind == "stairs") {
		return
	}
	if token != nil && (!t.canEditToken(from, token) || !token.isNextTo(thing.X, thing.Y)) {
		return
	}

	if token != nil && t.isDown(from, t.room.Characters[token.CharacterID], "use the "+thing.Name) {
		return
	}

	if thing.Kind == "stairs" {
		t.takeStairs(token, *thing, from)
		return
	}
	if thing.Kind == "door" && thing.Open && t.isTaken(thing.X, thing.Y, 1, "") {
		t.note(from, "Somebody is standing in the doorway.")
		return
	}
	if token != nil && !t.pay(token, m.With, from) {
		return
	}
	switch {
	case thing.Kind == "light":
		thing.Lit = !thing.Lit
	case !thing.Open && thing.Locked && !from.dm:
		t.log(Entry{
			Kind: "health", Who: from.name, For: t.audience(token),
			Text: fmt.Sprintf("%s tries the door, but it’s locked", t.nameFor(from, token)),
		})
		t.look()
		return
	default:
		thing.Open = !thing.Open
		thing.Secret = false // now everybody has seen it
	}
	t.mapChanged()
}

func (t *Table) takeStairs(token *Token, stairs Thing, from *Player) {
	target := t.room.Scenes[stairs.ToMap]
	switch {
	case target == nil:
		t.note(from, "This doesn’t lead anywhere yet.")
		return
	case stairs.Locked && !from.dm:
		t.note(from, "You can’t go through right now.")
		return
	}

	// It's one more step of your move. In a fight on the other side, you keep
	// your initiative and what you have already spent.
	entry := t.turnEntry(token.ID)
	if entry != nil && !from.dm {
		if t.scene.Combat.TurnOf != token.ID || t.feetLeft(token, entry) < feetPerSquare {
			t.note(from, "You need 5 ft of movement on your own turn for that.")
			return
		}
		entry.Moved += feetPerSquare
	}
	var kept TurnEntry // a copy, because leaving can start a new round
	if entry != nil {
		kept = *entry
	}
	name := t.nameFor(from, token)
	listeners := t.audience(token)

	t.leaveCombat(token.ID)
	delete(t.scene.Tokens, token.ID)
	t.tell("tokens", token.ID, nil, "")
	t.look()

	t.in(target, func() {
		x, y := 0, 0
		if exit := t.thing(stairs.ToThing); exit != nil {
			x, y = exit.X, exit.Y
		} else if start := t.scene.Map.Start; start != nil {
			x, y = start.X, start.Y
		}
		if token.CharacterID != "" {
			t.removeCharacterToken(token.CharacterID)
		}
		token.X, token.Y = x, y
		token.tidy(t.scene.Map)
		t.moveToFreeSpot(token)
		t.scene.Tokens[token.ID] = token
		if combat := t.scene.Combat; combat != nil {
			if entry != nil {
				combat.Order = append(combat.Order, &kept)
				combat.sort()
			} else if token.Side != "neutral" {
				t.joinCombat(token.ID)
			}
		}
		if token.MonsterID != "" {
			t.tell("monsters", token.MonsterID, nil, "")
		}
		t.tell("tokens", token.ID, nil, "")
		t.look()
		for _, id := range t.audience(token) {
			if !slices.Contains(listeners, id) {
				listeners = append(listeners, id)
			}
		}
	})
	t.log(Entry{
		Kind: "health", Who: from.name, For: listeners,
		Text:   fmt.Sprintf("%s takes the %s to “%s”", name, stairs.Name, target.Name),
		Public: fmt.Sprintf("%s takes the %s", name, stairs.Name),
	})
}
