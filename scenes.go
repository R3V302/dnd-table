package main

// Scenes: every map has its own tokens and its own fight. The players are all
// on one of them, the live one. Each DM tab can look at another one, to prepare
// it while the players carry on.
//
// While a message is handled, t.scene is the scene that it is about. That's why
// the other files can say t.scene.Tokens without knowing which map it is.

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const maxScenes = 50

type Scene struct {
	ID     string            `json:"id"`
	Name   string            `json:"name"`
	Map    Map               `json:"map"`
	Tokens map[string]*Token `json:"tokens"`
	Combat *Combat           `json:"combat"` // nil when nobody is fighting

	// Worked out again after each change, and not saved.
	sights     map[string]Sight // what each person sees, by person id
	partySight Sight            // what the whole party sees together
}

func newScene(name string, floor []string) *Scene {
	return &Scene{
		ID: newID(), Name: name, Tokens: map[string]*Token{},
		Map: Map{Cols: 30, Rows: 19, Floor: floor},
	}
}

// sceneOf is the scene a player is looking at. The DM can choose, and players
// follow their character.
func (t *Table) sceneOf(p *Player) *Scene {
	if scene := t.room.Scenes[p.sceneID]; scene != nil {
		return scene
	}
	return t.room.Scenes[t.room.Live]
}

// homeOf is where a person's character is. With characters on several maps, you
// stay where you are for as long as one is there. Without any, you are with the
// party.
func (t *Table) homeOf(personID, now string) *Scene {
	ids := []string{now, t.room.Live}
	for id := range t.room.Scenes {
		ids = append(ids, id)
	}
	slices.Sort(ids[2:]) // so that the answer is always the same
	for _, id := range ids {
		if scene := t.room.Scenes[id]; scene != nil && t.hasCharacterOf(scene, personID) {
			return scene
		}
	}
	return t.room.Scenes[t.room.Live]
}

func (t *Table) hasCharacterOf(scene *Scene, personID string) bool {
	for _, token := range scene.Tokens {
		if c := t.room.Characters[token.CharacterID]; c != nil && c.OwnerID != "" && c.OwnerID == personID {
			return true
		}
	}
	return false
}

// followCharacters runs after every change. When somebody's character is on
// another map now, their screen goes there too.
func (t *Table) followCharacters() {
	for _, p := range t.players {
		if !p.dm {
			if home := t.homeOf(p.personID, p.sceneID); home.ID != p.sceneID {
				t.enter(p, home)
			}
		}
	}
	t.sendMaps()
}

// partyOn lists the players' characters on a map.
func (t *Table) partyOn(scene *Scene) []string {
	names := []string{}
	for _, token := range scene.Tokens {
		if c := t.room.Characters[token.CharacterID]; c != nil && c.OwnerID != "" {
			names = append(names, c.Name)
		}
	}
	slices.Sort(names)
	return names
}

// in does something in another scene, and then comes back to this one.
func (t *Table) in(scene *Scene, do func()) {
	before := t.scene
	t.scene = scene
	do()
	t.scene = before
}

// here lists the players who are looking at this scene.
func (t *Table) here() []*Player {
	var list []*Player
	for _, p := range t.players {
		if t.sceneOf(p) == t.scene {
			list = append(list, p)
		}
	}
	return list
}

// lookEverywhere is for changes to a character, whose token can be anywhere.
func (t *Table) lookEverywhere() {
	for _, scene := range t.room.Scenes {
		t.in(scene, t.look)
	}
}

// sceneMessage handles the list of maps. Only the DM gets here.
func (t *Table) sceneMessage(m Message, from *Player) {
	scene := t.room.Scenes[m.ID]
	name := shorten(strings.TrimSpace(m.Name), 60)
	switch m.Type {
	case "addMap":
		if len(t.room.Scenes) >= maxScenes || name == "" {
			return
		}
		// One room in the middle, to dig on from.
		scene = newScene(name, room(11, 6, 8, 6))
		t.room.Scenes[scene.ID] = scene
		t.enter(from, scene)
	case "renameMap":
		if scene == nil || name == "" {
			return
		}
		scene.Name = name
	case "viewMap":
		if scene == nil {
			return
		}
		t.enter(from, scene)
	case "showMap":
		if scene == nil {
			return
		}
		t.goLive(scene, from)
	case "deleteMap":
		if scene == nil || scene.ID == t.room.Live || len(t.partyOn(scene)) > 0 {
			return // the players are there
		}
		monsters := map[string]*Monster{}
		for _, token := range scene.Tokens {
			if monster := t.room.Monsters[token.MonsterID]; monster != nil {
				monsters[monster.ID] = monster
			}
		}
		t.deleteScene(scene)
		t.canUndo(from, "delete “"+scene.Name+"”", func() {
			t.room.Scenes[scene.ID] = scene
			for id, monster := range monsters {
				t.room.Monsters[id] = monster
			}
		})
	}
	t.changed = true
	t.sendMaps()
}

func room(x, y, width, height int) []string {
	var floor []string
	for j := y; j < y+height; j++ {
		for i := x; i < x+width; i++ {
			floor = append(floor, cellKey(i, j))
		}
	}
	return floor
}

