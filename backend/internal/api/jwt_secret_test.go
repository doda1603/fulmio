package api

import (
	"os"
	"regexp"
	"testing"
)

// Somebody copies the example and forgets to change it: then every token can be forged.
func TestPublicSecret(t *testing.T) {
	example, err := os.ReadFile("../../cmd/.env.example")
	if err != nil {
		t.Fatal(err)
	}
	match := regexp.MustCompile(`(?m)^JWT_SECRET=(.*)$`).FindSubmatch(example)
	if match == nil || (len(match[1]) > 0 && !publicSecret(string(match[1]))) {
		t.Errorf("the server would start with the secret from .env.example: %q", match)
	}
	if publicSecret("n0t/An+ExampleButSomethingRandom0123456789abcdef") {
		t.Error("a secret of one's own")
	}
}
