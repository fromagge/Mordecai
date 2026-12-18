package hub

import (
	"strings"
	"testing"
)

func TestValidateAnswers(t *testing.T) {
	if err := validateAnswers(map[string]string{"Q": "Blue"}); err != nil {
		t.Fatal(err)
	}
	if validateAnswers(map[string]string{"a": "1", "b": "1", "c": "1", "d": "1", "e": "1"}) == nil {
		t.Fatal("too many answers accepted")
	}
	if validateAnswers(map[string]string{"Q": strings.Repeat("x", 2001)}) == nil {
		t.Fatal("long answer accepted")
	}
}
