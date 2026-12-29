package main

import "testing"

func fight(t *testing.T, table *Table, turnOf string) (dm, sam *Player) {
	t.Helper()
	dm, sam = sit(table, ""), sit(table, "sam")
	table.giveStats()
	table.handle(Message{Type: "startCombat"}, dm)
	table.scene.Combat.TurnOf = turnOf
	return dm, sam
}

func TestTheDMHasLimitsInAFightToo(t *testing.T) {
	table := drawTable("S..........", "g..........")
	dm, _ := fight(t, table, "goblin")
	goblin := table.scene.Tokens["goblin"]
	table.handle(update("tokens", "goblin", `{"x":6}`), dm) // all 30 feet
	table.handle(update("tokens", "goblin", `{"x":7}`), dm) // one step too many
	if goblin.X != 6 {
		t.Errorf("the goblin is at %d, want 6", goblin.X)
	}
	free := update("tokens", "goblin", `{"x":9}`)
	free.On = true
	table.handle(free, dm)
	if goblin.X != 9 || table.turnEntry("goblin").Moved != 30 {
		t.Errorf("a push should work and cost nothing: at %d after %d feet", goblin.X, table.turnEntry("goblin").Moved)
	}
	// The next round, it can walk again.
	table.handle(Message{Type: "nextTurn", ID: table.scene.Combat.TurnOf}, dm)
	table.handle(Message{Type: "nextTurn", ID: table.scene.Combat.TurnOf}, dm)
	if table.scene.Combat.Round != 2 || table.turnEntry("goblin").Moved != 0 {
		t.Errorf("round %d, moved %d", table.scene.Combat.Round, table.turnEntry("goblin").Moved)
	}
}

func TestPlayersDashOnceAndCannotLeaveTheMap(t *testing.T) {
	table := drawTable("S..........", "g..........")
	_, sam := fight(t, table, "sam-token")
	for range 3 {
		table.handle(Message{Type: "dash", ID: "sam-token"}, sam)
	}
	if dashed := table.turnEntry("sam-token").Dashed; dashed != 30 {
		t.Errorf("sam dashed %d feet, want 30", dashed)
	}
	table.handle(Message{Type: "remove", Collection: "tokens", ID: "sam-token"}, sam)
	if table.scene.Tokens["sam-token"] == nil {
		t.Error("sam left the map in the middle of a fight")
	}
}

func TestMoveGroup(t *testing.T) {
	table := drawTable("S.........", "ggg.......")
	dm, sam := sit(table, ""), sit(table, "sam")
	table.scene.Tokens = map[string]*Token{}
	for i, id := range []string{"a", "b", "c"} {
		table.scene.Tokens[id] = &Token{ID: id, Name: id, X: i, Y: 1, Size: 1}
	}
	table.giveStats()
	group := Message{Type: "moveGroup", IDs: []string{"a", "b", "c"}, X: 3}
	at := func() [3]int {
		return [3]int{table.scene.Tokens["a"].X, table.scene.Tokens["b"].X, table.scene.Tokens["c"].X}
	}
	table.handle(group, sam)
	if at() != [3]int{0, 1, 2} {
		t.Error("sam moved the monsters")
	}
	table.handle(group, dm)
	if at() != [3]int{3, 4, 5} {
		t.Errorf("the group is at %v, want 3 4 5", at())
	}

	// In a fight, one that has walked already doesn't get as far.
	table.handle(Message{Type: "startCombat"}, dm)
	table.turnEntry("a").Moved = 25
	table.handle(group, dm)
	if at() != [3]int{4, 7, 8} {
		t.Errorf("the group is at %v, want 4 7 8", at())
	}
	table.handle(Message{Type: "moveGroup", IDs: []string{"a", "b", "c"}, X: -80}, dm)
	for _, id := range []string{"a", "b", "c"} {
		token := table.scene.Tokens[id]
		if entry := table.turnEntry(id); entry.Moved > 30 {
			t.Errorf("%s walked %d feet", id, entry.Moved)
		}
		if table.isTaken(token.X, token.Y, 1, id) {
			t.Errorf("%s stands on somebody", id)
		}
	}
}
