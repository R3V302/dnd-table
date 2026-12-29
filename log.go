package main

// The log: dice, damage and healing, newest last.

import (
	"fmt"
	"slices"
	"time"
)

const maxLog = 200

// Entry is one line in the log, as it is saved. Players get the version from
// entryFor, which leaves out what they shouldn't know.
type Entry struct {
	ID   string `json:"id"`
	Time int64  `json:"time"` // milliseconds since 1970, as browsers like it
	Kind string `json:"kind"` // "roll" or "health"
	Who  string `json:"who"`
	Text string `json:"text"`

	Dice    string `json:"dice,omitempty"`
	Faces   []int  `json:"faces,omitempty"`
	Bonus   int    `json:"bonus,omitempty"`
	Mode    string `json:"mode,omitempty"`    // advantage or disadvantage
	Natural int    `json:"natural,omitempty"` // 20 or 1, when a d20 shows that
	Real    bool   `json:"real,omitempty"`    // typed in from real dice
	Total   int    `json:"total"`

	// Only for us, and taken out before sending.
	Public string   `json:"public,omitempty"` // what players read instead of Text
	ByDM   bool     `json:"byDm,omitempty"`
	Secret bool     `json:"secret,omitempty"` // only the DM hears it
	For    []string `json:"for"`              // only these people hear it, nil means everybody
}

func (t *Table) log(entry Entry) {
	entry.ID, entry.Time = newID(), time.Now().UnixMilli()
	t.room.Log = append(t.room.Log, entry)
	if extra := len(t.room.Log) - maxLog; extra > 0 {
		t.room.Log = slices.Clone(t.room.Log[extra:])
	}
	t.changed = true
	for _, p := range t.players {
		if view, ok := entryFor(p, entry); ok {
			p.sendObject(object{"type": "log", "entry": view})
		}
	}
}

// entryFor is an entry as one player may read it, or false if they may not.
func entryFor(p *Player, entry Entry) (Entry, bool) {
	if !p.dm {
		if entry.Secret || (entry.For != nil && !slices.Contains(entry.For, p.personID)) {
			return Entry{}, false
		}
		if entry.Public != "" {
			entry.Text, entry.Total = entry.Public, 0
		}
		// Players hear what the DM rolled, but not the monster's bonus.
		if entry.ByDM {
			entry.Dice, entry.Faces, entry.Bonus = "", nil, 0
		}
	}
	entry.Public, entry.For = "", nil
	return entry, true
}

func (t *Table) logFor(p *Player) []Entry {
	list := []Entry{}
	for _, entry := range t.room.Log {
		if view, ok := entryFor(p, entry); ok {
			list = append(list, view)
		}
	}
	return list
}

// audience is everybody who can see a token right now, also those who have
// closed the page for a moment.
func (t *Table) audience(token *Token) []string {
	list := []string{}
	for id := range t.room.People {
		if t.canSeeToken(&Player{personID: id, sceneID: t.homeOf(id, "").ID}, token) {
			list = append(list, id)
		}
	}
	return list
}

// logHurt writes down damage or healing.
func (t *Table) logHurt(collection, id string, amount int, from *Player) {
	entry := Entry{Kind: "health", Who: from.name, Total: amount}
	does := fmt.Sprintf("takes %d damage", amount)
	if amount < 0 {
		does = fmt.Sprintf("heals %d", -amount)
	}

	if collection == "characters" {
		c := t.room.Characters[id]
		entry.Text = fmt.Sprintf("%s %s", c.Name, does)
		if c.HP == 0 {
			entry.Text += " and is down"
		}
		entry.Secret = c.OwnerID == "" // the DM's own characters
		t.log(entry)
		return
	}
	for _, token := range t.scene.Tokens {
		if token.MonsterID != id {
			continue
		}
		monster := t.room.Monsters[id]
		entry.Text = fmt.Sprintf("%s %s, %d of %d left", token.Name, does, monster.HP, monster.MaxHP)
		// Players don't get the number, or they could work out its hit points.
		hit := "is hit"
		if amount < 0 {
			hit = "heals"
		}
		entry.Public = fmt.Sprintf("%s %s and is now %s", token.Name, hit, monster.health())
		entry.For = t.audience(token)
		entry.ByDM = true
		t.log(entry)
	}
}
