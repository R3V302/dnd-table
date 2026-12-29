package main

// The shape of our data, and the limits that keep it sensible.
// The TypeScript version lives in web/src/types.ts. Change both together.

import (
	"regexp"
	"slices"
)

// Token is a piece on the map: a character or a monster.
type Token struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Color       string   `json:"color"`
	X           int      `json:"x"`
	Y           int      `json:"y"`
	Size        int      `json:"size"` // 1 = Medium, 2 = Large, 3 = Huge, 4 = Gargantuan
	CharacterID string   `json:"characterId"`
	MonsterID   string   `json:"monsterId"`
	Hidden      bool     `json:"hidden"`     // only the DM can see it
	Health      string   `json:"health"`     // "bloodied" and so on, for monsters
	Conditions  []string `json:"conditions"` // see conditions in spells.go

	// How it feels about the party: "neutral", "friendly", or empty for hostile.
	// Everybody sees this. It means nothing for characters.
	Side string `json:"side"`
}

type Character struct {
	ID         string `json:"id"`
	OwnerID    string `json:"ownerId"` // the person who plays it, or empty
	Name       string `json:"name"`
	ClassName  string `json:"className"`
	Species    string `json:"species"`
	Background string `json:"background"`

	Level  int `json:"level"`
	AC     int `json:"ac"`
	HP     int `json:"hp"`
	MaxHP  int `json:"maxHp"`
	TempHP int `json:"tempHp"`
	Speed  int `json:"speed"`

	Darkvision bool `json:"darkvision"`
	Light      bool `json:"light"` // carries a torch or something like it

	Str int `json:"str"`
	Dex int `json:"dex"`
	Con int `json:"con"`
	Int int `json:"int"`
	Wis int `json:"wis"`
	Cha int `json:"cha"`

	Saves     []string `json:"saves"`
	Skills    []string `json:"skills"`
	Expertise []string `json:"expertise"`

	Status    string `json:"status"`    // such as "poisoned" or "concentrating"
	Slots     []int  `json:"slots"`     // spell slots of level 1 to 9
	SlotsUsed []int  `json:"slotsUsed"` // how many of those are used

	XP    int      `json:"xp"`
	Known []string `json:"known"` // names from web/spells.json that it can cast
	Items []Item   `json:"items"` // see items.go
	Gold  int      `json:"gold"`

	Silver int `json:"silver"`
	Copper int `json:"copper"`

	Attacks   string `json:"attacks"`
	Spells    string `json:"spells"`
	Equipment string `json:"equipment"`
	Features  string `json:"features"`
	Notes     string `json:"notes"`
}

type Map struct {
	Cols  int       `json:"cols"`
	Rows  int       `json:"rows"`
	Floor []string  `json:"floor"` // open squares, written as "x,y"
	Image *MapImage `json:"image"` // nil when there is no picture

	// What it's made of, see looks.go. Empty means plain.
	FloorLook string            `json:"floorLook"`
	RockLook  string            `json:"rockLook"`
	Paint     map[string]string `json:"paint"` // squares that look different, by "x,y"

	Vision   bool     `json:"vision"`   // players only see what their character sees
	Explored []string `json:"explored"` // squares the party has seen

	Start *Spot `json:"start"` // where the party arrives, nil for the first room

	Things []Thing `json:"things"` // doors, stairs and lights
}

type Spot struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type MapImage struct {
	ID   string `json:"id"`
	Type string `json:"type"`
}

// Person is a player we remember between visits. A login could be added here
// later, without anybody losing their characters.
type Person struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Room is everything we save to disk.
type Room struct {
	Code       string                `json:"code"`   // lets you in as a player
	DMCode     string                `json:"dmCode"` // lets you in as the DM
	People     map[string]*Person    `json:"people"`
	Characters map[string]*Character `json:"characters"`
	Monsters   map[string]*Monster   `json:"monsters"`
	Log        []Entry               `json:"log"`

	StartLevel int      `json:"startLevel"` // for new characters
	Slain      []Slain  `json:"slain"`      // monsters nobody got experience for yet
	Watch      []Change `json:"watch"`      // what players changed by hand, see watch.go

	Scenes map[string]*Scene `json:"scenes"`
	Live   string            `json:"live"` // id of the scene where the players are

	// From before there were several maps. Only read, see openScenes.
	OldMap    *Map              `json:"map,omitempty"`
	OldTokens map[string]*Token `json:"tokens,omitempty"`
	OldCombat *Combat           `json:"combat,omitempty"`
}

