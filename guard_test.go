package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAddresses(t *testing.T) {
	for _, c := range [][3]string{
		{"127.0.0.1:5", "203.0.113.9", "203.0.113.9"},
		{"127.0.0.1:5", "", "127.0.0.1"},
		{"198.51.100.7:5", "203.0.113.9", "198.51.100.7"}, // not from Nginx, so it could be made up
		{"[::1]:5", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c[0]
		r.Header.Set("CF-Connecting-IP", c[1])
		if got := addressOf(r); got != c[2] {
			t.Errorf("%v gives %s", c, got)
		}
	}
}

func TestGuessingStops(t *testing.T) {
	table, _ := testTable()
	table.room.Code, table.room.DMCode = "player", "master"
	try := func(code, address string) int {
		r := httptest.NewRequest("POST", "/map-image", strings.NewReader("x"))
		r.RemoteAddr = address + ":1"
		r.Header.Set("X-Room-Code", code)
		w := httptest.NewRecorder()
		table.receiveImage(w, r)
		return w.Code
	}
	for range maxGuesses {
		if got := try("wrong", "1.1.1.1"); got != http.StatusForbidden {
			t.Fatalf("got %d", got)
		}
	}
	if got := try("master", "1.1.1.1"); got != http.StatusTooManyRequests {
		t.Errorf("the right code after too many wrong ones: %d", got)
	}
	if got := try("master", "2.2.2.2"); got != http.StatusUnsupportedMediaType {
		t.Errorf("somebody else should get past the code: %d", got)
	}
	if _, _, problem := table.letIn(Message{Code: "master"}, "1.1.1.1"); problem == "" {
		t.Error("joining should be closed for them too")
	}
}

func TestPINs(t *testing.T) {
	table, _ := testTable()
	sam := &Player{}
	if table.sit(sam, Message{Name: "New", PIN: "12"}) == "" || table.sit(sam, Message{Name: " D M ", PIN: "1234"}) == "" {
		t.Error("a short PIN or the DM's name should not work")
	}
	if problem := table.sit(sam, Message{Name: "New", PIN: "1234"}); problem != "" || sam.personID == "" || sam.key == "" {
		t.Fatal(problem)
	}
	thief := &Player{}
	for _, m := range []Message{{PersonID: sam.personID}, {PersonID: sam.personID, PIN: "4321"}, {Name: "nEw\u200b", PIN: "4321"}, {Name: "New"}} {
		if table.sit(thief, m) == "" || thief.personID != "" {
			t.Errorf("%+v got in", m)
		}
	}
	if table.hasKey(sam.personID, "") || table.hasKey(sam.personID, "guess") || !table.hasKey(sam.personID, sam.key) {
		t.Error("only the real key should work")
	}
	saved, _ := json.Marshal(table.room)
	if strings.Contains(string(saved), sam.key) || strings.Contains(string(saved), `"1234"`) {
		t.Error("the PIN and the key must not be saved as they are")
	}
	shown, _ := json.Marshal(table.peopleList())
	if person := table.room.People[sam.personID]; strings.Contains(string(shown), person.PIN) || strings.Contains(string(shown), person.Salt) {
		t.Error("browsers must not get those")
	}
	for range pinTries {
		table.sit(thief, Message{PersonID: sam.personID, PIN: "0000"})
	}
	if problem := table.sit(thief, Message{PersonID: sam.personID, PIN: "1234"}); !strings.Contains(problem, "Too many") {
		t.Errorf("after many wrong ones: %q", problem)
	}
	// Who has no PIN yet chooses one.
	if problem := table.sit(thief, Message{PersonID: "alex", PIN: "5678"}); problem != "" || thief.personID != "alex" {
		t.Error(problem)
	}
}

func TestRemovingSomebody(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	table.dataDir = t.TempDir()
	sam.key = ""
	table.room.People["sam"].Keys = []string{hashKey("k")}
	code := table.room.Code
	table.handle(Message{Type: "removePerson", ID: "sam"}, sam)
	if table.room.People["sam"] == nil {
		t.Fatal("players can't do that")
	}
	table.handle(Message{Type: "removePerson", ID: "sam"}, dm)
	if table.room.People["sam"] != nil || table.hasKey("sam", "k") || table.room.Code == code || hero.OwnerID != "" {
		t.Error("sam is still around")
	}
	heard(sam)
	hp := hero.HP
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: 3}, sam)
	table.handle(Message{Type: "add", Collection: "characters", Fields: json.RawMessage(`{}`)}, sam)
	if hero.HP != hp || len(table.room.Characters) != 1 {
		t.Error("sam can still play")
	}
}

func TestNoFreshStartWhenDown(t *testing.T) {
	table, dm, sam, hero := castTable(t)
	table.handle(Message{Type: "hurt", Collection: "characters", IDs: []string{"hero"}, Value: 99}, dm)
	table.handle(Message{Type: "remove", Collection: "characters", ID: "hero"}, sam)
	table.handle(Message{Type: "remove", Collection: "tokens", ID: "sam-token"}, sam)
	if table.room.Characters["hero"] == nil || table.scene.Tokens["sam-token"] == nil || len(table.room.Watch) != 2 {
		t.Errorf("he got away: %+v", table.room.Watch)
	}
	hero.HP = 5
	table.handle(Message{Type: "remove", Collection: "characters", ID: "hero"}, sam)
	if last := table.room.Watch[len(table.room.Watch)-1]; table.room.Characters["hero"] != nil || !last.Flag || !strings.Contains(last.Text, "deleted") {
		t.Errorf("%+v", last)
	}
	for range maxPerson + 5 {
		table.handle(Message{Type: "add", Collection: "characters", Fields: json.RawMessage(`{}`)}, sam)
	}
	if len(table.room.Characters) != maxPerson {
		t.Errorf("sam has %d characters", len(table.room.Characters))
	}
}

