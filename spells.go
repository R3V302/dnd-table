package main

// Casting: a player aims, the server rolls the damage and everybody's saving
// throws, and the DM decides before anybody loses hit points.

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Casting is what a browser sends. An Aim, and what happens inside it.
type Casting struct {
	Aim
	Name          string `json:"name"`
	Level         int    `json:"level"` // the slot it uses, 0 for none
	Dice          string `json:"dice"`  // damage, empty for none
	Kind          string `json:"kind"`  // such as "fire"
	Save          string `json:"save"`  // an ability, or empty
	Half          bool   `json:"half"`  // half damage after a good save
	DC            int    `json:"dc"`
	Stays         bool   `json:"stays"` // leave the area on the map
	Concentration bool   `json:"concentration"`
}

// Cast waits for the DM, who may change the numbers first.
type Cast struct {
	ID      string   `json:"id"`
	SceneID string   `json:"sceneId"`
	Title   string   `json:"title"`
	Total   int      `json:"total"`
	Kind    string   `json:"kind"`
	Targets []Target `json:"targets"`
}

type Target struct {
	Token  string `json:"token"`
	Name   string `json:"name"`
	Amount int    `json:"amount"`
	Why    string `json:"why"` // such as "Dex 8 + 2 = 10, failed"
}

const maxCasts = 30

// aim shows a player which squares an area would cover, without telling them
// about rooms or monsters they don't know.
func (t *Table) aim(m Message, from *Player) {
	a, caster := m.Casting.Aim, t.casterOf(m, from)
	a.tidy(t.scene.Map)
	ground := newGround(t.scene.Map)
	cells := []string{}
	known := map[string]bool{}
	for _, cell := range t.mapFor(from)["floor"].([]string) {
		known[cell] = true
	}
	inside := ground.cells(a, caster)
	for _, s := range inside {
		if key := cellKey(s.x, s.y); known[key] || t.scene.Map.Image != nil {
			cells = append(cells, key)
		}
	}
	hits := []string{}
	for _, token := range t.tokensIn(inside, t.unhurtCaster(a, caster)) {
		if t.canSeeToken(from, token) {
			hits = append(hits, token.ID)
		}
	}
	from.sendObject(object{
		"type": "aimed", "x": m.Casting.X, "y": m.Casting.Y, "cells": cells, "hits": hits,
		"reaches": from.dm || ground.reaches(a, caster),
	})
}

// casterOf is the token that casts, if the player may use it.
func (t *Table) casterOf(m Message, from *Player) *Token {
	if token := t.scene.Tokens[m.Token]; token != nil && t.canEditToken(from, token) {
		return token
	}
	return nil
}

// unhurtCaster: what starts at the caster doesn't hit the caster.
func (t *Table) unhurtCaster(a Aim, caster *Token) *Token {
	if a.fromCaster() {
		return caster
	}
	return nil
}

