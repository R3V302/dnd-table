package main

// Monsters: their stats, putting them on the map, and taking damage.
//
// Every monster on the map has a Token, which players can see, and a Monster
// with its numbers, which only the DM gets. All that players learn about its
// health is one word in Token.Health.

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
)

type Monster struct {
	ID    string `json:"id"`
	Saved bool   `json:"saved"` // in the DM's own list, and not on the map

	Name  string `json:"name"`
	Kind  string `json:"kind"` // such as "Small fey"
	CR    string `json:"cr"`   // challenge rating
	Color string `json:"color"`
	Size  int    `json:"size"` // for its token
	Side  string `json:"side"` // for its token

	AC     int `json:"ac"`
	HP     int `json:"hp"`
	MaxHP  int `json:"maxHp"`
	TempHP int `json:"tempHp"`
	Speed  int `json:"speed"`

	Str int `json:"str"`
	Dex int `json:"dex"`
	Con int `json:"con"`
	Int int `json:"int"`
	Wis int `json:"wis"`
	Cha int `json:"cha"`

	Rewarded bool `json:"rewarded"` // the party already got experience for it

	Status  string `json:"status"` // such as "poisoned"
	Traits  string `json:"traits"`
	Actions string `json:"actions"`
	Notes   string `json:"notes"`
}

func newMonster() Monster {
	return Monster{
		Name: "Monster", Color: "#b3362b", Size: 1, AC: 12, HP: 10, MaxHP: 10, Speed: 30,
		Str: 10, Dex: 10, Con: 10, Int: 10, Wis: 10, Cha: 10,
	}
}

func (m *Monster) tidy() {
	for _, s := range []*string{&m.Name, &m.Kind, &m.CR} {
		*s = shorten(*s, 60)
	}
	m.Status = shorten(m.Status, 100)
	for _, s := range []*string{&m.Traits, &m.Actions, &m.Notes} {
		*s = shorten(*s, 8000)
	}
	if !hexColor.MatchString(m.Color) {
		m.Color = "#b3362b"
	}
	m.Size = clamp(m.Size, 1, 4)
	m.Side = tidySide(m.Side)
	m.AC = clamp(m.AC, 0, 40)
	m.MaxHP = clamp(m.MaxHP, 1, 9999)
	m.HP = clamp(m.HP, 0, 9999)
	m.TempHP = clamp(m.TempHP, 0, 999)
	m.Speed = clamp(m.Speed, 0, 200)
	for _, score := range []*int{&m.Str, &m.Dex, &m.Con, &m.Int, &m.Wis, &m.Cha} {
		*score = clamp(*score, 1, 30)
	}
}

// health is the only thing players hear about a monster's hit points.
func (m *Monster) health() string {
	switch {
	case m.HP <= 0:
		return "down"
	case m.HP*4 <= m.MaxHP:
		return "nearly dead"
	case m.HP*2 <= m.MaxHP:
		return "bloodied"
	case m.HP < m.MaxHP:
		return "hurt"
	}
	return "unhurt"
}

// place puts a monster on the map, on the free spot nearest to the token.
func (t *Table) place(monster Monster, token Token) string {
	monster.ID, monster.Saved, monster.Rewarded = newID(), false, false
	monster.tidy()
	token.ID, token.CharacterID, token.MonsterID = newID(), "", monster.ID
	token.Health = monster.health()
	token.tidy(t.scene.Map)
	t.moveToFreeSpot(&token)

	t.room.Monsters[monster.ID] = &monster
	t.scene.Tokens[token.ID] = &token
	if t.scene.Combat != nil && token.Side != "neutral" {
		t.joinCombat(token.ID)
	}
	return token.ID
}

