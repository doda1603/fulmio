package services

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"

	"fulmio/backend/internal/models"
)

func float(v float64) *float64 { return &v }

func nearly(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestConsensusModelValueByTerrainAndDay(t *testing.T) {
	cases := []struct {
		terrain string
		day     int
		want    float64
	}{
		{terrainNormal, 0, 12},     // 50/50
		{terrainNormal, 5, 12},     // 50/50
		{terrainCoastal, 2, 11.4},  // 65/35
		{terrainCoastal, 3, 12},    // 50/50
		{terrainComplex, 0, 10.8},  // 80/20
		{terrainComplex, 3, 11.6},  // 60/40
		{terrainTropical, 2, 12},   // 50/50
		{terrainTropical, 3, 12.4}, // 40/60
	}
	for _, c := range cases {
		got := consensusModelValue(float(14), float(10), c.terrain, c.day)
		if got == nil || !nearly(*got, c.want) {
			t.Errorf("%s day %d: got %v, want %v", c.terrain, c.day, got, c.want)
		}
	}
}

func TestConsensusModelValueWithMissingRuns(t *testing.T) {
	if got := consensusModelValue(float(14), nil, terrainNormal, 0); *got != 14 {
		t.Fatalf("only the ensemble: got %v", *got)
	}
	if got := consensusModelValue(nil, float(10), terrainNormal, 0); *got != 10 {
		t.Fatalf("only the main run: got %v", *got)
	}
	if got := consensusModelValue(nil, nil, terrainNormal, 0); got != nil {
		t.Fatalf("no run: got %v", *got)
	}
}

func TestConsensusTerrainOrder(t *testing.T) {
	cases := []struct {
		name      string
		lat, lon  float64
		elevation *float64
		want      string
	}{
		{"Cuxhaven", 53.87, 8.7, nil, terrainCoastal},
		{"Kiel", 54.32, 10.14, nil, terrainCoastal},
		{"Barcelona", 41.39, 2.17, nil, terrainCoastal},
		// Coastal strips, not whole sea basins: 90 km up the Elbe is no coast,
		// neither are the Münsterland or central Spain.
		{"Hamburg", 53.55, 9.99, nil, terrainNormal},
		{"Dortmund", 51.51, 7.47, nil, terrainNormal},
		{"Madrid", 40.42, -3.7, nil, terrainNormal},
		{"München", 48.14, 11.58, nil, terrainNormal},
		{"Berlin", 52.52, 13.4, nil, terrainNormal},
		{"Zermatt", 46.02, 7.75, nil, terrainComplex},
		// Valleys and fjords inside the mountains count without any elevation.
		{"Innsbruck", 47.27, 11.39, float(574), terrainComplex},
		{"Bozen", 46.5, 11.35, float(262), terrainComplex},
		{"Flåm", 60.86, 7.12, float(5), terrainComplex},
		{"Queenstown", -45.03, 168.66, float(310), terrainComplex},
		{"Fort William: complex beats coastal", 56.82, -5.11, float(10), terrainComplex},
		// The old boxes covered whole countries: the east coast of Australia,
		// nearly all of Italy, the Hungarian plain, the US east coast.
		{"Sydney", -33.87, 151.21, float(58), terrainCoastal},
		{"Rom", 41.9, 12.5, float(21), terrainCoastal},
		{"Split", 43.51, 16.44, float(5), terrainCoastal},
		{"Budapest", 47.5, 19.04, float(102), terrainNormal},
		{"Zürich", 47.37, 8.54, float(408), terrainNormal},
		{"Salzburg", 47.8, 13.04, float(424), terrainNormal},
		{"Delhi", 28.61, 77.21, float(216), terrainNormal},
		{"Casablanca", 33.57, -7.59, float(27), terrainNormal},
		// High ground has no box, the elevation decides.
		{"Denver", 39.74, -104.99, float(1609), terrainComplex},
		{"Denver without elevation", 39.74, -104.99, nil, terrainNormal},
		{"high place anywhere", 52.52, 13.4, float(900), terrainComplex},
		{"exactly 800 m is not high", 52.52, 13.4, float(800), terrainNormal},
		{"Singapur", 1.35, 103.82, nil, terrainTropical},
		{"Quito: complex beats tropical", -0.18, -78.47, float(2850), terrainComplex},
		{"Cairns: tropical, no longer mountains", -16.92, 145.77, float(3), terrainTropical},
		{"Havanna: tropical beats coastal", 23.1, -82.4, nil, terrainTropical},
	}
	for _, c := range cases {
		if got := consensusTerrain(c.lat, c.lon, c.elevation); got != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got, c.want)
		}
	}
}

