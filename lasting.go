package main

// Spells that stay on the map, such as Moonbeam and Web. They hit whoever
// enters them, or starts or ends a turn inside, and end by themselves.
//
// The DM decides about the damage, just like when a spell is cast.

import (
	"fmt"
	"slices"
	"strings"
)

// sideOf is "party", "neutral" or "monsters".
func (t *Table) sideOf(token *Token) string {
	if token == nil {
		return ""
	}
	if token.CharacterID != "" || token.Side == "friendly" {
		return "party"
	}
	if token.Side == "neutral" {
		return "neutral"
	}
	return "monsters"
}

// spares: a spell that leaves friends alone also leaves villagers alone when the
// party casts it.
func (t *Table) spares(side string, token *Token) bool {
	other := t.sideOf(token)
	return side == other || side == "party" && other == "neutral"
}

func cellKeys(cells []step) []string {
	keys := []string{}
	for _, s := range cells {
		keys = append(keys, cellKey(s.x, s.y))
	}
	return keys
}

func (thing Thing) covers(x, y, size int) bool {
	for j := y; j < y+size; j++ {
		for i := x; i < x+size; i++ {
			if slices.Contains(thing.Cells, cellKey(i, j)) {
				return true
			}
		}
	}
	return false
}

// leaveArea puts a spell on the map to stay.
func (t *Table) leaveArea(c Casting, caster *Token, cells []step) {
	if len(cells) == 0 || len(t.scene.Map.Things) >= maxThings {
		return
	}
	effect := c
	area := Thing{
		ID: newID(), Kind: "area", Name: shorten(c.Name, 40), X: c.X, Y: c.Y, Radius: 5, Damage: c.Kind,
		Cells: cellKeys(cells), Rounds: c.Rounds, Side: t.sideOf(caster), Effect: &effect,
	}
	if caster != nil {
		area.Caster = caster.ID
	}
	if !c.Quiet { // it has just hit everybody inside
		for _, token := range t.tokensIn(cells, nil) {
			area.Hit = append(area.Hit, token.ID)
		}
	}
	t.scene.Map.Things = append(slices.Clone(t.scene.Map.Things), area)
}

const maxAreasEach = 10 // for one player

func (t *Table) areas() []Thing {
	return slices.DeleteFunc(slices.Clone(t.scene.Map.Things), func(thing Thing) bool {
		return thing.Kind != "area" || thing.Effect == nil
	})
}

// touch makes an area do its work on somebody, once per turn. With steps, it
// hurts for every square, like Spike Growth.
func (t *Table) touch(area Thing, token *Token, steps int) {
	thing := t.thing(area.ID)
	if thing == nil || (area.Effect.Dice == "" && area.Effect.Save == "") {
		return
	}
	c := *area.Effect
	if t.scene.Combat != nil && !c.PerStep {
		if slices.Contains(thing.Hit, token.ID) {
			return
		}
		thing.Hit = append(slices.Clone(thing.Hit), token.ID)
	}
	if c.Spare && t.spares(area.Side, token) || c.Shape == "around" && token.ID == area.Caster {
		return
	}
	if monster := t.room.Monsters[token.MonsterID]; monster != nil && monster.HP == 0 {
		return
	}
	total := 0
	if c.Dice != "" {
		dice, err := parseAmount(c.Dice)
		if err != nil {
			return
		}
		if c.PerStep {
			dice = Dice{}.plus(dice, clamp(steps, 1, 50))
		}
		_, sum := dice.roll()
		total = max(0, sum+dice.bonus)
	}
	target := t.saveAgainst(c, total, token)
	t.addCast(Cast{
		ID: newID(), SceneID: t.scene.ID, Title: area.Name + ": " + target.Name + " is in it",
		Total: total, Kind: c.Kind, Targets: []Target{target},
	})
	t.log(Entry{Kind: "health", Who: "DM", For: t.audience(token), Text: fmt.Sprintf("%s hits %s", area.Name, target.Name)})
	t.sendCasts()
}

// walkThrough runs before a token follows a path.
func (t *Table) walkThrough(token *Token, path []step) {
	for _, area := range t.areas() {
		inside, enters, steps := area.covers(token.X, token.Y, token.Size), false, 0
		for _, s := range path {
			now := area.covers(s.x, s.y, token.Size)
			if now {
				steps++
				enters = enters || !inside
			}
			inside = now
		}
		if area.Effect.PerStep && steps > 0 || area.Effect.Enter && enters {
			t.touch(area, token, steps)
		}
	}
}

// moveAreas keeps an aura around the one who made it. Whoever it reaches while
// it moves is hit too.
func (t *Table) moveAreas() {
	for _, area := range t.areas() {
		caster := t.scene.Tokens[area.Caster]
		if area.Effect.Shape != "around" || caster == nil {
			continue
		}
		cells := cellKeys(newGround(t.scene.Map).cells(area.Effect.Aim, caster))
		if slices.Equal(cells, area.Cells) {
			continue
		}
		before := area
		area.Cells = cells
		t.scene.Map.Things = slices.Clone(t.scene.Map.Things)
		t.thing(area.ID).Cells = cells
		if area.Effect.Enter {
			for _, token := range t.scene.Tokens {
				if area.covers(token.X, token.Y, token.Size) && !before.covers(token.X, token.Y, token.Size) {
					t.touch(area, token, 0)
				}
			}
		}
	}
}

