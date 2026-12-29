package main

// Rolling dice. The server rolls, so nobody can fake a natural 20.

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"regexp"
	"strconv"
	"strings"
)

// Dice is an expression such as "2d6+3", taken apart.
type Dice struct {
	groups []diceGroup
	bonus  int
}

type diceGroup struct {
	count, sides int
	minus        bool
}

var (
	dicePart   = regexp.MustCompile(`([+-]?)(\d*)d(\d+)|([+-]?)(\d+)`)
	errBadDice = errors.New("not dice")
)

func parseDice(text string) (Dice, error) {
	text = strings.ToLower(strings.Join(strings.Fields(text), ""))
	text = strings.ReplaceAll(text, "−", "-")
	var d Dice
	end, total := 0, 0
	for _, at := range dicePart.FindAllStringSubmatchIndex(text, 20) {
		part := func(i int) string {
			if at[2*i] < 0 {
				return ""
			}
			return text[at[2*i]:at[2*i+1]]
		}
		// Every part must follow the one before, and have a + or - in between.
		if at[0] != end || (end > 0 && part(1)+part(4) == "") {
			return Dice{}, errBadDice
		}
		end = at[1]
		if part(3) != "" {
			count, sides := 1, atoi(part(3))
			if part(2) != "" {
				count = atoi(part(2))
			}
			total += count
			if count < 1 || total > 100 || sides < 2 || sides > 1000 {
				return Dice{}, errBadDice
			}
			d.groups = append(d.groups, diceGroup{count, sides, part(1) == "-"})
		} else if n := atoi(part(5)); part(4) == "-" {
			d.bonus -= n
		} else {
			d.bonus += n
		}
	}
	if end != len(text) || len(d.groups) == 0 {
		return Dice{}, errBadDice
	}
	return d, nil
}

// parseAmount also takes a number without dice, such as the 70 of Heal.
func parseAmount(text string) (Dice, error) {
	if n, err := strconv.Atoi(strings.TrimSpace(text)); err == nil {
		return Dice{bonus: clamp(n, 0, 9999)}, nil
	}
	return parseDice(text)
}

// plus adds other dice a number of times: 8d6 plus 2 times 1d6 is 10d6.
func (d Dice) plus(other Dice, times int) Dice {
	d.groups = append([]diceGroup{}, d.groups...)
	d.bonus += other.bonus * times
	for _, extra := range other.groups {
		extra.count *= times
		found := false
		for i := range d.groups {
			if d.groups[i].sides == extra.sides && d.groups[i].minus == extra.minus {
				d.groups[i].count += extra.count
				found = true
				break
			}
		}
		if !found && extra.count > 0 {
			d.groups = append(d.groups, extra)
		}
	}
	return d
}

func (d Dice) String() string {
	var text strings.Builder
	for i, group := range d.groups {
		if group.minus {
			text.WriteString("-")
		} else if i > 0 {
			text.WriteString("+")
		}
		fmt.Fprintf(&text, "%dd%d", group.count, group.sides)
	}
	switch {
	case len(d.groups) == 0:
		fmt.Fprintf(&text, "%d", d.bonus)
	case d.bonus != 0:
		fmt.Fprintf(&text, "%+d", d.bonus)
	}
	return text.String()
}

// atoi reads a number, and keeps it small enough to calculate with.
func atoi(s string) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		return 9999
	}
	return min(n, 9999)
}

// isD20 says if this is a single d20, such as for an attack or a check. Only
// those have advantage, natural 20s and natural 1s.
func (d Dice) isD20() bool {
	return len(d.groups) == 1 && d.groups[0] == diceGroup{1, 20, false}
}

// roll returns what every die shows, and what they add up to without the bonus.
func (d Dice) roll() (faces []int, sum int) {
	for _, group := range d.groups {
		for range group.count {
			face := rand.IntN(group.sides) + 1
			faces = append(faces, face)
			if group.minus {
				sum -= face
			} else {
				sum += face
			}
		}
	}
	return faces, sum
}

// limits is the lowest and highest the dice can show, without the bonus.
func (d Dice) limits() (low, high int) {
	for _, group := range d.groups {
		if group.minus {
			low, high = low-group.count*group.sides, high-group.count
		} else {
			low, high = low+group.count, high+group.count*group.sides
		}
	}
	return low, high
}

// roll handles somebody rolling dice, or typing in what their real dice show.
func (t *Table) roll(m Message, from *Player) {
	dice, err := parseDice(m.Dice)
	if err != nil {
		return
	}
	entry := Entry{
		Kind: "roll", Who: from.name, Text: shorten(strings.TrimSpace(m.Name), 100),
		Dice: shorten(strings.Join(strings.Fields(m.Dice), ""), 60), Bonus: dice.bonus,
	}

	var sum int
	if m.Real {
		low, high := dice.limits()
		if m.Value < low || m.Value > high {
			return
		}
		sum = m.Value
		entry.Faces, entry.Real = []int{sum}, true
	} else {
		entry.Faces, sum = dice.roll()
		if dice.isD20() && (m.Mode == "advantage" || m.Mode == "disadvantage") {
			_, second := dice.roll()
			entry.Faces = append(entry.Faces, second)
			entry.Mode = m.Mode
			if m.Mode == "advantage" {
				sum = max(sum, second)
			} else {
				sum = min(sum, second)
			}
		}
	}
	entry.Total = sum + dice.bonus
	if dice.isD20() && (sum == 20 || sum == 1) {
		entry.Natural = sum
	}

	// Who hears it? A secret roll stays with the DM. A roll for a monster goes
	// to those who can see the monster, because the text has its name.
	entry.Secret = from.dm && m.On
	if token := t.scene.Tokens[m.ID]; token != nil && !entry.Secret {
		entry.For = t.audience(token)
	}
	entry.ByDM = from.dm
	t.log(entry)
}
