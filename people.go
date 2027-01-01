package main

// Who the players are. Everybody chooses a PIN, so that nobody can sit down as
// somebody else. A browser where that worked gets a long random key, and
// doesn't have to ask again.

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
)

const (
	minPIN     = 4
	maxPIN     = 40
	maxKeys    = 10 // browsers that stay logged in, for each person
	pinTries   = 5  // wrong PINs before you have to wait
	pinRounds  = 200_000
	maxPerson  = 20 // characters of one player
	maxPersist = time.Hour
)

// Person is a player we remember between visits.
type Person struct {
	ID   string   `json:"id"`
	Name string   `json:"name"`
	Salt string   `json:"salt,omitempty"`
	PIN  string   `json:"pin,omitempty"`  // worked out from the PIN and the salt, never the PIN itself
	Keys []string `json:"keys,omitempty"` // the same for the browsers that stay logged in

	wrong int       // PINs in a row
	until time.Time // no new tries before this
}

// personView is all that browsers get to know about a person.
type personView struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	HasPIN bool   `json:"hasPin"`
}

func (t *Table) peopleList() []personView {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.sortedPeople()
}

func (t *Table) sortedPeople() []personView {
	list := []personView{}
	for _, person := range t.room.People {
		list = append(list, personView{person.ID, person.Name, person.PIN != ""})
	}
	slices.SortFunc(list, func(a, b personView) int { return strings.Compare(a.Name+a.ID, b.Name+b.ID) })
	return list
}

func hashKey(key string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(key))) }

// hashPIN is slow on purpose. PINs are short, so a thief with our files must not
// be able to try them all quickly.
func hashPIN(pin, salt string) string {
	sum, err := pbkdf2.Key(sha256.New, pin, []byte(salt), pinRounds, 32)
	if err != nil {
		panic(err)
	}
	return hex.EncodeToString(sum)
}

// hasKey says if this browser is logged in as this person.
func (t *Table) hasKey(personID, key string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	person := t.room.People[personID]
	if person == nil || key == "" {
		return false
	}
	hash := hashKey(key)
	return slices.ContainsFunc(person.Keys, func(other string) bool { return sameCode(other, hash) })
}

// cleanName takes out letters that you can't see, which could make one name look
// just like another.
func cleanName(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		if !unicode.IsGraphic(r) {
			return -1
		}
		return r
	}, name)
	return shorten(strings.Join(strings.Fields(name), " "), 30)
}

func isDMName(name string) bool {
	letters := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
	return letters == "dm" || letters == "gm" || letters == "dungeonmaster"
}

// sit works out who a player is, from the PIN they typed. The answer is empty
// when it worked, and otherwise says what to do.
func (t *Table) sit(p *Player, m Message) (problem string) {
	if m.PersonID == "" && m.Name == "" {
		return " " // they only gave the code, so just ask
	}
	t.mu.Lock()
	name := cleanName(m.Name)
	person := t.room.People[m.PersonID]
	if person == nil {
		for _, other := range t.room.People {
			if name != "" && strings.EqualFold(other.Name, name) {
				person = other
			}
		}
	}
	var salt, want string
	if person != nil {
		salt, want = person.Salt, person.PIN
		if wait := time.Until(person.until); wait > 0 {
			t.mu.Unlock()
			return fmt.Sprintf("Too many wrong PINs for %s. Try again in %d minutes.", person.Name, int(wait.Minutes())+1)
		}
	}
	t.mu.Unlock()

	if person == nil && name == "" {
		return " "
	}
	if m.PIN == "" && person != nil {
		if want != "" {
			return person.Name + " has played here before. Type the PIN."
		}
		return " "
	}
	if length := len([]rune(m.PIN)); want == "" && length < minPIN || length > maxPIN {
		return fmt.Sprintf("Choose a PIN of at least %d characters.", minPIN)
	}
	if salt == "" {
		salt = newID()
	}
	hash := hashPIN(m.PIN, salt) // slow, so not while everybody waits for us

	t.mu.Lock()
	defer t.mu.Unlock()
	switch {
	case person == nil:
		for _, other := range t.room.People {
			if strings.EqualFold(other.Name, name) {
				return "Somebody just took that name."
			}
		}
		if isDMName(name) {
			return "That name is for the DM. Choose another one."
		}
		if len(t.room.People) >= maxPeople {
			return "The table is full. Ask your DM to remove somebody."
		}
		person = &Person{ID: newID(), Name: name, Salt: salt, PIN: hash}
		t.room.People[person.ID] = person
	case t.room.People[person.ID] != person || person.PIN != want:
		return "Something changed in the meantime. Try again."
	case want == "": // from before there were PINs, or the DM took it off
		person.Salt, person.PIN = salt, hash
	case !sameCode(want, hash):
		if person.wrong++; person.wrong%pinTries == 0 {
			person.until = time.Now().Add(min(time.Minute<<min(person.wrong/pinTries-1, 6), maxPersist))
		}
		return "That isn’t the right PIN. Your DM can take it off if you forgot it."
	}
	person.wrong = 0
	p.key = rand.Text()
	person.Keys = append(person.Keys, hashKey(p.key))
	if extra := len(person.Keys) - maxKeys; extra > 0 {
		person.Keys = slices.Clone(person.Keys[extra:])
	}
	p.personID, p.name = person.ID, person.Name
	t.changed = true
	return ""
}

// personMessage is for the DM: taking off a PIN that somebody forgot, and
// removing somebody from the table.
func (t *Table) personMessage(m Message) {
	person := t.room.People[m.ID]
	if person == nil {
		return
	}
	person.Salt, person.PIN, person.Keys, person.wrong, person.until = "", "", nil, 0, time.Time{}
	if m.Type == "removePerson" {
		delete(t.room.People, person.ID)
		for _, c := range t.room.Characters {
			if c.OwnerID == person.ID { // the DM keeps them, and can give them away
				c.OwnerID = ""
				t.tell("characters", c.ID, object{"ownerId": ""}, "")
			}
		}
		// Or they could come straight back. The others stay logged in.
		t.newPlayerCode()
		t.lookEverywhere()
	}
	for _, p := range t.players {
		if p.personID == person.ID {
			p.gone = true
			p.drop()
		}
	}
	t.changed = true
	t.sendPlayers()
}
