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
	}
	for _, monster := range t.room.Monsters {
		monster.tidy()
	}
	t.openScenes()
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