func (t *Table) cast(m Message, from *Player) {
	c, caster := m.Casting, t.casterOf(m, from)
	c.Aim.tidy(t.scene.Map)
	c.Name, c.Kind = shorten(strings.TrimSpace(c.Name), 60), shorten(c.Kind, 20)
	c.DC = clamp(c.DC, 1, 40)
	c.Level = clamp(c.Level, 0, 9)
	if c.Name == "" {
		c.Name = "Area"
	}
	if !slices.Contains(abilities, c.Save) {
		c.Save = ""
	}
	if caster == nil && (!from.dm || c.fromCaster()) {
		t.note(from, "Put your character on the map first.")
		return
	}

	// Everything that can stop it comes first, so nothing is spent for nothing.
	ground := newGround(t.scene.Map)
	if !from.dm && !ground.reaches(c.Aim, caster) {
		t.note(from, "That is too far away, or something is in between.")
		return
	}
	var dice Dice
	if c.Dice != "" {
		var err error
		if dice, err = parseDice(c.Dice); err != nil {
			t.note(from, "Write the damage like 8d6 or 2d8+3.")
			return
		}
		if low, high := dice.limits(); m.Real && (m.Value < low || m.Value > high) {
			return
		}
	}
	var character *Character
	if caster != nil {
		character = t.room.Characters[caster.CharacterID]
	}
	if character != nil && c.Level > 0 && character.SlotsUsed[c.Level-1] >= character.Slots[c.Level-1] {
		t.note(from, fmt.Sprintf("You have no level %d spell slots left.", c.Level))
		return
	}
	with := m.With
	if with != "bonus" {
		with = "action"
	}
	if caster != nil && !t.pay(caster, with, from) {
		t.note(from, "You can’t do that now. Wait for your turn, or check what you have left.")
		return
	}
	if character != nil && c.Level > 0 {
		character.SlotsUsed[c.Level-1]++
		t.tell("characters", character.ID, object{"slotsUsed": character.SlotsUsed}, "")
	}
	if caster != nil && c.Concentration && !slices.Contains(caster.Conditions, "concentrating") {
		caster.Conditions = onlyFrom(conditions, append(slices.Clone(caster.Conditions), "concentrating"))
		t.tell("tokens", caster.ID, object{"conditions": caster.Conditions}, "")
	}

	// Roll once for everybody, as the rules say.
	who := from.name
	if caster != nil {
		who = t.nameFor(from, caster)
	}
	entry := Entry{Kind: "roll", Who: from.name, Text: who + ": " + c.Name, ByDM: from.dm}
	if c.Dice != "" {
		var sum int
		if m.Real {
			sum = m.Value
			entry.Faces, entry.Real = []int{sum}, true
		} else {
			entry.Faces, sum = dice.roll()
		}
		entry.Dice, entry.Bonus = shorten(strings.Join(strings.Fields(c.Dice), ""), 60), dice.bonus
		entry.Total = max(0, sum+dice.bonus)
	} else {
		entry.Kind = "health"
		entry.Text = fmt.Sprintf("%s casts %s", who, c.Name)
	}
	if caster != nil {
		entry.For = t.audience(caster)
	}
	cells := ground.cells(c.Aim, caster)
	cast := Cast{ID: newID(), SceneID: t.scene.ID, Title: who + ": " + c.Name, Total: entry.Total, Kind: c.Kind}
	for _, token := range t.tokensIn(cells, t.unhurtCaster(c.Aim, caster)) {
		cast.Targets = append(cast.Targets, t.saveAgainst(c, entry.Total, token))
	}
	t.log(entry)
	if len(cast.Targets) > 0 && (c.Dice != "" || c.Save != "") {
		t.casts = append(t.casts, cast)
		if len(t.casts) > maxCasts {
			t.casts = t.casts[1:]
		}
	}
	if c.Stays && len(cells) > 0 && len(t.scene.Map.Things) < maxThings {
		area := Thing{ID: newID(), Kind: "area", Name: c.Name, X: c.X, Y: c.Y, Radius: 5}
		for _, s := range cells {
			area.Cells = append(area.Cells, cellKey(s.x, s.y))
		}
		area.Damage = c.Kind
		t.scene.Map.Things = append(slices.Clone(t.scene.Map.Things), area)
	}
	t.changed = true
	t.look()
	t.sendCasts()
}

var savesLine = regexp.MustCompile(`(?m)^Saves: (.*)$`)

// saveAgainst rolls a saving throw, and works out the damage.
func (t *Table) saveAgainst(c Casting, total int, token *Token) Target {
	target := Target{Token: token.ID, Name: token.Name, Amount: total}
	character, monster := t.room.Characters[token.CharacterID], t.room.Monsters[token.MonsterID]
	if character != nil {
		target.Name = character.Name
	}
	var notes []string
	if c.Save != "" {
		bonus := t.saveBonus(c.Save, character, monster)
		roll := Dice{groups: []diceGroup{{1, 20, false}}}
		_, shown := roll.roll()
		result := "failed"
		if shown+bonus >= c.DC {
			result = "saved"
			if c.Half {
				target.Amount /= 2
			} else {
				target.Amount = 0
			}
		}
		notes = append(notes, fmt.Sprintf("%s%s %d%+d = %d, %s", strings.ToUpper(c.Save[:1]), c.Save[1:], shown, bonus, shown+bonus, result))
	}
	if monster != nil && c.Kind != "" && target.Amount > 0 {
		switch {
		case monster.lists("Immune to", c.Kind):
			target.Amount = 0
			notes = append(notes, "immune to "+c.Kind)
		case monster.lists("Resists", c.Kind):
			target.Amount /= 2
			notes = append(notes, "resists "+c.Kind)
		case monster.lists("Vulnerable to", c.Kind):
			target.Amount *= 2
			notes = append(notes, "vulnerable to "+c.Kind)
		}
	}
	target.Why = strings.Join(notes, ", ")
	return target
}

