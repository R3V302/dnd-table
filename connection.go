package main

// One WebSocket connection per player. Each has two goroutines: one reads what
// the browser sends, the other writes what we want to tell it.

import (
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

const (
	pingEvery = 30 * time.Second
	waitMax   = 70 * time.Second // give up on a browser that is silent this long
	maxPeople = 50
)

// Player is one open browser tab.
type Player struct {
	id       string
	name     string
	personID string // which Person this is, or empty for the DM
	dm       bool
	sceneID  string            // the map it shows, which only the DM can choose
	knows    map[string]bool   // ids of the tokens and characters it has been sent
	last     map[string]string // the latest map and turns it was sent
	conn     *websocket.Conn
	outbox   chan []byte
}

// sendIfNew sends a map or combat message, unless it's the same as last time.
func (p *Player) sendIfNew(kind string, message object) {
	data, _ := json.Marshal(message)
	if p.last[kind] == string(data) {
		return
	}
	p.last[kind] = string(data)
	p.sendObject(message)
}

// sendObject queues a message. If the queue is full, the connection is stuck,
// so we drop it. The browser reconnects and gets the whole game again.
func (p *Player) sendObject(message any) {
	data, err := json.Marshal(message)
	if err != nil {
		log.Println("could not write message:", err)
		return
	}
	select {
	case p.outbox <- data:
	default:
		p.conn.Close()
	}
}

var upgrader = websocket.Upgrader{}

func (t *Table) serveSocket(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade has already answered the browser
	}
	defer conn.Close()

	conn.SetReadLimit(256 * 1024)
	conn.SetReadDeadline(time.Now().Add(waitMax))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(waitMax))
	})

	// The first message must be a "join" with one of the two codes.
	var hello Message
	if conn.ReadJSON(&hello) != nil || hello.Type != "join" {
		return
	}
	dm := t.isDMCode(hello.Code)
	if !dm && !t.isPlayerCode(hello.Code) {
		time.Sleep(700 * time.Millisecond) // slows down guessing
		conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(4001, "Wrong room code"), time.Now().Add(time.Second))
		return
	}

	player := &Player{
		id: newID(), name: "DM", dm: dm, knows: map[string]bool{}, last: map[string]string{},
		conn: conn, outbox: make(chan []byte, 256),
	}
	go player.write()
	defer close(player.outbox) // runs last, when nobody can send to it any more

	// Ask players who they are, until we know.
	for !dm && !t.recognise(player, hello) {
		player.sendObject(object{"type": "whoAreYou", "people": t.peopleList()})
		if conn.ReadJSON(&hello) != nil {
			return
		}
	}
	t.sitDown(player)
	defer t.leave(player)

	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var m Message
		if json.Unmarshal(data, &m) == nil {
			t.handle(m, player)
		}
	}
}

// write is the only place that sends normal messages on the connection.
func (p *Player) write() {
	ping := time.NewTicker(pingEvery)
	defer ping.Stop()
	defer p.conn.Close()
	for {
		var err error
		select {
		case data, open := <-p.outbox:
			if !open {
				return
			}
			p.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			err = p.conn.WriteMessage(websocket.TextMessage, data)
		case <-ping.C:
			err = p.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second))
		}
		if err != nil {
			return
		}
	}
}

func sameCode(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func (t *Table) isPlayerCode(code string) bool {
	t.mu.Lock() // the DM can change it
	defer t.mu.Unlock()
	return sameCode(code, t.room.Code)
}

// codeFor is the player code, for the DM to pass on.
func (t *Table) codeFor(p *Player) string {
	if p.dm {
		return t.room.Code
	}
	return ""
}

func (t *Table) castsFor(p *Player) []Cast {
	if p.dm {
		return append([]Cast{}, t.casts...)
	}
	return []Cast{}
}

func (t *Table) undoFor(p *Player) string {
	if p.dm {
		return t.undoLabel()
	}
	return ""
}

func (t *Table) isDMCode(code string) bool { return sameCode(code, t.room.DMCode) }

// recognise works out which Person a player is, and remembers new ones.
func (t *Table) recognise(p *Player, m Message) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	person, found := t.room.People[m.PersonID]
	if name := shorten(strings.TrimSpace(m.Name), 30); !found && name != "" {
		// Typing a name we already know makes you that person.
		for _, other := range t.room.People {
			if strings.EqualFold(other.Name, name) {
				person, found = other, true
			}
		}
		if !found && len(t.room.People) < maxPeople {
			person, found = &Person{ID: newID(), Name: name}, true
			t.room.People[person.ID] = person
			t.changed = true
		}
	}
	if !found {
		return false
	}
	p.personID, p.name = person.ID, person.Name
	return true
}

func (t *Table) sitDown(p *Player) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.players = append(t.players, p)
	home := t.sceneOf(p)
	if !p.dm {
		home = t.homeOf(p.personID, "")
	}
	t.enter(p, home)
	t.sendPlayers()
}

// welcome sends a player everything they may know about the scene they are in.
func (t *Table) welcome(p *Player) {
	// Only put in what this player is allowed to see.
	tokens := map[string]*Token{}
	for id, token := range t.scene.Tokens {
		if t.canSeeToken(p, token) {
			tokens[id] = token
			p.knows[id] = true
		}
	}
	characters := map[string]*Character{}
	for id, character := range t.room.Characters {
		if t.canSeeCharacter(p, character) {
			characters[id] = character
			p.knows[id] = true
		}
	}
	monsters := map[string]*Monster{}
	if p.dm {
		for id, monster := range t.room.Monsters {
			if monster.Saved {
				monsters[id] = monster
				p.knows[id] = true
			}
		}
		for _, token := range t.scene.Tokens {
			if monster := t.room.Monsters[token.MonsterID]; monster != nil {
				monsters[monster.ID] = monster
				p.knows[monster.ID] = true
			}
		}
	}
	p.sendObject(object{
		"type": "welcome", "version": version, "you": p.id, "personId": p.personID, "dm": p.dm,
		"map": t.mapFor(p), "tokens": tokens, "characters": characters, "monsters": monsters,
		"combat": t.combatFor(p), "log": t.logFor(p),
		"maps": t.mapsFor(p)["maps"], "live": t.room.Live,
		"code": t.codeFor(p), "undo": t.undoFor(p), "casts": t.castsFor(p),
		"progress": t.progressFor(p), "watch": t.watchFor(p),
	})
}

func (t *Table) leave(p *Player) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.players = slices.DeleteFunc(t.players, func(other *Player) bool { return other == p })
	t.sendPlayers()
}

// sendPlayers tells everyone who is here now, and who has ever played.
func (t *Table) sendPlayers() {
	online := []string{}
	for _, player := range t.players {
		if !slices.Contains(online, player.name) {
			online = append(online, player.name)
		}
	}
	t.broadcast(object{"type": "players", "online": online, "people": t.sortedPeople()})
}

func (t *Table) peopleList() []*Person {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.sortedPeople()
}

func (t *Table) sortedPeople() []*Person {
	list := []*Person{}
	for _, person := range t.room.People {
		list = append(list, person)
	}
	slices.SortFunc(list, func(a, b *Person) int { return strings.Compare(a.Name, b.Name) })
	return list
}
