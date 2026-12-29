package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// sit gives a pretend browser a seat, and forgets the welcome messages.
func sit(table *Table, personID string) *Player {
	p := &Player{
		id: "tab-" + personID, name: personID, personID: personID, dm: personID == "",
		knows: map[string]bool{}, last: map[string]string{}, outbox: make(chan []byte, 256),
	}
	table.sitDown(p)
	return p
}

// heard returns everything sent to a player since last time.
func heard(p *Player) string {
	var all strings.Builder
	for {
		select {
		case data := <-p.outbox:
			all.Write(data)
			all.WriteByte('\n')
		default:
			return all.String()
		}
	}
}

func update(collection, id, fields string) Message {
	return Message{Type: "update", Collection: collection, ID: id, Fields: json.RawMessage(fields)}
}

func TestPlayersNeverHearAboutHiddenTokens(t *testing.T) {
	table, _ := testTable()
	table.scene.Tokens["goblin"].Hidden = true
	dm, sam := sit(table, ""), sit(table, "sam")

	table.handle(update("tokens", "goblin", `{"x":5}`), dm)
	table.handle(update("tokens", "goblin", `{"name":"Goblin boss"}`), dm)
	table.handle(update("tokens", "goblin", `{"x":1}`), sam) // a guess
	table.handle(Message{Type: "resizeMap", Cols: 5, Rows: 5}, dm)
	table.handle(Message{Type: "remove", Collection: "tokens", ID: "goblin"}, sam)
	if got := heard(sam); strings.Contains(strings.ToLower(got), "goblin") {
		t.Errorf("sam heard about the goblin:\n%s", got)
	}
	if table.scene.Tokens["goblin"] == nil {
		t.Error("sam removed a token he can't see")
	}

	table.handle(Message{Type: "remove", Collection: "tokens", ID: "goblin"}, dm)
	if got := heard(sam); got != "" {
		t.Errorf("sam heard about the goblin leaving:\n%s", got)
	}
}

func TestRevealAndHide(t *testing.T) {
	table, _ := testTable()
	table.scene.Tokens["goblin"].Hidden = true
	dm, sam := sit(table, ""), sit(table, "sam")
	heard(sam)

	table.handle(update("tokens", "goblin", `{"hidden":false}`), dm)
	if got := heard(sam); !strings.Contains(got, `"type":"added"`) || !strings.Contains(got, `"name":"Goblin"`) {
		t.Errorf("after revealing, sam heard: %s", got)
	}
	table.handle(update("tokens", "goblin", `{"hidden":true}`), dm)
	if got := heard(sam); !strings.Contains(got, `"type":"removed"`) || strings.Contains(got, "Goblin") {
		t.Errorf("after hiding, sam heard: %s", got)
	}
}

func TestPlayersOnlyChangeTheirOwnThings(t *testing.T) {
	table, _ := testTable()
	table.room.Characters["hero"].OwnerID = "sam"
	table.scene.Tokens["hero-token"] = &Token{ID: "hero-token", CharacterID: "hero", Name: "Hero", Size: 1, X: 3, Y: 3}
	sam, alex := sit(table, "sam"), sit(table, "alex")
	hero, token := table.room.Characters["hero"], table.scene.Tokens["hero-token"]

	table.handle(update("characters", "hero", `{"hp":1}`), alex)
	table.handle(update("tokens", "hero-token", `{"x":9}`), alex)
	table.handle(update("tokens", "goblin", `{"x":9}`), sam)
	table.handle(Message{Type: "remove", Collection: "characters", ID: "hero"}, alex)
	table.handle(Message{Type: "add", Collection: "tokens", Fields: json.RawMessage(`{"name":"Dragon"}`)}, sam)
	table.handle(Message{Type: "carve", Cells: []string{"0,0"}, Open: true}, sam)
	if hero.HP != 10 || token.X != 3 || table.scene.Tokens["goblin"].X != 0 ||
		table.room.Characters["hero"] == nil || len(table.scene.Tokens) != 2 || len(table.room.Monsters) != 0 {
		t.Error("a player changed something that isn't theirs")
	}
	for _, cell := range table.scene.Map.Floor {
		if cell == "0,0" {
			t.Error("a player dug into the map")
		}
	}

	table.handle(update("characters", "hero", `{"hp":4,"ownerId":"alex"}`), sam)
	table.handle(update("tokens", "hero-token", `{"x":4,"hidden":true}`), sam)
	if hero.HP != 4 || token.X != 4 {
		t.Error("sam could not change his own character")
	}
	if hero.OwnerID != "sam" || token.Hidden {
		t.Error("sam changed something only the DM may change")
	}
}

func TestSheetsWithoutOwnerAreSecret(t *testing.T) {
	table, _ := testTable()
	table.room.Characters["hero"].Name = "Secret villain"
	dm, sam := sit(table, ""), sit(table, "sam")
	table.handle(update("characters", "hero", `{"notes":"Secret villain is a vampire"}`), dm)
	if got := heard(sam); strings.Contains(got, "villain") {
		t.Errorf("sam heard about the villain:\n%s", got)
	}
	table.handle(update("characters", "hero", `{"ownerId":"sam"}`), dm)
	if got := heard(sam); !strings.Contains(got, `"type":"added"`) {
		t.Errorf("sam did not get his new character: %s", got)
	}
}
