package main

// Turns, and how far a character can walk.

import (
	"math/rand/v2"
	"slices"
)

const feetPerSquare = 5

type Combat struct {
	Round  int          `json:"round"`
	TurnOf string       `json:"turnOf"` // id of the token whose turn it is
	Order  []*TurnEntry `json:"order"`  // highest initiative first
}

// TurnEntry is one token in the fight. Everybody has their own movement, which
// comes back when a new round starts.
type TurnEntry struct {
	TokenID    string `json:"tokenId"`
	Initiative int    `json:"initiative"`
	Moved      int    `json:"moved"`  // feet walked this round
	Dashed     int    `json:"dashed"` // extra feet from dashing this round

	// Spent this turn.
	UsedAction bool `json:"usedAction"`
	UsedBonus  bool `json:"usedBonus"`
	UsedFree   bool `json:"usedFree"` // the free interaction with an object
}

// turnEntry is a token's place in the fight, or nil if it isn't in one.
func (t *Table) turnEntry(tokenID string) *TurnEntry {
	if t.scene.Combat != nil {
		for _, entry := range t.scene.Combat.Order {
			if entry.TokenID == tokenID {
				return entry
			}
		}
	}
	return nil
}

// feetLeft is how far a token in a fight can still walk this round.
func (t *Table) feetLeft(token *Token, entry *TurnEntry) int {
	return max(0, t.speedOf(token)+entry.Dashed-entry.Moved)
}

func (t *Table) startCombat() {
	if t.scene.Combat != nil {
		return
	}
	t.scene.Combat = &Combat{Round: 1}
	for id, token := range t.scene.Tokens {
		if token.Side != "neutral" { // the DM can still add them
			t.joinCombat(id)
		}
	}
	if len(t.scene.Combat.Order) == 0 {
		t.scene.Combat = nil
		return
	}
	t.scene.Combat.TurnOf = t.scene.Combat.Order[0].TokenID
}

// joinCombat rolls initiative for a token and gives it a place in the order.
func (t *Table) joinCombat(tokenID string) {
	roll := rand.IntN(20) + 1
	token := t.scene.Tokens[tokenID]
	if c := t.room.Characters[token.CharacterID]; c != nil {
		roll += modifier(c.Dex)
	} else if m := t.room.Monsters[token.MonsterID]; m != nil {
		roll += modifier(m.Dex)
	}
	t.scene.Combat.Order = append(t.scene.Combat.Order, &TurnEntry{TokenID: tokenID, Initiative: roll})
	t.scene.Combat.sort()
}

func (c *Combat) sort() {
	slices.SortStableFunc(c.Order, func(a, b *TurnEntry) int { return b.Initiative - a.Initiative })
}

func modifier(score int) int {
	return score/2 - 5 // Go rounds down here, because scores are never negative
}

func (t *Table) nextTurn() {
	c := t.scene.Combat
	place := slices.IndexFunc(c.Order, func(e *TurnEntry) bool { return e.TokenID == c.TurnOf })
	if place++; place >= len(c.Order) {
		place = 0
		c.Round++
		for _, entry := range c.Order {
			entry.Moved, entry.Dashed = 0, 0
		}
	}
	c.TurnOf = c.Order[place].TokenID
	next := c.Order[place]
	next.UsedAction, next.UsedBonus, next.UsedFree = false, false, false
	t.areasAtStart(place == 0)
}

func (t *Table) leaveCombat(tokenID string) {
	c := t.scene.Combat
	if c == nil {
		return
	}
	if c.TurnOf == tokenID && len(c.Order) > 1 {
		t.nextTurn()
	}
	c.Order = slices.DeleteFunc(c.Order, func(e *TurnEntry) bool { return e.TokenID == tokenID })
	if len(c.Order) == 0 {
		t.scene.Combat = nil
	}
}

