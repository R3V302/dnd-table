package main

// What each player can see when the DM turns on limited vision.
//
// The dungeon is dark. A square is visible to a character when both are true:
//   - no rock is in the way
//   - it is lit by somebody's light, or within the character's darkvision
//
// Squares the party has seen before are remembered, and shown in shadow.

import (
	"maps"
	"math"
	"strconv"
	"strings"
)

// Distances in squares. One square is 5 feet.
const (
	brightLight = 4  // a torch shines brightly for 20 feet
	dimLight    = 8  // and dimly for another 20
	darkvision  = 12 // 60 feet
	inTheDark   = 1  // with neither, you only notice what is right next to you
)

// How well a square is seen. These numbers are sent to the browser.
const (
	unknown    = 0
	remembered = 1
	seenDim    = 2
	seenBright = 3
)

// Sight says how well each square is seen, by position: sight[y][x].
type Sight [][]byte

func newSight(m Map) Sight {
	s := make(Sight, m.Rows)
	for y := range s {
		s[y] = make([]byte, m.Cols)
	}
	return s
}

func (s Sight) raise(x, y int, level byte) {
	s[y][x] = max(s[y][x], level)
}

// rows writes each row as text, such as "0012332100", which is compact to send.
func (s Sight) rows() []string {
	rows := make([]string, len(s))
	for y, row := range s {
		text := make([]byte, len(row))
		for x, level := range row {
			text[x] = '0' + level
		}
		rows[y] = string(text)
	}
	return rows
}

// Ground knows which squares are open, so that we can see and walk there.
type Ground struct {
	cols, rows int
	open       [][]bool
}

func newGround(m Map) Ground {
	g := Ground{cols: m.Cols, rows: m.Rows, open: make([][]bool, m.Rows)}
	for y := range g.open {
		g.open[y] = make([]bool, m.Cols)
		for x := range g.open[y] {
			g.open[y][x] = m.Image != nil // we can't tell where a picture has walls
		}
	}
	for _, cell := range m.Floor {
		if x, y, ok := parseCell(cell); ok && x < m.Cols && y < m.Rows {
			g.open[y][x] = true
		}
	}
	for _, thing := range m.Things {
		if m.blocks(thing) && thing.X < m.Cols && thing.Y < m.Rows {
			g.open[thing.Y][thing.X] = false
		}
	}
	return g
}

func cellKey(x, y int) string { return strconv.Itoa(x) + "," + strconv.Itoa(y) }

func parseCell(cell string) (x, y int, ok bool) {
	first, second, found := strings.Cut(cell, ",")
	x, errX := strconv.Atoi(first)
	y, errY := strconv.Atoi(second)
	return x, y, found && errX == nil && errY == nil && x >= 0 && y >= 0
}

func (g Ground) isOpen(x, y int) bool {
	return x >= 0 && y >= 0 && x < g.cols && y < g.rows && g.open[y][x]
}

// canSee checks the line from the middle of one square to the middle of
// another, and to its corners. One clear line is enough.
func (g Ground) canSee(fromX, fromY, toX, toY int) bool {
	startX, startY := float64(fromX)+0.5, float64(fromY)+0.5
	for _, aim := range [][2]float64{{0.5, 0.5}, {0.1, 0.1}, {0.9, 0.1}, {0.1, 0.9}, {0.9, 0.9}} {
		if g.lineIsClear(startX, startY, float64(toX)+aim[0], float64(toY)+aim[1]) {
			return true
		}
	}
	return false
}

// lineIsClear follows a line from square to square. Each round, it moves to
// whichever border comes first: the next one sideways, or the next one up or
// down.
func (g Ground) lineIsClear(x1, y1, x2, y2 float64) bool {
	x, y := int(x1), int(y1)
	endX, endY := int(x2), int(y2)
	stepX, untilX, everyX := crossings(x1, x2)
	stepY, untilY, everyY := crossings(y1, y2)

	for x != endX || y != endY {
		switch {
		case math.Abs(untilX-untilY) < 1e-9: // exactly through a corner
			if !g.isOpen(x+stepX, y) && !g.isOpen(x, y+stepY) {
				return false
			}
			x, y = x+stepX, y+stepY
			untilX, untilY = untilX+everyX, untilY+everyY
		case untilX < untilY:
			x, untilX = x+stepX, untilX+everyX
		default:
			y, untilY = y+stepY, untilY+everyY
		}
		if x == endX && y == endY {
			return true
		}
		if !g.isOpen(x, y) {
			return false
		}
	}
	return true
}

