package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func cast(name string, level int, targets ...string) Message {
	return Message{Type: "cast", Token: "sam-token", Casting: Casting{Name: name, Level: level, Targets: targets, Aim: Aim{X: 5, Y: 1}}}
}

// monsterToken finds a monster's token by its name.
func monsterToken(table *Table, name string) *Token {
	for _, token := range table.scene.Tokens {
		if token.Name == name {
			return token
		}
	}
	return nil
}

func TestPlayersOnlyCastWhatTheyKnow(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	imp := monsterToken(table, "Imp").ID
	hero.ClassName = "Fighter"
	hero.Slots, hero.Known = make([]int, 9), []string{}
	for _, m := range []Message{cast("Fire Bolt", 0, imp), cast("Fireball", 3), cast("fireball ", 0)} {
		table.handle(m, sam)
		if got := heard(sam); len(table.casts) != 0 || !strings.Contains(got, "learned") {
			t.Errorf("a fighter without spells cast %s: %s", m.Casting.Name, got)
		}
	}
	table.handle(Message{Type: "learn", ID: "hero", Name: "Fire Bolt", On: true}, sam)
	table.handle(update("characters", "hero", `{"known":["Wish"],"slots":[9,9,9,9,9,9,9,9,9],"xp":355000,"level":20,"items":[{"id":"a","name":"Vorpal"}]}`), sam)
	if len(hero.Known) != 0 || hero.Slots[0] != 0 || hero.Level != 5 || hero.XP != 6500 || len(hero.Items) != 0 {
		t.Errorf("sam gave himself things: %+v", hero)
	}

	// As a wizard he gets slots, and may learn spells of his level.
	table.handle(update("characters", "hero", `{"className":"Wizard (Evoker)"}`), sam)
	if hero.Slots[0] != 4 || hero.Slots[2] != 2 || hero.Slots[3] != 0 {
		t.Errorf("slots of a level 5 wizard: %v", hero.Slots)
	}
	for _, name := range []string{"Fire Bolt", "Cure Wounds", "Wall of Fire", "Fireball"} {
		table.handle(Message{Type: "learn", ID: "hero", Name: name, On: true}, sam)
	}
	if got := strings.Join(hero.Known, ", "); got != "Fire Bolt, Fireball" {
		t.Errorf("he learned %s", got)
	}
	table.handle(Message{Type: "learn", ID: "hero", Name: "Cure Wounds", On: true}, dm)
	if len(hero.Known) != 3 {
		t.Error("the DM can give any spell")
	}

	// His own numbers don't count for a spell from the list.
	m := cast("Fireball", 3)
	m.Casting.Dice, m.Casting.DC, m.Casting.Size = "99d100", 40, 150
	table.handle(m, sam)
	if len(table.casts) != 1 || table.casts[0].Total > 48 {
		t.Fatalf("casts: %+v", table.casts)
	}
	table.handle(cast("Fireball", 1), sam)
	table.handle(cast("Fireball", 0), sam)
	if len(table.casts) != 1 || hero.SlotsUsed[2] != 1 {
		t.Error("a level 3 spell needs a level 3 slot")
	}
}

func TestSpellAttacks(t *testing.T) {
	table, _, sam, hero := castTable(t)
	hero.ClassName, hero.Known = "Wizard", []string{"Fire Bolt", "Magic Missile"}
	hero.Slots = []int{4, 0, 1, 0, 0, 0, 0, 0, 0}
	imp, slug := monsterToken(table, "Imp"), monsterToken(table, "Slug")
	table.handle(cast("Fire Bolt", 0, slug.ID), sam) // hidden, so he can't know about it
	if len(table.casts) != 0 {
		t.Fatal("he attacked something he can't see")
	}
	heard(sam)
	for range 40 {
		table.handle(cast("Fire Bolt", 0, imp.ID), sam)
	}
	if got := heard(sam); strings.Contains(got, "AC") || !strings.Contains(got, "1d20+13") {
		t.Errorf("sam heard: %s", got[:400])
	}
	for _, c := range table.casts {
		if amount := c.Targets[0].Amount; amount > 40 || strings.Contains(c.Targets[0].Why, "misses") != (amount == 0) {
			t.Errorf("%+v", c)
		}
	}
	table.casts = nil
	table.handle(cast("Magic Missile", 2, imp.ID), sam) // no level 2 slot
	table.handle(cast("Magic Missile", 1, imp.ID), sam)
	if len(table.casts) != 1 || table.casts[0].Targets[0].Amount != table.casts[0].Total || table.casts[0].Total < 6 || table.casts[0].Total > 15 {
		t.Errorf("magic missile: %+v", table.casts)
	}
}

