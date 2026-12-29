package main

import (
	"encoding/json"
	"testing"
)

func TestVillagersAreNotEnemies(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	hero.ClassName, hero.Known = "Cleric", []string{"Spirit Guardians", "Mass Cure Wounds", "Fireball"}
	hero.Slots = []int{0, 0, 3, 0, 3, 0, 0, 0, 0}
	add := func(name, side string, x int) *Token {
		table.handle(Message{Type: "deploy", X: x, Y: 1, Count: 1, Fields: json.RawMessage(`{"name":"` + name + `","maxHp":20,"cr":"1","side":"` + side + `"}`)}, dm)
		return monsterToken(table, name)
	}
	trader, ally := add("Trader", "neutral", 2), add("Ally", "friendly", 1)
	imp := monsterToken(table, "Imp")
	if trader.Side != "neutral" || ally.Side != "friendly" || add("Odd", "purple", 7).Side != "" {
		t.Fatal("wrong sides")
	}

	// Only the DM decides about that.
	table.handle(update("tokens", trader.ID, `{"side":"friendly"}`), sam)
	table.handle(update("tokens", "sam-token", `{"side":"neutral"}`), sam)
	if trader.Side != "neutral" || table.scene.Tokens["sam-token"].Side != "" {
		t.Error("sam changed sides")
	}

	table.handle(cast("Spirit Guardians", 3), sam)
	if len(table.casts) != 0 {
		t.Errorf("the villagers should be safe: %+v", table.casts)
	}
	for _, token := range []*Token{trader, ally, imp} {
		table.room.Monsters[token.MonsterID].HP = 1
	}
	heal := cast("Mass Cure Wounds", 5)
	heal.Casting.X, heal.Casting.Y = 3, 1
	table.handle(heal, sam)
	if table.room.Monsters[ally.MonsterID].HP == 1 || table.room.Monsters[trader.MonsterID].HP != 1 || table.room.Monsters[imp.MonsterID].HP != 1 {
		t.Error("only the ally should be healed")
	}
	boom := cast("Fireball", 3)
	boom.Casting.X, boom.Casting.Y = 3, 1
	table.handle(boom, sam)
	if last := table.casts[len(table.casts)-1]; len(last.Targets) != 5 { // sam, the villagers, the imp and the slug
		t.Errorf("a fireball asks nobody: %+v", last.Targets)
	}

	// The trader stays out of the fight, and gives no experience.
	table.handle(Message{Type: "startCombat"}, dm)
	if table.turnEntry(trader.ID) != nil || table.turnEntry(ally.ID) == nil {
		t.Error("wrong people in the fight")
	}
	kill := func(token *Token) {
		table.handle(Message{Type: "hurt", Collection: "monsters", IDs: []string{token.MonsterID}, Value: 500}, dm)
	}
	kill(trader)
	kill(ally)
	if len(table.room.Slain) != 0 {
		t.Errorf("experience for murder: %+v", table.room.Slain)
	}
	table.handle(update("tokens", trader.ID, `{"side":""}`), dm) // a spy after all
	if len(table.room.Slain) != 1 || table.room.Slain[0].Name != "Trader" {
		t.Errorf("%+v", table.room.Slain)
	}
}

func TestNoFightWithOnlyVillagers(t *testing.T) {
	table, dm := testTable()
	table.scene.Tokens["goblin"].Side = "neutral"
	table.handle(Message{Type: "startCombat"}, dm)
	if table.scene.Combat != nil {
		t.Error("nobody wants to fight")
	}
}
