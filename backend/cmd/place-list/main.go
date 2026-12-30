// Command place-list makes the list of places the server has built in
// (internal/places/places.bin.gz), from files of GeoNames (CC BY 4.0):
//
//	https://download.geonames.org/export/dump/cities500.zip
//	https://download.geonames.org/export/dump/alternateNamesV2.zip
//	https://download.geonames.org/export/dump/admin1CodesASCII.txt
//
//	go run ./place-list -from <folder with the three files>
//
// Run it in backend/cmd. The files themselves do not belong into the project.
package main

import (
	"archive/zip"
	"bufio"
	"compress/gzip"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"fulmio/backend/internal/places"
)

type town struct {
	id, name, code, country string
	admin                   [4]string
	lat, lon                float64
	people                  int
}

// alternate is a name in a language of the app.
type alternate struct {
	text             string
	preferred, short bool
}

func main() {
	from := flag.String("from", "", "folder with the files of GeoNames")
	to := flag.String("to", filepath.Join("..", "internal", "places", "places.bin.gz"), "file to write")
	flag.Parse()
	if *from == "" {
		flag.Usage()
		os.Exit(2)
	}

	towns := readTowns(filepath.Join(*from, "cities500.zip"))
	admins, adminIDs := readAdmins(filepath.Join(*from, "admin1CodesASCII.txt"))
	wanted := map[string]bool{}
	for _, t := range towns {
		wanted[t.id] = true
	}
	for id := range adminIDs {
		wanted[id] = true
	}
	names := readNames(filepath.Join(*from, "alternateNamesV2.zip"), wanted)

	points, entries, regions := build(towns, admins, names)
	file, err := os.Create(*to)
	check(err)
	packed, err := gzip.NewWriterLevel(file, gzip.BestCompression)
	check(err)
	check(places.Write(packed, points, entries, regions))
	check(packed.Close())
	check(file.Close())
	info, err := os.Stat(*to)
	check(err)
	fmt.Printf("%d points, %d names, %d regions, %.1f MB\n", len(points), len(entries), len(regions), float64(info.Size())/1e6)
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

// left out: parts of towns are dealt with separately, the others are gone
var gone = map[string]bool{"PPLH": true, "PPLQ": true, "PPLW": true, "PPLCH": true}

const partOfTown = "PPLX"

// municipality says for some countries which level of administration is the
// town itself, so that its districts can be told from its neighbours. In the
// others the nearest place counts.
var municipality = map[string]int{
	"DE": 4, "AT": 3, "CH": 3, "FR": 4, "IT": 3, "ES": 3, "BE": 4, "NL": 2, "LU": 2, "PL": 3, "CZ": 3, "SK": 3,
	"DK": 2, "SE": 2, "NO": 2, "FI": 3, "PT": 2, "HR": 2, "BR": 2,
}

// A town gives its name to its districts from this size on. Villages that
// were only merged for the administration keep theirs.
const cityPeople = 20000

// districts is how far the parts of a town lie from its middle, in km.
func districts(people int) float64 {
	return max(6, 1.5*math.Sqrt(float64(people)/1000/math.Pi))
}

// reach is how far a town is built up around its middle, in km: 0.7 for 5,000
// people, 3.4 for Freiburg, 14 for London. Where the municipalities are known,
// a big city ends sooner, its districts are in the list and its neighbours too.
func reach(t *town) float64 {
	most := 15.0
	if municipality[t.country] > 0 {
		most = 5
	}
	return min(0.0237*math.Pow(float64(t.people), 0.4), most)
}

// rank of a place as a seat of the administration, the capital first
func rank(t *town) int {
	if at := slices.Index([]string{"PPLC", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5"}, t.code); at >= 0 {
		return at
	}
	return 6
}

func km(a, b *town) float64 {
	x := (a.lon - b.lon) * math.Cos((a.lat+b.lat)/2*math.Pi/180)
	return 111.2 * math.Hypot(x, a.lat-b.lat)
}

func build(towns []town, admins map[string]admin, names map[string]map[string][]alternate) ([]places.Point, []places.Entry, []places.Region) {
	// The biggest place of every municipality, and all cities for parts of towns elsewhere
	seat := map[string]*town{}
	cities := map[string][]*town{}
	for i := range towns {
		t := &towns[i]
		if t.code == partOfTown {
			continue
		}
		if key := municipalityOf(t); key != "" {
			if s := seat[key]; s == nil || rank(t) < rank(s) || rank(t) == rank(s) && t.people > s.people {
				seat[key] = t
			}
		}
		if t.people >= 5*cityPeople {
			cities[t.country] = append(cities[t.country], t)
		}
	}

	var regions []places.Region
	regionAt := map[string]uint16{}
	regionOf := func(t *town) uint16 {
		key := t.country + "." + t.admin[0]
		if at, ok := regionAt[key]; ok {
			return at
		}
		region := places.Region{Country: t.country}
		for _, language := range places.Languages {
			name := ""
			if a, ok := admins[key]; ok {
				name = regionName(a, names[a.id][language])
				// The English names often lack the dots: Baden-Württemberg
				if len(region.Names) > 0 && name == plain(region.Names[0]) {
					name = region.Names[0]
				}
			}
			region.Names = append(region.Names, name)
		}
		regionAt[key] = uint16(len(regions))
		regions = append(regions, region)
		return regionAt[key]
	}

	var points []places.Point
	var entries []places.Entry
	entryAt := map[string]int{}
	for i := range towns {
		t := &towns[i]
		named := t
		if s := seat[municipalityOf(t)]; s != nil && s.people >= cityPeople && km(t, s) <= districts(s.people) {
			named = s
		} else if t.code == partOfTown {
			if named = cityAround(t, cities[t.country]); named == nil {
				continue
			}
		}
		at, ok := entryAt[named.id]
		if !ok {
			entry := places.Entry{Region: regionOf(named)}
			for _, language := range places.Languages {
				entry.Names = append(entry.Names, townName(named, language, names[named.id][language]))
			}
			at = len(entries)
			entryAt[named.id] = at
			entries = append(entries, entry)
		}
		points = append(points, places.At(t.lat, t.lon, at, reach(t)))
	}
	return points, entries, regions
}

func municipalityOf(t *town) string {
	level := municipality[t.country]
	if level == 0 || t.admin[level-1] == "" {
		return ""
	}
	return t.country + "." + strings.Join(t.admin[:level], ".")
}

func cityAround(t *town, cities []*town) *town {
	var best *town
	for _, c := range cities {
		if d := km(t, c); d <= districts(c.people) && (best == nil || d < km(t, best)) {
			best = c
		}
	}
	return best
}

// Where German is spoken, every German name counts. Elsewhere only the ones of
// big cities and of regional capitals do: many villages have one from a time most people there would
// rather not be reminded of.
var speaksGerman = map[string]bool{"DE": true, "AT": true, "CH": true, "LI": true, "LU": true, "BE": true, "IT.17": true}

func knownInGerman(t *town) bool { return t.people >= 100000 || rank(t) <= 1 }

// Written with other letters there, so the name is a transcription, and every
// language has its own.
var otherLetters = setOf("RU UA BY BG KZ KG TJ MN MK RS GR CY IL GE AM IR IQ AF PK IN NP BD LK MM TH KH LA CN TW JP KR KP SA AE OM YE JO LB SY EG LY TN DZ MA SD ET ER")

func setOf(words string) map[string]bool {
	set := map[string]bool{}
	for word := range strings.FieldsSeq(words) {
		set[word] = true
	}
	return set
}

// better replaces a few names marked as preferred that people hardly use.
var better = map[string]map[string]string{
	"1816670": {"de": "Peking"},
	"3081368": {"de": "Breslau"},
	"261745":  {"de": "Heraklion"},
	// Hardly anybody says Fünfkirchen and Szegedin today
	"3046526": {"de": "Pécs"},
	"715429":  {"de": "Szeged"},
}

func townName(t *town, language string, all []alternate) string {
	if name := better[t.id][language]; name != "" {
		return name
	}
	fits := func(name string) bool {
		// "Berg (Pfalz)", "Schaerbeek/Schaarbeek", "Chevilly VD", "Bezirk Hamburg-Nord"
		return name != "" && !strings.ContainsAny(name, "(/,;0123456789") && !strings.Contains(name, t.name) &&
			!strings.HasPrefix(name, "Bezirk ") && (plain(t.name) != name || otherLetters[t.country])
	}
	home := speaksGerman[t.country] || speaksGerman[t.country+"."+t.admin[0]]
	for _, a := range all {
		if !a.preferred {
			continue
		}
		if a.text == t.name {
			return a.text
		}
		if language == "de" && !home && !otherLetters[t.country] && !knownInGerman(t) {
			continue
		}
		// The official one may contain the short one: Freiburg im Breisgau
		if fits(a.text) || (strings.Contains(a.text, t.name) && !strings.ContainsAny(a.text, "(/,;")) {
			return a.text
		}
	}
	for _, a := range all {
		if a.text == t.name {
			return t.name
		}
	}
	for _, a := range all {
		if !fits(a.text) {
			continue
		}
		switch language {
		case "de":
			if (home && t.country != "DE") || otherLetters[t.country] || (knownInGerman(t) && !speaksEnglish[t.country]) {
				return a.text
			}
		case "en":
			if otherLetters[t.country] && ascii(a.text) && !ascii(t.name) {
				return a.text
			}
		}
	}
	return t.name
}

var speaksEnglish = setOf("US CA GB IE AU NZ ZA DE")

func ascii(s string) bool {
	return !strings.ContainsFunc(s, func(r rune) bool { return r > unicode.MaxASCII || r == '\'' || r == '`' })
}

// plain takes the accents off the letters that have them most often.
var plain = strings.NewReplacer(
	"ä", "a", "ö", "o", "ü", "u", "á", "a", "à", "a", "â", "a", "ã", "a", "ă", "a", "ą", "a", "å", "a", "ç", "c", "ć", "c", "č", "c", "ď", "d", "é", "e", "è", "e", "ê", "e", "ë", "e", "ě", "e", "ę", "e",
	"í", "i", "ì", "i", "î", "i", "ï", "i", "ł", "l", "ľ", "l", "ñ", "n", "ń", "n", "ň", "n", "ó", "o", "ò", "o", "ô", "o", "õ", "o", "ő", "o", "ř", "r", "ś", "s", "š", "s", "ş", "s", "ș", "s",
	"ť", "t", "ţ", "t", "ț", "t", "ú", "u", "ù", "u", "û", "u", "ů", "u", "ű", "u", "ý", "y", "ź", "z", "ż", "z", "ž", "z", "Á", "A", "Č", "C", "É", "E", "Í", "I", "Î", "I", "Ł", "L", "Ó", "O", "Ř", "R", "Ś", "S", "Š", "S", "Ú", "U", "Ż", "Z", "Ž", "Z",
	"’", "'",
).Replace

// regionName prefers the short form: "Graubünden", not "Kanton Graubünden".
func regionName(a admin, all []alternate) string {
	name := officialRegion(a, all)
	for _, n := range all {
		if len(n.text) >= 4 && (strings.HasSuffix(name, " "+n.text) || strings.HasPrefix(name, n.text+" ")) {
			return n.text
		}
	}
	return name
}

func officialRegion(a admin, all []alternate) string {
	for _, short := range []bool{true, false} {
		for _, n := range all {
			if n.short == short && (n.preferred || short) {
				return n.text
			}
		}
	}
	for _, n := range all {
		if n.text == a.name {
			return n.text
		}
	}
	if len(all) > 0 && !strings.HasPrefix(a.code, "HU.") {
		return all[0].text
	}
	return a.name
}

type admin struct{ id, code, name string }

func readAdmins(path string) (map[string]admin, map[string]bool) {
	file, err := os.Open(path)
	check(err)
	defer file.Close()
	byCode, ids := map[string]admin{}, map[string]bool{}
	eachLine(file, func(line string) {
		if c := strings.Split(line, "\t"); len(c) == 4 {
			byCode[c[0]] = admin{id: c[3], code: c[0], name: c[1]}
			ids[c[3]] = true
		}
	})
	return byCode, ids
}

func readTowns(path string) []town {
	var towns []town
	eachZipped(path, "cities500.txt", func(line string) {
		c := strings.Split(line, "\t")
		if len(c) != 19 || gone[c[7]] {
			return
		}
		lat, errLat := strconv.ParseFloat(c[4], 64)
		lon, errLon := strconv.ParseFloat(c[5], 64)
		people, errPeople := strconv.Atoi(c[14])
		if errLat != nil || errLon != nil || errPeople != nil {
			log.Fatalf("cities500.txt: %s", line)
		}
		towns = append(towns, town{id: c[0], name: c[1], code: c[7], country: c[8], admin: [4]string(c[10:14]), lat: lat, lon: lon, people: people})
	})
	return towns
}

func readNames(path string, wanted map[string]bool) map[string]map[string][]alternate {
	names := map[string]map[string][]alternate{}
	eachZipped(path, "alternateNamesV2.txt", func(line string) {
		c := strings.SplitN(line, "\t", 9)
		// Neither colloquial nor historic
		if len(c) < 8 || !slices.Contains(places.Languages, c[2]) || !wanted[c[1]] || c[6] == "1" || c[7] == "1" {
			return
		}
		if names[c[1]] == nil {
			names[c[1]] = map[string][]alternate{}
		}
		names[c[1]][c[2]] = append(names[c[1]][c[2]], alternate{text: strings.TrimSpace(c[3]), preferred: c[4] == "1", short: c[5] == "1"})
	})
	return names
}

func eachZipped(path, name string, do func(line string)) {
	archive, err := zip.OpenReader(path)
	check(err)
	defer archive.Close()
	file, err := archive.Open(name)
	check(err)
	defer file.Close()
	eachLine(file, do)
}

func eachLine(from io.Reader, do func(line string)) {
	lines := bufio.NewScanner(from)
	lines.Buffer(make([]byte, 1<<20), 1<<20)
	for lines.Scan() {
		do(lines.Text())
	}
	check(lines.Err())
}
