package coastal

// IsRegion returns true for coarse coastal / fjord areas (incl. Norway).
func IsRegion(lat, lon float64) bool {
	regions := []struct{ minLat, maxLat, minLon, maxLon float64 }{
		{51, 58, -5, 10},
		{53, 66, 10, 30},
		{35, 46, -6, 36},
		{36, 63, -12, -1},
		{58, 71, 4, 31}, // Norway + fjords
		{49.5, 59, -11, 2},
		{58, 71, -6, 2}, // Scotland / Hebrides
	}
	for _, r := range regions {
		if lat >= r.minLat && lat <= r.maxLat && lon >= r.minLon && lon <= r.maxLon {
			return true
		}
	}
	return false
}
