package main

import (
	"strings"
	"testing"
)

func TestPainting(t *testing.T) {
	table := drawTable("S.#..", "#####")
	dm, sam := sit(table, ""), sit(table, "sam")
	here := &table.scene.Map
	table.handle(Message{Type: "carve", Cells: []string{"0,0", "4,0", "99,0"}, Open: true, Kind: "grass"}, dm)
	table.handle(Message{Type: "carve", Cells: []string{"1,0"}, Open: true, Kind: "sea"}, dm) // that's for rock
	table.handle(Message{Type: "carve", Cells: []string{"3,0"}, Open: true, Kind: "lava"}, sam)
	if len(here.Paint) != 2 || here.Paint["4,0"] != "grass" {
		t.Fatalf("%v", here.Paint)
	}
	if got := heard(sam); !strings.Contains(got, `"0,0":"grass"`) || strings.Contains(got, `"4,0"`) {
		t.Errorf("sam should only know his own side: %s", got)
	}
	table.handle(Message{Type: "paintAll", Open: true, Kind: "wood"}, dm)
	if len(here.Paint) != 0 || here.FloorLook != "wood" {
		t.Errorf("%v %s", here.Paint, here.FloorLook)
	}
	table.handle(Message{Type: "undo"}, dm)
	if len(here.Paint) != 2 || here.FloorLook != "" {
		t.Errorf("undo: %v %s", here.Paint, here.FloorLook)
	}
}

func TestSecretDoorsLookLikeTheirWall(t *testing.T) {
	table := drawTable("S....", "#####")
	dm, sam := sit(table, ""), sit(table, "sam")
	table.scene.Map.Vision = false
	table.handle(Message{Type: "carve", Cells: []string{"0,1", "1,1", "2,1"}, Kind: "blocks"}, dm)
	table.handle(Message{Type: "carve", Cells: []string{"1,1"}, Open: true, Kind: "wood"}, dm)
	addThing(table, dm, "door", 1, 1, `{"secret":true}`)
	paint := table.mapFor(sam)["paint"].(map[string]string)
	if paint["1,1"] != "blocks" {
		t.Errorf("sam sees a gap in the wall: %v", paint)
	}
}