// deploy adds one or more monsters from a list.
func (t *Table) deploy(m Message, from *Player) {
	monster := newMonster()
	if json.Unmarshal(m.Fields, &monster) != nil {
		return
	}
	monster.HP, monster.TempHP = monster.MaxHP, 0
	monster.tidy()
	count := clamp(m.Count, 1, 20)
	if len(t.scene.Tokens)+count > maxItems {
		return
	}
	var ids []string
	for range count {
		ids = append(ids, t.place(monster, Token{
			Name: t.nextName(monster.Name, count > 1), Color: monster.Color, Size: monster.Size, Side: monster.Side,
			X: m.X, Y: m.Y, Hidden: m.On,
		}))
	}
	t.showNew(ids, from)
}

// duplicate makes a healthy copy next to each of the given monsters.
func (t *Table) duplicate(tokenIDs []string, from *Player) {
	var ids []string
	for _, id := range tokenIDs {
		token := t.scene.Tokens[id]
		if token == nil || t.room.Monsters[token.MonsterID] == nil || len(t.scene.Tokens) >= maxItems {
			continue
		}
		copied, copiedToken := *t.room.Monsters[token.MonsterID], *token
		copied.HP, copied.TempHP, copied.Status = copied.MaxHP, 0, ""
		copiedToken.Name = t.nextName(token.Name, true)
		copiedToken.Conditions = nil
		ids = append(ids, t.place(copied, copiedToken))
	}
	t.showNew(ids, from)
}

func (t *Table) showNew(tokenIDs []string, from *Player) {
	if len(tokenIDs) == 0 {
		return
	}
	t.canUndo(from, "add monsters", func() {
		for _, id := range tokenIDs {
			if t.scene.Tokens[id] != nil {
				t.removeToken(id)
			}
		}
	})
	t.changed = true
	for _, id := range tokenIDs {
		t.tell("monsters", t.scene.Tokens[id].MonsterID, nil, from.id)
		t.tell("tokens", id, nil, from.id)
	}
	t.look()
}

var numberAtEnd = regexp.MustCompile(`^(.*\S)\s+(\d+)$`)

// nextName turns "Goblin" into "Goblin 3" when there is a "Goblin 2" already.
func (t *Table) nextName(name string, alwaysNumber bool) string {
	if parts := numberAtEnd.FindStringSubmatch(name); parts != nil {
		name = parts[1]
	}
	highest := 0
	for _, token := range t.scene.Tokens {
		if token.Name == name {
			highest = max(highest, 1)
		}
		if parts := numberAtEnd.FindStringSubmatch(token.Name); parts != nil && parts[1] == name {
			number, _ := strconv.Atoi(parts[2])
			highest = max(highest, number)
		}
	}
	if highest == 0 && !alwaysNumber {
		return name
	}
	return fmt.Sprintf("%s %d", name, highest+1)
}

// hurt takes hit points from several characters or monsters at once, because
// somebody clicked Damage or Heal. A negative amount heals.
func (t *Table) hurt(m Message, from *Player) {
	amount := clamp(m.Value, -9999, 9999)
	for _, id := range m.IDs {
		if m.Collection == "characters" {
			c := t.room.Characters[id]
			if c == nil || !t.canEditCharacter(from, c) {
				continue
			}
			if amount < 0 && t.isDown(from, c, "heal") {
				continue
			}
			t.watchHurt(c, amount, from)
		} else if !from.dm {
			continue
		}
		t.changeHP(m.Collection, id, amount, from)
	}
}

