// A small shared tabletop for playing D&D with friends online.
//
// A change travels like this:
//
//	browser -> connection.go -> table.go changes the room -> every browser
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"embed"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// These files are packed into the program when it is built.
//
//go:embed web/index.html web/style.css web/app.js web/monsters.json web/spells.json web/classes.json web/items.json web/*.woff2
var packed embed.FS

// version changes whenever the page does. Browsers that still have the old page
// open notice it when they reconnect, and reload.
var version string

func versionOf(web fs.FS) string {
	hash := sha256.New()
	for _, name := range []string{"index.html", "style.css", "app.js"} {
		data, _ := fs.ReadFile(web, name)
		hash.Write(data)
	}
	return fmt.Sprintf("%x", hash.Sum(nil)[:8])
}

// sendPage sends index.html with the version in the addresses of the script and
// the style sheet. A new version has new addresses, so nobody can end up with
// the new page and an old script from a cache.
func sendPage(web fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		page, err := fs.ReadFile(web, "index.html")
		if err != nil {
			http.Error(w, "The page is missing.", http.StatusInternalServerError)
			return
		}
		current := versionOf(web) // worked out again each time, for -dev
		for _, name := range []string{"app.js", "style.css"} {
			page = bytes.Replace(page, []byte(`"`+name+`"`), []byte(`"`+name+"?v="+current+`"`), 1)
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(page)
	}
}

const maxImage = 15 << 20 // 15 MB

func main() {
	dev := flag.Bool("dev", false, "read web/ from disk, so a refresh shows your changes")
	dataDir := flag.String("data", "data", "folder where the game is saved")
	flag.Parse()

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}

	table, err := openTable(*dataDir)
	if err != nil {
		log.Fatal(err)
	}
	go table.saveEverySecond()

	var web fs.FS = os.DirFS("web")
	if !*dev {
		if web, err = fs.Sub(packed, "web"); err != nil {
			log.Fatal(err)
		}
	}
	version = versionOf(web)
	files := http.FileServerFS(web)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /ws", table.serveSocket)
	mux.HandleFunc("GET /map-image/{id}", table.sendImage)
	mux.HandleFunc("POST /map-image", table.receiveImage)
	mux.HandleFunc("GET /{$}", sendPage(web))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		files.ServeHTTP(w, r)
	})
	// On a real server, HOST=127.0.0.1 makes sure that only Nginx can reach us.
	server := &http.Server{Addr: os.Getenv("HOST") + ":" + port, Handler: mux, ReadHeaderTimeout: 10 * time.Second}

	// Save before stopping, on Ctrl+C or when the system asks.
	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() {
		<-stop.Done()
		server.Close()
	}()

	fmt.Printf("\n  Your table:  http://localhost:%s\n  Player code: %s\n  DM code:     %s  (keep this one to yourself)\n  They stay the same after a restart, and are also in %s\n\n",
		port, table.room.Code, table.room.DMCode, table.codesFile())
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		log.Fatal(err)
	}
	if err := table.save(); err != nil {
		log.Fatal(err)
	}
}

func (t *Table) sendImage(w http.ResponseWriter, r *http.Request) {
	t.mu.Lock()
	var image *MapImage
	for _, scene := range t.room.Scenes {
		if i := scene.Map.Image; i != nil && i.ID == r.PathValue("id") {
			image = i
		}
	}
	t.mu.Unlock()
	if image == nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", image.Type)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, t.imageFile(image.ID))
}

func (t *Table) receiveImage(w http.ResponseWriter, r *http.Request) {
	if !t.isDMCode(r.Header.Get("X-Room-Code")) {
		http.Error(w, "Only the DM can change the map picture.", http.StatusForbidden)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxImage))
	if err != nil {
		http.Error(w, "That picture could not be uploaded. It can be up to 15 MB.", http.StatusRequestEntityTooLarge)
		return
	}
	// Look at the content itself, not at what the browser says it is.
	kind := http.DetectContentType(data)
	if kind != "image/png" && kind != "image/jpeg" && kind != "image/webp" {
		http.Error(w, "Use a PNG, JPEG or WebP picture.", http.StatusUnsupportedMediaType)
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
	image := &MapImage{ID: newID(), Type: kind}
	if err := os.WriteFile(t.imageFile(image.ID), data, 0o600); err != nil {
		log.Println("could not save picture:", err)
		http.Error(w, "The server could not save that picture.", http.StatusInternalServerError)
		return
	}
	t.undoMap("change the picture", &Player{dm: true})
	scene.Map.Image = image
	t.scene.Map.Explored = nil
	t.mapChanged()
}
