package main

import (
	"slices"
	"testing"

	"fulmio/backend/internal/places"
)

func official(name string) alternate { return alternate{text: name, preferred: true} }
func other(name string) alternate    { return alternate{text: name} }

func TestTownName(t *testing.T) {
	for name, tc := range map[string]struct {
		town     town
		language string
		all      []alternate
		want     string
	}{
		"official one":                       {town{name: "Munich", country: "DE", people: 1500000}, "de", []alternate{other("Muenchen"), official("München")}, "München"},
		"official one is longer":             {town{name: "Freiburg", country: "DE", people: 237000}, "de", []alternate{official("Freiburg im Breisgau")}, "Freiburg im Breisgau"},
		"only a longer one":                  {town{name: "Marienthal", country: "DE"}, "de", []alternate{other("Hamburg-Marienthal")}, "Marienthal"},
		"with a note in brackets":            {town{name: "Anger", country: "DE"}, "de", []alternate{official("Anger (Berchtesgadener Land)")}, "Anger"},
		"German is spoken there":             {town{name: "Bolzano", country: "IT", admin: [4]string{"17"}, people: 1000}, "de", []alternate{other("Bozen")}, "Bozen"},
		"big city elsewhere":                 {town{name: "Milan", country: "IT", people: 1371498}, "de", []alternate{other("Mailand")}, "Mailand"},
		"regional capital elsewhere":         {town{name: "Venice", country: "IT", code: "PPLA", people: 51000}, "de", []alternate{other("Venedig")}, "Venedig"},
		"village elsewhere":                  {town{name: "Dyje", country: "CZ", people: 508}, "de", []alternate{official("Mühlfraun")}, "Dyje"},
		"only the accents are missing":       {town{name: "Poznań", country: "PL", people: 536151}, "de", []alternate{other("Poznan")}, "Poznań"},
		"other letters, transcribed":         {town{name: "Gvardeyskoye", country: "RU", people: 564}, "de", []alternate{other("Gwardeiskoje")}, "Gwardeiskoje"},
		"other letters, English":             {town{name: "Irákleion", country: "GR", people: 137154}, "en", []alternate{other("Heraklion")}, "Heraklion"},
		"other letters, no better one":       {town{name: "Nalchik", country: "RU", people: 239300}, "en", []alternate{other("Nal'chik")}, "Nalchik"},
		"English one that is not official":   {town{name: "Świdnica", country: "PL", people: 60351}, "en", []alternate{other("Swidnica")}, "Świdnica"},
		"no name in this language":           {town{name: "Kirchzarten", country: "DE"}, "en", nil, "Kirchzarten"},
		"official one that nobody uses here": {town{id: "1816670", name: "Beijing", country: "CN", people: 18960744}, "de", []alternate{official("Beijing"), other("Peking")}, "Peking"},
	} {
		if got := townName(&tc.town, tc.language, tc.all); got != tc.want {
			t.Errorf("%s: got %q, want %q", name, got, tc.want)
		}
	}
}

func TestRegionName(t *testing.T) {
	for want, tc := range map[string]struct {
		admin admin
		all   []alternate
	}{
		"Graubünden":  {admin{name: "Grisons"}, []alternate{official("Kanton Graubünden"), {text: "Graubünden", short: true}}},
		"Kleinpolen":  {admin{name: "Lesser Poland"}, []alternate{official("Woiwodschaft Kleinpolen"), other("Kleinpolen")}},
		"Berlin":      {admin{name: "State of Berlin"}, []alternate{other("State of Berlin"), other("Berlin")}},
		"Baranya":     {admin{code: "HU.02", name: "Baranya"}, []alternate{other("Branau")}},
		"Vestland":    {admin{name: "Vestland"}, nil},
		"New England": {admin{name: "New England"}, []alternate{official("New England"), other("NE")}},
	} {
		if got := regionName(tc.admin, tc.all); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestBuildGivesDistrictsTheNameOfTheirCity(t *testing.T) {
	in := func(code string, lat float64, people int, name, kind string) town {
		return town{id: name, name: name, code: kind, country: "DE", admin: [4]string{"01", "083", "08311", code}, lat: lat, lon: 8, people: people}
	}
	points, entries, regions := build([]town{
		in("08311000", 48.00, 237000, "City", "PPLA2"),
		in("08311000", 48.05, 9000, "District", "PPL"),
		in("08311000", 48.03, 0, "Quarter", partOfTown),
		in("08311000", 48.60, 900, "Exclave", "PPL"),
		in("08315074", 48.04, 5000, "Neighbour", "PPLA4"),
		{id: "x", name: "Lost quarter", code: partOfTown, country: "US", lat: 10, lon: 10},
	}, map[string]admin{"DE.01": {id: "r", code: "DE.01", name: "Region"}}, nil)

	var got []string
	for _, e := range entries {
		got = append(got, e.Names[0])
	}
	// Both parts of the city carry its name, the part of an unknown one is left out
	if len(points) != 5 || !slices.Equal(got, []string{"City", "Exclave", "Neighbour"}) || len(regions) != 1 || regions[0].Names[1] != "Region" {
		t.Errorf("%d points, names %v, regions %v", len(points), got, regions)
	}
	if len(regions[0].Names) != len(places.Languages) {
		t.Errorf("regions in %d languages", len(regions[0].Names))
	}
}
