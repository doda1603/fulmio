package services

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"

	"fulmio/backend/internal/models"
)

// The daily consensus of the weather app (_fetchConsensusDataImpl in
// frontend/src/lib/weatherService.ts), limited to high, low and rain chance.
// Weights and regions mirror frontend/src/lib/weather/consensusTerrain.ts,
// TestConsensusTablesMatchFrontend keeps both in step.

const (
	consensusEnsembleURL      = "https://ensemble-api.open-meteo.com/v1/ensemble"
	consensusShortRangeMaxDay = 2
	consensusWetThreshold     = 0.1

	terrainNormal   = "normal"
	terrainComplex  = "complex"
	terrainCoastal  = "coastal"
	terrainTropical = "tropical"
)

// consensusWeights holds one share per model, in the order of consensusModels.
type consensusWeights [3]float64

var (
	consensusModels         = [3]string{"best_match", "ecmwf_ifs", "gfs_seamless"}
	consensusEnsembleModels = [3]string{"icon_seamless", "ecmwf_ifs025", "gfs_seamless"}
)

var consensusTerrainWeights = map[string]consensusWeights{
	terrainNormal:   {0.50, 0.35, 0.15},
	terrainComplex:  {0.80, 0.20, 0.00},
	terrainCoastal:  {0.60, 0.30, 0.10},
	terrainTropical: {0.40, 0.25, 0.35},
}

// consensusRunShare is the share of the main run, the ensemble gets the rest.
type consensusRunShare struct {
	shortRange float64
	longRange  float64
}

var consensusControlShares = map[string]consensusRunShare{
	terrainNormal:   {0.50, 0.50},
	terrainComplex:  {0.80, 0.60},
	terrainCoastal:  {0.65, 0.50},
	terrainTropical: {0.50, 0.40},
}

type geoBox struct {
	minLat, maxLat, minLon, maxLon float64
}

func (b geoBox) contains(lat, lon float64) bool {
	return lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon
}

