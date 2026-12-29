package main

// The tables from the rules: classes, spells, experience and levels. They come
// from the SRD, and the page reads the same files.

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// Class is one line in web/classes.json. Lists go by level, starting at 1.
type Class struct {
	Name     string  `json:"name"`
	HitDie   int     `json:"hitDie"`
	Ability  string  `json:"ability"` // what it casts with, empty when it doesn't
	Cantrips []int   `json:"cantrips"`
	Prepared []int   `json:"prepared"`
	Slots    [][]int `json:"slots"`
}

// Spell is one line in web/spells.json.
type Spell struct {
	Casting
	Classes  []string `json:"classes"`
	Time     string   `json:"time"`     // action, bonus, reaction or long
	Up       string   `json:"up"`       // extra dice for each higher slot
	Scales   bool     `json:"scales"`   // a cantrip that grows at level 5, 11 and 17
	AddMod   bool     `json:"addMod"`   // add the spellcasting ability modifier
	MoreRays bool     `json:"moreRays"` // one more for each higher slot
	Many     int      `json:"many"`     // how many creatures you can choose
	MoreMany bool     `json:"moreMany"`
	Ritual   bool     `json:"ritual"`
}

var (
	classes   = readList[Class]("classes.json")
	spellbook = byName(readList[Spell]("spells.json"), func(s Spell) string { return s.Name })
	catalogue = byName(readList[Item]("items.json"), func(i Item) string { return i.Name })
)

func readList[T any](file string) []T {
	data, err := packed.ReadFile("web/" + file)
	if err != nil {
		panic(err)
	}
	var list []T
	if err := json.Unmarshal(data, &list); err != nil {
		panic(file + ": " + err.Error())
	}
	return list
}

func byName[T any](list []T, name func(T) string) map[string]T {
	found := map[string]T{}
	for _, item := range list {
		found[strings.ToLower(name(item))] = item
	}
	return found
}

func spellNamed(name string) (Spell, bool) {
	spell, found := spellbook[strings.ToLower(strings.TrimSpace(name))]
	return spell, found
}

// classOf finds a class in what somebody typed, such as "Wizard (Evoker)".
func classOf(text string) *Class {
	text = strings.ToLower(text)
	var first *Class
	at := len(text)
	for i := range classes {
		if place := strings.Index(text, strings.ToLower(classes[i].Name)); place >= 0 && place < at {
			first, at = &classes[i], place
		}
	}
	return first
}

// xpForLevel is the experience you need for level 1, 2, 3 and so on.
var xpForLevel = []int{
	0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
	85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000,
}

// xpForCR is what a monster is worth, by its challenge rating.
var xpForCR = map[string]int{
	"0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800,
	"6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900, "11": 7200, "12": 8400, "13": 10000,
	"14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000,
	"21": 33000, "22": 41000, "23": 50000, "24": 62000, "25": 75000, "26": 90000, "27": 105000,
	"28": 120000, "29": 135000, "30": 155000,
}

func proficiency(level int) int { return 2 + (level-1)/4 }

func (c *Character) score(ability string) int {
	switch ability {
	case "str":
		return c.Str
	case "dex":
		return c.Dex
	case "con":
		return c.Con
	case "int":
		return c.Int
	case "wis":
		return c.Wis
	}
	return c.Cha
}

// castingModifier uses the ability of your class, or else your best one.
func (c *Character) castingModifier() int {
	if class := classOf(c.ClassName); class != nil && class.Ability != "" {
		return modifier(c.score(class.Ability))
	}
	return modifier(max(c.Int, c.Wis, c.Cha))
}

func (c *Character) spellDC() int { return 8 + proficiency(c.Level) + c.castingModifier() }

// highestSpell is the highest spell level somebody can learn.
func (c *Character) highestSpell() int {
	highest := 0
	for i, slots := range c.Slots {
		if slots > 0 {
			highest = i + 1
		}
	}
	// Warlocks learn spells that are higher than their slots later on.
	if class := classOf(c.ClassName); class != nil && class.Name == "Warlock" {
		highest = max(highest, min(9, (c.Level+1)/2))
	}
	return highest
}

// hpPerLevel is the average, as the rules give it.
func (c *Character) hpPerLevel() int {
	die := 8
	if class := classOf(c.ClassName); class != nil {
		die = class.HitDie
	}
	return max(1, die/2+1+modifier(c.Con))
}

// keepEarned undoes changes to what a player can't simply type in.
func (c *Character) keepEarned(before *Character) {
	c.Level, c.XP = before.Level, before.XP
	c.Known, c.Items = before.Known, before.Items
	// The slots come from the class. Homemade classes have no table, so there
	// the player may fill them in.
	if classOf(before.ClassName) != nil || classOf(c.ClassName) != nil {
		c.Slots = slices.Clone(before.Slots)
	}
}

