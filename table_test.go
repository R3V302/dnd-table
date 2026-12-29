package main

import (
	"encoding/json"
	"testing"
)

// Run these with: go test ./...

func testTable() (*Table, *Player) {
	room := newRoom()
	table := &Table{room: room}
	table.openScenes()
	table.scene.Tokens = map[string]*Token{"goblin": {ID: "goblin", Name: "Goblin", Color: "#b3362b", Size: 1}}
	hero := newCharacter()
	hero.ID = "hero"
	hero.tidy()
	room.Characters = map[string]*Character{"hero": &hero}
	room.Monsters = map[string]*Monster{}
	room.People = map[string]*Person{"sam": {ID: "sam", Name: "Sam"}, "alex": {ID: "alex", Name: "Alex"}}
	return table, &Player{id: "me", dm: true}
}

func TestUpdateChangesOnlyWhatWasSent(t *testing.T) {
	table, me := testTable()
	table.handle(Message{Type: "update", Collection: "characters", ID: "hero", Fields: json.RawMessage(`{"hp":7}`)}, me)
	if hero := table.room.Characters["hero"]; hero.HP != 7 || hero.MaxHP != 10 {
		t.Errorf("got %d of %d hit points, want 7 of 10", hero.HP, hero.MaxHP)
	}
}

func TestTokensStayOnTheMap(t *testing.T) {
	table, me := testTable()
	table.handle(Message{Type: "update", Collection: "tokens", ID: "goblin", Fields: json.RawMessage(`{"x":500,"y":-3,"size":2}`)}, me)
	if goblin := table.scene.Tokens["goblin"]; goblin.X != 28 || goblin.Y != 0 {
		t.Errorf("goblin is at %d,%d, want 28,0", goblin.X, goblin.Y)
	}
}

func TestNonsenseIsIgnored(t *testing.T) {
	table, me := testTable()
	table.handle(Message{Type: "update", Collection: "characters", ID: "hero", Fields: json.RawMessage(`{"id":"x","hp":"lots"}`)}, me)
	if hero := table.room.Characters["hero"]; hero.HP != 10 || hero.ID != "hero" {
		t.Errorf("hero was changed to %+v", hero)
	}
}

func TestDeletingACharacterRemovesItsToken(t *testing.T) {
	table, me := testTable()
	table.scene.Tokens["goblin"].CharacterID = "hero"
	table.handle(Message{Type: "remove", Collection: "characters", ID: "hero"}, me)
	if len(table.scene.Tokens) != 0 {
		t.Error("the token is still on the map")
	}
}