func TestConsensusDayWeightsAllModels(t *testing.T) {
	run := func(value float64) consensusRun {
		return consensusRun{high: []*float64{float(value)}, low: []*float64{float(value - 10)}, rain: []*float64{float(value * 2)}}
	}
	inputs := consensusInputs{
		dates:    []string{"2026-11-01"},
		control:  [3]consensusRun{run(10), run(12), run(14)},
		ensemble: [3]consensusRun{run(11), run(11), run(15)},
	}
	day := inputs.day(0, terrainCoastal, consensusTerrainWeights[terrainCoastal], nil)
	// Model values at 65/35: 10.35, 11.65, 14.35, weighted 60/30/10 that is 11.14.
	if *day.high != 11.1 || *day.low != 1.1 || *day.rain != 22 {
		t.Fatalf("got high %v, low %v, rain %v", *day.high, *day.low, *day.rain)
	}
}

func TestConsensusDaySkipsMissingModels(t *testing.T) {
	inputs := consensusInputs{
		control: [3]consensusRun{
			{high: []*float64{float(10)}},
			{high: []*float64{nil}},
			{high: []*float64{float(20)}},
		},
	}
	day := inputs.day(0, terrainNormal, consensusWeights{0.5, 0.35, 0.15}, nil)
	// 10 at 0.5 and 20 at 0.15, the share of the missing model is not counted.
	if *day.high != 12.3 || day.low != nil {
		t.Fatalf("got high %v, low %v", *day.high, day.low)
	}
}

func TestConsensusDayCorrectionKeepsTheOrder(t *testing.T) {
	inputs := consensusInputs{control: [3]consensusRun{{high: []*float64{float(10)}, low: []*float64{float(9)}}}}
	weights := consensusWeights{1, 0, 0}

	day := inputs.day(0, terrainNormal, weights, &CalibrationSegment{BiasMax: 0.4, BiasMin: -0.2})
	if *day.high != 9.6 || *day.low != 9.2 {
		t.Fatalf("got %v and %v", *day.high, *day.low)
	}
	crossed := inputs.day(0, terrainNormal, weights, &CalibrationSegment{BiasMax: 2, BiasMin: 0})
	if *crossed.high != 9 || *crossed.low != 8 {
		t.Fatalf("high and low must not cross, got %v and %v", *crossed.high, *crossed.low)
	}
}

func TestRoundingFollowsTheApp(t *testing.T) {
	cases := []struct{ value, factor, want float64 }{
		{2.25, 10, 2.3},
		{-2.25, 10, -2.2}, // Math.round(-22.5) is -22
		{49.25, 1, 49},
		{49.5, 1, 50},
		{-0.5, 1, 0},
		{4.1499999999999995, 10, 4.2}, // 4.15 after a few multiplications
		{4.149, 10, 4.1},
	}
	for _, c := range cases {
		if got := roundedTo(&c.value, c.factor); *got != c.want {
			t.Errorf("%v: got %v, want %v", c.value, *got, c.want)
		}
	}
}

func TestEnsembleMemberValuesStopAtTheFirstGap(t *testing.T) {
	columns := map[string][]*float64{
		"temperature_2m_max":          {float(10)},
		"temperature_2m_max_member01": {float(12)},
		"temperature_2m_max_member02": {nil},
		"temperature_2m_max_member04": {float(99)},
	}
	if got := memberValues(columns, "temperature_2m_max", 0); len(got) != 2 || got[1] != 12 {
		t.Fatalf("got %v", got)
	}
	if got := meanOf([]float64{10, 12}); *got != 11 {
		t.Fatalf("got %v", *got)
	}
	if got := meanOf(nil); got != nil {
		t.Fatalf("got %v", *got)
	}
}

func TestEnsembleRainIsTheShareOfWetMembers(t *testing.T) {
	if got := wetShareOf([]float64{0, 0.09, 0.1, 4}); *got != 50 {
		t.Fatalf("got %v", *got)
	}
	if got := wetShareOf(nil); got != nil {
		t.Fatalf("got %v", *got)
	}
}

