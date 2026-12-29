package main

// What characters carry. Using something up happens here, so a potion is
// really gone after you drink it.

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

const maxCarried = 200

// Item is something a character carries, and also one line in web/items.json.
type Item struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Kind   string  `json:"kind"` // Weapon, Armour, Potion, Scroll and so on
	Count  int     `json:"count"`
	Weight float64 `json:"weight"` // pounds, for one
	Cost   string  `json:"cost"`
	Uses   bool    `json:"uses"`   // it's gone after you use it
	Heal   string  `json:"heal"`   // dice, for a healing potion
	Dice   string  `json:"dice"`   // damage when you throw it
	Damage string  `json:"damage"` // what kind of damage
	Note   string  `json:"note"`
}

const scroll = "Scroll of "

// itemNamed looks something up in the rules. There is a scroll of every spell.
func itemNamed(name string) (Item, bool) {
	if item, found := catalogue[strings.ToLower(name)]; found {
		return item, true
	}
	if len(name) > len(scroll) && strings.EqualFold(name[:len(scroll)], scroll) {
		if spell, found := spellNamed(name[len(scroll):]); found {
			return Item{Name: scroll + spell.Name, Kind: "Scroll", Uses: true, Note: "Cast it once without a spell slot."}, true
		}
	}
	return Item{}, false
}

func (i *Item) tidy() {
	i.Name, i.Kind = shorten(strings.TrimSpace(i.Name), 80), shorten(i.Kind, 20)
	i.Cost, i.Note = shorten(i.Cost, 30), shorten(i.Note, 2000)
	i.Count = clamp(i.Count, 1, 9999)
	i.Weight = max(0, min(i.Weight, 9999))
}

func (c *Character) item(id string) *Item {
	for i := range c.Items {
		if c.Items[i].ID == id {
			return &c.Items[i]
		}
	}
	return nil
}

// carry adds something, on the same pile as others that are just like it.
func (c *Character) carry(item Item) bool {
	c.Items = slices.Clone(c.Items)
	for i := range c.Items {
		same := item
		same.ID, same.Count = c.Items[i].ID, c.Items[i].Count
		if same == c.Items[i] {
			c.Items[i].Count = clamp(c.Items[i].Count+item.Count, 1, 9999)
			return true
		}
	}
	if len(c.Items) >= maxCarried {
		return false
	}
	item.ID = newID()
	c.Items = append(c.Items, item)
	return true
}

// spend takes some away. At zero, it's off the list.
func (c *Character) spend(id string, count int) {
	c.Items = slices.Clone(c.Items)
	if item := c.item(id); item != nil {
		if item.Count -= count; item.Count <= 0 {
			c.Items = slices.DeleteFunc(c.Items, func(other Item) bool { return other.ID == id })
		}
	}
}

func (t *Table) tellItems(c *Character) {
	t.changed = true
	t.tell("characters", c.ID, object{"items": c.Items}, "")
}

func many(count int, name string) string {
	if count == 1 {
		return name
	}
	return fmt.Sprintf("%d × %s", count, name)
}

func (t *Table) itemMessage(m Message, from *Player) {
	c := t.room.Characters[m.ID]
	if c == nil || !t.canEditCharacter(from, c) {
		return
	}
	if m.Type == "addItem" {
		t.addItem(m, c, from)
		return
	}
	item := c.item(m.Item)
	if item == nil {
		return
	}
	switch m.Type {
	case "changeItem":
		count := clamp(m.Count, 0, 9999)
		if count != item.Count {
			t.addWatch(from, Change{Character: c.Name, What: item.Name, From: fmt.Sprint(item.Count), Text: fmt.Sprintf("%s %d → %d", item.Name, item.Count, count)})
		}
		c.spend(item.ID, item.Count-count)
		t.tellItems(c)
	case "giveItem":
		to := t.room.Characters[m.To]
		if to == nil || to == c || !t.canSeeCharacter(from, to) {
			return
		}
		gift := *item
		gift.Count = clamp(m.Count, 1, item.Count)
		if !to.carry(gift) {
			t.note(from, to.Name+" can’t carry any more.")
			return
		}
		c.spend(m.Item, gift.Count)
		t.tellItems(c)
		t.tellItems(to)
		t.log(Entry{
			Kind: "health", Who: from.name, Secret: c.OwnerID == "" || to.OwnerID == "",
			Text: fmt.Sprintf("%s gives %s to %s", c.Name, many(gift.Count, gift.Name), to.Name),
		})
	case "useItem":
		t.useItem(m, c, *item, from)
	}
}