// goLive takes the whole party to a map, wherever they are now.
func (t *Table) goLive(next *Scene, from *Player) {
	var party []*Token
	for _, scene := range t.room.Scenes {
		if scene == next {
			continue // they are there already
		}
		t.in(scene, func() {
			for id, token := range t.scene.Tokens {
				if c := t.room.Characters[token.CharacterID]; c != nil && c.OwnerID != "" {
					party = append(party, token)
					t.removeToken(id)
				}
			}
		})
	}
	slices.SortFunc(party, func(a, b *Token) int { return strings.Compare(a.Name, b.Name) })
	t.room.Live = next.ID
	t.in(next, func() {
		for _, token := range party {
			t.removeCharacterToken(token.CharacterID)
			t.arriveAtStart(token)
			t.tell("tokens", token.ID, nil, "")
		}
		t.look()
	})
	if t.sceneOf(from) != next {
		t.enter(from, next)
	}
}

// arriveAtStart puts a token where the DM said the party starts, or else in the
// first room.
func (t *Table) arriveAtStart(token *Token) {
	token.X, token.Y = 0, 0
	if start := t.scene.Map.Start; start != nil {
		token.X, token.Y = start.X, start.Y
	}
	token.tidy(t.scene.Map)
	t.moveToFreeSpot(token)
	t.scene.Tokens[token.ID] = token
	if t.scene.Combat != nil {
		t.joinCombat(token.ID)
	}
}

// removeCharacterToken takes a character off this map, if it's there.
func (t *Table) removeCharacterToken(characterID string) {
	for id, token := range t.scene.Tokens {
		if token.CharacterID == characterID {
			t.removeToken(id)
		}
	}
}

// takeFromOtherMaps makes sure a character is only in one place at a time.
func (t *Table) takeFromOtherMaps(characterID string) {
	here := t.scene
	for _, scene := range t.room.Scenes {
		if scene != here {
			t.in(scene, func() { t.removeCharacterToken(characterID) })
		}
	}
}

func (t *Table) deleteScene(scene *Scene) {
	for _, token := range scene.Tokens {
		delete(t.room.Monsters, token.MonsterID)
	}
	delete(t.room.Scenes, scene.ID)
	if t.scene == scene {
		t.scene = t.room.Scenes[t.room.Live]
	}
	for _, p := range t.players {
		if p.sceneID == scene.ID {
			t.enter(p, t.room.Scenes[t.room.Live])
		}
	}
}

// enter shows a scene to one player, by sending everything they may know of it.
func (t *Table) enter(p *Player, scene *Scene) {
	p.sceneID = scene.ID
	p.knows, p.last = map[string]bool{}, map[string]string{}
	t.in(scene, func() {
		t.updateSights()
		t.welcome(p)
	})
}

type mapName struct {
	ID     string      `json:"id"`
	Name   string      `json:"name"`
	Party  []string    `json:"party"`  // the players' characters there
	Stairs []stairName `json:"stairs"` // to link other stairs to
}

type stairName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// mapsFor lists the maps for the DM. For players it's empty, because a name can
// give away what is coming.
func (t *Table) mapsFor(p *Player) object {
	list := []mapName{}
	if p.dm {
		for _, scene := range t.room.Scenes {
			stairs := []stairName{}
			for _, thing := range scene.Map.Things {
				if thing.Kind == "stairs" {
					stairs = append(stairs, stairName{thing.ID, thing.Name})
				}
			}
			list = append(list, mapName{scene.ID, scene.Name, t.partyOn(scene), stairs})
		}
		slices.SortFunc(list, func(a, b mapName) int {
			return strings.Compare(strings.ToLower(a.Name)+a.ID, strings.ToLower(b.Name)+b.ID)
		})
	}
	return object{"type": "maps", "maps": list, "live": t.room.Live}
}

func (t *Table) sendMaps() {
	for _, p := range t.players {
		if p.dm {
			p.sendIfNew("maps", t.mapsFor(p))
		}
	}
}

// openScenes gets the maps ready after loading. Before there were several maps,
// the room itself had the map, the tokens and the fight.
func (t *Table) openScenes() {
	r := t.room
	if len(r.Scenes) == 0 {
		scene := newScene("First map", nil)
		if r.OldMap != nil {
			scene.Map = *r.OldMap
			if image := scene.Map.Image; image != nil {
				os.Rename(filepath.Join(t.dataDir, "map-image"), t.imageFile(image.ID))
			}
		} else {
			scene.Map.Floor = starterFloor()
		}
		if r.OldTokens != nil {
			scene.Tokens = r.OldTokens
		}
		scene.Combat = r.OldCombat
		r.Scenes = map[string]*Scene{scene.ID: scene}
		r.Live = scene.ID
	}
	r.OldMap, r.OldTokens, r.OldCombat = nil, nil, nil
	if r.Scenes[r.Live] == nil {
		for id := range r.Scenes {
			r.Live = id
		}
	}

	// Older saves may lack newer fields, so bring everything within limits.
	for id, scene := range r.Scenes {
		scene.ID = id
		if scene.Tokens == nil {
			scene.Tokens = map[string]*Token{}
		}
		if scene.Map.Floor == nil {
			scene.Map.Floor = []string{}
		}
		scene.Map.Cols = clamp(scene.Map.Cols, 5, 80)
		scene.Map.Rows = clamp(scene.Map.Rows, 5, 80)
		for _, token := range scene.Tokens {
			token.tidy(scene.Map)
		}
		if scene.Combat != nil && len(scene.Combat.Order) == 0 {
			scene.Combat = nil
		}
		t.in(scene, t.giveStats)
	}
	t.scene = r.Scenes[r.Live]
}
