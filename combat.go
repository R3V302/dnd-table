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
	Moved  int          `json:"moved"`  // feet walked this turn
	Dashed int          `json:"dashed"` // extra feet from dashing this turn
	Order  []*TurnEntry `json:"order"`  // highest initiative first
}

type TurnEntry struct {
	TokenID    string `json:"tokenId"`
	Initiative int    `json:"initiative"`
}

func (t *Table) startCombat() {
	if t.room.Combat != nil || len(t.room.Tokens) == 0 {
		return
	}
	t.room.Combat = &Combat{Round: 1}
	for id := range t.room.Tokens {
		t.joinCombat(id)
	}
	t.room.Combat.TurnOf = t.room.Combat.Order[0].TokenID
}

// joinCombat rolls initiative for a token and gives it a place in the order.
func (t *Table) joinCombat(tokenID string) {
	roll := rand.IntN(20) + 1
	token := t.room.Tokens[tokenID]
	if c := t.room.Characters[token.CharacterID]; c != nil {
		roll += modifier(c.Dex)
	} else if m := t.room.Monsters[token.MonsterID]; m != nil {
		roll += modifier(m.Dex)
	}
	t.room.Combat.Order = append(t.room.Combat.Order, &TurnEntry{TokenID: tokenID, Initiative: roll})
	t.room.Combat.sort()
}

func (c *Combat) sort() {
	slices.SortStableFunc(c.Order, func(a, b *TurnEntry) int { return b.Initiative - a.Initiative })
}

func modifier(score int) int {
	return score/2 - 5 // Go rounds down here, because scores are never negative
}

func (t *Table) nextTurn() {
	c := t.room.Combat
	place := slices.IndexFunc(c.Order, func(e *TurnEntry) bool { return e.TokenID == c.TurnOf })
	if place++; place >= len(c.Order) {
		place = 0
		c.Round++
	}
	c.TurnOf = c.Order[place].TokenID
	c.Moved, c.Dashed = 0, 0
}

func (t *Table) leaveCombat(tokenID string) {
	c := t.room.Combat
	if c == nil {
		return
	}
	if c.TurnOf == tokenID && len(c.Order) > 1 {
		t.nextTurn()
	}
	c.Order = slices.DeleteFunc(c.Order, func(e *TurnEntry) bool { return e.TokenID == tokenID })
	if len(c.Order) == 0 {
		t.room.Combat = nil
	}
}

