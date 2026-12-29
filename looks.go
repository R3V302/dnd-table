package main

// What floors and walls look like. The page draws the textures, see looks.ts.
// Here we only remember which square has which.

import (
	"maps"
	"slices"
)

var (
	floorLooks = []string{"", "cobblestone", "tiles", "bricks", "wood", "dirt", "grass", "sand", "snow", "water", "lava"}
	rockLooks  = []string{"", "rock", "blocks", "earth", "forest", "sea", "dark"}
)

func looksFor(open bool) []string {
	if open {
		return floorLooks
	}
	return rockLooks
}

// paint gives squares a look, just before they are opened or filled.
func (t *Table) paint(cells []string, open bool, look string) {
	here := &t.scene.Map
	if !slices.Contains(looksFor(open), look) {
		look = ""
	}
	usual := here.RockLook
	if open {
		usual = here.FloorLook
	}
	paint := maps.Clone(here.Paint)
	if paint == nil {
		paint = map[string]string{}
	}
	for _, cell := range cells {
		x, y, ok := parseCell(cell)
		if !ok || x >= here.Cols || y >= here.Rows {
			continue
		}
		if key := cellKey(x, y); look == usual {
			delete(paint, key)
		} else {
			paint[key] = look
		}
	}
	here.Paint = paint
}

// paintAll gives all the floor, or all the rock, the same look.
func (t *Table) paintAll(open bool, look string) {
	here := &t.scene.Map
	if !slices.Contains(looksFor(open), look) {
		return
	}
	floor := map[string]bool{}
	for _, cell := range here.Floor {
		floor[cell] = true
	}
	here.Paint = maps.Clone(here.Paint)
	maps.DeleteFunc(here.Paint, func(cell, _ string) bool { return floor[cell] == open })
	if open {
		here.FloorLook = look
	} else {
		here.RockLook = look
	}
	t.mapChanged()
}

// paintFor leaves out squares a player doesn't know. A secret door must look
// just like the rock next to it.
func (m Map) paintFor(knows func(x, y int) bool, secretDoors map[string]bool) map[string]string {
	view := map[string]string{}
	for cell, look := range m.Paint {
		if x, y, ok := parseCell(cell); ok && knows(x, y) && !secretDoors[cell] {
			view[cell] = look
		}
	}
	for cell := range secretDoors {
		x, y, ok := parseCell(cell)
		if !ok || !knows(x, y) {
			continue
		}
		for _, next := range [][2]int{{x - 1, y}, {x + 1, y}, {x, y - 1}, {x, y + 1}} {
			key := cellKey(next[0], next[1])
			if next[0] < 0 || next[1] < 0 || next[0] >= m.Cols || next[1] >= m.Rows || slices.Contains(m.Floor, key) {
				continue
			}
			if look, painted := m.Paint[key]; painted {
				view[cell] = look
			}
			break
		}
	}
	return view
}
