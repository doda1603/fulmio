package places

import (
	"bytes"
	"math"
	"math/rand/v2"
	"slices"
	"testing"

	"fulmio/backend/internal/models"
)

func TestLanguagesAreThoseOfTheApp(t *testing.T) {
	if !slices.Equal(Languages, models.Languages) {
		t.Errorf("the list is in %v, the app in %v", Languages, models.Languages)
	}
}

func TestNearest(t *testing.T) {
	for _, tc := range []struct {
		where               string
		lat, lon            float64
		de, en, region, iso string
	}{
		{"middle of a city", 48.137, 11.575, "München", "Munich", "Bayern", "DE"},
		{"district of a city", 52.445, 13.575, "Berlin", "Berlin", "Berlin", "DE"},
		{"edge of a city, a village is closer", 47.998, 7.79, "Freiburg im Breisgau", "Freiburg", "Baden-Württemberg", "DE"},
		{"own town right next to a city", 48.192, 11.645, "Unterföhring", "Unterföhring", "Bayern", "DE"},
		{"the same around Paris", 48.936, 2.357, "Saint-Denis", "Saint-Denis", "Île-de-France", "FR"},
		{"seat with fewer people than its districts", 45.434, 12.339, "Venedig", "Venice", "Venetien", "IT"},
		{"German is spoken", 46.669, 11.159, "Meran", "Merano", "Trentino-Südtirol", "IT"},
		{"canton without the word", 46.85, 9.53, "Chur", "Chur", "Graubünden", "CH"},
		{"village in Poland keeps its name", 50.745, 16.58, "Pieszyce", "Pieszyce", "Niederschlesien", "PL"},
		{"other letters", 55.75, 37.62, "Moskau", "Moscow", "Moskau", "RU"},
		{"no municipalities known", 51.538, -0.103, "London", "London", "England", "GB"},
		{"island", 54.18, 7.89, "Helgoland", "Helgoland", "Schleswig-Holstein", "DE"},
		{"far north", 78.22, 15.63, "Longyearbyen", "Longyearbyen", "Spitzbergen", "SJ"},
	} {
		t.Run(tc.where, func(t *testing.T) {
			de, ok, err := Nearest(tc.lat, tc.lon, "de")
			if want := (Place{tc.de, tc.region, tc.iso}); err != nil || !ok || de != want {
				t.Errorf("got %+v %v %v, want %+v", de, ok, err, want)
			}
			if en, _, _ := Nearest(tc.lat, tc.lon, "en"); en.Name != tc.en || en.Country != tc.iso {
				t.Errorf("in English: got %+v, want %s", en, tc.en)
			}
			if other, _, _ := Nearest(tc.lat, tc.lon, "xx"); other != de {
				t.Errorf("in a language the list does not have: got %+v", other)
			}
		})
	}
	for where, at := range map[string][2]float64{"North Sea": {55.5, 4}, "Atlantic": {40, -40}, "Sahara": {23, 5}, "South Pole": {-90, 0}, "North Pole": {90, 180}, "corner": {-90, -180}} {
		if place, ok, err := Nearest(at[0], at[1], "de"); ok || err != nil {
			t.Errorf("%s: got %+v %v", where, place, err)
		}
	}
}

// made packs and unpacks a list of its own.
func made(t *testing.T, points []Point, names ...string) *List {
	t.Helper()
	var entries []Entry
	for _, name := range names {
		entries = append(entries, Entry{Names: []string{name, name}})
	}
	var file bytes.Buffer
	if err := Write(&file, points, entries, []Region{{Country: "FJ", Names: []string{"", ""}}}); err != nil {
		t.Fatal(err)
	}
	list, err := Read(&file)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

func TestNearestAcrossTheDateLine(t *testing.T) {
	list := made(t, []Point{At(-16.8, 179.95, 0, 0), At(-16.8, -179.7, 1, 0), At(89.9, 100, 2, 0)}, "West", "East", "Pole")
	for _, tc := range []struct {
		lat, lon float64
		want     string
	}{{-16.8, -179.98, "West"}, {-16.8, 180, "West"}, {-16.8, -180, "West"}, {-16.8, -179.8, "East"}, {89.9, -80, "Pole"}, {89.95, 10, "Pole"}} {
		if got, _ := list.Nearest(tc.lat, tc.lon, "en"); got.Name != tc.want {
			t.Errorf("%v, %v: got %q, want %q", tc.lat, tc.lon, got.Name, tc.want)
		}
	}
}

func TestReachEndsAtTheEdge(t *testing.T) {
	// 10 km apart, the city reaches 4
	list := made(t, []Point{At(0, 0, 0, 4), At(0, 0.09, 1, 0)}, "City", "Village")
	for lon, want := range map[float64]string{0.02: "City", 0.055: "City", 0.07: "Village", 0.09: "Village"} {
		if got, _ := list.Nearest(0, lon, "de"); got.Name != want {
			t.Errorf("%v: got %q, want %q", lon, got.Name, want)
		}
	}
	if got, ok := list.Nearest(0, -0.37, "de"); ok {
		t.Errorf("more than %v km away: got %+v", Far, got)
	}
}

// The search only looks into the cells around, it must find the same as a look at all points.
func TestNearestMissesNothing(t *testing.T) {
	list, err := load()
	if err != nil {
		t.Fatal(err)
	}
	luck := rand.New(rand.NewPCG(1, 2))
	for range 150 {
		p := list.points[luck.IntN(len(list.points))]
		lat, lon := float64(p.Lat)/steps+luck.Float64()*0.6-0.3, float64(p.Lon)/steps+luck.Float64()*0.6-0.3
		best := math.Inf(1)
		want := ""
		for _, q := range list.points {
			dLon := math.Abs(float64(q.Lon)/steps - lon)
			dLon = min(dLon, 360-dLon)
			d := 111.2 * math.Hypot(float64(q.Lat)/steps-lat, dLon*math.Cos((float64(q.Lat)/steps+lat)/2*math.Pi/180))
			if d <= Far && d-q.reach() < best-1e-3 {
				best, want = d-q.reach(), list.text(list.names[q.name()*len(Languages)])
			}
		}
		if got, _ := list.Nearest(lat, lon, "de"); got.Name != want {
			t.Errorf("%.4f, %.4f: got %q, want %q", lat, lon, got.Name, want)
		}
	}
}

func TestReadTurnsAwayABrokenFile(t *testing.T) {
	var file bytes.Buffer
	points := []Point{At(1, 1, 0, 0), At(50, 8, 1, 2)}
	if err := Write(&file, points, []Entry{{Names: []string{"A", "A"}}, {Names: []string{"B", "C"}}}, []Region{{Country: "DE", Names: []string{"X", "Y"}}}); err != nil {
		t.Fatal(err)
	}
	whole := file.Bytes()
	for n := range whole {
		if _, err := Read(bytes.NewReader(whole[:n])); err == nil {
			t.Errorf("took a file that ends after %d of %d bytes", n, len(whole))
		}
	}
	if err := Write(&file, points, []Entry{{Names: []string{string(make([]byte, 300)), "A"}}, {Names: []string{"B", "C"}}}, []Region{{Names: []string{"", ""}}}); err == nil {
		t.Error("wrote a name that does not fit")
	}
}

func BenchmarkNearest(b *testing.B) {
	if _, err := load(); err != nil {
		b.Fatal(err)
	}
	for b.Loop() {
		// Around Lille, hardly anywhere the list has more
		if _, ok, _ := Nearest(50.6, 3.0, "de"); !ok {
			b.Fatal("nothing")
		}
	}
}
