package api

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestNormalizeForexPairs(t *testing.T) {
	got := normalizeForexPairs(" eurusd,EURUSD,usdjpy,EUR,EURUS1,../../x,GBPCHF ")
	want := []string{"EURUSD", "USDJPY", "GBPCHF"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("normalizeForexPairs = %v, want %v", got, want)
	}

	var many []string
	for i := 0; i < 50; i++ {
		many = append(many, fmt.Sprintf("EUR%c%cD", 'A'+rune(i/26), 'A'+rune(i%26)))
	}
	if n := len(normalizeForexPairs(strings.Join(many, ","))); n != forexMaxPairs {
		t.Fatalf("pairs = %d, want at most %d", n, forexMaxPairs)
	}
	if len(normalizeForexPairs("")) != 0 {
		t.Fatal("empty query gives no pairs")
	}
}