func TestDownMeansDown(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.ClassName, hero.Known = "Cleric", []string{"Cure Wounds"}
	hero.carry(catalogue["potion of healing"])
	hurt := func(p *Player, amount int) {
		table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: amount}, p)
	}
	hurt(dm, 99)
	token := table.scene.Tokens["sam-token"]
	if hero.HP != 0 || strings.Join(token.Conditions, "") != "unconscious" {
		t.Fatalf("%d hit points, %v", hero.HP, token.Conditions)
	}
	hurt(sam, -5)
	table.handle(update("characters", "hero", `{"hp":10}`), sam)
	table.handle(Message{Type: "longRest", ID: "hero"}, sam)
	table.handle(cast("Cure Wounds", 3, "sam-token"), sam)
	table.handle(Message{Type: "useItem", ID: "hero", Item: hero.Items[0].ID}, sam)
	table.handle(update("tokens", "sam-token", `{"x":1}`), sam)
	table.handle(update("tokens", "sam-token", `{"conditions":[]}`), sam)
	if hero.HP != 0 || token.X != 0 || len(token.Conditions) != 1 || len(hero.Items) != 1 {
		t.Errorf("he got up by himself: %d hit points, %+v", hero.HP, token)
	}
	if len(table.room.Watch) != 7 {
		t.Errorf("%d lines for the DM, want 7: %+v", len(table.room.Watch), table.room.Watch)
	}
	for _, change := range table.room.Watch {
		if !change.Flag || change.Time == 0 || change.Who != "sam" && change.Who != sam.name {
			t.Errorf("%+v", change)
		}
	}
	if got := heard(sam); strings.Contains(got, `"watch"`) || strings.Contains(got, "at 0 hit points") {
		t.Error("sam can read the DM's list")
	}
	hurt(dm, -4)
	if hero.HP != 4 || len(token.Conditions) != 0 {
		t.Errorf("after help: %d, %v", hero.HP, token.Conditions)
	}
	hurt(sam, -2) // allowed, but written down
	if hero.HP != 6 || !strings.Contains(table.room.Watch[7].Text, "heals 2 by hand, from 4 to 6") {
		t.Errorf("%d %+v", hero.HP, table.room.Watch[7:])
	}
}

func TestTypingBecomesOneLine(t *testing.T) {
	table, _, sam, _ := castTable(t)
	for _, hp := range []string{"1", "12", "123"} {
		table.handle(update("characters", "hero", `{"maxHp":`+hp+`}`), sam)
	}
	if list := table.room.Watch; len(list) != 1 || list[0].Text != "maximum hit points 10 → 123" {
		t.Errorf("%+v", list)
	}
}

