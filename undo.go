package main

// Undo for the DM. Each change that can be undone leaves behind a function that
// puts things back. We don't restore a copy of the whole game, because that
// would also throw away what the players did in the meantime.

import (
	"maps"
	"slices"
	"time"
)

const maxUndo = 50

type undoStep struct {
	label string
	at    time.Time
	back  []func() // run from last to first
}

// canUndo remembers how to take back what the DM just did. Things that happen
// at the same moment, like removing eight goblins, become one step.
func (t *Table) canUndo(from *Player, label string, back func()) {
	if !from.dm || t.undoing {
		return
	}
	scene := t.scene
	inScene := func() {
		if t.room.Scenes[scene.ID] == scene {
			t.in(scene, back)
		}
	}
	if n := len(t.undo); n > 0 && t.undo[n-1].label == label && time.Since(t.undo[n-1].at) < 400*time.Millisecond {
		t.undo[n-1].back = append(t.undo[n-1].back, inScene)
		return
	}
	t.undo = append(t.undo, undoStep{label, time.Now(), []func(){inScene}})
	if len(t.undo) > maxUndo {
		t.undo = t.undo[1:]
	}
	t.sendUndo()
}

// forgetUndo drops the newest step, for a change that wasn't allowed after all.
func (t *Table) forgetUndo(from *Player) {
	if n := len(t.undo); from.dm && n > 0 {
		last := &t.undo[n-1]
		if last.back = last.back[:len(last.back)-1]; len(last.back) == 0 {
			t.undo = t.undo[:n-1]
		}
		t.sendUndo()
	}
}

func (t *Table) undoLast() {
	if len(t.undo) == 0 {
		return
	}
	last := t.undo[len(t.undo)-1]
	t.undo = t.undo[:len(t.undo)-1]
	t.undoing = true
	for i := len(last.back) - 1; i >= 0; i-- {
		last.back[i]()
	}
	t.undoing = false
	t.changed = true
	t.lookEverywhere()
	t.sendUndo()
	t.sendMaps()
}

func (t *Table) undoLabel() string {
	if len(t.undo) == 0 {
		return ""
	}
	return t.undo[len(t.undo)-1].label
}

func (t *Table) sendUndo() {
	for _, p := range t.players {
		if p.dm {
			p.sendIfNew("undo", object{"type": "undo", "label": t.undoLabel()})
		}
	}
}

// ---------- How to put things back ----------

// undoRemoveToken must run before the token is removed.
func (t *Table) undoRemoveToken(id string, from *Player) {
	token := *t.scene.Tokens[id]
	monster := t.room.Monsters[token.MonsterID]
	combat, entry := t.scene.Combat, t.turnEntry(id)
	t.canUndo(from, "remove from the map", func() {
		if token.CharacterID != "" && (t.room.Characters[token.CharacterID] == nil || t.isOnMap(token.CharacterID)) {
			return
		}
		if monster != nil {
			t.room.Monsters[monster.ID] = monster
			t.tell("monsters", monster.ID, nil, "")
		}
		back := token
		t.scene.Tokens[id] = &back
		if entry != nil && t.scene.Combat == nil && combat != nil {
			t.scene.Combat = combat // it was the last one in the fight
		}
		if entry != nil && t.scene.Combat != nil && t.turnEntry(id) == nil {
			t.scene.Combat.Order = append(t.scene.Combat.Order, entry)
			t.scene.Combat.sort()
		}
		t.tell("tokens", id, nil, "")
	})
}

// undoMove must run before the token moves.
func (t *Table) undoMove(token *Token, from *Player) {
	id, x, y, moved := token.ID, token.X, token.Y, 0
	entry := t.turnEntry(id)
	if entry != nil {
		moved = entry.Moved
	}
	t.canUndo(from, "move", func() {
		token := t.scene.Tokens[id]
		if token == nil {
			return
		}
		token.X, token.Y = x, y
		if entry != nil {
			entry.Moved = min(entry.Moved, moved)
		}
		t.look()
		t.tell("tokens", id, object{"x": x, "y": y}, "")
	})
}

// undoMap must run before the map changes. It covers digging, the size, the
// picture and what is explored.
func (t *Table) undoMap(label string, from *Player) {
	before := t.scene.Map
	before.Floor = slices.Clone(before.Floor)
	before.Explored = slices.Clone(before.Explored)
	before.Things = slices.Clone(before.Things)
	before.Paint = maps.Clone(before.Paint)
	places := map[string][2]int{}
	for id, token := range t.scene.Tokens {
		places[id] = [2]int{token.X, token.Y}
	}
	resized := label == "change the size"
	t.canUndo(from, label, func() {
		t.scene.Map = before
		if resized {
			for id, at := range places {
				if token := t.scene.Tokens[id]; token != nil {
					token.X, token.Y = at[0], at[1]
					t.tell("tokens", id, object{"x": token.X, "y": token.Y}, "")
				}
			}
		}
		t.mapChanged()
	})
}