// crossings says which way a line goes along one axis, how far along it (from
// 0 to 1) the first border is, and how far apart the borders are after that.
func crossings(from, to float64) (step int, first, every float64) {
	length := to - from
	switch {
	case length > 0:
		return 1, (math.Floor(from) + 1 - from) / length, 1 / length
	case length < 0:
		return -1, (from - math.Floor(from)) / -length, 1 / -length
	}
	return 0, math.Inf(1), math.Inf(1)
}

// updateSights works out what everybody sees now, and remembers it.
func (t *Table) updateSights() {
	t.scene.sights = map[string]Sight{}
	if !t.scene.Map.Vision {
		return
	}
	m := t.scene.Map
	ground := newGround(m)
	light := t.lightLevels(ground)

	party := newSight(m)
	for _, cell := range m.Explored {
		if x, y, ok := parseCell(cell); ok && x < m.Cols && y < m.Rows {
			party.raise(x, y, remembered)
		}
	}
	explored := len(m.Explored)

	for _, token := range t.scene.Tokens {
		character, found := t.room.Characters[token.CharacterID]
		if !found || character.OwnerID == "" {
			continue
		}
		sight, started := t.scene.sights[character.OwnerID]
		if !started {
			sight = newSight(m)
			t.scene.sights[character.OwnerID] = sight
		}
		lookAround(ground, light, token, character, sight)
	}

	for _, sight := range t.scene.sights {
		for y, row := range sight {
			for x, level := range row {
				if level > unknown && party[y][x] == unknown {
					t.scene.Map.Explored = append(t.scene.Map.Explored, cellKey(x, y))
				}
				party.raise(x, y, level)
			}
		}
	}
	if len(t.scene.Map.Explored) != explored {
		t.changed = true
	}
	// Everybody shares the party's memory, but not each other's eyes.
	for _, sight := range t.scene.sights {
		sight.remember(party)
	}
	t.scene.partySight = party
}

// exploreAlong remembers what a character sees on the way, so you notice the
// rooms you walk past.
func (t *Table) exploreAlong(token *Token, path []step) {
	c := t.room.Characters[token.CharacterID]
	if c == nil || c.OwnerID == "" {
		return
	}
	m := &t.scene.Map
	ground := newGround(*m)
	known := newSight(*m)
	for _, cell := range m.Explored {
		if x, y, ok := parseCell(cell); ok && x < m.Cols && y < m.Rows {
			known.raise(x, y, remembered)
		}
	}
	carried := c.Light
	c.Light = false
	others := t.lightLevels(ground)
	c.Light = carried

	walker := *token
	for _, s := range path {
		walker.X, walker.Y = s.x, s.y
		light := newSight(*m)
		for y := range light {
			copy(light[y], others[y])
		}
		if carried && !token.Hidden {
			ground.shine(light, s.x, s.y, brightLight, dimLight)
		}
		sight := newSight(*m)
		lookAround(ground, light, &walker, c, sight)
		for y, row := range sight {
			for x, level := range row {
				if level > unknown && known[y][x] == unknown {
					known[y][x] = remembered
					m.Explored = append(m.Explored, cellKey(x, y))
				}
			}
		}
	}
	t.changed = true
}

func (s Sight) remember(party Sight) {
	for y, row := range party {
		for x, level := range row {
			if level > unknown {
				s.raise(x, y, remembered)
			}
		}
	}
}

// lightLevels works out how brightly each square is lit, by what people carry
// and by the lights on the map.
func (t *Table) lightLevels(g Ground) Sight {
	light := newSight(t.scene.Map)
	for _, token := range t.scene.Tokens {
		if c := t.room.Characters[token.CharacterID]; c != nil && c.Light && !token.Hidden {
			g.shine(light, token.X, token.Y, brightLight, dimLight)
		}
	}
	for _, thing := range t.scene.Map.Things {
		if thing.Kind == "light" && thing.Lit {
			bright := thing.Radius / feetPerSquare
			g.shine(light, thing.X, thing.Y, bright, 2*bright)
		}
	}
	return light
}

func (g Ground) shine(light Sight, fromX, fromY, bright, dim int) {
	for y := max(0, fromY-dim); y <= min(g.rows-1, fromY+dim); y++ {
		for x := max(0, fromX-dim); x <= min(g.cols-1, fromX+dim); x++ {
			away := distance(fromX, fromY, x, y)
			if away > float64(dim) || !g.isOpen(x, y) || !g.canSee(fromX, fromY, x, y) {
				continue
			}
			if away <= float64(bright) {
				light.raise(x, y, seenBright)
			} else {
				light.raise(x, y, seenDim)
			}
		}
	}
}