func TestPotions(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	table.handle(Message{Type: "addItem", ID: "hero", Name: "Potion of Healing", Count: 2}, sam)
	table.handle(Message{Type: "addItem", ID: "hero", Name: "Potion of Healing", Count: 1}, sam)
	table.handle(Message{Type: "addItem", ID: "hero", Name: "Sam's brew", Count: 1, Fields: json.RawMessage(`{"heal":"99d99","kind":"Potion","uses":true}`)}, sam)
	if len(hero.Items) != 2 || hero.Items[0].Count != 3 || hero.Items[1].Heal != "" {
		t.Fatalf("%+v", hero.Items)
	}
	hero.MaxHP, hero.HP = 50, 5
	table.handle(Message{Type: "startCombat"}, dm)
	table.scene.Combat.TurnOf = "sam-token"
	drink := Message{Type: "useItem", ID: "hero", Item: hero.Items[0].ID}
	table.handle(drink, sam)
	if hero.HP < 9 || hero.HP > 15 || hero.Items[0].Count != 2 || !table.turnEntry("sam-token").UsedBonus {
		t.Errorf("%d hit points, %d left", hero.HP, hero.Items[0].Count)
	}
	table.handle(drink, sam) // his bonus action is gone
	if hero.Items[0].Count != 2 {
		t.Error("he drank two in one turn")
	}
	table.handle(Message{Type: "endCombat"}, dm)

	// Somebody next to a friend who is down can pour one in.
	friend := newCharacter()
	friend.ID, friend.Name, friend.OwnerID, friend.HP = "friend", "Bo", "alex", 0
	friend.tidy()
	table.room.Characters["friend"] = &friend
	bo := &Token{ID: "bo", CharacterID: "friend", X: 3, Y: 0, Size: 1, Conditions: []string{"unconscious"}}
	table.scene.Tokens["bo"] = bo
	drink.To = "bo"
	table.handle(drink, sam)
	if friend.HP != 0 {
		t.Error("too far away")
	}
	bo.X = 1
	table.handle(drink, sam)
	table.handle(drink, sam)
	if friend.HP < 8 || len(hero.Items) != 1 || len(bo.Conditions) != 0 {
		t.Errorf("Bo has %d hit points, sam still has %+v", friend.HP, hero.Items)
	}
	table.handle(Message{Type: "giveItem", ID: "hero", Item: hero.Items[0].ID, To: "friend", Count: 1}, sam)
	if len(hero.Items) != 0 || len(friend.Items) != 1 {
		t.Error("the gift got lost")
	}
}

func TestScrollsAndFlasks(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.Known, hero.Slots = []string{}, make([]int, 9)
	imp := monsterToken(table, "Imp")
	imp.X = 3
	table.handle(Message{Type: "addItem", ID: "hero", Name: "scroll of fireball", Count: 1}, dm)
	table.handle(Message{Type: "addItem", ID: "hero", Name: "Acid", Count: 1}, dm)
	read := cast("", 0)
	read.Casting.Item = hero.Items[0].ID
	throw := cast("", 0, imp.ID)
	throw.Casting.Item = hero.Items[1].ID
	table.handle(read, sam)
	table.handle(read, sam)
	table.handle(throw, sam)
	table.handle(throw, sam)
	if len(table.casts) != 2 || len(hero.Items) != 0 || table.casts[1].Kind != "acid" {
		t.Errorf("%+v, still has %+v", table.casts, hero.Items)
	}
}

func TestExperience(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.Level, hero.XP, hero.ClassName, hero.MaxHP, hero.HP = 1, 0, "Wizard", 6, 6
	imp := table.room.Monsters[monsterToken(table, "Imp").MonsterID]
	imp.CR = "2"
	hit := func(amount int) {
		table.handle(Message{Type: "hurt", Collection: "monsters", IDs: []string{imp.ID}, Value: amount}, dm)
	}
	hit(100)
	if len(table.room.Slain) != 1 || table.room.Slain[0].XP != 450 {
		t.Fatalf("%+v", table.room.Slain)
	}
	hit(-5)
	if len(table.room.Slain) != 0 {
		t.Error("it got up again")
	}
	hit(100)
	table.handle(Message{Type: "remove", Collection: "tokens", ID: monsterToken(table, "Imp").ID}, dm)
	give := Message{Type: "giveXP", IDs: []string{"hero"}, Value: 50}
	table.handle(Message{Type: "levelUp", ID: "hero"}, sam)
	table.handle(give, sam)
	if hero.XP != 0 || hero.Level != 1 {
		t.Error("sam helped himself")
	}
	table.handle(give, dm)
	if hero.XP != 500 || len(table.room.Slain) != 0 || !strings.Contains(heard(sam), "can level up") {
		t.Errorf("%d XP", hero.XP)
	}
	table.handle(Message{Type: "levelUp", ID: "hero"}, sam)
	table.handle(Message{Type: "levelUp", ID: "hero"}, sam)
	if hero.Level != 2 || hero.MaxHP != 10 || hero.Slots[0] != 3 {
		t.Errorf("level %d, %d hit points, slots %v", hero.Level, hero.MaxHP, hero.Slots)
	}

	table.handle(Message{Type: "setStartLevel", Value: 4, On: true}, dm)
	table.handle(Message{Type: "add", Collection: "characters", Fields: json.RawMessage(`{"level":20,"xp":999999,"known":["Wish"]}`)}, sam)
	if hero.Level != 4 || hero.XP != 2700 {
		t.Errorf("level %d with %d XP", hero.Level, hero.XP)
	}
	for id, c := range table.room.Characters {
		if id != "hero" && (c.Level != 4 || c.XP != 2700 || len(c.Known) != 0) {
			t.Errorf("a new character starts as %+v", c)
		}
	}
	table.handle(Message{Type: "undo"}, dm)
	if hero.Level != 2 || hero.XP != 500 {
		t.Errorf("undo: level %d with %d XP", hero.Level, hero.XP)
	}
}

