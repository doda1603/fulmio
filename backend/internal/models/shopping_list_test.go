package models

import "testing"

func TestPurchaseAge(t *testing.T) {
	for _, tc := range []struct{ sent, want int64 }{
		{0, 0},
		{90, 90},
		{-5, 0},
		{365 * 24 * 3600, 30 * 24 * 3600},
	} {
		if got := (SetPurchasedRequest{AgeSeconds: tc.sent}).PurchaseAge(); got != tc.want {
			t.Errorf("age %d: got %d, want %d", tc.sent, got, tc.want)
		}
	}
}
