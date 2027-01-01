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

	Targets []string `json:"targets,omitempty"` // tokens, for the shape "one"
	Item    string   `json:"item,omitempty"`    // a scroll or a flask to use up

	Attack  bool   `json:"attack,omitempty"` // roll to hit
	Heal    bool   `json:"heal,omitempty"`
	Rays    int    `json:"rays,omitempty"`    // several small attacks, such as Scorching Ray
	Rounds  int    `json:"rounds,omitempty"`  // how long it stays, 0 for until somebody ends it
	When    string `json:"when,omitempty"`    // it works at the "start" or "end" of a turn inside
	Enter   bool   `json:"enter,omitempty"`   // and on whoever enters it
	Spare   bool   `json:"spare,omitempty"`   // the caster's friends are safe
	PerStep bool   `json:"perStep,omitempty"` // it hurts for every square you walk
	Quiet   bool   `json:"quiet,omitempty"`   // nothing happens yet when it's cast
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
	if !a.hasCells() {
		reaches := true
		hits := []string{}
		for _, id := range m.Casting.Targets {
			if token := t.scene.Tokens[id]; token != nil && t.canSeeToken(from, token) {
				hits = append(hits, id)
				reaches = reaches && (from.dm || ground.reachesToken(a, caster, token))
			}
		}
		from.sendObject(object{"type": "aimed", "x": m.Casting.X, "y": m.Casting.Y, "cells": []string{}, "hits": hits, "reaches": reaches})
		return
	}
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

// checkCasting works out what a casting really does. The DM's numbers count as
// they are. For players, the spell list and the sheet decide, so nobody can cast
// what they haven't learned. The last answer says what is wrong, if anything.
func (t *Table) checkCasting(m Message, from *Player, c *Character) (casting Casting, time string, problem string) {
	casting, time = m.Casting, "action"
	name, count := casting.Name, max(1, len(casting.Targets))
	free := false // no spell slot needed

	if casting.Item != "" {
		if c == nil || c.item(casting.Item) == nil {
			return casting, time, "You don’t have that any more."
		}
		item := *c.item(casting.Item)
		if item.Dice != "" { // a flask to throw
			casting = Casting{
				Aim: Aim{Shape: "one", Range: 20}, Name: item.Name, Dice: item.Dice, Kind: item.Damage, Save: "dex",
				DC: 8 + proficiency(c.Level) + modifier(c.Dex), Targets: casting.Targets, Item: item.ID,
			}
			if count > 1 {
				return casting, time, "Choose one target."
			}
			return casting, time, ""
		}
		if name, free = strings.CutPrefix(item.Name, scroll); !free {
			return casting, time, "You can’t cast with that."
		}
	}

	spell, listed := spellNamed(name)
	if !listed {
		// Your own area: a breath, a flask of oil, a trap. The DM decides about it.
		casting.Attack, casting.Heal, casting.Rays, casting.Item = false, false, 0, ""
		casting.Spare, casting.PerStep, casting.Quiet, casting.Concentration = false, false, false, false
		if !casting.hasCells() {
			casting.Shape = "circle"
		}
		casting.Rounds = clamp(casting.Rounds, 0, 9999)
		casting.When, casting.Enter = "end", true
		if !from.dm {
			casting.Level = 0
		}
		return casting, time, ""
	}

	time = spell.Time
	if from.dm && !free {
		// What isn't on the form comes from the list.
		casting.Name, casting.Attack, casting.Heal, casting.Rays = spell.Name, spell.Attack, spell.Heal, spell.Rays
		casting.Rounds, casting.When, casting.Enter = spell.Rounds, spell.When, spell.Enter
		casting.Spare, casting.PerStep, casting.Quiet = spell.Spare, spell.PerStep, spell.Quiet
		casting.Concentration, casting.Stays = spell.Concentration, spell.Stays && casting.Stays && casting.hasCells()
		if casting.Shape == "one" && count > 20 {
			return casting, time, "That is too many targets."
		}
		if spell.Rays > 0 {
			level := 1
			if c != nil {
				level = c.Level
			}
			casting.Rays = spell.rays(casting.Level, level)
		}
		return casting, time, ""
	}
	if c == nil {
		return casting, time, "Put your character on the map first."
	}
	if !free && !slices.Contains(c.Known, spell.Name) {
		return casting, time, "You haven’t learned " + spell.Name + ". Choose your spells on your sheet."
	}

	slot := clamp(m.Casting.Level, 0, 9)
	switch {
	case free || spell.Level == 0:
		slot = spell.Level
	case slot == 0 && spell.Ritual && !t.isFighting(c.ID):
		free, slot = true, spell.Level // as a ritual, it takes no slot
	case slot < spell.Level:
		return casting, time, fmt.Sprintf("%s takes a level %d spell slot.", spell.Name, spell.Level)
	case classOf(c.ClassName) != nil && classOf(c.ClassName).Name == "Warlock" && slot > 5 && slot != spell.Level:
		return casting, time, "A warlock can’t use that for a lower spell."
	}
	aim := m.Casting.Aim
	casting = spell.Casting
	casting.X, casting.Y, casting.Targets, casting.Item = aim.X, aim.Y, m.Casting.Targets, m.Casting.Item
	casting.DC = c.spellDC()
	casting.Dice = spell.diceFor(slot, c)
	casting.Rays = spell.rays(slot, c.Level)
	if casting.Level = slot; free {
		casting.Level = 0
	}
	most := max(1, spell.Many)
	if spell.MoreMany {
		most += slot - spell.Level
	}
	if spell.MoreRays || spell.Name == "Eldritch Blast" {
		most = casting.Rays
	}
	if count > most {
		return casting, time, fmt.Sprintf("You can choose at most %d.", most)
	}
	return casting, time, ""
}

