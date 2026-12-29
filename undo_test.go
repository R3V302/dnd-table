package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestUndo(t *testing.T) {
	table, _ := testTable()
	table.giveStats()
	dm := sit(table, "")
	hero := table.room.Characters["hero"]
	hero.OwnerID = "sam"
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Ogre","maxHp":60}`), X: 3, Y: 3, Count: 3}, dm)
	table.handle(Message{Type: "startCombat"}, dm)
	pause := func() { table.undo[len(table.undo)-1].at = time.Time{} } // as if time has passed
	undo := func() { table.handle(Message{Type: "undo"}, dm) }
	pause()

	// Remove everything at once, and get it back in one go.
	order := len(table.scene.Combat.Order)
	for id := range table.scene.Tokens {
		table.handle(Message{Type: "remove", Collection: "tokens", ID: id}, dm)
	}
	if len(table.scene.Tokens) != 0 || table.scene.Combat != nil || len(table.room.Monsters) != 0 {
		t.Fatal("not everything is gone")
	}
	undo()
	if len(table.scene.Tokens) != 4 || len(table.room.Monsters) != 4 || table.scene.Combat == nil || len(table.scene.Combat.Order) != order {
		t.Errorf("%d tokens, %d monsters, fight %+v", len(table.scene.Tokens), len(table.room.Monsters), table.scene.Combat)
	}

	// Damage goes back, but healing by the player stays.
	hero.HP, hero.MaxHP = 20, 30
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: 8}, dm)
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: -5}, &Player{id: "x", personID: "sam"})
	undo()
	if hero.HP != 25 {
		t.Errorf("the hero has %d hit points, want 25", hero.HP)
	}

	// A map, with its monsters.
	table.handle(Message{Type: "addMap", Name: "Cave"}, dm)
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Bat"}`), X: 12, Y: 8, Count: 1}, dm)
	table.handle(Message{Type: "deleteMap", ID: sceneNamed(table, "Cave").ID}, dm)
	undo()
	cave := sceneNamed(table, "Cave")
	if cave == nil || len(cave.Tokens) != 1 {
		t.Fatal("the cave didn't come back")
	}
	for _, token := range cave.Tokens {
		if table.room.Monsters[token.MonsterID] == nil {
			t.Error("the bat has no numbers")
		}
	}

	// Players have no undo.
	before := len(table.undo)
	table.handle(Message{Type: "undo"}, &Player{id: "x", personID: "sam"})
	if len(table.undo) != before {
		t.Error("a player used undo")
	}
}

func TestBackupsAndCodes(t *testing.T) {
	dir := t.TempDir()
	table, err := openTable(dir)
	if err != nil {
		t.Fatal(err)
	}
	code := table.room.Code
	os.MkdirAll(table.backupDir(), 0o700)
	for i := range 20 {
		name := "room-2020-01-" + string(rune('0'+i/10)) + string(rune('0'+i%10)) + ".json"
		os.WriteFile(filepath.Join(table.backupDir(), name), []byte("old"), 0o600)
	}
	table, err = openTable(dir) // a restart
	if err != nil {
		t.Fatal(err)
	}
	if table.room.Code != code {
		t.Error("the code changed after a restart")
	}
	if files, _ := filepath.Glob(filepath.Join(table.backupDir(), "*")); len(files) != keepBackups || table.needsBackup() {
		t.Errorf("%d backups, want %d with one for today", len(files), keepBackups)
	}
	table.newPlayerCode()
	if text, _ := os.ReadFile(table.codesFile()); table.room.Code == code || !strings.Contains(string(text), table.room.Code) {
		t.Error("the new code is not in the file")
	}
}