// Tight boxes around valleys and fjords below 800 m that still lie inside the
// mountains. Everything higher counts through the elevation, see consensusTerrain.
var consensusComplexRegions = []geoBox{
	// Europe
	{44.0, 45.6, 5.6, 7.25},    // Alps Dauphine
	{45.6, 46.5, 6.3, 8.6},     // Alps Savoy Valais Aosta
	{45.9, 47.1, 7.6, 9.3},     // Alps Central Switzerland Ticino
	{45.9, 47.35, 9.3, 10.2},   // Alps Graubunden Vorarlberg
	{45.9, 47.6, 10.2, 12.4},   // Alps Tyrol Trentino Dolomites
	{46.25, 47.6, 12.4, 14.6},  // Alps Tauern Carinthia Julian
	{47.5, 47.75, 12.6, 13.2},  // Alps Berchtesgaden
	{47.2, 47.85, 13.2, 15.9},  // Alps Styria Salzkammergut
	{42.3, 43.05, -1.6, 2.5},   // Pyrenees
	{48.6, 49.6, 18.3, 20.9},   // Western Carpathians
	{47.2, 48.6, 24.0, 25.8},   // Eastern Carpathians North
	{46.0, 47.2, 25.0, 26.2},   // Eastern Carpathians South
	{45.2, 45.72, 22.5, 26.2},  // Southern Carpathians
	{56.55, 57.35, -5.8, -3.3}, // Scottish Highlands South
	{57.35, 58.3, -5.8, -4.5},  // Scottish Highlands North
	{59.0, 59.8, 6.0, 8.3},     // Norway Ryfylke Setesdal
	{59.8, 62.9, 5.0, 9.3},     // Norway Fjords
	{61.5, 63.2, 9.3, 12.6},    // Dovre Trollheimen
	{63.3, 66.0, 12.6, 15.3},   // Scandes Jamtland Helgeland
	{66.0, 67.2, 13.0, 17.0},   // Scandes Nordland South
	{67.2, 70.2, 13.5, 19.8},   // Scandes Nordland Troms Lapland
	{64.2, 66.6, -20.8, -13.4}, // Iceland North East Highlands
	{63.4, 64.2, -19.9, -13.4}, // Iceland South East
	{65.3, 66.5, -24.6, -20.8}, // Iceland Westfjords
	{44.15, 44.65, 9.2, 10.2},  // Apennines Liguria Emilia
	{44.0, 44.4, 10.2, 11.2},   // Apennines Tuscany Emilia
	{43.9, 44.2, 11.2, 12.2},   // Apennines Tuscany Romagna
	{42.6, 43.5, 12.8, 13.4},   // Apennines Umbria Marche
	{41.7, 42.6, 12.85, 14.1},  // Apennines Abruzzo
	{41.3, 41.75, 14.1, 14.9},  // Apennines Molise
	{40.3, 41.0, 15.1, 16.0},   // Apennines Lucania
	{39.0, 39.6, 16.1, 16.8},   // Apennines Calabria
	{43.4, 44.3, 16.9, 19.9},   // Dinaric Alps Bosnia
	{42.9, 43.4, 17.9, 19.9},   // Dinaric Alps Herzegovina Montenegro
	{42.6, 42.9, 18.6, 19.9},   // Dinaric Alps Montenegro South
	{44.3, 45.3, 14.95, 15.9},  // Velebit Lika
	{41.4, 42.7, 19.6, 21.0},   // Prokletije Sar Korab
	{41.7, 42.3, 23.2, 23.9},   // Rila
	{41.4, 41.95, 23.3, 25.2},  // Pirin Rhodopes
	{43.5, 43.95, 40.05, 41.2}, // Caucasus West
	{43.25, 43.95, 41.2, 43.0}, // Caucasus Elbrus
	{42.7, 43.25, 41.8, 43.0},  // Caucasus Svaneti
	{42.3, 43.1, 43.0, 45.6},   // Caucasus Central
	{41.9, 42.7, 45.9, 47.6},   // Caucasus Dagestan
	// North America
	{49.0, 51.3, -121.7, -116.0},  // Columbia Mountains Okanagan
	{49.45, 51.3, -124.0, -121.7}, // Coast Mountains
	{47.2, 49.0, -121.9, -120.5},  // North Cascades
	{59.9, 61.2, -149.6, -144.5},  // Chugach Kenai
	{62.6, 63.9, -152.0, -146.0},  // Alaska Range
	{35.0, 36.6, -83.8, -81.8},    // Blue Ridge Smokies
	{37.0, 39.1, -81.0, -79.2},    // Alleghenies
	{25.4, 25.9, -100.6, -100.1},  // Monterrey
	// South America
	{-47.5, -42.0, -73.2, -71.7}, // Patagonian Andes North
	{-55.2, -47.5, -74.5, -72.4}, // Patagonian Andes South
	{-55.1, -54.4, -70.5, -66.5}, // Tierra del Fuego
	// Asia
	{33.6, 35.2, 73.3, 76.0},     // Kashmir Pir Panjal
	{30.0, 31.2, 77.9, 80.2},     // Garhwal Kumaon
	{28.6, 30.0, 80.4, 82.5},     // Nepal Far West
	{28.0, 29.2, 82.5, 84.6},     // Nepal West
	{27.75, 28.6, 84.6, 86.5},    // Nepal Central
	{27.0, 28.3, 86.5, 92.2},     // East Nepal Sikkim Bhutan
	{27.3, 29.4, 92.2, 94.0},     // Arunachal West
	{28.0, 29.4, 94.0, 97.4},     // Arunachal East
	{35.4, 36.5, 137.1, 138.75},  // Japanese Alps South
	{36.5, 37.0, 137.5, 138.6},   // Japanese Alps North
	{22.8, 24.5, 120.85, 121.25}, // Taiwan Central Range
	{49.0, 51.6, 85.0, 89.5},     // Altai
	// Oceania
	{-45.9, -44.3, 167.3, 169.5}, // Fiordland Southern Lakes
	{-44.3, -43.2, 169.3, 170.9}, // Southern Alps Central
	{-43.2, -42.3, 171.3, 172.5}, // Southern Alps North
	{-37.4, -36.3, 146.4, 148.6}, // Australian Alps
}