// distance is slightly generous, so that light looks round and not pointy.
func distance(x1, y1, x2, y2 int) float64 {
	return math.Hypot(float64(x2-x1), float64(y2-y1)) - 0.4
}

// lookAround adds what one character sees to their player's sight.
func lookAround(g Ground, light Sight, token *Token, c *Character, sight Sight) {
	see := func(x, y int, level byte) {
		sight.raise(x, y, level)
		// You also see the rock around an open square: that is the wall.
		for wallY := max(0, y-1); wallY <= min(g.rows-1, y+1); wallY++ {
			for wallX := max(0, x-1); wallX <= min(g.cols-1, x+1); wallX++ {
				if !g.isOpen(wallX, wallY) {
					sight.raise(wallX, wallY, level)
				}
			}
		}
	}

	see(token.X, token.Y, seenDim)
	for y := 0; y < g.rows; y++ {
		for x := 0; x < g.cols; x++ {
			if !g.isOpen(x, y) {
				continue
			}
			level := light[y][x]
			away := distance(token.X, token.Y, x, y)
			if c.Darkvision && away <= darkvision {
				// Darkvision turns dark into dim, and dim into bright.
				level = min(level+1, seenBright)
				level = max(level, seenDim)
			}
			if away <= inTheDark+0.1 {
				level = max(level, seenDim)
			}
			if level > unknown && g.canSee(token.X, token.Y, x, y) {
				see(x, y, level)
			}
		}
	}
}

// inSight says if a player can see any part of a token.
func (t *Table) inSight(p *Player, token *Token) bool {
	sight, found := t.scene.sights[p.personID]
	if !found {
		return false
	}
	for y := token.Y; y < min(token.Y+token.Size, len(sight)); y++ {
		for x := token.X; x < min(token.X+token.Size, len(sight[y])); x++ {
			if sight[y][x] >= seenDim {
				return true
			}
		}
	}
	return false
}

// mapFor is the map as one player may know it. Rooms they haven't found are
// left out, so there is nothing to find by looking inside the browser.
func (t *Table) mapFor(p *Player) object {
	m := t.scene.Map
	view := object{
		"id": t.scene.ID, "cols": m.Cols, "rows": m.Rows, "floor": m.Floor, "image": m.Image,
		"floorLook": m.FloorLook, "rockLook": m.RockLook, "paint": maps.Clone(m.Paint),
		"vision": m.Vision, "sight": nil, "start": nil, "things": t.describeAreas(p, m.Things),
	}
	if p.dm { // the DM sees all, plus what the party sees
		view["start"] = m.Start
		if m.Vision {
			view["sight"] = t.scene.partySight.rows()
		}
		return view
	}

	sight, found := t.scene.sights[p.personID]
	if m.Vision && !found { // no character on the map, so only the party's memory
		sight = newSight(m)
		sight.remember(t.scene.partySight)
	}
	knows := func(x, y int) bool {
		return x < m.Cols && y < m.Rows && (!m.Vision || sight[y][x] > unknown)
	}
	secretDoors := map[string]bool{}
	things := []Thing{}
	for _, thing := range view["things"].([]Thing) {
		if thing.Secret {
			if m.blocks(thing) {
				secretDoors[cellKey(thing.X, thing.Y)] = true
			}
		} else if thing.Kind == "area" {
			seen := []string{}
			for _, cell := range thing.Cells {
				if x, y, ok := parseCell(cell); ok && knows(x, y) {
					seen = append(seen, cell)
				}
			}
			if thing.Cells = seen; len(seen) > 0 {
				things = append(things, thing)
			}
		} else if knows(thing.X, thing.Y) {
			// Where it leads and whether it's locked, you find out by trying.
			thing.ToMap, thing.ToThing, thing.Locked = "", "", false
			things = append(things, thing)
		}
	}
	floor := []string{}
	for _, cell := range m.Floor {
		if x, y, ok := parseCell(cell); ok && knows(x, y) && !secretDoors[cell] {
			floor = append(floor, cell)
		}
	}
	view["things"], view["floor"] = things, floor
	view["paint"] = m.paintFor(knows, secretDoors)
	if m.Vision {
		view["sight"] = sight.rows()
	}
	return view
}

// look must run after anything that can change what players see. It sends each
// player their new view, and makes tokens appear and disappear.
func (t *Table) look() {
	t.moveAreas()
	t.updateSights()
	for _, p := range t.here() {
		p.sendIfNew("map", object{"type": "map", "map": t.mapFor(p)})
	}
	for id := range t.scene.Tokens {
		t.tell("tokens", id, nil, "")
	}
	t.sendCombat()
}
