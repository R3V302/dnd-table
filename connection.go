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
	"sync"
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

	key        string        // sent once, so this browser can stay logged in
	pictureKey string        // to ask for the map picture, see picture.go
	asking     sync.Mutex    // for a picture
	took       time.Duration // how long their last message kept us busy
	gone       bool          // the DM removed them
}

// drop ends a connection. The browser tries again by itself.
func (p *Player) drop() {
	if p.conn != nil {
		p.conn.Close()
	}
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
		p.drop()
	}
}

var upgrader = websocket.Upgrader{}

func (t *Table) serveSocket(w http.ResponseWriter, r *http.Request) {
	address := addressOf(r)
	if !t.guard.connect(address) {
		http.Error(w, "Too many connections.", http.StatusTooManyRequests)
		return
	}
	defer t.guard.disconnect(address)
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade has already answered the browser
	}
	defer conn.Close()

	// The first message must be a "join", and a small one.
	conn.SetReadLimit(4 * 1024)
	conn.SetReadDeadline(time.Now().Add(15 * time.Second))
	var hello Message
	if conn.ReadJSON(&hello) != nil || hello.Type != "join" {
		return
	}
	dm, known, problem := t.letIn(hello, address)
	if problem != "" {
		time.Sleep(700 * time.Millisecond) // slows down guessing
		conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(4001, problem), time.Now().Add(time.Second))
		return
	}
	conn.SetReadDeadline(time.Now().Add(waitMax))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(waitMax))
	})

	player := &Player{
		id: newID(), name: "DM", dm: dm, knows: map[string]bool{}, last: map[string]string{},
		conn: conn, outbox: make(chan []byte, 256), pictureKey: newID(),
	}
	go player.write()
	defer close(player.outbox) // runs last, when nobody can send to it any more

	// Ask players who they are, until we know.
	if known {
		known = t.sitAgain(player, hello)
	}
	for tries := 0; !dm && !known; tries++ {
		problem := t.sit(player, hello)
		if problem == "" {
			break
		}
		if tries > 50 {
			return
		}
		time.Sleep(200 * time.Millisecond)
		player.sendObject(object{"type": "whoAreYou", "people": t.peopleList(), "problem": strings.TrimSpace(problem)})
		hello = Message{}
		if conn.ReadJSON(&hello) != nil {
			return
		}
	}
	conn.SetReadLimit(256 * 1024)
	defer t.leave(player)
	t.sitDown(player)

	var speed pace
	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var m Message
		if json.Unmarshal(data, &m) == nil {
			t.handle(m, player)
			if !player.dm {
				speed.wait(m.Type, player.took)
			}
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

// letIn checks the code, or the key of a browser that is logged in already. It
// says what is wrong, if anything.
func (t *Table) letIn(m Message, address string) (dm, known bool, problem string) {
	if t.hasKey(m.PersonID, m.Key) {
		return false, true, "" // also with an old code, so a new one doesn't bother them
	}
	if !t.guard.mayGuess(address) {
		return false, false, "Too many wrong codes. Wait a minute, and try again."
	}
	if t.isDMCode(m.Code) {
		return true, false, ""
	}
	if t.isPlayerCode(m.Code) {
		return false, false, ""
	}
	t.guard.wrongCode(address)
	return false, false, "That code doesn’t match. Check it with your DM."
}

// sitAgain is for a browser with a key.
func (t *Table) sitAgain(p *Player, m Message) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	person := t.room.People[m.PersonID]
	if person == nil {
		return false
	}
	p.personID, p.name, p.key = person.ID, person.Name, m.Key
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
		"key": p.key, "pictureKey": p.pictureKey,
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
