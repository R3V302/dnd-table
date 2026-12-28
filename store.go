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
	if t.room.Tokens == nil {
		t.room.Tokens = map[string]*Token{}
	}
	if t.room.Characters == nil {
		t.room.Characters = map[string]*Character{}
	}
	if t.room.Monsters == nil {
		t.room.Monsters = map[string]*Monster{}
	}
	// Older saves may lack newer fields, so bring everything within limits.
	t.room.Map.Cols = clamp(t.room.Map.Cols, 5, 80)
	t.room.Map.Rows = clamp(t.room.Map.Rows, 5, 80)
	if t.room.Map.Floor == nil {
		t.room.Map.Floor = []string{}
	}
	for _, token := range t.room.Tokens {
		token.tidy(t.room.Map)
	}
	for _, character := range t.room.Characters {
		character.tidy()
	}
	for _, monster := range t.room.Monsters {
		monster.tidy()
	}
	t.giveStats()
	if c := t.room.Combat; c != nil && len(c.Order) == 0 {
		t.room.Combat = nil
	}
	t.changed = true
	return t, t.save()
}

func (t *Table) roomFile() string  { return filepath.Join(t.dataDir, "room.json") }
func (t *Table) imageFile() string { return filepath.Join(t.dataDir, "map-image") }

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
	// A little dungeon to start in: x, y, width and height of each open area.
	areas := [][4]int{
		{2, 2, 7, 5}, {9, 4, 4, 1}, {13, 2, 6, 6}, {15, 8, 1, 4},
		{12, 12, 9, 5}, {4, 7, 1, 5}, {2, 12, 6, 5}, {8, 14, 4, 1},
		{19, 4, 4, 1}, {23, 2, 5, 7}, {25, 9, 1, 5}, {21, 14, 7, 1},
	}
	floor := []string{}
	for _, a := range areas {
		for x := a[0]; x < a[0]+a[2]; x++ {
			for y := a[1]; y < a[1]+a[3]; y++ {
				floor = append(floor, fmt.Sprintf("%d,%d", x, y))
			}
		}
	}
	return &Room{Code: newCode(), Map: Map{Cols: 30, Rows: 19, Floor: floor}}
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