func TestLongWalksAreQuick(t *testing.T) {
	table, _, sam, hero := castTable(t)
	here := &table.scene.Map
	here.Cols, here.Rows, here.Vision, hero.Light = 80, 80, true, true
	here.Floor = nil
	for y := range 80 { // one corridor that goes back and forth
		switch {
		case y%2 == 0:
			here.Floor = append(here.Floor, room(0, y, 80, 1)...)
		case y%4 == 1:
			here.Floor = append(here.Floor, cellKey(79, y))
		default:
			here.Floor = append(here.Floor, cellKey(0, y))
		}
	}
	start := time.Now()
	table.handle(update("tokens", "sam-token", `{"x":0,"y":78}`), sam)
	took := time.Since(start)
	if table.scene.Tokens["sam-token"].Y != 78 || len(here.Explored) < 6000 {
		t.Fatal("he should have walked and seen it all")
	}
	t.Log("took", took)
	if took > 3*time.Second {
		t.Errorf("that took %v", took)
	}
}

func TestPictures(t *testing.T) {
	table, dm, sam, _ := castTable(t)
	table.dataDir = t.TempDir()
	table.room.DMCode = "master"
	here := &table.scene.Map
	here.Cols, here.Rows = 10, 5
	// Every square has its own colour.
	colour := func(x, y int) color.RGBA { return color.RGBA{uint8(25 * x), uint8(50 * y), 200, 255} }
	picture := image.NewRGBA(image.Rect(0, 0, 237, 118))
	for y := range 118 {
		for x := range 237 {
			picture.Set(x, y, colour(x*10/237, y*5/118))
		}
	}
	var file bytes.Buffer
	png.Encode(&file, picture)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /map-image", table.receiveImage)
	mux.HandleFunc("GET /map-image/{id}", table.sendImage)
	mux.HandleFunc("POST /map-squares/{id}", table.sendSquares)
	ask := func(method, path, key string, body []byte) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewReader(body))
		r.Header.Set("X-Picture-Key", key)
		r.Header.Set("X-Room-Code", key)
		r.Header.Set("X-Map-ID", table.room.Live)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if w := ask("POST", "/map-image", "master", file.Bytes()); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	id := here.Image.ID
	dm.pictureKey, sam.pictureKey = "dm-key", "sam-key"
	full := "/map-image/" + id
	if data, _ := os.ReadFile(table.imageFile(id)); !bytes.HasPrefix(data, []byte("\xff\xd8")) {
		t.Error("it should be drawn again")
	}
	if ask("GET", full, "", nil).Code != 404 || ask("GET", full, "sam-key", nil).Code != 200 {
		t.Error("only for those at the table")
	}

	here.Vision = true
	table.look()
	if ask("GET", full, "sam-key", nil).Code != 404 || ask("GET", full, "dm-key", nil).Code != 200 {
		t.Error("with limited vision, only the DM gets all of it")
	}
	rows := table.mapFor(sam)["sight"].([]string)
	var cells []string
	for y := range 5 {
		for x := range 10 {
			cells = append(cells, cellKey(x, y))
		}
	}
	body, _ := json.Marshal(object{"cells": append(cells, "99,99", "x")})
	w := ask("POST", "/map-squares/"+id, "sam-key", body)
	got, err := jpeg.Decode(w.Body)
	if err != nil {
		t.Fatal(w.Code, err)
	}
	seen, hidden := 0, 0
	for i := range cells {
		x, y := i%10, i/10
		r, g, b, _ := got.At(i%perRow*32+12, i/perRow*32+12).RGBA()
		want := color.RGBA{}
		if rows[y][x] > '0' {
			want = colour(x, y)
			seen++
		} else {
			hidden++
		}
		far := func(a uint32, b uint8) bool { d := int(a>>8) - int(b); return d > 14 || d < -14 }
		if far(r, want.R) || far(g, want.G) || far(b, want.B) {
			t.Errorf("%s (sight %c) is %d %d %d, want %v", cells[i], rows[y][x], r>>8, g>>8, b>>8, want)
		}
	}
	if seen == 0 || hidden == 0 {
		t.Errorf("a useless test: %d seen, %d hidden", seen, hidden)
	}
	if ask("POST", "/map-image", "master", []byte("<svg onload=x>")).Code != http.StatusUnsupportedMediaType {
		t.Error("that isn't a picture")
	}
}

func TestPace(t *testing.T) {
	var p pace
	start := time.Now()
	for range 15 {
		p.wait("roll", 0)
	}
	if time.Since(start) > 100*time.Millisecond {
		t.Error("nobody should notice this while playing")
	}
	for range 12 {
		p.wait("roll", 0)
	}
	if time.Since(start) < time.Second {
		t.Error("a flood should slow down")
	}
}