var consensusCoastalRegions = []geoBox{
	// North Sea and Channel
	{51.0, 53.0, 2.5, 5.1},  // Belgian and Dutch Coast
	{52.9, 53.6, 4.6, 7.3},  // Dutch Wadden Coast
	{53.3, 55.1, 6.6, 9.3},  // German Bight
	{54.8, 57.8, 8.0, 13.2}, // Denmark and Kattegat
	{57.8, 60.0, 9.0, 12.3}, // Oslofjord and Bohuslan
	// Baltic Sea
	{53.8, 54.9, 9.3, 14.3},  // German Baltic Coast
	{53.7, 54.9, 14.2, 19.7}, // Polish Baltic Coast
	{54.3, 57.8, 19.6, 21.7}, // Kaliningrad to Courland
	{56.8, 58.7, 21.7, 24.9}, // Gulf of Riga
	{58.7, 59.8, 21.8, 28.3}, // Estonian North Coast
	{59.6, 60.8, 28.0, 30.6}, // Gulf of Finland East
	{59.7, 60.9, 21.0, 28.0}, // Finnish South Coast
	{60.9, 63.6, 20.9, 22.6}, // Finnish West Coast
	{63.6, 65.9, 22.3, 25.8}, // Bothnian Bay East
	{55.3, 56.5, 13.2, 16.2}, // Swedish South Coast
	{56.1, 58.2, 15.7, 19.4}, // Swedish East Coast
	{58.2, 59.0, 16.0, 18.0}, // Bravik and Sormland Coast
	{58.7, 60.2, 17.3, 19.3}, // Stockholm Archipelago
	{60.2, 62.8, 16.6, 18.6}, // Swedish Bothnian Coast South
	{62.8, 64.3, 17.8, 21.4}, // Swedish Bothnian Coast Mid
	{64.3, 65.9, 20.4, 22.4}, // Swedish Bothnian Coast North
	// France
	{50.1, 51.1, 1.5, 2.6},   // Calais Coast
	{49.5, 50.3, 0.0, 1.9},   // Alabaster Coast
	{49.1, 49.8, -1.3, 0.6},  // Normandy Coast
	{48.5, 49.8, -2.8, -1.3}, // Cotentin and Channel Islands
	{47.2, 48.9, -5.2, -1.8}, // Brittany
	{45.5, 47.4, -2.6, -0.9}, // Loire to Gironde Coast
	{44.4, 45.5, -1.4, -0.5}, // Gironde and Arcachon
	{43.3, 44.4, -1.6, -1.0}, // Landes and Basque Coast
	{42.3, 43.7, 2.6, 4.5},   // Languedoc Coast
	{43.0, 43.9, 4.5, 7.7},   // Provence and Riviera
	// Iberia
	{43.15, 43.8, -9.4, -1.7}, // Cantabrian Coast
	{36.9, 43.2, -9.6, -8.0},  // Galicia and Portugal Coast
	{36.9, 37.4, -8.0, -7.3},  // Algarve
	{36.0, 37.3, -7.3, -5.3},  // Gulf of Cadiz
	{36.0, 37.0, -5.4, -1.8},  // Costa del Sol
	{37.0, 37.8, -1.9, -0.7},  // Costa Calida
	{37.7, 38.2, -1.2, -0.5},  // Murcia and Vega Baja
	{38.1, 38.9, -0.8, 0.3},   // Costa Blanca
	{38.9, 40.6, -0.7, 0.6},   // Gulf of Valencia
	{40.5, 41.5, 0.4, 2.5},    // Costa Daurada and Barcelona
	{41.3, 42.5, 1.9, 3.4},    // Costa Brava
	// Italy
	{43.7, 44.1, 7.5, 8.3},   // Riviera di Ponente West
	{44.0, 44.5, 8.1, 9.5},   // Genoa Coast
	{43.9, 44.3, 9.4, 10.3},  // La Spezia and Versilia
	{43.2, 44.0, 9.9, 10.8},  // Tuscan Coast North
	{42.3, 43.2, 10.0, 11.4}, // Maremma and Elba
	{41.2, 42.3, 11.4, 13.0}, // Lazio Coast
	{40.5, 41.3, 13.0, 15.0}, // Campania Coast
	{37.9, 40.5, 14.9, 17.3}, // Calabria and Cilento
	{45.0, 45.9, 12.0, 13.9}, // Venetian Lagoon and Trieste
	{43.8, 45.0, 12.0, 13.0}, // Romagna Coast
	{43.2, 43.9, 13.0, 13.8}, // Marche Coast
	{42.3, 43.2, 13.5, 14.5}, // Abruzzo Coast
	{41.3, 42.3, 14.7, 16.3}, // Molise and Gargano
	{39.7, 41.4, 16.3, 18.6}, // Apulia
	// Adriatic east, Greece, Turkey and Black Sea
	{44.7, 45.6, 13.4, 14.8},  // Istria and Kvarner
	{43.9, 44.8, 14.3, 15.8},  // Dalmatia North
	{43.2, 44.0, 15.6, 17.2},  // Dalmatia Central
	{42.3, 43.3, 16.6, 18.9},  // Dalmatia South
	{40.3, 42.4, 18.9, 19.9},  // Montenegro and Albania Coast
	{39.6, 40.4, 19.3, 20.3},  // Albanian Riviera
	{36.4, 40.0, 19.6, 22.0},  // Ionian Greece
	{34.5, 41.0, 22.0, 28.3},  // Aegean
	{40.3, 41.4, 26.0, 30.0},  // Marmara and Bosphorus
	{36.0, 37.1, 28.3, 36.3},  // Turkish Riviera
	{41.9, 46.0, 27.4, 29.8},  // Black Sea West
	{41.0, 41.8, 30.0, 33.0},  // Turkish Black Sea Coast West
	{41.6, 42.1, 33.0, 35.3},  // Turkish Black Sea Coast Mid
	{40.9, 41.75, 35.3, 41.7}, // Turkish Black Sea Coast East
	// Levant and North Africa
	{31.3, 33.1, 34.2, 35.2}, // Israel Coast
	{33.1, 36.9, 35.1, 36.2}, // Lebanon to Iskenderun
	{35.0, 36.0, -6.0, -0.5}, // Maghreb Coast West
	{35.7, 36.7, -0.5, 2.6},  // Algerian Coast West
	{36.4, 37.2, 2.6, 9.0},   // Algerian Coast East
	{36.3, 37.4, 9.0, 11.3},  // Tunisian North Coast
	{35.0, 36.3, 10.2, 11.3}, // Tunisian Sahel
	// Islands
	{49.5, 61.0, -11.0, 2.0},   // British Isles
	{61.3, 62.5, -7.8, -6.1},   // Faroe Islands
	{27.5, 29.5, -18.5, -13.0}, // Canary Islands
	{32.3, 33.2, -17.4, -16.2}, // Madeira
	{36.5, 40.0, -32.0, -24.5}, // Azores
	{38.5, 40.5, 1.0, 4.5},     // Balearic Islands
	{38.8, 43.1, 8.1, 9.9},     // Sardinia and Corsica
	{36.6, 38.4, 12.3, 15.7},   // Sicily
	{35.7, 36.2, 14.1, 14.7},   // Malta
	{34.5, 35.8, 32.2, 34.7},   // Cyprus
	// US coasts
	{25.0, 45.0, -81.0, -66.0},   // US East Coast
	{32.0, 49.0, -125.0, -117.0}, // US West Coast
	{25.0, 31.0, -98.0, -80.0},   // Gulf Coast
	// Asian coasts
	{30.0, 46.0, 128.0, 146.0}, // Japan Coast
	{33.0, 43.0, 124.0, 132.0}, // Korean Peninsula
	{20.0, 41.0, 110.0, 125.0}, // China Coast
	// Oceania
	{-44.0, -10.0, 112.0, 154.0}, // Australian Coast
	{-47.5, -34.0, 166.0, 179.0}, // New Zealand Coast
}