func TestLastingSpells(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.ClassName, hero.Known = "Druid", []string{"Moonbeam", "Fireball", "Spike Growth"}
	hero.Slots = []int{0, 9, 9, 0, 0, 0, 0, 0, 0}
	imp := monsterToken(table, "Imp")
	areas := func() (names []string) {
		for _, thing := range table.scene.Map.Things {
			names = append(names, thing.Name)
		}
		return
	}
	// An explosion is over at once, whatever the browser says.
	boom := cast("Fireball", 3)
	boom.Casting.Stays = true
	table.handle(boom, sam)
	if len(areas()) != 0 {
		t.Error("the fireball stays")
	}
	table.handle(cast("Moonbeam", 2), sam)
	if len(areas()) != 1 || !strings.Contains(heard(sam), "2d10 radiant Con save when you enter it or when you end your turn in it, 10 rounds left") {
		t.Fatalf("%v", areas())
	}

	table.handle(Message{Type: "startCombat"}, dm)
	combat := table.scene.Combat
	combat.TurnOf = imp.ID
	table.casts = nil
	next := func() { table.handle(Message{Type: "nextTurn", ID: combat.TurnOf}, dm) }
	table.scene.Map.Things[0].Hit = nil
	next() // the imp ends its turn inside
	if len(table.casts) != 1 || table.casts[0].Total < 2 || table.casts[0].Total > 20 {
		t.Errorf("%+v", table.casts)
	}
	for combat.TurnOf != imp.ID {
		next()
	}
	table.casts = nil
	table.handle(update("tokens", imp.ID, `{"x":3,"y":3}`), dm)
	table.handle(update("tokens", imp.ID, `{"x":4,"y":1}`), dm)
	if len(table.casts) != 1 {
		t.Errorf("walking in: %d casts", len(table.casts))
	}
	next()
	if len(table.casts) != 1 {
		t.Error("it was hit twice in one turn")
	}
	left := table.scene.Map.Things[0].Rounds
	for range 3 * 12 {
		next()
	}
	if len(areas()) != 0 || left > 10 || len(table.scene.Tokens["sam-token"].Conditions) != 0 {
		t.Errorf("after a minute: %v, %v", areas(), table.scene.Tokens["sam-token"].Conditions)
	}
	table.handle(Message{Type: "endCombat"}, dm)

	// Only one spell to concentrate on, and none when you're down.
	table.handle(cast("Moonbeam", 2), sam)
	table.handle(cast("Spike Growth", 2), sam)
	if got := strings.Join(areas(), ","); got != "Spike Growth" {
		t.Errorf("areas: %s", got)
	}
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: 99}, dm)
	if len(areas()) != 0 {
		t.Error("sam is out, and his spell goes on")
	}
}

func TestAurasMoveAlong(t *testing.T) {
	table, _, sam, hero := castTable(t)
	hero.ClassName, hero.Known = "Cleric", []string{"Spirit Guardians"}
	imp := monsterToken(table, "Imp")
	table.handle(cast("Spirit Guardians", 3), sam)
	if len(table.scene.Map.Things) != 1 || len(table.casts) != 0 {
		t.Fatalf("%d areas, %d casts", len(table.scene.Map.Things), len(table.casts))
	}
	heard(sam)
	table.handle(update("tokens", "sam-token", `{"x":2,"y":1}`), sam)
	if len(table.casts) != 1 || table.casts[0].Targets[0].Token != imp.ID {
		t.Errorf("the imp should be hit: %+v", table.casts)
	}
	if got := heard(sam); strings.Contains(got, "Slug") || strings.Contains(got, `"hit":[`) || strings.Contains(got, `"dc"`) {
		t.Errorf("sam knows too much: %s", got)
	}
}