// numbersOf reads the numbers after the given keys in one line of the app's source.
func numbersOf(t *testing.T, line string, keys ...string) []float64 {
	t.Helper()
	values := make([]float64, 0, len(keys))
	for _, key := range keys {
		match := regexp.MustCompile(key + `:\s*(-?[0-9.]+)`).FindStringSubmatch(line)
		if match == nil {
			t.Fatalf("no %s in %q", key, line)
		}
		value, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			t.Fatal(err)
		}
		values = append(values, value)
	}
	return values
}

func regionsOf(t *testing.T, source, name string) []geoBox {
	t.Helper()
	start := strings.Index(source, "const "+name)
	if start < 0 {
		t.Fatalf("no %s", name)
	}
	block := source[start:]
	block = block[:strings.Index(block, "];")]
	var boxes []geoBox
	for _, line := range strings.Split(block, "\n") {
		if strings.Contains(line, "minLat") {
			v := numbersOf(t, line, "minLat", "maxLat", "minLon", "maxLon")
			boxes = append(boxes, geoBox{v[0], v[1], v[2], v[3]})
		}
	}
	return boxes
}

// The app is the reference for the consensus: this fails when it changes alone.
func TestConsensusTablesMatchFrontend(t *testing.T) {
	raw, err := os.ReadFile("../../../frontend/src/lib/weather/consensusTerrain.ts")
	if err != nil {
		t.Skipf("frontend not available: %v", err)
	}
	source := string(raw)

	if got := regionsOf(t, source, "COMPLEX_TERRAIN_REGIONS"); fmt.Sprint(got) != fmt.Sprint(consensusComplexRegions) {
		t.Errorf("complex regions differ:\napp     %v\nbackend %v", got, consensusComplexRegions)
	}
	if got := regionsOf(t, source, "COASTAL_REGIONS"); fmt.Sprint(got) != fmt.Sprint(consensusCoastalRegions) {
		t.Errorf("coastal regions differ:\napp     %v\nbackend %v", got, consensusCoastalRegions)
	}

	for name, terrain := range map[string]string{
		"MODEL_WEIGHTS":           terrainNormal,
		"COMPLEX_TERRAIN_WEIGHTS": terrainComplex,
		"COASTAL_WEIGHTS":         terrainCoastal,
		"TROPICAL_WEIGHTS":        terrainTropical,
	} {
		start := strings.Index(source, "const "+name)
		block := source[start:]
		block = block[:strings.Index(block, "};")]
		v := numbersOf(t, block, "best_match", "ecmwf_ifs", "gfs_seamless")
		if consensusWeights(v) != consensusTerrainWeights[terrain] {
			t.Errorf("%s: app %v, backend %v", name, v, consensusTerrainWeights[terrain])
		}
	}

	for name, terrain := range map[string]string{
		"COMPLEX_TERRAIN_RUN_WEIGHTS": terrainComplex,
		"COASTAL_RUN_WEIGHTS":         terrainCoastal,
		"TROPICAL_RUN_WEIGHTS":        terrainTropical,
	} {
		lines := strings.Split(source[strings.Index(source, "const "+name):], "\n")
		short := numbersOf(t, lines[1], "controlWeight", "maxDay")
		long := numbersOf(t, lines[2], "controlWeight")
		want := consensusControlShares[terrain]
		if short[0] != want.shortRange || long[0] != want.longRange || int(short[1]) != consensusShortRangeMaxDay {
			t.Errorf("%s: app %v and %v, backend %+v", name, short, long, want)
		}
	}
}

// --- service --------------------------------------------------------------

type fakeWidgetUsers map[string]string

func (f fakeWidgetUsers) GetUserByID(id string) (*models.User, error) {
	model, ok := f[id]
	if !ok {
		return nil, nil
	}
	return &models.User{ID: id, WeatherModel: model}, nil
}

type fakeWidgetWeights map[string]*models.ConsensusWeightsRow

func (f fakeWidgetWeights) Get(userID string, latKey, lonKey int) (*models.ConsensusWeightsRow, error) {
	return f[userID], nil
}

type fakeCalibration struct{ result CalibrationResult }

func (f fakeCalibration) Get(lat, lon float64) CalibrationResult { return f.result }

// widgetAPI answers like Open-Meteo: the plain forecast with one model, the
// consensus with a key per model, and the ensembles.
type widgetAPI struct {
	mu            sync.Mutex
	baseModels    []string
	failConsensus bool
	failEnsemble  bool
	rejectModel   string
}

