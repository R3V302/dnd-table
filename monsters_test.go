package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestPlayersOnlyHearOneWordAboutHealth(t *testing.T) {
	table, _ := testTable()
	dm, sam := sit(table, ""), sit(table, "sam")
	goblin := json.RawMessage(`{"name":"Goblin king","maxHp":21,"ac":17,"notes":"secret plan"}`)
	table.handle(Message{Type: "deploy", Fields: goblin, X: 3, Y: 3, Count: 1}, dm)
	if len(table.room.Monsters) != 1 {
		t.Fatal("the monster is not there")
	}
	var id string
	for id = range table.room.Monsters {
	}
	table.handle(Message{Type: "hurt", Collection: "monsters", IDs: []string{id}, Value: 11}, dm)
	table.handle(update("monsters", id, `{"notes":"secret plan B"}`), dm)

	got := heard(sam)
	if !strings.Contains(got, "bloodied") {
		t.Errorf("sam should hear that it is bloodied:\n%s", got)
	}
	for _, secret := range []string{"secret", `"maxHp":21`, `"hp":10,"tempHp":0`, `"ac":17`, `"collection":"monsters"`} {
		if strings.Contains(got, secret) {
			t.Errorf("sam heard %s:\n%s", secret, got)
		}
	}

	// And he can't do anything to it.
	table.handle(Message{Type: "hurt", Collection: "monsters", IDs: []string{id}, Value: 5}, sam)
	table.handle(update("monsters", id, `{"hp":1}`), sam)
	table.handle(Message{Type: "deploy", Fields: goblin}, sam)
	table.handle(Message{Type: "add", Collection: "monsters", Fields: goblin}, sam)
	if len(table.room.Monsters) != 1 || table.room.Monsters[id].HP != 10 {
		t.Error("sam changed a monster")
	}
}

func TestTemporaryHitPointsGoFirst(t *testing.T) {
	table, me := testTable()
	hero := table.room.Characters["hero"]
	hero.HP, hero.MaxHP, hero.TempHP = 20, 25, 5
	hurt := func(amount int) {
		table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: amount}, me)
	}
	hurt(8)
	if hero.TempHP != 0 || hero.HP != 17 {
		t.Errorf("after 8 damage: %d and %d temporary, want 17 and 0", hero.HP, hero.TempHP)
	}
	hurt(-100)
	if hero.HP != 25 {
		t.Errorf("healed to %d, want 25", hero.HP)
	}
}

func TestDuplicateAndRemove(t *testing.T) {
	table, me := testTable()
	table.scene.Tokens = map[string]*Token{}
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Ogre","size":2,"maxHp":68}`), X: 3, Y: 3, Count: 1}, me)
	var first string
	for first = range table.scene.Tokens {
	}
	table.room.Monsters[table.scene.Tokens[first].MonsterID].HP = 1
	table.handle(Message{Type: "duplicate", IDs: []string{first}}, me)

	if len(table.scene.Tokens) != 2 || len(table.room.Monsters) != 2 {
		t.Fatalf("%d tokens and %d monsters, want 2 of each", len(table.scene.Tokens), len(table.room.Monsters))
	}
	for id, token := range table.scene.Tokens {
		if id == first {
			continue
		}
		if token.Name != "Ogre 2" || table.room.Monsters[token.MonsterID].HP != 68 {
			t.Errorf("the copy is %s with %d hit points", token.Name, table.room.Monsters[token.MonsterID].HP)
		}
		other := table.scene.Tokens[first]
		if token.X < other.X+2 && other.X < token.X+2 && token.Y < other.Y+2 && other.Y < token.Y+2 {
			t.Error("the ogres are standing in each other")
		}
	}
	table.handle(Message{Type: "remove", Collection: "tokens", ID: first}, me)
	if len(table.room.Monsters) != 1 {
		t.Error("the monster's numbers stayed behind")
	}
}