func inAnyRegion(regions []geoBox, lat, lon float64) bool {
	for _, region := range regions {
		if region.contains(lat, lon) {
			return true
		}
	}
	return false
}

// consensusTerrain decides in the order of the app: complex, tropical, coastal.
func consensusTerrain(lat, lon float64, elevation *float64) string {
	switch {
	case elevation != nil && *elevation > 800, inAnyRegion(consensusComplexRegions, lat, lon):
		return terrainComplex
	case math.Abs(lat) <= 23.5:
		return terrainTropical
	case inAnyRegion(consensusCoastalRegions, lat, lon):
		return terrainCoastal
	}
	return terrainNormal
}

// consensusRun holds one value per forecast day, nil where the run has none.
type consensusRun struct {
	high, low, rain []*float64
}

// consensusInputs are the runs of all models for one place.
type consensusInputs struct {
	dates     []string
	elevation *float64
	control   [3]consensusRun
	ensemble  [3]consensusRun
}

type consensusDay struct {
	high, low, rain *float64
}

// DayConsensus is high, low and rain chance of one day as the app shows them,
// nil where no model has a value.
type DayConsensus struct {
	High, Low, RainChance *float64
}

// consensusModelValue blends the main run and the ensemble of one model.
func consensusModelValue(ensemble, control *float64, terrain string, day int) *float64 {
	switch {
	case ensemble != nil && control != nil:
		shares := consensusControlShares[terrain]
		share := shares.longRange
		if day <= consensusShortRangeMaxDay {
			share = shares.shortRange
		}
		value := *control*share + *ensemble*(1-share)
		return &value
	case ensemble != nil:
		return ensemble
	}
	return control
}

