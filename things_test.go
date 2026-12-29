package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func addThing(table *Table, dm *Player, kind string, x, y int, fields string) string {
	table.handle(Message{Type: "addThing", Kind: kind, X: x, Y: y}, dm)
	scene := table.sceneOf(dm)
	id := scene.Map.Things[len(scene.Map.Things)-1].ID
	if fields != "" {
		table.handle(Message{Type: "updateThing", ID: id, Fields: json.RawMessage(fields)}, dm)
	}
	return id
}

func TestDoorsBlockSightAndWalking(t *testing.T) {
	table := drawTable("S....g", "######")
	table.room.Characters["hero"].Darkvision = true
	dm, sam := sit(table, ""), sit(table, "sam")
	door := addThing(table, dm, "door", 1, 0, "")
	table.scene.Map.Explored = nil // from before there was a door
	heard(sam)
	table.handle(update("tokens", "sam-token", `{"x":3}`), sam)
	if table.scene.Tokens["sam-token"].X != 0 {
		t.Error("sam walked through a closed door")
	}
	if got := sightOf(table); !strings.HasPrefix(got, "22000") {
		t.Errorf("sam looks through the door:\n%s", got)
	}
	table.handle(Message{Type: "useThing", ID: door, Token: "sam-token"}, sam)
	if got := heard(sam); !strings.Contains(got, "Goblin") {
		t.Errorf("the door is open, but sam doesn't see the goblin:\n%s", got)
	}

	// Too far away to close it.
	table.handle(update("tokens", "sam-token", `{"x":4}`), sam)
	table.handle(Message{Type: "useThing", ID: door, Token: "sam-token"}, sam)
	if !table.thing(door).Open {
		t.Error("sam closed the door from a distance")
	}
}

func TestSecretDoorsLookLikeRock(t *testing.T) {
	table := drawTable("S....", "#####")
	dm, sam := sit(table, ""), sit(table, "sam")
	door := addThing(table, dm, "door", 1, 0, `{"secret":true,"name":"Hidden door"}`)
	table.scene.Map.Vision = false
	table.handle(Message{Type: "setVision"}, dm)
	view, _ := json.Marshal(table.mapFor(sam))
	if strings.Contains(string(view), "Hidden") || strings.Contains(string(view), `"1,0"`) {
		t.Errorf("sam can find the door: %s", view)
	}
	table.handle(Message{Type: "useThing", ID: door, Token: "sam-token"}, sam)
	if table.thing(door).Open {
		t.Error("sam opened a door he doesn't know about")
	}
}

func TestDoorsCostWhatTheRulesSay(t *testing.T) {
	table := drawTable("S....", "g....")
	dm, sam := fight(t, table, "sam-token")
	door := addThing(table, dm, "door", 1, 0, "")
	use := func(with string) bool {
		before := table.thing(door).Open
		table.handle(Message{Type: "useThing", ID: door, Token: "sam-token", With: with}, sam)
		return table.thing(door).Open != before
	}
	for i, step := range []struct {
		with string
		want bool
	}{{"", true}, {"", false}, {"action", true}, {"action", false}, {"bonus", true}, {"bonus", false}} {
		if got := use(step.with); got != step.want {
			t.Errorf("step %d with %q: worked is %v, want %v", i, step.with, got, step.want)
		}
	}
	// The action is gone, so no dash.
	table.handle(Message{Type: "dash", ID: "sam-token"}, sam)
	if table.turnEntry("sam-token").Dashed != 0 {
		t.Error("sam dashed without an action")
	}
	// On the goblin's turn, nothing works. On the next turn, everything does.
	table.handle(Message{Type: "nextTurn", ID: "sam-token"}, sam)
	if use("") {
		t.Error("sam used the door on the goblin's turn")
	}
	table.handle(Message{Type: "nextTurn", ID: table.scene.Combat.TurnOf}, dm)
	if !use("") {
		t.Error("sam should have a free interaction again")
	}
}

func TestLockedDoors(t *testing.T) {
	table := drawTable("S...", "####")
	dm, sam := sit(table, ""), sit(table, "sam")
	door := addThing(table, dm, "door", 1, 0, `{"locked":true}`)
	view, _ := json.Marshal(table.mapFor(sam))
	if strings.Contains(string(view), `"locked":true`) {
		t.Error("sam knows it's locked before trying")
	}
	table.handle(Message{Type: "useThing", ID: door, Token: "sam-token"}, sam)
	if got := heard(sam); table.thing(door).Open || !strings.Contains(got, "locked") {
		t.Errorf("sam should hear that it's locked:\n%s", got)
	}
}

