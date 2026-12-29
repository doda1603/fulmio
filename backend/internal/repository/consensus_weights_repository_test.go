package repository

import "testing"

func TestCoordKeys(t *testing.T) {
	latKey, lonKey := CoordKeys(52.52, 13.405)
	if latKey != 5252 {
		t.Errorf("latKey = %d, want 5252", latKey)
	}
	if lonKey != 1340 && lonKey != 1341 {
		t.Errorf("lonKey = %d, want 1340 or 1341", lonKey)
	}

	negLat, negLon := CoordKeys(-33.87, -18.0)
	if negLat != -3387 {
		t.Errorf("negLat = %d, want -3387", negLat)
	}
	if negLon != -1800 {
		t.Errorf("negLon = %d, want -1800", negLon)
	}
}