func (in consensusInputs) weighted(day int, terrain string, weights consensusWeights, field func(consensusRun) []*float64) *float64 {
	sum, total := 0.0, 0.0
	for model, weight := range weights {
		if weight == 0 {
			continue
		}
		value := consensusModelValue(widgetValueAt(field(in.ensemble[model]), day), widgetValueAt(field(in.control[model]), day), terrain, day)
		if value != nil {
			sum += *value * weight
			total += weight
		}
	}
	if total == 0 {
		return nil
	}
	value := sum / total
	return &value
}

// day computes one forecast day. A correction subtracts the measured bias; high
// and low could cross on a small daily range, so their order stays intact.
func (in consensusInputs) day(day int, terrain string, weights consensusWeights, correction *CalibrationSegment) consensusDay {
	high := in.weighted(day, terrain, weights, func(r consensusRun) []*float64 { return r.high })
	low := in.weighted(day, terrain, weights, func(r consensusRun) []*float64 { return r.low })
	rain := in.weighted(day, terrain, weights, func(r consensusRun) []*float64 { return r.rain })
	if correction != nil && high != nil && low != nil {
		correctedHigh, correctedLow := *high-correction.BiasMax, *low-correction.BiasMin
		bigger, smaller := max(correctedHigh, correctedLow), min(correctedHigh, correctedLow)
		high, low = &bigger, &smaller
	}
	return consensusDay{high: roundedTo(high, 10), low: roundedTo(low, 10), rain: roundedTo(rain, 1)}
}

// roundedTo rounds like Math.round in the app: halves go up, also below zero.
// What lies beyond the sixth decimal is noise that depends on the processor:
// 4.15 came out as 4.1 on arm64 and as 4.2 on amd64.
func roundedTo(value *float64, factor float64) *float64 {
	if value == nil {
		return nil
	}
	scaled := math.Round(*value*factor*1e6) / 1e6
	rounded := math.Floor(scaled+0.5) / factor
	return &rounded
}

func calibrationSegmentFor(segments []CalibrationSegment, day int) *CalibrationSegment {
	for i := range segments {
		if day >= segments[i].From && day <= segments[i].To {
			return &segments[i]
		}
	}
	return nil
}

func customSegmentFor(segments []models.ConsensusWeightSegment, day int) *models.ConsensusWeightSegment {
	for i := range segments {
		if day >= segments[i].From && day <= segments[i].To {
			return &segments[i]
		}
	}
	return nil
}

func consensusFractions(w models.ConsensusModelWeights) consensusWeights {
	return consensusWeights{float64(w.Auto) / 100, float64(w.Ecmwf) / 100, float64(w.Gfs) / 100}
}

