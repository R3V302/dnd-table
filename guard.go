package main

// Keeps people from guessing codes, and from keeping the server so busy that
// nobody else can play.

import (
	"net"
	"net/http"
	"net/netip"
	"sync"
	"time"
)

const (
	maxGuesses    = 10 // wrong codes from one address, per minute
	maxPerAddress = 30 // connections
	maxConnected  = 500
)

type guard struct {
	mu        sync.Mutex
	visitors  map[string]*visitor
	connected int
}

type visitor struct {
	wrong     int
	since     time.Time // the first of those wrong codes
	connected int
}

// addressOf is where a request comes from. Behind Nginx, everything seems to
// come from this computer, and Cloudflare says who it really was. From anywhere
// else we don't believe that header, because anybody can send it.
func addressOf(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	address, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	if address.IsLoopback() {
		if real, err := netip.ParseAddr(r.Header.Get("CF-Connecting-IP")); err == nil {
			address = real
		}
	}
	address = address.Unmap().WithZone("")
	if address.Is6() { // one house has many of those, but they start the same
		prefix, _ := address.Prefix(64)
		return prefix.String()
	}
	return address.String()
}

func (g *guard) visitor(address string) *visitor {
	if g.visitors == nil {
		g.visitors = map[string]*visitor{}
	}
	if len(g.visitors) > 5000 { // forget those who did nothing wrong lately
		for other, v := range g.visitors {
			if v.connected == 0 && time.Since(v.since) > time.Minute {
				delete(g.visitors, other)
			}
		}
	}
	v := g.visitors[address]
	if v == nil {
		v = &visitor{}
		g.visitors[address] = v
	}
	if time.Since(v.since) > time.Minute {
		v.wrong = 0
	}
	return v
}

// mayGuess says if this address can still try a code. After too many wrong
// ones, even the right code doesn't work for a minute.
func (g *guard) mayGuess(address string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.visitor(address).wrong < maxGuesses
}

func (g *guard) wrongCode(address string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	v := g.visitor(address)
	if v.wrong == 0 {
		v.since = time.Now()
	}
	v.wrong++
}

func (g *guard) connect(address string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	v := g.visitor(address)
	if v.connected >= maxPerAddress || g.connected >= maxConnected {
		return false
	}
	v.connected++
	g.connected++
	return true
}

func (g *guard) disconnect(address string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.visitor(address).connected--
	g.connected--
}

// pace slows a browser down that sends far more than a person can. Waiting
// before we read on is enough: the messages stay on their side.
type pace struct {
	left float64
	last time.Time
}

const (
	perSecond = 40
	atOnce    = 200
)

// wait pays for one message. Rolls cost more, because everybody gets them.
// Messages that take the server long are followed by a pause, so that the
// others get most of its time.
func (p *pace) wait(kind string, took time.Duration) {
	cost := 1.0
	if kind == "roll" {
		cost = 10
	}
	now := time.Now()
	if p.last.IsZero() {
		p.left = atOnce
	} else {
		p.left = min(atOnce, p.left+now.Sub(p.last).Seconds()*perSecond)
	}
	p.last = now
	p.left -= cost
	pause := min(4*took, 2*time.Second)
	if p.left < 0 {
		pause = max(pause, time.Duration(-p.left/perSecond*float64(time.Second)))
	}
	time.Sleep(pause)
}

// secured adds headers that tell browsers what this page never does, so that a
// mistake of ours is harder to abuse.
func secured(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "+
			"img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		h.Set("X-Frame-Options", "DENY")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Strict-Transport-Security", "max-age=15552000") // browsers ignore this without https
		next.ServeHTTP(w, r)
	})
}