// combatMessage handles everything the turn bar can do.
func (t *Table) combatMessage(m Message, from *Player) {
	c := t.scene.Combat
	if m.Type == "startCombat" {
		if from.dm {
			t.startCombat()
		}
	} else if c != nil {
		turnToken := t.scene.Tokens[c.TurnOf]
		theirTurn := turnToken != nil && t.canEditToken(from, turnToken)
		switch m.Type {
		case "endCombat":
			if from.dm {
				t.canUndo(from, "end combat", func() {
					if t.scene.Combat == nil {
						t.scene.Combat = c
					}
				})
				t.scene.Combat = nil
			}
		case "nextTurn":
			// The browser says whose turn it wants to end, so that a double
			// click, or two people clicking at once, can't skip somebody.
			if theirTurn && m.ID == c.TurnOf {
				t.areasAtEnd()
				t.nextTurn()
			}
		case "dash":
			if theirTurn && m.ID == c.TurnOf {
				// It takes an action, or a bonus action for some characters.
				with := m.With
				if with != "bonus" {
					with = "action"
				}
				if entry := t.turnEntry(c.TurnOf); entry != nil && t.pay(turnToken, with, from) {
					*entry.used(with) = true
					entry.Dashed += t.speedOf(turnToken)
				}
			}
		case "spend": // tick off or give back an action by hand
			if entry := t.turnEntry(m.ID); entry != nil && t.canEditToken(from, t.scene.Tokens[m.ID]) {
				if *entry.used(m.With) && !m.On {
					t.watchToken(t.scene.Tokens[m.ID], from, "takes back a used "+actionName(m.With), true)
				}
				*entry.used(m.With) = m.On
			}
		case "joinCombat":
			if from.dm && t.scene.Tokens[m.ID] != nil && t.turnEntry(m.ID) == nil {
				t.joinCombat(m.ID)
			}
		case "leaveCombat":
			if from.dm {
				t.leaveCombat(m.ID)
			}
		case "setInitiative":
			token := t.scene.Tokens[m.ID]
			if token == nil || !t.canEditToken(from, token) {
				return
			}
			for _, entry := range c.Order {
				if entry.TokenID == m.ID {
					entry.Initiative = clamp(m.Value, -20, 99)
				}
			}
			c.sort()
		}
	}
	t.changed = true
	t.sendCombat()
}

// sendCombat tells each player about the turns they may know of. A monster they
// can't see is left out of the list, even when it's that monster's turn.
func (t *Table) sendCombat() {
	for _, p := range t.here() {
		p.sendIfNew("combat", object{"type": "combat", "combat": t.combatFor(p)})
	}
}

func (t *Table) combatFor(p *Player) any {
	c := t.scene.Combat
	if c == nil {
		return nil
	}
	order := []object{}
	turnOf := ""
	for _, entry := range c.Order {
		token := t.scene.Tokens[entry.TokenID]
		if token == nil || !t.knowsOf(p, token) {
			continue
		}
		// How far a monster walked is only for the DM.
		spent := TurnEntry{}
		if t.canEditToken(p, token) || token.CharacterID != "" {
			spent = *entry
		}
		order = append(order, object{
			"tokenId": entry.TokenID, "initiative": entry.Initiative,
			"name": t.nameFor(p, token), "canEdit": t.canEditToken(p, token),
			"moved": spent.Moved, "dashed": spent.Dashed,
			"usedAction": spent.UsedAction, "usedBonus": spent.UsedBonus, "usedFree": spent.UsedFree,
		})
		if entry.TokenID == c.TurnOf {
			turnOf = c.TurnOf
		}
	}
	return object{"round": c.Round, "turnOf": turnOf, "order": order}
}

// knowsOf: you always know your friends are in the fight, even in the dark.
func (t *Table) knowsOf(p *Player, token *Token) bool {
	c, found := t.room.Characters[token.CharacterID]
	friend := found && c.OwnerID != "" && !token.Hidden
	return friend || t.canSeeToken(p, token)
}

func (t *Table) nameFor(p *Player, token *Token) string {
	if c, found := t.room.Characters[token.CharacterID]; found && c.Name != "" && t.canSeeCharacter(p, c) {
		return c.Name
	}
	return token.Name
}

// ---------- Walking ----------

type step struct{ x, y int }

// route finds the shortest way for a token to walk to a square, without going
// through rock. It returns every square on the way, or nil if there is no way.
//
// It spreads out from the start like water, one step at a time, and writes
// down where each square was reached from. (This is a breadth-first search.)
func (g Ground) route(token *Token, toX, toY int) []step {
	start, goal := step{token.X, token.Y}, step{toX, toY}
	from := map[step]step{start: start}
	queue := []step{start}
	for len(queue) > 0 {
		here := queue[0]
		queue = queue[1:]
		if here == goal {
			path := []step{}
			for here != start {
				path = append(path, here)
				here = from[here]
			}
			slices.Reverse(path)
			return path
		}
		for _, next := range g.nextSteps(here, token.Size) {
			if _, seen := from[next]; !seen {
				from[next] = here
				queue = append(queue, next)
			}
		}
	}
	return nil
}

// nextSteps lists the squares a token can step to from here.
func (g Ground) nextSteps(here step, size int) []step {
	var steps []step
	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			next := step{here.x + dx, here.y + dy}
			if next == here || !g.fits(next.x, next.y, size) {
				continue
			}
			// No squeezing diagonally past the corner of a wall.
			if dx != 0 && dy != 0 && (!g.fits(next.x, here.y, size) || !g.fits(here.x, next.y, size)) {
				continue
			}
			steps = append(steps, next)
		}
	}
	return steps
}

func (g Ground) fits(x, y, size int) bool {
	for j := y; j < y+size; j++ {
		for i := x; i < x+size; i++ {
			if !g.isOpen(i, j) {
				return false
			}
		}
	}
	return true
}

