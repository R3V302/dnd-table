package main

// Experience: what slain monsters are worth, and sharing it out.

import (
	"fmt"
	"slices"
)

// Slain is a monster that nobody got experience for yet.
type Slain struct {
	ID   string `json:"id"` // of the monster
	Name string `json:"name"`
	XP   int    `json:"xp"`
}

// countSlain runs whenever a monster's hit points change. One that gets up
// again before the DM gave the experience doesn't count, and neither does one
// that isn't hostile.
func (t *Table) countSlain(monster *Monster) {
	if monster.Saved || monster.Rewarded {
		return
	}
	name, side := monster.Name, monster.Side
	for _, token := range t.scene.Tokens {
		if token.MonsterID == monster.ID {
			name, side = token.Name, token.Side
		}
	}
	// Nobody learns anything from killing a villager.
	counts := monster.HP == 0 && side == ""
	i := slices.IndexFunc(t.room.Slain, func(s Slain) bool { return s.ID == monster.ID })
	switch {
	case counts && i < 0:
		t.room.Slain = append(slices.Clone(t.room.Slain), Slain{monster.ID, name, xpForCR[monster.CR]})
	case !counts && i >= 0:
		t.room.Slain = slices.Delete(slices.Clone(t.room.Slain), i, i+1)
	default:
		return
	}
	t.changed = true
	t.sendProgress()
}

func (t *Table) progressFor(p *Player) object {
	if !p.dm {
		return object{"startLevel": 1, "slain": []Slain{}}
	}
	return object{"startLevel": clamp(t.room.StartLevel, 1, 20), "slain": append([]Slain{}, t.room.Slain...)}
}

func (t *Table) sendProgress() {
	for _, p := range t.players {
		if p.dm {
			p.sendIfNew("progress", object{"type": "progress", "progress": t.progressFor(p)})
		}
	}
}

// progressMessage is only for the DM.
func (t *Table) progressMessage(m Message, from *Player) {
	switch m.Type {
	case "dropSlain": // no experience for this one
		t.room.Slain = slices.DeleteFunc(slices.Clone(t.room.Slain), func(s Slain) bool { return s.ID == m.ID || m.ID == "" })
	case "setStartLevel":
		t.room.StartLevel = clamp(m.Value, 1, 20)
		if m.On { // and everybody who has a character now
			for _, c := range t.room.Characters {
				if c.OwnerID != "" && c.Level != t.room.StartLevel {
					before := *c
					t.canUndo(from, "change levels", func() { t.restore(before) })
					t.setLevel(c, t.room.StartLevel)
				}
			}
			t.log(Entry{Kind: "health", Who: from.name, Text: fmt.Sprintf("Everybody is level %d now", t.room.StartLevel)})
		}
	case "giveXP":
		t.giveXP(m, from)
	}
	t.changed = true
	t.sendProgress()
}

// restore puts back what levels and experience change on a sheet.
func (t *Table) restore(before Character) {
	c := t.room.Characters[before.ID]
	if c == nil {
		return
	}
	c.Level, c.XP, c.HP, c.MaxHP = before.Level, before.XP, before.HP, before.MaxHP
	c.Slots, c.SlotsUsed = before.Slots, before.SlotsUsed
	t.tell("characters", c.ID, object{
		"level": c.Level, "xp": c.XP, "hp": c.HP, "maxHp": c.MaxHP, "slots": c.Slots, "slotsUsed": c.SlotsUsed,
	}, "")
}

// giveXP shares the experience of the slain monsters, and Value on top of it,
// between the chosen characters.
func (t *Table) giveXP(m Message, from *Player) {
	var party []*Character
	for _, id := range m.IDs {
		if c := t.room.Characters[id]; c != nil && !slices.Contains(party, c) {
			party = append(party, c)
		}
	}
	total := clamp(m.Value, -999999, 999999)
	slain := t.room.Slain
	for _, s := range slain {
		total += s.XP
	}
	if len(party) == 0 || total == 0 {
		return
	}
	each := total / len(party)
	for _, c := range party {
		before, id := c.XP, c.ID
		c.XP += each
		c.tidy()
		t.tell("characters", id, object{"xp": c.XP}, "")
		t.canUndo(from, "give experience", func() {
			if c := t.room.Characters[id]; c != nil {
				c.XP = before
				c.tidy()
				t.tell("characters", id, object{"xp": c.XP}, "")
			}
		})
	}
	reward := func(rewarded bool) {
		for _, s := range slain {
			if monster := t.room.Monsters[s.ID]; monster != nil {
				monster.Rewarded = rewarded
			}
		}
	}
	reward(true)
	t.room.Slain = nil
	t.canUndo(from, "give experience", func() {
		reward(false)
		t.room.Slain = append(slices.Clone(slain), t.room.Slain...)
		t.sendProgress()
	})
	slices.SortFunc(party, func(a, b *Character) int {
		if a.Name < b.Name {
			return -1
		}
		return 1
	})
	for _, c := range party {
		text := fmt.Sprintf("%s gets %d XP", c.Name, each)
		if c.Level < 20 && c.XP >= xpForLevel[c.Level] {
			text += " and can level up!"
		}
		t.log(Entry{Kind: "health", Who: from.name, Secret: c.OwnerID == "", Text: text})
	}
}
