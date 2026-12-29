package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestANewScriptGetsANewAddress(t *testing.T) {
	address := func(script string) string {
		web := fstest.MapFS{
			"index.html": {Data: []byte(`<link href="style.css"><script src="app.js"></script>`)},
			"style.css":  {Data: []byte("body {}")},
			"app.js":     {Data: []byte(script)},
		}
		answer := httptest.NewRecorder()
		sendPage(web)(answer, httptest.NewRequest("GET", "/", nil))
		body := answer.Body.String()
		if !strings.Contains(body, `"style.css?v=`) || !strings.Contains(body, `"app.js?v=`) {
			t.Fatalf("no version in the page: %s", body)
		}
		return body
	}
	if address("old") == address("new") {
		t.Error("the page looks the same with a new script")
	}
}
