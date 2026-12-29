package main

// Areas: which squares a spell, a breath or a thrown flask covers.

import (
	"math"
	"slices"
)

// Aim is a shape and where it goes. For a circle and a cube, X and Y are the
// corner of a square, which is where the rules put the middle of an area. The
// other shapes start at the caster and point at X and Y.
type Aim struct {
	Shape string `json:"shape"` // circle, cube, cone, line, around, one (chosen tokens) or self (nobody)
	Size  int    `json:"size"`  // feet: radius, side or length
	Width int    `json:"width"` // feet, for a line
	Range int    `json:"range"` // feet, 0 when it starts at the caster
	X     int    `json:"x"`
	Y     int    `json:"y"`
}

func (a *Aim) tidy(m Map) {
	if !slices.Contains([]string{"circle", "cube", "cone", "line", "around", "one", "self"}, a.Shape) {
		a.Shape = "circle"
	}
	a.Size = clamp(a.Size, 5, 150)
	a.Width = clamp(a.Width, 5, 60)
	a.Range = clamp(a.Range, 0, 1000)
	a.X = clamp(a.X, 0, m.Cols)
	a.Y = clamp(a.Y, 0, m.Rows)
}

// fromCaster says if the area starts at the caster and not at a point.
func (a Aim) fromCaster() bool {
	return a.Shape == "cone" || a.Shape == "line" || a.Shape == "around" || (a.Shape == "cube" && a.Range == 0)
}

// hasCells: spells for one creature, or for nobody, don't cover any squares.
func (a Aim) hasCells() bool { return a.Shape != "one" && a.Shape != "self" }

// cells lists the squares in an area. A square counts when its middle is
// inside, and when no wall is between it and where the area starts.
func (g Ground) cells(a Aim, caster *Token) []step {
	if a.fromCaster() && caster == nil || !a.hasCells() {
		return nil
	}
	size := float64(a.Size) / feetPerSquare

	var starts []step // the area spreads from these squares
	var inside func(x, y float64) bool
	if a.fromCaster() {
		for j := range caster.Size {
			for i := range caster.Size {
				starts = append(starts, step{caster.X + i, caster.Y + j})
			}
		}
		inside = a.shapeFrom(caster, size)
	} else {
		// The four squares around the corner.
		for _, s := range []step{{a.X - 1, a.Y - 1}, {a.X, a.Y - 1}, {a.X - 1, a.Y}, {a.X, a.Y}} {
			if g.isOpen(s.x, s.y) {
				starts = append(starts, s)
			}
		}
		midX, midY := float64(a.X), float64(a.Y)
		if a.Shape == "cube" {
			left, top := math.Round(midX-size/2), math.Round(midY-size/2)
			inside = func(x, y float64) bool {
				return x > left && x < left+size && y > top && y < top+size
			}
		} else {
			inside = func(x, y float64) bool { return math.Hypot(x-midX, y-midY) <= size }
		}
	}

	var cells []step
	for y := range g.rows {
		for x := range g.cols {
			if g.isOpen(x, y) && inside(float64(x)+0.5, float64(y)+0.5) &&
				slices.ContainsFunc(starts, func(s step) bool { return g.canSee(s.x, s.y, x, y) }) {
				cells = append(cells, step{x, y})
			}
		}
	}
	return cells
}

// shapeFrom is for areas that start at the edge of the caster's own space.
func (a Aim) shapeFrom(caster *Token, size float64) func(x, y float64) bool {
	half := float64(caster.Size) / 2
	midX, midY := float64(caster.X)+half, float64(caster.Y)+half
	onCaster := func(x, y float64) bool {
		return math.Abs(x-midX) < half && math.Abs(y-midY) < half
	}
	if a.Shape == "around" {
		return func(x, y float64) bool {
			gapX := max(0, math.Abs(x-midX)-half+0.5)
			gapY := max(0, math.Abs(y-midY)-half+0.5)
			return !onCaster(x, y) && math.Hypot(gapX, gapY) <= size+0.45
		}
	}

	// Which way it points, from the caster to the middle of the chosen square.
	dirX, dirY := float64(a.X)+0.5-midX, float64(a.Y)+0.5-midY
	length := math.Hypot(dirX, dirY)
	if length < 0.01 {
		return func(x, y float64) bool { return false }
	}
	dirX, dirY = dirX/length, dirY/length

	if a.Shape == "cube" { // a block against the side of the caster
		left, top := midX-size/2, midY-size/2
		if math.Abs(dirX) >= math.Abs(dirY) {
			left = midX + half
			if dirX < 0 {
				left = midX - half - size
			}
			top = math.Round(top)
		} else {
			top = midY + half
			if dirY < 0 {
				top = midY - half - size
			}
			left = math.Round(left)
		}
		return func(x, y float64) bool { return x > left && x < left+size && y > top && y < top+size }
	}
	return func(x, y float64) bool {
		ahead := (x-midX)*dirX + (y-midY)*dirY - half
		aside := math.Abs((x-midX)*dirY - (y-midY)*dirX)
		if onCaster(x, y) || ahead <= -0.01 || ahead > size {
			return false
		}
		if a.Shape == "line" {
			return aside <= float64(a.Width)/feetPerSquare/2+0.01
		}
		return aside <= ahead/2+0.26 // a cone is as wide as it is long
	}
}

// reaches says if a caster can put an area at this point: near enough, and with
// nothing in between.
func (g Ground) reaches(a Aim, caster *Token) bool {
	if a.fromCaster() || caster == nil {
		return true
	}
	near := math.Inf(1)
	for j := range caster.Size {
		for i := range caster.Size {
			near = min(near, math.Hypot(float64(caster.X+i)+0.5-float64(a.X), float64(caster.Y+j)+0.5-float64(a.Y)))
		}
	}
	if near*feetPerSquare > float64(a.Range)+feetPerSquare/2+0.1 {
		return false
	}
	for _, s := range []step{{a.X - 1, a.Y - 1}, {a.X, a.Y - 1}, {a.X - 1, a.Y}, {a.X, a.Y}} {
		if g.isOpen(s.x, s.y) && g.canSee(caster.X, caster.Y, s.x, s.y) {
			return true
		}
	}
	return false
}

// reachesToken says if a spell for one creature gets there. You can always reach
// yourself.
func (g Ground) reachesToken(a Aim, caster, target *Token) bool {
	if caster == nil || caster == target {
		return true
	}
	gap := func(a, aSize, b, bSize int) int { return max(0, b-(a+aSize-1), a-(b+bSize-1)) }
	if max(gap(caster.X, caster.Size, target.X, target.Size), gap(caster.Y, caster.Size, target.Y, target.Size))*feetPerSquare > a.Range {
		return false
	}
	for j := range target.Size {
		for i := range target.Size {
			if g.canSee(caster.X, caster.Y, target.X+i, target.Y+j) {
				return true
			}
		}
	}
	return false
}

// tokensIn lists the tokens that stand in any of these squares.
func (t *Table) tokensIn(cells []step, except *Token) []*Token {
	var hit []*Token
	for _, token := range t.scene.Tokens {
		if token != except && slices.ContainsFunc(cells, func(s step) bool {
			return s.x >= token.X && s.x < token.X+token.Size && s.y >= token.Y && s.y < token.Y+token.Size
		}) {
			hit = append(hit, token)
		}
	}
	slices.SortFunc(hit, func(a, b *Token) int {
		if a.Y != b.Y {
			return a.Y - b.Y
		}
		return a.X - b.X
	})
	return hit
}