// levelAndClass brings the rest of the sheet in line after a change.
func (t *Table) levelAndClass(c *Character, before *Character) {
	class, old := classOf(c.ClassName), classOf(before.ClassName)
	fields := object{}
	if c.Level != before.Level {
		added := (c.Level - before.Level) * c.hpPerLevel()
		c.MaxHP = max(1, c.MaxHP+added)
		if c.HP > 0 {
			c.HP = clamp(c.HP+added, 1, c.MaxHP)
		}
		if c.Level < before.Level {
			c.XP = xpForLevel[c.Level-1]
		}
		c.tidy() // the experience has to fit the level
		fields = object{"level": c.Level, "xp": c.XP, "hp": c.HP, "maxHp": c.MaxHP}
	}
	casts := class != nil && class.Ability != ""
	if class != old && (class != nil || old != nil) || c.Level != before.Level && casts {
		c.Slots = make([]int, 9)
		if class != nil {
			c.Slots = slices.Clone(class.Slots[c.Level-1])
		}
		c.tidy()
		fields["slots"], fields["slotsUsed"] = c.Slots, c.SlotsUsed
	}
	if len(fields) > 0 {
		t.changed = true
		t.tell("characters", c.ID, fields, "")
	}
}

func (t *Table) setLevel(c *Character, level int) {
	before := *c
	c.Level = clamp(level, 1, 20)
	t.levelAndClass(c, &before)
}

// sheetMessage handles the buttons on a character sheet.
func (t *Table) sheetMessage(m Message, from *Player) {
	c := t.room.Characters[m.ID]
	if c == nil || !t.canEditCharacter(from, c) {
		return
	}
	switch m.Type {
	case "learn":
		t.learn(c, m.Name, m.On, from)
	case "levelUp":
		if c.Level >= 20 || c.XP < xpForLevel[c.Level] {
			t.note(from, "Not enough experience yet.")
			return
		}
		t.setLevel(c, c.Level+1)
		t.log(Entry{Kind: "health", Who: from.name, Secret: c.OwnerID == "", Text: fmt.Sprintf("%s is now level %d!", c.Name, c.Level)})
	case "longRest":
		if t.isDown(from, c, "take a long rest") {
			return
		}
		for _, scene := range t.room.Scenes {
			for _, token := range scene.Tokens {
				fighting := false
				t.in(scene, func() { fighting = t.turnEntry(token.ID) != nil })
				if token.CharacterID == c.ID && fighting && !from.dm {
					t.note(from, "You can’t rest in the middle of a fight.")
					return
				}
			}
		}
		t.watch(from, c, "rest", fmt.Sprintf("takes a long rest, from %d to %d hit points", c.HP, c.MaxHP), false)
		before := c.HP
		c.HP, c.TempHP, c.SlotsUsed = c.MaxHP, 0, make([]int, 9)
		t.tell("characters", c.ID, object{"hp": c.HP, "tempHp": c.TempHP, "slotsUsed": c.SlotsUsed}, "")
		t.upOrDown("characters", c.ID, before, c.HP)
		t.log(Entry{Kind: "health", Who: from.name, Secret: c.OwnerID == "", Text: c.Name + " takes a long rest"})
	}
	t.changed = true
}

// learn puts a spell on somebody's list, or takes it off. Players can choose
// from their own class and level. The DM can give anybody anything.
func (t *Table) learn(c *Character, name string, on bool, from *Player) {
	spell, found := spellNamed(name)
	if !found {
		return
	}
	has := slices.Contains(c.Known, spell.Name)
	if has == on {
		return
	}
	if on && !from.dm && !c.canLearn(spell) {
		t.note(from, fmt.Sprintf("%s isn’t for your class and level. Your DM can still give it to you.", spell.Name))
		return
	}
	if on {
		c.Known = append(slices.Clone(c.Known), spell.Name)
		slices.Sort(c.Known)
	} else {
		c.Known = slices.DeleteFunc(slices.Clone(c.Known), func(other string) bool { return other == spell.Name })
	}
	t.tell("characters", c.ID, object{"known": c.Known}, "")

	what := map[bool]string{true: "learns ", false: "drops "}[on] + spell.Name
	over := false
	if class := classOf(c.ClassName); on && class != nil {
		count, limit := 0, class.Prepared[c.Level-1]
		if spell.Level == 0 {
			limit = class.Cantrips[c.Level-1]
		}
		for _, other := range c.Known {
			if (spellbook[strings.ToLower(other)].Level == 0) == (spell.Level == 0) {
				count++
			}
		}
		if over = count > limit; over {
			what += fmt.Sprintf(" and now has %d, where the class gives %d", count, limit)
		}
	}
	t.watch(from, c, "", what, over)
}

func (c *Character) canLearn(spell Spell) bool {
	class := classOf(c.ClassName)
	if class == nil || !slices.Contains(spell.Classes, class.Name) {
		return false
	}
	if spell.Level == 0 {
		return class.Cantrips[c.Level-1] > 0
	}
	return spell.Level <= c.highestSpell()
}