func (t *Table) saveBonus(ability string, c *Character, m *Monster) int {
	if c != nil {
		bonus := modifier(map[string]int{"str": c.Str, "dex": c.Dex, "con": c.Con, "int": c.Int, "wis": c.Wis, "cha": c.Cha}[ability])
		if slices.Contains(c.Saves, ability) {
			bonus += 2 + (c.Level-1)/4
		}
		return bonus
	}
	if m == nil {
		return 0
	}
	// The monster book lists good saves in the traits, such as "Dex +5, Wis +7".
	if line := savesLine.FindStringSubmatch(m.Traits); line != nil {
		for _, part := range strings.Split(line[1], ",") {
			words := strings.Fields(part)
			if len(words) == 2 && strings.EqualFold(words[0], ability) {
				if bonus, err := strconv.Atoi(words[1]); err == nil {
					return bonus
				}
			}
		}
	}
	return modifier(map[string]int{"str": m.Str, "dex": m.Dex, "con": m.Con, "int": m.Int, "wis": m.Wis, "cha": m.Cha}[ability])
}

// lists looks for a kind of damage in a line of the traits, such as
// "Resists: cold, fire".
func (m *Monster) lists(what, kind string) bool {
	for _, line := range strings.Split(m.Traits, "\n") {
		if rest, found := strings.CutPrefix(line, what+": "); found {
			return strings.Contains(strings.ToLower(rest), strings.ToLower(kind))
		}
	}
	return false
}

// ---------- The DM decides ----------

func (t *Table) sendCasts() {
	for _, p := range t.players {
		if p.dm {
			p.sendIfNew("casts", object{"type": "casts", "casts": append([]Cast{}, t.casts...)})
		}
	}
}

// settleCast deals the damage as the DM has set it, or throws the cast away.
func (t *Table) settleCast(m Message, from *Player) {
	i := slices.IndexFunc(t.casts, func(c Cast) bool { return c.ID == m.ID })
	if i < 0 {
		return
	}
	cast := t.casts[i]
	t.casts = slices.Delete(slices.Clone(t.casts), i, i+1)
	scene := t.room.Scenes[cast.SceneID]
	if scene != nil && m.On {
		t.in(scene, func() {
			for _, target := range cast.Targets {
				token := t.scene.Tokens[target.Token]
				amount := clamp(m.Amounts[target.Token], 0, 9999)
				if token == nil || amount == 0 {
					continue
				}
				hurt := Message{Collection: "monsters", IDs: []string{token.MonsterID}, Value: amount}
				if token.CharacterID != "" {
					hurt.Collection, hurt.IDs = "characters", []string{token.CharacterID}
				}
				t.hurt(hurt, from)
			}
		})
	}
	t.sendCasts()
}

// ---------- Conditions ----------

var conditions = []string{
	"concentrating", "blinded", "charmed", "deafened", "exhausted", "frightened",
	"grappled", "incapacitated", "invisible", "paralyzed", "petrified",
	"poisoned", "prone", "restrained", "stunned", "unconscious",
}

// cannotMove: with these conditions, the rules set your speed to 0.
var cannotMove = []string{"grappled", "paralyzed", "petrified", "restrained", "unconscious"}

// remindConcentration tells everybody which save a hurt caster has to make.
func (t *Table) remindConcentration(collection, id string, damage int, from *Player) {
	for _, token := range t.scene.Tokens {
		mine := collection == "characters" && token.CharacterID == id || collection == "monsters" && token.MonsterID == id
		if mine && slices.Contains(token.Conditions, "concentrating") {
			name := token.Name
			if c := t.room.Characters[token.CharacterID]; c != nil {
				name = c.Name
			}
			entry := Entry{
				Kind: "health", Who: from.name, For: t.audience(token),
				Text: fmt.Sprintf("%s must make a Constitution save to keep concentrating, DC %d", name, clamp(damage/2, 10, 30)),
			}
			if token.MonsterID != "" { // the DC would give away the damage
				entry.Public = fmt.Sprintf("%s must save to keep concentrating", name)
			}
			t.log(entry)
		}
	}
}