func TestLightsShine(t *testing.T) {
	table := drawTable("S........", "#########")
	dm := sit(table, "")
	light := addThing(table, dm, "light", 6, 0, `{"radius":5}`)
	table.scene.Map.Explored = nil
	if got := strings.Split(sightOf(table), "\n")[0]; got != "220023332" {
		t.Errorf("sam sees %s", got)
	}
	table.handle(Message{Type: "useThing", ID: light}, dm)
	if got := strings.Split(sightOf(table), "\n")[0]; got != "220011111" {
		t.Errorf("with the light out, sam sees %s", got)
	}
}

func TestWhoGoesFirstSeesItFirst(t *testing.T) {
	table := drawTable("SA...", ".....")
	delete(table.scene.Tokens, "goblin")
	table.scene.Map.Vision = false
	friend := newCharacter()
	friend.ID, friend.Name, friend.OwnerID = "friend", "Borin", "alex"
	friend.tidy()
	table.room.Characters["friend"] = &friend
	table.scene.Tokens["alex-token"] = &Token{ID: "alex-token", CharacterID: "friend", X: 1, Y: 1, Size: 1}
	dm, sam, alex := sit(table, ""), sit(table, "sam"), sit(table, "alex")
	upstairs := table.scene

	down := addThing(table, dm, "stairs", 1, 0, "")
	table.handle(Message{Type: "addMap", Name: "Crypt"}, dm)
	crypt := sceneNamed(table, "Crypt")
	up := addThing(table, dm, "stairs", 12, 7, `{"toMap":"`+upstairs.ID+`","toThing":"`+down+`"}`)
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Ghoul"}`), X: 15, Y: 8, Count: 1}, dm)
	if other := upstairs.Map.Things[0]; other.ToMap != crypt.ID || other.ToThing != up {
		t.Fatalf("the stairs don't lead back: %+v", other)
	}
	heard(sam)
	heard(alex)

	table.handle(Message{Type: "useThing", ID: down, Token: "sam-token"}, sam)
	if token := crypt.Tokens["sam-token"]; token == nil || token.X != 12 || token.Y != 7 {
		t.Fatalf("sam is not at the stairs: %+v", token)
	}
	if got := heard(sam); !strings.Contains(got, "Ghoul") {
		t.Errorf("sam doesn't see the ghoul:\n%s", got)
	}
	got := heard(alex)
	if strings.Contains(got, "Ghoul") || strings.Contains(got, "Crypt") || !strings.Contains(got, "takes the") {
		t.Errorf("alex should only hear that sam left:\n%s", got)
	}

	// The DM can stop the others, and send for everybody.
	table.handle(Message{Type: "viewMap", ID: upstairs.ID}, dm)
	table.handle(Message{Type: "updateThing", ID: down, Fields: json.RawMessage(`{"locked":true}`)}, dm)
	table.handle(Message{Type: "useThing", ID: down, Token: "alex-token"}, alex)
	if upstairs.Tokens["alex-token"] == nil {
		t.Error("alex went through anyway")
	}
	table.handle(Message{Type: "deleteMap", ID: crypt.ID}, dm)
	if table.room.Scenes[crypt.ID] == nil {
		t.Fatal("the map was deleted with sam on it")
	}
	table.handle(Message{Type: "showMap", ID: crypt.ID}, dm)
	if len(table.partyOn(crypt)) != 2 || table.sceneOf(alex) != crypt || table.sceneOf(sam) != crypt {
		t.Error("the party is not together")
	}
}

func TestStairsInAFight(t *testing.T) {
	table := drawTable("S....", "g....")
	dm, sam := fight(t, table, "sam-token")
	table.handle(Message{Type: "addMap", Name: "Crypt"}, dm)
	crypt := sceneNamed(table, "Crypt")
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Ghoul"}`), X: 15, Y: 8, Count: 1}, dm)
	table.handle(Message{Type: "startCombat"}, dm)
	table.handle(Message{Type: "viewMap", ID: table.room.Live}, dm)
	stairs := addThing(table, dm, "stairs", 1, 0, `{"toMap":"`+crypt.ID+`"}`)
	entry := table.turnEntry("sam-token")
	entry.Initiative, entry.Moved = 17, 30
	table.handle(Message{Type: "useThing", ID: stairs, Token: "sam-token"}, sam)
	if crypt.Tokens["sam-token"] != nil {
		t.Error("sam had no movement left")
	}
	entry.Moved = 10
	table.handle(Message{Type: "useThing", ID: stairs, Token: "sam-token"}, sam)
	table.scene = crypt
	if entry = table.turnEntry("sam-token"); entry == nil || entry.Moved != 15 || entry.Initiative != 17 {
		t.Errorf("sam should join the fight below: %+v", entry)
	}
}