// areasAtEnd runs before a turn ends.
func (t *Table) areasAtEnd() { t.areasOnTurn("end") }

func (t *Table) areasOnTurn(when string) {
	token := t.scene.Tokens[t.scene.Combat.TurnOf]
	if token == nil {
		return
	}
	for _, area := range t.areas() {
		if area.Effect.When == when && area.covers(token.X, token.Y, token.Size) {
			t.touch(area, token, 0)
		}
	}
}

// areasAtStart runs when somebody's turn begins. A spell gets one round shorter
// on its caster's turn, or each round when the caster isn't in the fight.
func (t *Table) areasAtStart(newRound bool) {
	for _, area := range t.areas() {
		thing := t.thing(area.ID)
		thing.Hit = nil
		mine := area.Caster == t.scene.Combat.TurnOf || newRound && t.turnEntry(area.Caster) == nil
		if area.Rounds == 0 || !mine {
			continue
		}
		if thing.Rounds--; thing.Rounds == 0 {
			t.fadeArea(area)
		}
	}
	t.areasOnTurn("start")
	t.look()
}

// fadeArea takes an area off the map, and tells those who could see it.
func (t *Table) fadeArea(area Thing) {
	var seen []string
	for id := range t.room.People {
		view, _ := t.mapFor(&Player{personID: id, sceneID: t.homeOf(id, "").ID})["things"].([]Thing)
		if t.homeOf(id, "") == t.scene && slices.ContainsFunc(view, func(thing Thing) bool { return thing.ID == area.ID }) {
			seen = append(seen, id)
		}
	}
	t.scene.Map.Things = slices.DeleteFunc(slices.Clone(t.scene.Map.Things), func(thing Thing) bool { return thing.ID == area.ID })
	t.log(Entry{Kind: "health", Who: "DM", For: append([]string{}, seen...), Text: area.Name + " ends"})
	t.changed = true

	// Nothing left to concentrate on.
	if caster := t.scene.Tokens[area.Caster]; caster != nil && area.Effect.Concentration && slices.Contains(caster.Conditions, "concentrating") {
		caster.Conditions = slices.DeleteFunc(slices.Clone(caster.Conditions), func(c string) bool { return c == "concentrating" })
		t.tell("tokens", caster.ID, object{"conditions": caster.Conditions}, "")
	}
}

// endSpellsOf ends what somebody was concentrating on, on every map.
func (t *Table) endSpellsOf(token *Token) {
	if token == nil {
		return
	}
	for _, scene := range t.room.Scenes {
		t.in(scene, func() {
			ended := false
			for _, area := range t.areas() {
				if area.Caster == token.ID && area.Effect.Concentration {
					t.fadeArea(area)
					ended = true
				}
			}
			if ended {
				t.look()
			}
		})
	}
}

// endArea lets the DM, or the one who cast it, end a spell.
func (t *Table) endArea(m Message, from *Player) {
	thing := t.thing(m.ID)
	if thing == nil || thing.Kind != "area" || thing.Effect == nil || !t.canEndArea(from, *thing) {
		return
	}
	t.undoMap("end "+thing.Name, from)
	t.fadeArea(*thing)
	t.look()
}

func (t *Table) canEndArea(p *Player, area Thing) bool {
	caster := t.scene.Tokens[area.Caster]
	return p.dm || caster != nil && t.ownsToken(p, caster)
}

// describeAreas is a copy of the things on the map, with what each area does in
// words. Only the DM gets to know who made it and whom it has hit.
func (t *Table) describeAreas(p *Player, things []Thing) []Thing {
	list := append([]Thing{}, things...)
	for i := range list {
		area := &list[i]
		if area.Effect == nil {
			continue
		}
		if p.dm || area.Side == "party" {
			area.About = area.explain()
		}
		area.Mine = t.canEndArea(p, *area)
		area.Effect, area.Hit = nil, nil
		if !p.dm {
			area.Caster, area.Side = "", ""
		}
	}
	return list
}

func (thing Thing) explain() string {
	c := thing.Effect
	var parts []string
	what := strings.TrimSpace(c.Dice + " " + c.Kind)
	if c.Save != "" {
		what = strings.TrimSpace(what + " " + strings.ToUpper(c.Save[:1]) + c.Save[1:] + " save")
	}
	var when []string
	if c.PerStep {
		when = append(when, "for every 5 ft you walk in it")
	}
	if c.Enter {
		when = append(when, "when you enter it")
	}
	if c.When != "" {
		when = append(when, "when you "+c.When+" your turn in it")
	}
	if what != "" && len(when) > 0 {
		parts = append(parts, what+" "+strings.Join(when, " or "))
	}
	switch {
	case thing.Rounds == 1:
		parts = append(parts, "1 round left")
	case thing.Rounds >= 1200 && thing.Rounds < 9999: // a round is 6 seconds
		parts = append(parts, fmt.Sprintf("%d hours left", (thing.Rounds+599)/600))
	case thing.Rounds > 20 && thing.Rounds < 9999:
		parts = append(parts, fmt.Sprintf("%d minutes left", (thing.Rounds+9)/10))
	case thing.Rounds > 1 && thing.Rounds < 9999:
		parts = append(parts, fmt.Sprintf("%d rounds left", thing.Rounds))
	}
	if c.Concentration {
		parts = append(parts, "ends when the caster stops concentrating")
	}
	return strings.Join(parts, ", ")
}
