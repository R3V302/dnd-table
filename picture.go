package main

// Pictures for a map. With limited vision, players only get the squares that
// they have seen, so there is nothing to find by looking inside the browser.

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"
)

const (
	maxImage   = 15 << 20   // 15 MB
	maxPixels  = 40_000_000 // or a small file could fill our memory
	maxSquares = 400        // in one answer
	perRow     = 20
)

// pictures keeps the last picture in memory, because taking it apart is slow.
// The lock also means that we work on one at a time.
type pictures struct {
	mu   sync.Mutex
	id   string
	last image.Image
}

var errBadPicture = errors.New("not a picture we can read")

func readPicture(data []byte) (image.Image, error) {
	size, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || size.Width < 1 || size.Height < 1 || size.Width*size.Height > maxPixels {
		return nil, errBadPicture
	}
	picture, _, err := image.Decode(bytes.NewReader(data))
	return picture, err
}

// redraw makes a new file with only the picture in it. Photos can also hold the
// place where they were taken, and that gets left out.
func redraw(data []byte) ([]byte, error) {
	picture, err := readPicture(data)
	if err != nil {
		return nil, err
	}
	flat := image.NewRGBA(image.Rect(0, 0, picture.Bounds().Dx(), picture.Bounds().Dy()))
	draw.Draw(flat, flat.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(flat, flat.Bounds(), picture, picture.Bounds().Min, draw.Over)
	var file bytes.Buffer
	err = jpeg.Encode(&file, flat, &jpeg.Options{Quality: 90})
	return file.Bytes(), err
}

// lookingAt finds the player who asks for a picture, and the picture on their
// map. It says if they may have all of it. Run this while the room is locked.
func (t *Table) lookingAt(r *http.Request) (p *Player, picture *MapImage, all bool) {
	key := r.Header.Get("X-Picture-Key")
	for _, other := range t.players {
		if other.pictureKey != "" && !other.gone && sameCode(other.pictureKey, key) {
			p = other
		}
	}
	if p == nil {
		return nil, nil, false
	}
	t.scene = t.sceneOf(p)
	if picture = t.scene.Map.Image; picture == nil || picture.ID != r.PathValue("id") {
		return nil, nil, false
	}
	return p, picture, p.dm || !t.scene.Map.Vision
}

func (t *Table) sendImage(w http.ResponseWriter, r *http.Request) {
	t.mu.Lock()
	_, picture, all := t.lookingAt(r)
	t.mu.Unlock()
	if picture == nil || !all {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", picture.Type)
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, t.imageFile(picture.ID))
}

// sendSquares answers with the squares that were asked for, next to each other
// in one picture. Squares the player hasn't seen stay black.
func (t *Table) sendSquares(w http.ResponseWriter, r *http.Request) {
	var wanted struct {
		Cells []string `json:"cells"`
	}
	t.mu.Lock()
	p, picture, _ := t.lookingAt(r)
	t.mu.Unlock()
	if p == nil {
		http.NotFound(w, r)
		return
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&wanted) != nil ||
		len(wanted.Cells) == 0 || len(wanted.Cells) > maxSquares {
		http.Error(w, "Ask for some squares.", http.StatusBadRequest)
		return
	}
	p.asking.Lock() // one at a time for each player
	defer p.asking.Unlock()

	t.mu.Lock()
	p, picture, all := t.lookingAt(r) // again, because things may have changed
	var cols, rows int
	squares := make([]*image.Point, len(wanted.Cells))
	if p != nil {
		cols, rows = t.scene.Map.Cols, t.scene.Map.Rows
		sight, _ := t.mapFor(p)["sight"].([]string)
		for i, cell := range wanted.Cells {
			if x, y, ok := parseCell(cell); ok && x < cols && y < rows && (all || sight[y][x] > '0') {
				squares[i] = &image.Point{X: x, Y: y}
			}
		}
	}
	t.mu.Unlock()
	if p == nil {
		http.NotFound(w, r)
		return
	}

	file, size, err := t.pictures.squares(t.imageFile(picture.ID), picture.ID, squares, cols, rows)
	if err != nil {
		http.Error(w, "That picture can’t be shown in parts. The DM can upload it again.", http.StatusUnprocessableEntity)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Picture-Width", strconv.Itoa(size.X))
	w.Header().Set("X-Picture-Height", strconv.Itoa(size.Y))
	w.Write(file)
	time.Sleep(20 * time.Millisecond)
}

// squares cuts squares out of a picture. Each gets a place whose sides are a
// multiple of 16, because JPEG works in blocks of 16 and would otherwise mix the
// colours of neighbours. picture.ts does the same sums.
func (c *pictures) squares(path, id string, squares []*image.Point, cols, rows int) ([]byte, image.Point, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.id != id {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, image.Point{}, err
		}
		picture, err := readPicture(data)
		if err != nil {
			return nil, image.Point{}, err
		}
		c.id, c.last = id, picture
	}
	from := c.last.Bounds()
	width, height := from.Dx(), from.Dy()
	round := func(n int) int { return (n + 15) / 16 * 16 }
	placeW, placeH := round(width/cols+1), round(height/rows+1)
	sheet := image.NewRGBA(image.Rect(0, 0, placeW*min(perRow, len(squares)), placeH*((len(squares)+perRow-1)/perRow)))
	draw.Draw(sheet, sheet.Bounds(), image.NewUniform(color.Black), image.Point{}, draw.Src)
	for i, square := range squares {
		if square == nil {
			continue
		}
		left, top := square.X*width/cols, square.Y*height/rows
		wide, tall := (square.X+1)*width/cols-left, (square.Y+1)*height/rows-top
		if wide < 1 || tall < 1 {
			continue
		}
		at := image.Pt(i%perRow*placeW, i/perRow*placeH)
		draw.Draw(sheet, image.Rect(at.X, at.Y, at.X+wide, at.Y+tall), c.last, from.Min.Add(image.Pt(left, top)), draw.Src)
		// Repeat the edge in the room that is left, so it doesn't fade to black.
		for y := range placeH {
			for x := range placeW {
				if x >= wide || y >= tall {
					sheet.SetRGBA(at.X+x, at.Y+y, sheet.RGBAAt(at.X+min(x, wide-1), at.Y+min(y, tall-1)))
				}
			}
		}
	}
	var file bytes.Buffer
	err := jpeg.Encode(&file, sheet, &jpeg.Options{Quality: 90})
	return file.Bytes(), image.Pt(width, height), err
}

func (t *Table) receiveImage(w http.ResponseWriter, r *http.Request) {
	address := addressOf(r)
	if !t.guard.mayGuess(address) {
		http.Error(w, "Too many wrong codes. Wait a minute.", http.StatusTooManyRequests)
		return
	}
	if !t.isDMCode(r.Header.Get("X-Room-Code")) {
		t.guard.wrongCode(address)
		http.Error(w, "Only the DM can change the map picture.", http.StatusForbidden)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxImage))
	if err != nil {
		http.Error(w, "That picture could not be uploaded. It can be up to 15 MB.", http.StatusRequestEntityTooLarge)
		return
	}
	t.pictures.mu.Lock()
	data, err = redraw(data)
	t.pictures.mu.Unlock()
	if err != nil {
		http.Error(w, "That picture can’t be read, or it’s too large.", http.StatusUnsupportedMediaType)
		return
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	scene := t.room.Scenes[r.Header.Get("X-Map-ID")]
	if scene == nil {
		http.Error(w, "That map is gone. Refresh the page.", http.StatusNotFound)
		return
	}
	t.scene = scene
	picture := &MapImage{ID: newID(), Type: "image/jpeg"}
	if err := os.WriteFile(t.imageFile(picture.ID), data, 0o600); err != nil {
		log.Println("could not save picture:", err)
		http.Error(w, "The server could not save that picture.", http.StatusInternalServerError)
		return
	}
	t.undoMap("change the picture", &Player{dm: true})
	scene.Map.Image = picture
	t.scene.Map.Explored = nil
	t.mapChanged()
}
