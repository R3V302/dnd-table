package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestParseDice(t *testing.T) {
	for text, want := range map[string][3]int{ // lowest, highest, bonus
		"d20": {1, 20, 0}, "1d20 + 5": {1, 20, 5}, "2D6-1": {2, 12, -1},
		"1d8+2d6+3": {3, 20, 3}, "1d20-1d4": {-3, 19, 0}, "1d6−2": {1, 6, -2},
	} {
		d, err := parseDice(text)
		low, high := d.limits()
		if err != nil || [3]int{low, high, d.bonus} != want {
			t.Errorf("%q gives %d, %d, %d and %v, want %v", text, low, high, d.bonus, err, want)
		}
	}
	for _, text := range []string{"", "5", "hello", "2d6 fire", "1d1", "d0", "0d6", "101d6", "60d6+60d6", "1d6++2", "1d61d6", "99999999999999999999d6"} {
		if d, err := parseDice(text); err == nil {
			t.Errorf("%q should not be dice, got %+v", text, d)
		}
	}
}

func TestRollsStayInRange(t *testing.T) {
	table, dm := testTable()
	for range 500 {
		table.handle(Message{Type: "roll", Dice: "1d20+5", Mode: "advantage"}, dm)
	}
	if len(table.room.Log) != maxLog {
		t.Errorf("the log has %d entries, want %d", len(table.room.Log), maxLog)
	}
	for _, e := range table.room.Log {
		if len(e.Faces) != 2 || e.Total != max(e.Faces[0], e.Faces[1])+5 || e.Total < 6 || e.Total > 25 {
			t.Fatalf("wrong roll: %+v", e)
		}
	}
}

func TestRealDice(t *testing.T) {
	table, dm := testTable()
	table.handle(Message{Type: "roll", Dice: "1d20+5", Real: true, Value: 20}, dm)
	table.handle(Message{Type: "roll", Dice: "1d20+5", Real: true, Value: 21}, dm) // no such face
	if len(table.room.Log) != 1 || table.room.Log[0].Total != 25 || table.room.Log[0].Natural != 20 {
		t.Errorf("log: %+v", table.room.Log)
	}
}

func TestTheLogKeepsSecrets(t *testing.T) {
	table, _ := testTable()
	dm, sam := sit(table, ""), sit(table, "sam")
	table.handle(Message{Type: "deploy", Fields: json.RawMessage(`{"name":"Assassin","maxHp":20}`), X: 3, Y: 3, Count: 1, On: true}, dm)
	var token *Token
	for _, other := range table.scene.Tokens {
		if other.Name == "Assassin" {
			token = other
		}
	}
	attack := Message{Type: "roll", Dice: "1d20+7", Name: "Assassin: Dagger", ID: token.ID}
	hit := Message{Type: "hurt", Collection: "monsters", IDs: []string{token.MonsterID}, Value: 31}
	heard(sam)

	// Hidden: sam hears nothing, also not when he comes back later.
	table.handle(attack, dm)
	table.handle(hit, dm)
	table.handle(Message{Type: "roll", Dice: "1d20", Name: "Perception", On: true}, dm)
	if got := heard(sam) + heard(sit(table, "sam")); strings.Contains(got, "Assassin") || strings.Contains(got, "Perception") {
		t.Errorf("sam heard a secret:\n%s", got)
	}

	// Visible: he hears the result, but not the bonus or the hit points.
	table.handle(update("tokens", token.ID, `{"hidden":false}`), dm)
	heard(sam)
	table.handle(attack, dm)
	table.handle(hit, dm)
	got := heard(sam)
	if !strings.Contains(got, "Assassin: Dagger") || !strings.Contains(got, "is now down") {
		t.Errorf("sam should hear about it:\n%s", got)
	}
	for _, secret := range []string{"1d20+7", `"bonus":7`, "of 20", `"total":31`} {
		if strings.Contains(got, secret) {
			t.Errorf("sam heard %s:\n%s", secret, got)
		}
	}
}
