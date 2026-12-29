package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// drawTable makes a table from a drawing. "#" is rock and everything else is
// open. "S" is Sam's character and "g" is a goblin.
func drawTable(drawing ...string) *Table {
	table, _ := testTable()
	table.scene.Tokens = map[string]*Token{}
	table.room.Characters["hero"].OwnerID = "sam"
	table.scene.Map = Map{Cols: len(drawing[0]), Rows: len(drawing), Vision: true}
	for y, row := range drawing {
		for x, letter := range row {
			if letter != '#' {
				table.scene.Map.Floor = append(table.scene.Map.Floor, string(rune('0'+x))+","+string(rune('0'+y)))
			}
			switch letter {
			case 'S':
				table.scene.Tokens["sam-token"] = &Token{ID: "sam-token", CharacterID: "hero", X: x, Y: y, Size: 1}
			case 'g':
				table.scene.Tokens["goblin"] = &Token{ID: "goblin", Name: "Goblin", X: x, Y: y, Size: 1}
			}
		}
	}
	return table
}

func sightOf(table *Table) string {
	table.updateSights()
	return strings.Join(table.scene.sights["sam"].rows(), "\n")
}

func TestDarkvisionStopsAtWalls(t *testing.T) {
	table := drawTable(
		"#######",
		"#S.#..#",
		"#..#.g#",
		"#######")
	table.room.Characters["hero"].Darkvision = true
	want := "2222000\n2222000\n2222000\n2222000"
	if got := sightOf(table); got != want {
		t.Errorf("sam sees:\n%s\nwant:\n%s", got, want)
	}
}

func TestInTheDarkYouOnlySeeNextToYou(t *testing.T) {
	table := drawTable("S.......g")
	table.scene.Map.Rows = 1
	if got := sightOf(table); got != "220000000" {
		t.Errorf("without light, sam sees %s", got)
	}
	table.room.Characters["hero"].Light = true
	if got := sightOf(table); got != "333332222" {
		t.Errorf("with a torch, sam sees %s", got)
	}
}

func TestMonstersInTheDarkStaySecret(t *testing.T) {
	table := drawTable(
		"#########",
		"#S..#..g#",
		"#.......#",
		"#########")
	table.room.Characters["hero"].Light = true
	dm, sam := sit(table, ""), sit(table, "sam")
	if got := heard(sam); strings.Contains(got, "oblin") || strings.Contains(got, `"6,1"`) {
		t.Errorf("sam knows about the goblin or its room:\n%s", got)
	}
	table.handle(Message{Type: "startCombat"}, dm)
	table.handle(update("tokens", "goblin", `{"x":6}`), dm)
	if got := heard(sam); strings.Contains(got, "oblin") {
		t.Errorf("sam heard about the goblin:\n%s", got)
	}
	table.handle(Message{Type: "endCombat"}, dm)
	table.handle(update("tokens", "sam-token", `{"x":5,"y":2}`), sam)
	if got := heard(sam); !strings.Contains(got, `"name":"Goblin"`) {
		t.Errorf("sam walked into the room and still can't see the goblin:\n%s", got)
	}
	table.handle(update("tokens", "sam-token", `{"x":1,"y":1}`), sam)
	if got := heard(sam); !strings.Contains(got, `"type":"removed"`) || !strings.Contains(got, "1") {
		t.Errorf("the goblin should be out of sight again:\n%s", got)
	}
}

func TestWalkingTakesFeetFromYourTurn(t *testing.T) {
	table := drawTable(
		"S........",
		"########.",
		"g........")
	dm, sam := sit(table, ""), sit(table, "sam")
	hero := table.scene.Tokens["sam-token"]
	table.handle(Message{Type: "startCombat"}, dm)
	table.scene.Combat.TurnOf = "sam-token"
	move := func(fields string) { table.handle(update("tokens", "sam-token", fields), sam) }

	move(`{"x":4}`) // 20 feet
	if hero.X != 4 || table.turnEntry("sam-token").Moved != 20 {
		t.Fatalf("at %d after %d feet, want 4 after 20", hero.X, table.turnEntry("sam-token").Moved)
	}
	move(`{"x":7}`) // 15 more is too far
	if hero.X != 4 {
		t.Error("sam walked further than his speed")
	}
	table.handle(Message{Type: "dash", ID: "sam-token"}, sam)
	move(`{"x":7}`)
	if hero.X != 7 {
		t.Error("sam dashed but could not move on")
	}
	table.handle(Message{Type: "nextTurn", ID: "sam-token"}, sam)
	table.handle(Message{Type: "nextTurn", ID: "sam-token"}, sam) // a double click
	if table.scene.Combat.TurnOf != "goblin" {
		t.Errorf("after sam's turn: %+v", table.scene.Combat)
	}
	move(`{"x":6}`)
	if hero.X != 7 {
		t.Error("sam moved on the goblin's turn")
	}
	table.handle(Message{Type: "nextTurn", ID: "goblin"}, sam)
	if table.scene.Combat.TurnOf != "goblin" {
		t.Error("sam ended the goblin's turn")
	}
	table.handle(Message{Type: "remove", Collection: "tokens", ID: "goblin"}, dm)
	if c := table.scene.Combat; c == nil || c.TurnOf != "sam-token" || len(c.Order) != 1 {
		t.Errorf("after the goblin is gone: %+v", c)
	}
}

func TestPlayersCannotWalkThroughRock(t *testing.T) {
	table := drawTable(
		"S#...",
		"#....")
	sam := sit(table, "sam")
	for _, fields := range []string{`{"x":2}`, `{"x":1}`, `{"x":1,"y":1}`} {
		table.handle(Message{Type: "update", Collection: "tokens", ID: "sam-token", Fields: json.RawMessage(fields)}, sam)
	}
	if hero := table.scene.Tokens["sam-token"]; hero.X != 0 || hero.Y != 0 {
		t.Errorf("sam walked through rock to %d,%d", hero.X, hero.Y)
	}
}