// diceFor is the damage or healing with this slot, for this character.
func (s Spell) diceFor(slot int, c *Character) string {
	dice, err := parseAmount(s.Dice)
	if err != nil {
		return ""
	}
	if s.Scales && s.Rays == 0 {
		dice = Dice{}.plus(dice, cantripPower(c.Level))
	}
	if up, err := parseAmount(s.Up); err == nil && slot > s.Level {
		dice = dice.plus(up, slot-s.Level)
	}
	if s.AddMod {
		dice.bonus += c.castingModifier()
	}
	return dice.String()
}

func (s Spell) rays(slot, level int) int {
	switch {
	case s.Rays == 0:
		return 0
	case s.MoreRays:
		return s.Rays + max(0, slot-s.Level)
	}
	return cantripPower(level) // Eldritch Blast
}

// cantripPower: cantrips get stronger at level 5, 11 and 17.
func cantripPower(level int) int {
	switch {
	case level >= 17:
		return 4
	case level >= 11:
		return 3
	case level >= 5:
		return 2
	}
	return 1
}

func (t *Table) cast(m Message, from *Player) {
	caster := t.casterOf(m, from)
	var character *Character
	if caster != nil {
		character = t.room.Characters[caster.CharacterID]
	}
	if t.isDown(from, character, "cast "+shorten(m.Casting.Name, 60)) {
		return
	}
	c, time, problem := t.checkCasting(m, from, character)
	if problem != "" {
		t.note(from, problem)
		return
	}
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
	if !from.dm && c.Stays {
		count := 0
		for _, area := range t.areas() {
			if area.Caster == caster.ID {
				count++
			}
		}
		if count >= maxAreasEach {
			t.note(from, "You have too many areas on the map. End one first.")
			return
		}
	}
	ground := newGround(t.scene.Map)
	if c.hasCells() && !from.dm && !ground.reaches(c.Aim, caster) {
		t.note(from, "That is too far away, or something is in between.")
		return
	}
	var chosen []*Token
	if c.Shape == "one" {
		for _, id := range c.Targets {
			token := t.scene.Tokens[id]
			if token == nil || !t.canSeeToken(from, token) || slices.Contains(chosen, token) {
				continue
			}
			if !from.dm && !ground.reachesToken(c.Aim, caster, token) {
				t.note(from, t.nameFor(from, token)+" is too far away, or something is in between.")
				return
			}
			chosen = append(chosen, token)
		}
		if len(chosen) == 0 {
			t.note(from, "Choose a target first.")
			return
		}
	}
	var dice Dice
	if c.Dice != "" {
		var err error
		if dice, err = parseAmount(c.Dice); err != nil {
			t.note(from, "Write the damage like 8d6 or 2d8+3.")
			return
		}
		low, high := dice.limits()
		// A critical hit has twice the dice.
		if m.Real = m.Real && c.Rays <= 1 && len(dice.groups) > 0; m.Real && (m.Value < low || m.Value > high*2) {
			return
		}
	} else {
		m.Real = false
	}
	if character != nil && c.Level > 0 && character.SlotsUsed[c.Level-1] >= character.Slots[c.Level-1] {
		t.note(from, fmt.Sprintf("You have no level %d spell slots left.", c.Level))
		return
	}
	if caster != nil && !from.dm {
		switch time {
		case "reaction": // on anybody's turn
		case "long":
			if t.turnEntry(caster.ID) != nil {
				t.note(from, c.Name+" takes too long to cast in a fight.")
				return
			}
		default:
			with := "action"
			if time == "bonus" || m.With == "bonus" {
				with = "bonus"
			}
			if !t.pay(caster, with, from) {
				t.note(from, "You can’t do that now. Wait for your turn, or check what you have left.")
				return
			}
		}
	}
	if character != nil && c.Level > 0 {
		character.SlotsUsed[c.Level-1]++
		t.tell("characters", character.ID, object{"slotsUsed": character.SlotsUsed}, "")
	}
	if character != nil && c.Item != "" {
		character.spend(c.Item, 1)
		t.tellItems(character)
	}
	if caster != nil && c.Concentration {
		t.endSpellsOf(caster) // only one at a time
		caster.Conditions = onlyFrom(conditions, append(slices.Clone(caster.Conditions), "concentrating"))
		t.tell("tokens", caster.ID, object{"conditions": caster.Conditions}, "")
	}

	who := from.name
	if caster != nil {
		who = t.nameFor(from, caster)
	}
	entry := Entry{Kind: "health", Who: from.name, Text: fmt.Sprintf("%s casts %s", who, c.Name), ByDM: from.dm}
	if c.Item != "" {
		entry.Text = fmt.Sprintf("%s uses %s", who, c.Name)
	}
	if caster != nil {
		entry.For = t.audience(caster)
	}
	cells := ground.cells(c.Aim, caster)
	cast := Cast{ID: newID(), SceneID: t.scene.ID, Title: who + ": " + c.Name, Kind: c.Kind}
	if c.hasCells() {
		chosen = t.tokensIn(cells, t.unhurtCaster(c.Aim, caster))
	}

	switch {
	case c.Quiet || c.Dice == "" && c.Save == "" && !c.Attack:
		t.log(entry)
	case c.Attack:
		cast.Targets, cast.Total = t.attackRolls(c, dice, chosen, m, entry, who)
	default:
		if c.Dice != "" {
			// Roll once for everybody, as the rules say.
			all := dice
			if c.Rays > 1 {
				all = Dice{}.plus(dice, c.Rays)
			}
			var sum int
			entry.Kind, entry.Text = "roll", who+": "+c.Name
			if m.Real {
				sum = m.Value
				entry.Faces, entry.Real = []int{sum}, true
			} else {
				entry.Faces, sum = all.roll()
			}
			entry.Dice, entry.Bonus = all.String(), all.bonus
			entry.Total = max(0, sum+all.bonus)
		}
		t.log(entry)
		cast.Total = entry.Total
		for i, token := range chosen {
			// Spirit Guardians spares your friends, and Mass Healing Word is for them.
			if caster != nil && c.Heal && c.hasCells() && t.sideOf(token) != t.sideOf(caster) {
				continue
			}
			if caster != nil && c.Spare && t.spares(t.sideOf(caster), token) {
				continue
			}
			amount := entry.Total
			if c.Rays > 1 { // darts, shared out between the targets
				amount = amount / c.Rays * share(c.Rays, len(chosen), i)
				if i == 0 {
					amount += entry.Total % c.Rays
				}
			}
			if c.Heal {
				t.changeTokenHP(token, -amount, from)
				continue
			}
			cast.Targets = append(cast.Targets, t.saveAgainst(c, amount, token))
		}
	}
	if len(cast.Targets) > 0 {
		t.addCast(cast)
	}
	if c.Stays && c.hasCells() {
		t.leaveArea(c, caster, cells)
	}
	t.changed = true
	t.look()
	t.sendCasts()
}

