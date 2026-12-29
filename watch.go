package main

// What players change by hand, for the DM only. It's a friendly game, so most
// things are allowed, but the DM can see who did what and when.

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

const maxWatch = 1000

type Change struct {
	ID        string `json:"id"`
	Time      int64  `json:"time"` // milliseconds since 1970
	Who       string `json:"who"`
	Character string `json:"character"`
	Text      string `json:"text"`
	Flag      bool   `json:"flag"` // worth a look

	// To turn typing 1, 12, 123 into one line.
	What string `json:"what"`
	From string `json:"from"`
}

func (t *Table) watch(from *Player, c *Character, what, text string, flag bool) {
	t.addWatch(from, Change{Character: c.Name, Text: text, Flag: flag, What: what})
}

func (t *Table) watchToken(token *Token, from *Player, text string, flag bool) {
	if c := t.room.Characters[token.CharacterID]; c != nil {
		t.watch(from, c, "", text, flag)
	}
}

func (t *Table) addWatch(from *Player, change Change) {
	if from.dm {
		return
	}
	change.ID, change.Time, change.Who = newID(), time.Now().UnixMilli(), from.name
	list := t.room.Watch
	if n := len(list); n > 0 && change.From != "" {
		last := &list[n-1]
		if last.What == change.What && last.From != "" && last.Who == change.Who && last.Character == change.Character && change.Time-last.Time < 8000 {
			to := change.Text[strings.LastIndex(change.Text, " → "):]
			last.Text, last.Time = change.What+" "+last.From+to, change.Time
			last.Flag = last.Flag || change.Flag
			t.sendWatch(*last)
			return
		}
	}
	list = append(list, change)
	if extra := len(list) - maxWatch; extra > 0 {
		list = slices.Clone(list[extra:])
	}
	t.room.Watch, t.changed = list, true
	t.sendWatch(change)
}

func (t *Table) sendWatch(change Change) {
	for _, p := range t.players {
		if p.dm {
			p.sendObject(object{"type": "watch", "change": change})
		}
	}
}

func (t *Table) watchFor(p *Player) []Change {
	if p.dm {
		return append([]Change{}, t.room.Watch...)
	}
	return []Change{}
}

// isDown says if a player tries something with a character that has no hit
// points left. That doesn't work, and the DM reads about it.
func (t *Table) isDown(from *Player, c *Character, tries string) bool {
	if from.dm || c == nil || c.HP > 0 {
		return false
	}
	t.watch(from, c, "", "tries to "+tries+" at 0 hit points", true)
	t.note(from, c.Name+" is down. Somebody else has to help.")
	return true
}

func (t *Table) isFighting(characterID string) bool {
	for _, scene := range t.room.Scenes {
		fighting := false
		t.in(scene, func() {
			for id, token := range t.scene.Tokens {
				fighting = fighting || token.CharacterID == characterID && t.turnEntry(id) != nil
			}
		})
		if fighting {
			return true
		}
	}
	return false
}

func (t *Table) watchHurt(c *Character, amount int, from *Player) {
	switch {
	case amount < 0:
		t.watch(from, c, "", fmt.Sprintf("heals %d by hand, from %d to %d hit points", -amount, c.HP, max(c.HP, min(c.MaxHP, c.HP-amount))), t.isFighting(c.ID))
	case amount > 0:
		t.watch(from, c, "", fmt.Sprintf("takes %d damage by hand, from %d hit points", amount, c.HP), false)
	}
}

// watchSheet writes down which numbers a player changed on the sheet.
func (t *Table) watchSheet(before, after *Character, from *Player) {
	if from.dm {
		return
	}
	line := func(what string, old, now any, flag bool) {
		if was, is := fmt.Sprint(old), fmt.Sprint(now); was != is {
			if was == "" {
				was = "nothing"
			}
			t.addWatch(from, Change{Character: after.Name, What: what, From: was, Text: what + " " + was + " → " + is, Flag: flag})
		}
	}
	fighting := t.isFighting(after.ID)
	line("hit points", before.HP, after.HP, fighting && after.HP > before.HP)
	line("maximum hit points", before.MaxHP, after.MaxHP, false)
	line("temporary hit points", before.TempHP, after.TempHP, fighting && after.TempHP > before.TempHP)
	line("Armour Class", before.AC, after.AC, false)
	line("speed", before.Speed, after.Speed, false)
	for _, ability := range abilities {
		line(ability, before.score(ability), after.score(ability), false)
	}
	line("class", before.ClassName, after.ClassName, false)
	line("species", before.Species, after.Species, false)
	line("gold", before.Gold, after.Gold, false)
	line("silver", before.Silver, after.Silver, false)
	line("copper", before.Copper, after.Copper, false)
	line("darkvision", before.Darkvision, after.Darkvision, false)
	line("saves", strings.Join(before.Saves, ", "), strings.Join(after.Saves, ", "), false)
	line("skills", strings.Join(before.Skills, ", "), strings.Join(after.Skills, ", "), false)
	line("expertise", strings.Join(before.Expertise, ", "), strings.Join(after.Expertise, ", "), false)
	for i := range after.Slots {
		line(fmt.Sprintf("level %d slots", i+1), before.Slots[i], after.Slots[i], false)
		if after.SlotsUsed[i] < before.SlotsUsed[i] && after.Slots[i] >= before.Slots[i] {
			t.watch(from, after, "", fmt.Sprintf("takes back a used level %d spell slot", i+1), true)
		}
	}
}

func actionName(with string) string {
	switch with {
	case "action":
		return "action"
	case "bonus":
		return "bonus action"
	}
	return "free interaction"
}

// checkConditions runs before a token changes. A player can't wake up somebody
// with 0 hit points, and nobody concentrates while unconscious.
func (t *Table) checkConditions(next, before *Token, from *Player) {
	c := t.room.Characters[next.CharacterID]
	if !from.dm && c != nil && c.HP == 0 && slices.Contains(before.Conditions, "unconscious") && !slices.Contains(next.Conditions, "unconscious") {
		next.Conditions = append(next.Conditions, "unconscious")
		t.isDown(from, c, "wake up")
	}
	for _, condition := range before.Conditions {
		if !slices.Contains(next.Conditions, condition) && condition != "concentrating" && condition != "unconscious" {
			t.watchToken(before, from, "is no longer "+condition, false)
		}
	}
	for _, condition := range []string{"incapacitated", "paralyzed", "petrified", "stunned", "unconscious"} {
		if slices.Contains(next.Conditions, condition) {
			next.Conditions = slices.DeleteFunc(next.Conditions, func(other string) bool { return other == "concentrating" })
		}
	}
	next.Conditions = onlyFrom(conditions, next.Conditions)
}
