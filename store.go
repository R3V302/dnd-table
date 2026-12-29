package main

// Loads the game from data/room.json and saves it there.

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

func openTable(dataDir string) (*Table, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	t := &Table{dataDir: dataDir}

	data, err := os.ReadFile(t.roomFile())
	switch {
	case errors.Is(err, fs.ErrNotExist):
		t.room = newRoom()
	case err != nil:
		return nil, err
	default:
		t.room = &Room{}
		if err := json.Unmarshal(data, t.room); err != nil {
			return nil, fmt.Errorf("%s is damaged: %w", t.roomFile(), err)
		}
	}

	if code := os.Getenv("ROOM_CODE"); code != "" {
		t.room.Code = code
	}
	if code := os.Getenv("DM_CODE"); code != "" {
		t.room.DMCode = code
	}
	if t.room.Code == "" {
		t.room.Code = newCode()
	}
	if t.room.DMCode == "" {
		t.room.DMCode = newCode()
	}
	if t.room.Code == t.room.DMCode {
		return nil, errors.New("the player code and the DM code must be different")
	}
	if t.room.People == nil {
		t.room.People = map[string]*Person{}
	}
	if t.room.Characters == nil {
		t.room.Characters = map[string]*Character{}
	}
	if t.room.Monsters == nil {
		t.room.Monsters = map[string]*Monster{}
	}
	for _, character := range t.room.Characters {
		character.tidy()
		// From before the sheet knew the classes: fill in the spell slots.
		if class := classOf(character.ClassName); class != nil && slices.Max(character.Slots) == 0 {
			character.Slots = slices.Clone(class.Slots[character.Level-1])
		}
	}
	t.room.StartLevel = clamp(t.room.StartLevel, 1, 20)
	for _, monster := range t.room.Monsters {
		monster.tidy()
	}
	if len(data) > 0 {
		t.backUp(data) // before anything about it changes
		if t.room.OldMap != nil {
			os.WriteFile(filepath.Join(t.backupDir(), "before-several-maps.json"), data, 0o600)
		}
	}
	t.openScenes()
	t.cleanImages()
	if err := t.writeCodes(); err != nil {
		return nil, err
	}
	t.changed = true
	return t, t.save()
}

func (t *Table) roomFile() string { return filepath.Join(t.dataDir, "room.json") }
func (t *Table) imageFile(id string) string {
	return filepath.Join(t.dataDir, "map-image-"+id)
}

// save writes the game to disk if anything changed since last time.
func (t *Table) save() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.changed {
		return nil
	}
	data, err := json.MarshalIndent(t.room, "", "  ")
	if err != nil {
		return err
	}
	// Write a temporary file first, so a crash can't leave a half-written save.
	temporary := t.roomFile() + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(temporary, t.roomFile()); err != nil {
		return err
	}
	t.changed = false
	return nil
}

func (t *Table) saveEverySecond() {
	for range time.Tick(time.Second) {
		if err := t.save(); err != nil {
			log.Println("could not save:", err)
			continue
		}
		if data, err := os.ReadFile(t.roomFile()); err == nil && t.needsBackup() {
			t.backUp(data)
		}
	}
}

func newRoom() *Room {
	return &Room{Code: newCode()}
}

func starterFloor() []string {
	// A little dungeon to start in: x, y, width and height of each open area.
	areas := [][4]int{
		{2, 2, 7, 5}, {9, 4, 4, 1}, {13, 2, 6, 6}, {15, 8, 1, 4},
		{12, 12, 9, 5}, {4, 7, 1, 5}, {2, 12, 6, 5}, {8, 14, 4, 1},
		{19, 4, 4, 1}, {23, 2, 5, 7}, {25, 9, 1, 5}, {21, 14, 7, 1},
	}
	floor := []string{}
	for _, a := range areas {
		floor = append(floor, room(a[0], a[1], a[2], a[3])...)
	}
	return floor
}

func newID() string {
	data := make([]byte, 16)
	if _, err := rand.Read(data); err != nil {
		panic(err)
	}
	return fmt.Sprintf("%x", data)
}

func newCode() string {
	const letters = "abcdefghjkmnpqrstuvwxyz23456789" // no l/1/i/o/0 mix-ups
	code := make([]byte, 8)
	for i := range code {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(letters))))
		if err != nil {
			panic(err)
		}
		code[i] = letters[n.Int64()]
	}
	return string(code)
}

// ---------- Backups ----------

const keepBackups = 14

func (t *Table) backupDir() string { return filepath.Join(t.dataDir, "backups") }

// todaysBackup is one file per day, named so that they sort by date.
func (t *Table) todaysBackup() string {
	return filepath.Join(t.backupDir(), "room-"+time.Now().Format("2006-01-02")+".json")
}

func (t *Table) needsBackup() bool {
	_, err := os.Stat(t.todaysBackup())
	return errors.Is(err, fs.ErrNotExist)
}

// backUp keeps a copy of the game for each day, and clears out the oldest ones.
// Pictures aren't in it, but they are only deleted when no copy needs them.
func (t *Table) backUp(data []byte) {
	if !t.needsBackup() {
		return
	}
	if err := os.MkdirAll(t.backupDir(), 0o700); err != nil {
		log.Println("could not make a backup:", err)
		return
	}
	if err := os.WriteFile(t.todaysBackup(), data, 0o600); err != nil {
		log.Println("could not make a backup:", err)
		return
	}
	files, _ := filepath.Glob(filepath.Join(t.backupDir(), "room-*.json"))
	slices.Sort(files)
	for len(files) > keepBackups {
		os.Remove(files[0])
		files = files[1:]
	}
}

// cleanImages deletes pictures that no map and no backup uses any more.
func (t *Table) cleanImages() {
	images, _ := filepath.Glob(t.imageFile("*"))
	if len(images) == 0 {
		return
	}
	var saves strings.Builder
	files, _ := filepath.Glob(filepath.Join(t.backupDir(), "room-*.json"))
	for _, file := range files {
		data, _ := os.ReadFile(file)
		saves.Write(data)
	}
	data, _ := json.Marshal(t.room)
	saves.Write(data)
	for _, image := range images {
		id := strings.TrimPrefix(filepath.Base(image), "map-image-")
		if !strings.Contains(saves.String(), `"`+id+`"`) {
			os.Remove(image)
		}
	}
}

// ---------- Codes ----------

func (t *Table) codesFile() string { return filepath.Join(t.dataDir, "codes.txt") }

// writeCodes puts the codes in a small file, so you can find them quickly.
func (t *Table) writeCodes() error {
	text := fmt.Sprintf("Player code: %s\nDM code:     %s\n", t.room.Code, t.room.DMCode)
	return os.WriteFile(t.codesFile(), []byte(text), 0o600)
}

// newPlayerCode is for when the code ended up with the wrong people. Everybody
// who is playing now can stay.
func (t *Table) newPlayerCode() {
	t.room.Code = newCode()
	t.changed = true
	if err := t.writeCodes(); err != nil {
		log.Println("could not write the codes:", err)
	}
	for _, p := range t.players {
		if p.dm {
			p.sendObject(object{"type": "code", "code": t.room.Code})
		}
	}
}