// share: how many of the rays go to one target.
func share(rays, targets, i int) int {
	count := rays / targets
	if i < rays%targets {
		count++
	}
	return count
}

func (t *Table) addCast(cast Cast) {
	t.casts = append(slices.Clone(t.casts), cast)
	if len(t.casts) > maxCasts {
		t.casts = t.casts[1:]
	}
}

// attackRolls rolls to hit for each target, or for each ray. Everybody hears
// the roll, but only the DM hears if it hits, because that gives away the
// Armour Class.
func (t *Table) attackRolls(c Casting, dice Dice, chosen []*Token, m Message, entry Entry, who string) (targets []Target, total int) {
	bonus := c.DC - 8 // a spell attack uses the same numbers as the save DC
	entry.Kind, entry.Dice, entry.Bonus = "roll", fmt.Sprintf("1d20%+d", bonus), bonus
	for i, token := range chosen {
		target := Target{Token: token.ID, Name: token.Name}
		armour := 10
		if character := t.room.Characters[token.CharacterID]; character != nil {
			target.Name, armour = character.Name, character.AC
		} else if monster := t.room.Monsters[token.MonsterID]; monster != nil {
			armour = monster.AC
		}
		var notes []string
		for range max(1, share(max(c.Rays, len(chosen)), len(chosen), i)) {
			_, shown := Dice{groups: []diceGroup{{1, 20, false}}}.roll()
			if entry.Real = m.Real && m.Hit >= 1 && m.Hit <= 20; entry.Real {
				shown = m.Hit
			}
			entry.Text = fmt.Sprintf("%s: %s at %s", who, c.Name, target.Name)
			entry.Faces, entry.Total, entry.Natural = []int{shown}, shown+bonus, 0
			if shown == 20 || shown == 1 {
				entry.Natural = shown
			}
			roll := entry
			if heard := t.audience(token); roll.For != nil { // it has the target's name in it
				roll.For = slices.DeleteFunc(slices.Clone(entry.For), func(id string) bool { return !slices.Contains(heard, id) })
			}
			t.log(roll)

			hit := shown == 20 || shown != 1 && shown+bonus >= armour
			if !hit {
				notes = append(notes, fmt.Sprintf("%d misses AC %d", shown+bonus, armour))
				continue
			}
			damage := dice
			word := "hits"
			if shown == 20 {
				word = "is a critical hit on"
				damage.groups = Dice{}.plus(Dice{groups: dice.groups}, 2).groups
			}
			_, sum := damage.roll()
			if m.Real {
				sum = m.Value
			}
			notes = append(notes, fmt.Sprintf("%d %s AC %d", shown+bonus, word, armour))
			target.Amount += max(0, sum+damage.bonus)
		}
		target.Why = strings.Join(notes, ", ")
		total += target.Amount
		t.resist(c.Kind, &target, token)
		targets = append(targets, target)
	}
	return targets, total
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
	target.Why = strings.Join(notes, ", ")
	t.resist(c.Kind, &target, token)
	return target
}

// resist changes the damage for monsters that are immune to it, and so on.
func (t *Table) resist(kind string, target *Target, token *Token) {
	monster := t.room.Monsters[token.MonsterID]
	if monster == nil || kind == "" || target.Amount == 0 {
		return
	}
	note := ""
	switch {
	case monster.lists("Immune to", kind):
		target.Amount, note = 0, "immune to "+kind
	case monster.lists("Resists", kind):
		target.Amount, note = target.Amount/2, "resists "+kind
	case monster.lists("Vulnerable to", kind):
		target.Amount, note = target.Amount*2, "vulnerable to "+kind
	}
	if note != "" {
		target.Why = strings.TrimPrefix(target.Why+", "+note, ", ")
	}
}

func (t *Table) saveBonus(ability string, c *Character, m *Monster) int {
	if c != nil {
		bonus := modifier(c.score(ability))
		if slices.Contains(c.Saves, ability) {
			bonus += proficiency(c.Level)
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
				t.changeTokenHP(token, amount, from)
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