// combatMessage handles everything the turn bar can do.
func (t *Table) combatMessage(m Message, from *Player) {
	c := t.room.Combat
	if m.Type == "startCombat" {
		if from.dm {
			t.startCombat()
		}
	} else if c != nil {
		turnToken := t.room.Tokens[c.TurnOf]
		theirTurn := turnToken != nil && t.canEditToken(from, turnToken)
		switch m.Type {
		case "endCombat":
			if from.dm {
				t.room.Combat = nil
			}
		case "nextTurn":
			// The browser says whose turn it wants to end, so that a double
			// click, or two people clicking at once, can't skip somebody.
			if theirTurn && m.ID == c.TurnOf {
				t.nextTurn()
			}
		case "dash":
			if theirTurn && m.ID == c.TurnOf {
				c.Dashed += t.speedOf(turnToken)
			}
		case "joinCombat":
			if from.dm && t.room.Tokens[m.ID] != nil && !t.isInCombat(m.ID) {
				t.joinCombat(m.ID)
			}
		case "leaveCombat":
			if from.dm {
				t.leaveCombat(m.ID)
			}
		case "setInitiative":
			token := t.room.Tokens[m.ID]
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
	for _, p := range t.players {
		p.sendIfNew("combat", object{"type": "combat", "combat": t.combatFor(p)})
	}
}

func (t *Table) combatFor(p *Player) any {
	c := t.room.Combat
	if c == nil {
		return nil
	}
	order := []object{}
	turnOf, moved, dashed := "", 0, 0
	for _, entry := range c.Order {
		token := t.room.Tokens[entry.TokenID]
		if token == nil || !t.knowsOf(p, token) {
			continue
		}
		order = append(order, object{
			"tokenId": entry.TokenID, "initiative": entry.Initiative,
			"name": t.nameFor(p, token), "canEdit": t.canEditToken(p, token),
		})
		if entry.TokenID == c.TurnOf {
			turnOf, moved, dashed = c.TurnOf, c.Moved, c.Dashed
		}
	}
	return object{"round": c.Round, "turnOf": turnOf, "moved": moved, "dashed": dashed, "order": order}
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
		for dy := -1; dy <= 1; dy++ {
			for dx := -1; dx <= 1; dx++ {
				next := step{here.x + dx, here.y + dy}
				if _, seen := from[next]; seen || !g.fits(next.x, next.y, token.Size) {
					continue
				}
				// No squeezing diagonally past the corner of a wall.
				if dx != 0 && dy != 0 &&
					(!g.fits(here.x+dx, here.y, token.Size) || !g.fits(here.x, here.y+dy, token.Size)) {
					continue
				}
				from[next] = here
				queue = append(queue, next)
			}
		}
	}
	return nil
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

// walk checks a player's move, and takes the feet from their turn. It returns
// false if the move isn't allowed. The DM may put tokens anywhere, so this is
// only for players.
func (t *Table) walk(token *Token, toX, toY int) bool {
	path := newGround(t.room.Map).route(token, toX, toY)
	if path == nil {
		return false
	}
	if c := t.room.Combat; c != nil && t.isInCombat(token.ID) {
		feet := len(path) * feetPerSquare
		if c.TurnOf != token.ID || c.Moved+feet > t.speedOf(token)+c.Dashed {
			return false
		}
		c.Moved += feet
	}
	// Look around at every step, so you notice the rooms you walk past.
	if t.room.Map.Vision {
		for _, s := range path {
			token.X, token.Y = s.x, s.y
			t.updateSights()
		}
	}
	return true
}

// countWalk keeps track of the feet a monster walks on its turn. Nothing stops
// the DM from going further.
func (t *Table) countWalk(token *Token, toX, toY int) {
	c := t.room.Combat
	if c == nil || c.TurnOf != token.ID || token.MonsterID == "" {
		return
	}
	c.Moved += len(newGround(t.room.Map).route(token, toX, toY)) * feetPerSquare
}

func (t *Table) isInCombat(tokenID string) bool {
	return slices.ContainsFunc(t.room.Combat.Order, func(e *TurnEntry) bool { return e.TokenID == tokenID })
}

// arrive finds a place for a character that a player puts on the map: next to a
// friend if there is one, and never inside rock or on top of somebody.
func (t *Table) arrive(token *Token) {
	for _, other := range t.room.Tokens {
		if c := t.room.Characters[other.CharacterID]; c != nil && c.OwnerID != "" && !other.Hidden {
			token.X, token.Y = other.X, other.Y
			break
		}
	}
	t.moveToFreeSpot(token)
}

func (t *Table) moveToFreeSpot(token *Token) {
	ground := newGround(t.room.Map)
	best, bestAway := step{token.X, token.Y}, 1e9
	for y := 0; y < ground.rows; y++ {
		for x := 0; x < ground.cols; x++ {
			away := distance(token.X, token.Y, x, y)
			if away < bestAway && ground.fits(x, y, token.Size) && !t.isTaken(x, y, token.Size) {
				best, bestAway = step{x, y}, away
			}
		}
	}
	token.X, token.Y = best.x, best.y
}

func (t *Table) isTaken(x, y, size int) bool {
	for _, token := range t.room.Tokens {
		if x+size > token.X && x < token.X+token.Size && y+size > token.Y && y < token.Y+token.Size {
			return true
		}
	}
	return false
}
