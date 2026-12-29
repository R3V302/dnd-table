package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func drawCells(table *Table, a Aim, caster *Token) string {
	g := newGround(table.scene.Map)
	inside := map[step]bool{}
	for _, s := range g.cells(a, caster) {
		inside[s] = true
	}
	var lines []string
	for y := range g.rows {
		line := ""
		for x := range g.cols {
			switch {
			case inside[step{x, y}]:
				line += "x"
			case g.isOpen(x, y):
				line += "."
			default:
				line += "#"
			}
		}
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n")
}

func TestShapes(t *testing.T) {
	open := []string{"........", "........", "........", "........", "........", "........", "........"}
	table := drawTable(open...)
	caster := &Token{X: 0, Y: 3, Size: 1}
	for name, c := range map[string]struct {
		aim  Aim
		want string
	}{
		"circle": {Aim{Shape: "circle", Size: 10, Range: 60, X: 4, Y: 3}, "........\n...xx...\n..xxxx..\n..xxxx..\n...xx...\n........\n........"},
		"cube":   {Aim{Shape: "cube", Size: 15, Range: 60, X: 4, Y: 3}, "........\n........\n...xxx..\n...xxx..\n...xxx..\n........\n........"},
		"line":   {Aim{Shape: "line", Size: 30, Width: 5, X: 7, Y: 3}, "........\n........\n........\n.xxxxxx.\n........\n........\n........"},
		"cone":   {Aim{Shape: "cone", Size: 15, X: 7, Y: 3}, "........\n........\n..xx....\n.xxx....\n..xx....\n........\n........"},
		"around": {Aim{Shape: "around", Size: 5, X: 7, Y: 3}, "........\n........\nxx......\n.x......\nxx......\n........\n........"},
		"block":  {Aim{Shape: "cube", Size: 15, X: 7, Y: 3}, "........\n........\n.xxx....\n.xxx....\n.xxx....\n........\n........"},
	} {
		if got := drawCells(table, c.aim, caster); got != c.want {
			t.Errorf("%s:\n%s\nwant:\n%s", name, got, c.want)
		}
	}
}

func TestWallsStopAreas(t *testing.T) {
	table := drawTable("....#...", "....#...", "....#...", "....#...")
	if got := drawCells(table, Aim{Shape: "circle", Size: 20, Range: 60, X: 3, Y: 2}, nil); strings.Contains(strings.Split(got, "\n")[1][5:], "x") {
		t.Errorf("the area goes through the wall:\n%s", got)
	}
}

func castTable(t *testing.T) (table *Table, dm, sam *Player, hero *Character) {
	table = drawTable("S.......", "........", "........", "........")
	table.scene.Map.Vision = false
	hero = table.room.Characters["hero"]
	hero.Name = "Mira"
	hero.Slots = []int{0, 0, 1, 0, 0, 0, 0, 0, 0}
	hero.Known, hero.Int, hero.Level = []string{"Fireball"}, 30, 5
	hero.tidy()
	dm, sam = sit(table, ""), sit(table, "sam")
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Imp","maxHp":100,"traits":"Saves: Dex +50\nResists: cold"}`), X: 5, Y: 1, Count: 1}, dm)
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Slug","maxHp":100,"dex":1,"traits":"Immune to: acid, fire"}`), X: 6, Y: 1, Count: 1, On: true}, dm)
	heard(sam)
	return
}

func fireball() Message {
	return Message{Type: "cast", Token: "sam-token", Casting: Casting{
		Aim:  Aim{Shape: "circle", Size: 20, Range: 150, X: 6, Y: 2},
		Name: "Fireball", Level: 3, Dice: "8d6", Kind: "fire", Save: "dex", Half: true, DC: 25,
	}}
}

func TestCasting(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	table.handle(fireball(), sam)
	if len(table.casts) != 1 || hero.SlotsUsed[2] != 1 {
		t.Fatalf("%d casts, slots used %v", len(table.casts), hero.SlotsUsed)
	}
	cast := table.casts[0]
	amounts := map[string]int{}
	for _, target := range cast.Targets {
		amounts[target.Token] = target.Amount
		switch target.Name {
		case "Imp":
			if target.Amount != cast.Total/2 {
				t.Errorf("the imp saved, and takes %d of %d", target.Amount, cast.Total)
			}
		case "Slug":
			if target.Amount != 0 {
				t.Errorf("the slug is immune, and takes %d", target.Amount)
			}
		default:
			t.Errorf("%s is not in the area", target.Name)
		}
	}
	if len(cast.Targets) != 2 {
		t.Errorf("%d targets, want 2", len(cast.Targets))
	}
	if got := heard(sam); strings.Contains(got, "Slug") || strings.Contains(got, `"casts"`) || !strings.Contains(got, "Fireball") {
		t.Errorf("sam heard:\n%s", got)
	}
	for _, monster := range table.room.Monsters {
		if monster.HP != 100 {
			t.Error("damage before the DM agreed")
		}
	}
	table.handle(Message{Type: "settleCast", ID: cast.ID, On: true, Amounts: amounts}, sam) // not his call
	if len(table.casts) != 1 {
		t.Fatal("sam settled it himself")
	}
	table.handle(Message{Type: "settleCast", ID: cast.ID, On: true, Amounts: amounts}, dm)
	hurt := 0
	for _, monster := range table.room.Monsters {
		hurt += 100 - monster.HP
	}
	if hurt != cast.Total/2 || len(table.casts) != 0 {
		t.Errorf("the monsters lost %d, want %d", hurt, cast.Total/2)
	}

	// No slot, no spell.
	table.handle(fireball(), sam)
	if len(table.casts) != 0 {
		t.Error("sam cast without a slot")
	}
}

func TestCastingTakesYourAction(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	table.handle(Message{Type: "startCombat"}, dm)
	for _, entry := range table.scene.Combat.Order {
		if entry.TokenID != "sam-token" {
			table.scene.Combat.TurnOf = entry.TokenID
		}
	}
	table.handle(fireball(), sam)
	if hero.SlotsUsed[2] != 0 {
		t.Error("sam lost a slot on somebody else's turn")
	}
	table.scene.Combat.TurnOf = "sam-token"
	table.handle(fireball(), sam)
	if !table.turnEntry("sam-token").UsedAction || len(table.casts) != 1 {
		t.Error("the spell should take his action")
	}
}

func TestAimingDoesNotGiveSecretsAway(t *testing.T) {
	table, _, sam, _ := castTable(t)
	aim := fireball()
	aim.Type = "aim"
	table.handle(aim, sam)
	got := heard(sam)
	for id, token := range table.scene.Tokens {
		if token.Hidden && strings.Contains(got, id) {
			t.Error("sam knows about the hidden slug")
		}
	}
	if !strings.Contains(got, `"reaches":true`) {
		t.Errorf("sam should be able to cast here: %s", got)
	}
}

func TestConditions(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.HP, hero.MaxHP = 99, 99
	table.handle(update("tokens", "sam-token", `{"conditions":["prone","concentrating","silly"]}`), sam)
	token := table.scene.Tokens["sam-token"]
	if len(token.Conditions) != 2 {
		t.Errorf("sam is %v", token.Conditions)
	}
	heard(sam)
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: 44}, dm)
	if got := heard(sam); !strings.Contains(got, "DC 22") {
		t.Errorf("no reminder to concentrate:\n%s", got)
	}
	table.handle(update("tokens", "sam-token", `{"conditions":["grappled"]}`), sam)
	if table.speedOf(token) != 0 {
		t.Error("sam is grappled and still moves")
	}
}

func TestTheSpellListWorks(t *testing.T) {
	data, err := os.ReadFile("web/spells.json")
	if err != nil {
		t.Fatal(err)
	}
	var list []Spell
	if err := json.Unmarshal(data, &list); err != nil {
		t.Fatal(err)
	}
	for _, spell := range list {
		aim := spell.Aim
		if aim.tidy(Map{Cols: 30, Rows: 19}); aim.Shape != spell.Shape || aim.hasCells() && aim.Size != spell.Size {
			t.Errorf("%s has a strange area: %+v", spell.Name, spell.Aim)
		}
		if spell.Dice != "" {
			if _, err := parseAmount(spell.Dice); err != nil {
				t.Errorf("%s has strange dice: %s", spell.Name, spell.Dice)
			}
		}
	}
}