// within finds every square a token can reach by walking at most this far, and
// how many feet away each one is.
func (g Ground) within(token *Token, limit int) map[step]int {
	start := step{token.X, token.Y}
	feet := map[step]int{start: 0}
	queue := []step{start}
	for len(queue) > 0 {
		here := queue[0]
		queue = queue[1:]
		if feet[here]+feetPerSquare > limit {
			continue
		}
		for _, next := range g.nextSteps(here, token.Size) {
			if _, seen := feet[next]; !seen {
				feet[next] = feet[here] + feetPerSquare
				queue = append(queue, next)
			}
		}
	}
	return feet
}

// walk checks a move, and takes the feet from the token's movement. It returns
// false if the move isn't allowed.
//
// Players always have to walk, and in a fight only on their own turn. The DM
// may put tokens anywhere, except in a fight: there, monsters have a speed too.
// With free, the DM can still push or teleport somebody.
func (t *Table) walk(token *Token, toX, toY int, from *Player, free bool) bool {
	entry := t.turnEntry(token.ID)
	if from.dm && (entry == nil || free) {
		return true
	}
	path := newGround(t.scene.Map).route(token, toX, toY)
	if path == nil {
		return false
	}
	if entry != nil {
		feet := len(path) * feetPerSquare
		if feet > t.feetLeft(token, entry) || (!from.dm && t.scene.Combat.TurnOf != token.ID) {
			return false
		}
		entry.Moved += feet
	}
	t.walkThrough(token, path)
	// Look around at every step, so you notice the rooms you walk past.
	if t.scene.Map.Vision {
		for _, s := range path {
			token.X, token.Y = s.x, s.y
			t.updateSights()
		}
	}
	return true
}

// moveGroup moves several tokens the same way. In a fight, each one goes as far
// as its own movement allows, and stops at the free square nearest to where it
// was sent.
func (t *Table) moveGroup(m Message, from *Player) {
	dx, dy := clamp(m.X, -80, 80), clamp(m.Y, -80, 80)
	var tokens []*Token
	for _, id := range m.IDs {
		if token := t.scene.Tokens[id]; token != nil && !slices.Contains(tokens, token) {
			tokens = append(tokens, token)
		}
	}
	// Those in front go first, so they are out of the way for the others.
	slices.SortStableFunc(tokens, func(a, b *Token) int {
		return (b.X*dx + b.Y*dy) - (a.X*dx + a.Y*dy)
	})

	ground := newGround(t.scene.Map)
	for _, token := range tokens {
		t.undoMove(token, from)
		wantX, wantY := token.X+dx, token.Y+dy
		entry := t.turnEntry(token.ID)
		if entry == nil || m.On {
			token.X, token.Y = wantX, wantY
			token.tidy(t.scene.Map)
			t.moveToFreeSpot(token)
			continue
		}
		best, bestFeet := step{token.X, token.Y}, 0
		bestAway := distance(token.X, token.Y, wantX, wantY)
		for square, feet := range ground.within(token, t.feetLeft(token, entry)) {
			away := distance(square.x, square.y, wantX, wantY)
			// Of two squares that are equally good, take the shortest walk, and
			// then the first in reading order, so the result is always the same.
			better := away < bestAway || (away == bestAway && (feet < bestFeet ||
				(feet == bestFeet && (square.y < best.y || (square.y == best.y && square.x < best.x)))))
			if better && !t.isTaken(square.x, square.y, token.Size, token.ID) {
				best, bestFeet, bestAway = square, feet, away
			}
		}
		t.walkThrough(token, ground.route(token, best.x, best.y))
		token.X, token.Y = best.x, best.y
		entry.Moved += bestFeet
	}

	t.changed = true
	t.look()
	for _, token := range tokens {
		t.tell("tokens", token.ID, object{"x": token.X, "y": token.Y}, "")
	}
}

// arrive finds a place for a character that a player puts on the map: next to a
// friend if there is one, and never inside rock or on top of somebody.
func (t *Table) arrive(token *Token) {
	for _, other := range t.scene.Tokens {
		if c := t.room.Characters[other.CharacterID]; c != nil && c.OwnerID != "" && !other.Hidden {
			token.X, token.Y = other.X, other.Y
			break
		}
	}
	t.moveToFreeSpot(token)
}

func (t *Table) moveToFreeSpot(token *Token) {
	ground := newGround(t.scene.Map)
	best, bestAway := step{token.X, token.Y}, 1e9
	for y := 0; y < ground.rows; y++ {
		for x := 0; x < ground.cols; x++ {
			away := distance(token.X, token.Y, x, y)
			if away < bestAway && ground.fits(x, y, token.Size) && !t.isTaken(x, y, token.Size, token.ID) {
				best, bestAway = step{x, y}, away
			}
		}
	}
	token.X, token.Y = best.x, best.y
}

// isTaken says if somebody stands there, not counting the token itself.
func (t *Table) isTaken(x, y, size int, except string) bool {
	for _, token := range t.scene.Tokens {
		if token.ID != except && x+size > token.X && x < token.X+token.Size && y+size > token.Y && y < token.Y+token.Size {
			return true
		}
	}
	return false
}