func widgetCoordinate(value float64) string {
	return strconv.FormatFloat(value, 'f', 6, 64)
}

// fetchControlRuns loads the main runs of all consensus models in one request,
// Open-Meteo then appends the model to every key.
func (s *WidgetService) fetchControlRuns(fav *models.Favorite, inputs *consensusInputs) error {
	q := url.Values{}
	q.Set("latitude", widgetCoordinate(fav.Latitude))
	q.Set("longitude", widgetCoordinate(fav.Longitude))
	q.Set("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max")
	q.Set("models", strings.Join(consensusModels[:], ","))
	q.Set("forecast_days", strconv.Itoa(widgetForecastDays))
	q.Set("timezone", "auto")

	var raw struct {
		Elevation *float64                   `json:"elevation"`
		Daily     map[string]json.RawMessage `json:"daily"`
	}
	if err := s.getJSON(s.forecastURL, q, &raw); err != nil {
		return err
	}
	dates, columns := dailyColumns(raw.Daily)
	if len(dates) == 0 {
		return fmt.Errorf("consensus: no days for %s", q.Get("models"))
	}
	inputs.dates = dates
	inputs.elevation = raw.Elevation
	for i, model := range consensusModels {
		inputs.control[i] = consensusRun{
			high: columns["temperature_2m_max_"+model],
			low:  columns["temperature_2m_min_"+model],
			rain: columns["precipitation_probability_max_"+model],
		}
	}
	return nil
}

func (s *WidgetService) fetchEnsembleRun(fav *models.Favorite, model string) (consensusRun, error) {
	q := url.Values{}
	q.Set("latitude", widgetCoordinate(fav.Latitude))
	q.Set("longitude", widgetCoordinate(fav.Longitude))
	q.Set("daily", "temperature_2m_max,temperature_2m_min,precipitation_sum")
	q.Set("models", model)
	q.Set("forecast_days", strconv.Itoa(widgetForecastDays))
	q.Set("timezone", "auto")

	var raw struct {
		Daily map[string]json.RawMessage `json:"daily"`
	}
	if err := s.getJSON(s.ensembleURL, q, &raw); err != nil {
		return consensusRun{}, err
	}
	dates, columns := dailyColumns(raw.Daily)
	run := consensusRun{}
	for day := range dates {
		run.high = append(run.high, meanOf(memberValues(columns, "temperature_2m_max", day)))
		run.low = append(run.low, meanOf(memberValues(columns, "temperature_2m_min", day)))
		run.rain = append(run.rain, wetShareOf(memberValues(columns, "precipitation_sum", day)))
	}
	return run, nil
}

func dailyColumns(daily map[string]json.RawMessage) ([]string, map[string][]*float64) {
	var dates []string
	columns := make(map[string][]*float64, len(daily))
	for key, value := range daily {
		if key == "time" {
			if err := json.Unmarshal(value, &dates); err != nil {
				return nil, nil
			}
			continue
		}
		var column []*float64
		if json.Unmarshal(value, &column) == nil {
			columns[key] = column
		}
	}
	return dates, columns
}

// memberValues collects the control member and all numbered members of a day.
func memberValues(columns map[string][]*float64, param string, day int) []float64 {
	values := make([]float64, 0, 52)
	add := func(column []*float64) {
		if value := widgetValueAt(column, day); value != nil {
			values = append(values, *value)
		}
	}
	add(columns[param])
	for member := 1; member <= 99; member++ {
		column, ok := columns[fmt.Sprintf("%s_member%02d", param, member)]
		if !ok {
			break
		}
		add(column)
	}
	return values
}

func meanOf(values []float64) *float64 {
	if len(values) == 0 {
		return nil
	}
	sum := 0.0
	for _, value := range values {
		sum += value
	}
	mean := sum / float64(len(values))
	return &mean
}

// wetShareOf is the share of members with rain in percent.
func wetShareOf(values []float64) *float64 {
	if len(values) == 0 {
		return nil
	}
	wet := 0
	for _, value := range values {
		if value >= consensusWetThreshold {
			wet++
		}
	}
	share := float64(wet) / float64(len(values)) * 100
	return &share
}
