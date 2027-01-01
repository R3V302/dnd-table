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
	mux.HandleFunc("POST /map-squares/{id}", table.sendSquares)
	mux.HandleFunc("GET /{$}", sendPage(web))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		files.ServeHTTP(w, r)
	})
	// On a real server, HOST=127.0.0.1 makes sure that only Nginx can reach us.
	server := &http.Server{
		Addr: os.Getenv("HOST") + ":" + port, Handler: secured(mux),
		ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 32 << 10,
	}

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