func newToken() Token {
	return Token{Name: "Token", Color: "#b3362b", Size: 1}
}

func newCharacter() Character {
	return Character{
		Name: "New character", Level: 1, AC: 10, HP: 10, MaxHP: 10, Speed: 30,
		Str: 10, Dex: 10, Con: 10, Int: 10, Wis: 10, Cha: 10,
	}
}

var abilities = []string{"str", "dex", "con", "int", "wis", "cha"}

var skills = []string{
	"Acrobatics", "Animal Handling", "Arcana", "Athletics", "Deception",
	"History", "Insight", "Intimidation", "Investigation", "Medicine",
	"Nature", "Perception", "Performance", "Persuasion", "Religion",
	"Sleight of Hand", "Stealth", "Survival",
}

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// tidy puts every value back within its limits. It runs after each change, so
// a browser can never store something strange.
func (t *Token) tidy(m Map) {
	t.Name = shorten(t.Name, 40)
	t.CharacterID = shorten(t.CharacterID, 40)
	t.Conditions = onlyFrom(conditions, t.Conditions)
	t.Side = tidySide(t.Side)
	if !hexColor.MatchString(t.Color) {
		t.Color = "#b3362b"
	}
	t.Size = clamp(t.Size, 1, 4)
	t.X = clamp(t.X, 0, m.Cols-t.Size)
	t.Y = clamp(t.Y, 0, m.Rows-t.Size)
}

func (c *Character) tidy() {
	for _, s := range []*string{&c.Name, &c.ClassName, &c.Species, &c.Background} {
		*s = shorten(*s, 60)
	}
	for _, s := range []*string{&c.Attacks, &c.Spells, &c.Equipment, &c.Features} {
		*s = shorten(*s, 4000)
	}
	c.Notes = shorten(c.Notes, 8000)
	c.Status = shorten(c.Status, 100)

	c.Level = clamp(c.Level, 1, 20)
	c.XP = clamp(c.XP, xpForLevel[c.Level-1], 999999)
	for _, coins := range []*int{&c.Gold, &c.Silver, &c.Copper} {
		*coins = clamp(*coins, 0, 999999)
	}
	if c.Known == nil {
		c.Known = []string{}
	}
	if c.Items == nil {
		c.Items = []Item{}
	}
	c.AC = clamp(c.AC, 0, 40)
	c.HP = clamp(c.HP, 0, 999)
	c.MaxHP = clamp(c.MaxHP, 1, 999)
	c.TempHP = clamp(c.TempHP, 0, 999)
	c.Speed = clamp(c.Speed, 0, 200)
	for _, score := range []*int{&c.Str, &c.Dex, &c.Con, &c.Int, &c.Wis, &c.Cha} {
		*score = clamp(*score, 1, 30)
	}

	c.Saves = onlyFrom(abilities, c.Saves)
	c.Skills = onlyFrom(skills, c.Skills)
	c.Expertise = onlyFrom(skills, c.Expertise)

	slots, used := make([]int, 9), make([]int, 9)
	copy(slots, c.Slots)
	copy(used, c.SlotsUsed)
	for i := range slots {
		slots[i] = clamp(slots[i], 0, 9)
		used[i] = clamp(used[i], 0, slots[i])
	}
	c.Slots, c.SlotsUsed = slots, used
}

func tidySide(side string) string {
	if side == "neutral" || side == "friendly" {
		return side
	}
	return ""
}

func clamp(n, low, high int) int {
	return max(low, min(n, high))
}

func shorten(s string, limit int) string {
	if letters := []rune(s); len(letters) > limit {
		return string(letters[:limit])
	}
	return s
}

// onlyFrom keeps the allowed items that were chosen. It never returns nil,
// because nil would reach the browser as null instead of an empty list.
func onlyFrom(allowed, chosen []string) []string {
	result := []string{}
	for _, item := range allowed {
		if slices.Contains(chosen, item) {
			result = append(result, item)
		}
	}
	return result
}
