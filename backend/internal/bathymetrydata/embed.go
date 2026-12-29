package bathymetrydata

import _ "embed"

// LakesEuropeJSON is embedded lake polygon data for inland depth lookups.
//
//go:embed lakes_europe.json
var LakesEuropeJSON []byte