func (t *Table) addItem(m Message, c *Character, from *Player) {
	item, known := itemNamed(strings.TrimSpace(m.Name))
	if !known {
		item = Item{}
		if json.Unmarshal(m.Fields, &item) != nil {
			return
		}
		item.Name = m.Name
		item.Dice, item.Damage = "", ""
		// Only the DM can invent a new healing potion.
		if _, err := parseDice(item.Heal); !from.dm || err != nil {
			item.Heal = ""
		}
		if item.Heal != "" {
			item.Uses = true
		}
	}
	item.Count = clamp(m.Count, 1, 9999)
	if item.tidy(); item.Name == "" {
		return
	}
	if !c.carry(item) {
		t.note(from, "That is too much to carry.")
		return
	}
	t.watch(from, c, "", "adds "+many(item.Count, item.Name), false)
	t.tellItems(c)
}

// tokenOf finds a character's token on this map.
func (t *Table) tokenOf(c *Character) *Token {
	for _, token := range t.scene.Tokens {
		if token.CharacterID == c.ID {
			return token
		}
	}
	return nil
}

// useItem drinks a potion, gives it to somebody next to you, or uses up
// something else. What you throw and scrolls go through cast instead.
func (t *Table) useItem(m Message, c *Character, item Item, from *Player) {
	if t.isDown(from, c, "use "+item.Name) {
		return
	}
	user := t.tokenOf(c)
	target := user
	if m.To != "" && (user == nil || m.To != user.ID) {
		target = t.scene.Tokens[m.To]
		if target == nil || !t.canSeeToken(from, target) {
			return
		}
		if user == nil || !user.touches(target) {
			t.note(from, "You have to be next to them for that.")
			return
		}
	}
	var dice Dice
	if item.Heal != "" {
		var err error
		if dice, err = parseDice(item.Heal); err != nil {
			return
		}
		if low, high := dice.limits(); m.Real && (m.Value < low || m.Value > high) {
			return
		}
	}
	// Drinking a potion, or giving it to somebody, is a bonus action.
	if user != nil && item.Kind == "Potion" && !t.pay(user, "bonus", from) {
		t.note(from, "That takes a bonus action on your own turn.")
		return
	}
	if item.Uses {
		c.spend(item.ID, 1)
		t.tellItems(c)
	}
	if user != nil {
		t.sendCombat()
	}

	text, secret := fmt.Sprintf("%s uses %s", c.Name, item.Name), c.OwnerID == ""
	if item.Kind == "Potion" {
		text = fmt.Sprintf("%s drinks %s", c.Name, item.Name)
	}
	if target != user {
		text = fmt.Sprintf("%s gives %s to %s", c.Name, item.Name, t.nameFor(from, target))
	}
	entry := Entry{Kind: "health", Who: from.name, Text: text, Secret: secret}
	if target != user {
		entry.For = t.audience(target)
	}
	if item.Heal == "" {
		t.log(entry)
		return
	}
	sum := m.Value
	entry.Kind, entry.Dice, entry.Bonus, entry.Real = "roll", dice.String(), dice.bonus, m.Real
	if !m.Real {
		entry.Faces, sum = dice.roll()
	}
	entry.Total = sum + dice.bonus
	t.log(entry)
	if target == nil {
		t.changeHP("characters", c.ID, -entry.Total, from)
	} else {
		t.changeTokenHP(target, -entry.Total, from)
	}
}

// touches says if two tokens stand next to each other.
func (token *Token) touches(other *Token) bool {
	return other.X <= token.X+token.Size && other.X+other.Size >= token.X &&
		other.Y <= token.Y+token.Size && other.Y+other.Size >= token.Y
}