// changeHP does the sums. It happens here and not in the browser, so nothing
// gets lost when two people do it at the same time. It doesn't check who may
// do this, because friends can heal each other with spells and potions.
func (t *Table) changeHP(collection, id string, amount int, from *Player) {
	var hp, maxHP, tempHP *int
	switch collection {
	case "characters":
		c := t.room.Characters[id]
		if c == nil {
			return
		}
		hp, maxHP, tempHP = &c.HP, &c.MaxHP, &c.TempHP
	case "monsters":
		monster := t.room.Monsters[id]
		if monster == nil {
			return
		}
		hp, maxHP, tempHP = &monster.HP, &monster.MaxHP, &monster.TempHP
	default:
		return
	}

	oldHP, oldTemp := *hp, *tempHP
	if amount >= 0 {
		soaked := min(*tempHP, amount) // temporary hit points go first
		*tempHP -= soaked
		*hp = max(0, *hp-(amount-soaked))
	} else {
		*hp = max(*hp, min(*maxHP, *hp-amount))
	}
	t.changed = true
	t.tell(collection, id, object{"hp": *hp, "tempHp": *tempHP}, "")
	t.updateHealth(id)
	t.upOrDown(collection, id, oldHP, *hp)
	// Give back the difference, because more may have happened since.
	backHP, backTemp := oldHP-*hp, oldTemp-*tempHP
	t.canUndo(from, "damage or healing", func() {
		if collection == "monsters" && t.room.Monsters[id] == nil || collection == "characters" && t.room.Characters[id] == nil {
			return
		}
		now := *hp
		*hp, *tempHP = max(0, *hp+backHP), max(0, *tempHP+backTemp)
		t.tell(collection, id, object{"hp": *hp, "tempHp": *tempHP}, "")
		t.updateHealth(id)
		t.upOrDown(collection, id, now, *hp)
	})
	if amount != 0 {
		t.logHurt(collection, id, amount, from)
		if amount > 0 && *hp > 0 {
			t.remindConcentration(collection, id, amount, from)
		}
	}
}

// changeTokenHP is changeHP for whoever this token stands for.
func (t *Table) changeTokenHP(token *Token, amount int, from *Player) {
	if token.CharacterID != "" {
		t.changeHP("characters", token.CharacterID, amount, from)
	} else {
		t.changeHP("monsters", token.MonsterID, amount, from)
	}
}

// upOrDown keeps the marks on a token right when it falls to 0 hit points or
// gets up again. Whoever is unconscious can't concentrate on a spell.
func (t *Table) upOrDown(collection, id string, before, now int) {
	if (before == 0) == (now == 0) {
		return
	}
	for _, scene := range t.room.Scenes {
		t.in(scene, func() {
			for _, token := range t.scene.Tokens {
				if collection == "characters" && token.CharacterID != id || collection == "monsters" && token.MonsterID != id {
					continue
				}
				next := slices.DeleteFunc(slices.Clone(token.Conditions), func(c string) bool { return c == "unconscious" })
				if now == 0 {
					next = slices.DeleteFunc(next, func(c string) bool { return c == "concentrating" })
					if collection == "characters" {
						next = append(next, "unconscious")
					}
					t.endSpellsOf(token)
				}
				token.Conditions = onlyFrom(conditions, next)
				t.tell("tokens", token.ID, object{"conditions": token.Conditions}, "")
			}
		})
	}
}

// updateHealth passes on a monster's health in one word, if that word changed.
func (t *Table) updateHealth(monsterID string) {
	monster := t.room.Monsters[monsterID]
	if monster == nil {
		return
	}
	t.countSlain(monster)
	for id, token := range t.scene.Tokens {
		if token.MonsterID == monsterID && token.Health != monster.health() {
			token.Health = monster.health()
			t.tell("tokens", id, object{"health": token.Health}, "")
		}
	}
}

// speedOf is how far a token walks in a turn.
func (t *Table) speedOf(token *Token) int {
	for _, condition := range token.Conditions {
		if slices.Contains(cannotMove, condition) {
			return 0
		}
	}
	if c := t.room.Characters[token.CharacterID]; c != nil {
		return c.Speed
	}
	if m := t.room.Monsters[token.MonsterID]; m != nil {
		return m.Speed
	}
	return 0
}

// giveStats makes sure every token without a character is a real monster.
// Games saved by older versions need this.
func (t *Table) giveStats() {
	for _, token := range t.scene.Tokens {
		if token.CharacterID == "" && t.room.Monsters[token.MonsterID] == nil {
			monster := newMonster()
			monster.ID, monster.Color, monster.Size = newID(), token.Color, token.Size
			t.room.Monsters[monster.ID] = &monster
			token.MonsterID, token.Health = monster.ID, monster.health()
		}
	}
}