func (a *widgetAPI) seenModels() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return fmt.Sprint(a.baseModels)
}

func (a *widgetAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	models := r.URL.Query().Get("models")
	switch {
	case r.URL.Path == "/ensemble":
		if a.failEnsemble {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		fmt.Fprint(w, `{"daily": {"time": ["2026-11-01", "2026-11-02"],
			"temperature_2m_max": [14, 8], "temperature_2m_max_member01": [16, 8],
			"temperature_2m_min": [4, 2], "temperature_2m_min_member01": [6, 2],
			"precipitation_sum": [0, 1], "precipitation_sum_member01": [2, 1]}}`)
	case strings.Contains(models, ","):
		if a.failConsensus {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		fmt.Fprint(w, `{"elevation": 40, "daily": {"time": ["2026-11-01", "2026-11-02"],
			"temperature_2m_max_best_match": [10, 8], "temperature_2m_max_ecmwf_ifs": [12, 8], "temperature_2m_max_gfs_seamless": [14, 8],
			"temperature_2m_min_best_match": [2, 2], "temperature_2m_min_ecmwf_ifs": [4, 2], "temperature_2m_min_gfs_seamless": [6, 2],
			"precipitation_probability_max_best_match": [40, 0], "precipitation_probability_max_ecmwf_ifs": [null, 0], "precipitation_probability_max_gfs_seamless": [60, 0]}}`)
	case r.URL.Path == "/forecast":
		a.mu.Lock()
		a.baseModels = append(a.baseModels, models)
		a.mu.Unlock()
		if models == a.rejectModel {
			http.Error(w, "unknown model", http.StatusBadRequest)
			return
		}
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6, "weather_code": 3, "is_day": 1},
			"hourly": {"time": ["2026-11-01T13:00"], "temperature_2m": [9.6], "weather_code": [3], "precipitation_probability": [10], "is_day": [1]},
			"daily": {"time": ["2026-11-01", "2026-11-02"], "weather_code": [3, 3], "temperature_2m_max": [30, 31],
				"temperature_2m_min": [20, 21], "precipitation_probability_max": [99, 98]}}`)
	}
}

// Berlin counts as normal terrain: 50/50 between the runs and 50/35/15 between the models.
var berlin = &models.Favorite{Name: "Berlin", Latitude: 52.52, Longitude: 13.4}

func newWidgetTestService(t *testing.T, api *widgetAPI, users widgetUsers, weights widgetWeights, calibration widgetCalibration) *WidgetService {
	t.Helper()
	srv := httptest.NewServer(api)
	t.Cleanup(srv.Close)
	s := NewWidgetService(perUserFavorites{"a": berlin, "b": berlin}, users, weights, NewWeatherWarningsService(), nil, calibration)
	s.forecastURL = srv.URL + "/forecast"
	s.ensembleURL = srv.URL + "/ensemble"
	s.warnings.atomURL = srv.URL + "/feed"
	return s
}

func TestWidgetShowsTheConsensusInsteadOfTheModel(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{}, nil, nil, nil)
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	// Today the ensemble means are 15 and 5, the model values 12.5, 13.5, 14.5 and 3.5, 4.5, 5.5.
	if *got.High != 13.2 || *got.Low != 4.2 {
		t.Fatalf("got high %v, low %v", *got.High, *got.Low)
	}
	// Rain 50 % in every ensemble: 45, 50, 55, weighted 48.25.
	if *got.RainChance != 48 {
		t.Fatalf("got rain %v", *got.RainChance)
	}
	if *got.Days[0].High != 13.2 || *got.Days[1].High != 8 || *got.Days[1].Low != 2 {
		t.Fatalf("got days %+v and %+v", got.Days[0], got.Days[1])
	}
	if *got.Temperature != 9.6 || got.Summary != "bedeckt · 4 bis 13° · Regen 48 %" {
		t.Fatalf("got %+v", got)
	}
}

func TestWidgetAppliesTheStationCorrectionPerDay(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{}, nil, nil, fakeCalibration{CalibrationResult{
		Available: true,
		Segments:  []CalibrationSegment{{From: 1, To: 1, BiasMax: 0.2, BiasMin: -0.3}, {From: 2, To: 5, BiasMax: 1, BiasMin: 1}},
	}})
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *got.High != 13 || *got.Low != 4.5 {
		t.Fatalf("today: got %v and %v", *got.High, *got.Low)
	}
	if *got.Days[1].High != 7 || *got.Days[1].Low != 1 {
		t.Fatalf("tomorrow: got %+v", got.Days[1])
	}
}

func TestWidgetIgnoresAnUnavailableCorrection(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{}, nil, nil, fakeCalibration{CalibrationResult{Pending: true}})
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *got.High != 13.2 {
		t.Fatalf("got %v", *got.High)
	}
}

func TestWidgetCustomWeightsReplaceTheMixAndTheCorrection(t *testing.T) {
	segments, err := json.Marshal([]models.ConsensusWeightSegment{
		{From: 1, To: 1, Weights: models.ConsensusModelWeights{Auto: 0, Ecmwf: 0, Gfs: 100}},
	})
	if err != nil {
		t.Fatal(err)
	}
	s := newWidgetTestService(t, &widgetAPI{}, nil,
		fakeWidgetWeights{"a": {Segments: sql.NullString{String: string(segments), Valid: true}}},
		fakeCalibration{CalibrationResult{Available: true, Segments: []CalibrationSegment{{From: 1, To: 5, BiasMax: 1, BiasMin: 1}}}},
	)

	custom, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *custom.High != 14.5 || *custom.Low != 5.5 {
		t.Fatalf("custom day without correction: got %v and %v", *custom.High, *custom.Low)
	}
	if *custom.Days[1].High != 7 {
		t.Fatalf("a day outside the segment keeps the standard mix and the correction, got %v", *custom.Days[1].High)
	}

	// Same place, same caches: the other user must not get these weights.
	standard, err := s.ForUser("b")
	if err != nil {
		t.Fatal(err)
	}
	if *standard.High != 12.2 {
		t.Fatalf("got %v", *standard.High)
	}
	again, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *again.High != 14.5 {
		t.Fatalf("got %v", *again.High)
	}
}

func TestWidgetUsesTheModelOfTheUser(t *testing.T) {
	api := &widgetAPI{}
	s := newWidgetTestService(t, api, fakeWidgetUsers{"a": "icon_d2", "b": ""}, nil, nil)
	if _, err := s.ForUser("a"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ForUser("b"); err != nil {
		t.Fatal(err)
	}
	if api.seenModels() != "[icon_d2 best_match]" {
		t.Fatalf("got %v", api.seenModels())
	}
}

func TestWidgetFallsBackWhenTheModelIsGone(t *testing.T) {
	api := &widgetAPI{rejectModel: "retired"}
	s := newWidgetTestService(t, api, fakeWidgetUsers{"a": "retired"}, nil, nil)
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *got.Temperature != 9.6 || api.seenModels() != "[retired best_match]" {
		t.Fatalf("got %+v from %v", got, api.seenModels())
	}
}

func TestWidgetKeepsTheModelValuesWithoutConsensus(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{failConsensus: true}, nil, nil, nil)
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	if *got.High != 30 || *got.Low != 20 || *got.RainChance != 99 {
		t.Fatalf("got %+v", got)
	}
}

func TestWidgetGoesOnWithMainRunsWithoutEnsembles(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{failEnsemble: true}, nil, nil, nil)
	got, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	// Only the main runs 10, 12, 14 and 2, 4, 6 at 50/35/15.
	if *got.High != 11.3 || *got.Low != 3.3 {
		t.Fatalf("got %v and %v", *got.High, *got.Low)
	}
}

func TestWidgetAsksForFullCoordinates(t *testing.T) {
	queries := make(chan url.Values, 8)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/forecast" {
			queries <- r.URL.Query()
		}
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6}, "daily": {}}`)
	}))
	defer srv.Close()
	s := NewWidgetService(fakeWidgetFavorites{fav: &models.Favorite{Name: "X", Latitude: 53.123456, Longitude: 9.654321}}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL = srv.URL + "/forecast"
	s.ensembleURL = srv.URL + "/ensemble"
	s.warnings.atomURL = srv.URL + "/feed"
	if _, err := s.ForUser("u"); err != nil {
		t.Fatal(err)
	}
	query := <-queries
	if query.Get("latitude") != "53.123456" || query.Get("longitude") != "9.654321" {
		t.Fatalf("got %v", query)
	}
}
