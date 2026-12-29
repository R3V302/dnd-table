package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func sceneNamed(table *Table, name string) *Scene {
	for _, scene := range table.room.Scenes {
		if scene.Name == name {
			return scene
		}
	}
	return nil
}

func TestPlayersNeverHearAboutMapsInPreparation(t *testing.T) {
	table, _ := testTable()
	table.room.Characters["hero"].OwnerID = "sam"
	dm, sam := sit(table, ""), sit(table, "sam")
	heard(sam)

	table.handle(Message{Type: "addMap", Name: "Secret lair"}, dm)
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Vampire","maxHp":100}`), X: 12, Y: 8, Count: 2}, dm)
	table.handle(Message{Type: "setVision", On: true}, dm)
	table.handle(Message{Type: "startCombat"}, dm)
	for id, token := range table.sceneOf(dm).Tokens {
		table.handle(update("tokens", id, `{"x":13}`), dm)
		table.handle(Message{Type: "hurt", Collection: "monsters", IDs: []string{token.MonsterID}, Value: 60}, dm)
		table.handle(Message{Type: "roll", Dice: "1d20+9", Name: "Vampire: Bite", ID: id}, dm)
	}
	if got := heard(sam); got != "" {
		t.Errorf("sam heard about it:\n%s", got)
	}
	if got := heard(sit(table, "sam")); strings.Contains(got, "ampire") || strings.Contains(got, "lair") {
		t.Errorf("sam came back and heard about it:\n%s", got)
	}

	// Sam still plays on the first map.
	table.handle(Message{Type: "add", Collection: "tokens", Fields: json.RawMessage(`{"characterId":"hero","name":"Hero"}`)}, sam)
	if len(sceneNamed(table, "First map").Tokens) != 2 || len(sceneNamed(table, "Secret lair").Tokens) != 2 {
		t.Error("the tokens are on the wrong map")
	}
	// And can't choose where to look.
	table.handle(Message{Type: "viewMap", ID: sceneNamed(table, "Secret lair").ID}, sam)
	table.handle(Message{Type: "showMap", ID: sceneNamed(table, "Secret lair").ID}, sam)
	if table.sceneOf(sam).Name != "First map" {
		t.Error("sam changed the map")
	}
}

func TestTheChangeOfMapBringsTheParty(t *testing.T) {
	table, _ := testTable()
	table.room.Characters["hero"].OwnerID = "sam"
	table.scene.Tokens["hero-token"] = &Token{ID: "hero-token", CharacterID: "hero", Name: "Hero", Size: 1, X: 3, Y: 3}
	dm, sam := sit(table, ""), sit(table, "sam")
	first := table.scene
	table.handle(Message{Type: "startCombat"}, dm)
	table.handle(Message{Type: "addMap", Name: "Cave"}, dm)
	cave := sceneNamed(table, "Cave")
	table.handle(Message{Type: "setStart", X: 14, Y: 9}, dm)
	heard(sam)

	table.handle(Message{Type: "showMap", ID: cave.ID, On: true}, dm)
	hero := cave.Tokens["hero-token"]
	if hero == nil || hero.X != 14 || hero.Y != 9 {
		t.Fatalf("the hero is not at the start: %+v", hero)
	}
	if first.Tokens["hero-token"] != nil || first.Tokens["goblin"] == nil || len(first.Combat.Order) != 1 {
		t.Error("the first map should keep only the goblin")
	}
	got := heard(sam)
	if !strings.Contains(got, `"id":"`+cave.ID+`"`) || !strings.Contains(got, "hero-token") || strings.Contains(got, "Cave") {
		t.Errorf("sam should see the cave, but not its name:\n%s", got)
	}

	// The map with the players can't be deleted, and others can.
	table.handle(Message{Type: "deleteMap", ID: cave.ID}, dm)
	table.handle(Message{Type: "deleteMap", ID: first.ID}, dm)
	if len(table.room.Scenes) != 1 || table.room.Scenes[cave.ID] == nil {
		t.Errorf("%d maps left", len(table.room.Scenes))
	}
}

func TestACharacterIsOnOneMapAtATime(t *testing.T) {
	table, _ := testTable()
	table.room.Characters["hero"].OwnerID = "sam"
	table.scene.Tokens["hero-token"] = &Token{ID: "hero-token", CharacterID: "hero", Name: "Hero", Size: 1, X: 3, Y: 3}
	dm, sam := sit(table, ""), sit(table, "sam")
	first := table.scene
	table.handle(Message{Type: "addMap", Name: "Cave"}, dm)
	table.handle(Message{Type: "showMap", ID: sceneNamed(table, "Cave").ID}, dm) // the party stays behind
	table.handle(Message{Type: "add", Collection: "tokens", Fields: json.RawMessage(`{"characterId":"hero"}`)}, sam)
	if first.Tokens["hero-token"] != nil || len(sceneNamed(table, "Cave").Tokens) != 1 {
		t.Error("the hero is in two places")
	}
}

func TestOldSavesBecomeTheFirstMap(t *testing.T) {
	dir := t.TempDir()
	old := `{"code":"aaaa","dmCode":"bbbb","people":{},"characters":{},"monsters":{},
		"map":{"cols":30,"rows":19,"floor":["1,1","2,1"],"image":{"id":"pic","type":"image/png"},"vision":true,"explored":["1,1"]},
		"tokens":{"g":{"id":"g","name":"Goblin","color":"#b3362b","x":1,"y":1,"size":1}},
		"combat":{"round":3,"turnOf":"g","moved":10,"dashed":0,"order":[{"tokenId":"g","initiative":12}]}}`
	os.WriteFile(filepath.Join(dir, "room.json"), []byte(old), 0o600)
	os.WriteFile(filepath.Join(dir, "map-image"), []byte("picture"), 0o600)
	for range 2 { // and again, from the new save
		table, err := openTable(dir)
		if err != nil {
			t.Fatal(err)
		}
		s := table.scene
		if len(table.room.Scenes) != 1 || !s.Map.Vision || len(s.Map.Floor) != 2 || s.Tokens["g"] == nil || s.Combat.Round != 3 {
			t.Errorf("something got lost: %+v", s)
		}
		if table.room.Monsters[s.Tokens["g"].MonsterID] == nil {
			t.Error("the goblin has no numbers")
		}
		if data, _ := os.ReadFile(table.imageFile("pic")); string(data) != "picture" {
			t.Error("the picture got lost")
		}
	}
}
