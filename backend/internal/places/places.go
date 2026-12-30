// Package places knows what the place at a pair of coordinates is called. The
// list is built in (places.bin.gz, made by cmd/place-list from GeoNames), so
// no other service learns where somebody is, and nothing limits how many ask.
package places

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"sync"
)

//go:embed places.bin.gz
var packed []byte

// Languages the list has names in, in the order of the file. A new language of
// the app has to be added here, then the list is made anew.
var Languages = []string{"de", "en"}

// Far is how far away the nearest place may be, in km. Beyond that, at sea or
// in the desert, its name would say nothing about where somebody is.
const Far = 40.0

// Place is what the app shows.
type Place struct {
	Name string
	// Region is the state or canton, empty where GeoNames has none
	Region string
	// Country as two capital letters (ISO 3166)
	Country string
}

// Entry is a name with where it belongs. Several points can have the same one:
// the districts of a city all carry the name of the city.
type Entry struct {
	Names  []string // one per language
	Region uint16
}

// Region is a state or canton, with an empty name also a country without any.
type Region struct {
	Country string
	Names   []string // one per language
}

// Point is the middle of a place, in steps of a ten-thousandth of a degree (11 m).
type Point struct {
	Lat, Lon int32
	// Entry is the number of its name, and in the highest byte how far the place
	// reaches, in steps of 100 m. Together, because there are so many of them.
	entry uint32
}

const (
	steps    = 10000 // per degree
	perKm    = steps / 111.2
	entryMax = 1<<24 - 1
	// ReachMax is how far a place can reach at most, in km
	ReachMax = 25.5
)

// At makes a point. Within its reach (km) a place comes before a smaller one
// that is a bit closer: at the edge of a city the next village often is.
func At(lat, lon float64, entry int, reach float64) Point {
	return Point{int32(math.Round(lat * steps)), int32(math.Round(lon * steps)), uint32(entry) | uint32(math.Round(min(reach, ReachMax)*10))<<24}
}

func (p Point) name() int      { return int(p.entry & entryMax) }
func (p Point) reach() float64 { return float64(p.entry>>24) / 10 }

func (p *Point) rename(entry int) { p.entry = p.entry&^entryMax | uint32(entry) }

// List is what the file holds, ready to be searched.
type List struct {
	points []Point
	// first[c] is where the points of cell c begin. A cell is one degree wide and high.
	first []uint32
	// texts holds every name once: its length in a byte, then the name
	texts []byte
	// names has len(Languages) positions in texts per entry
	names   []uint32
	regions []uint16
	region  []Region
}

const (
	rows, cols = 180, 360
	magic      = "FPL3"
)

func cellOf(p Point) int {
	row := min((int(p.Lat)+90*steps)/steps, rows-1)
	col := min((int(p.Lon)+180*steps)/steps, cols-1)
	return row*cols + col
}

// corner is the southwestern one.
func corner(cell int) Point {
	return Point{Lat: int32(cell/cols-90) * steps, Lon: int32(cell%cols-180) * steps}
}

var load = sync.OnceValues(func() (*List, error) {
	unpacked, err := gzip.NewReader(bytes.NewReader(packed))
	if err != nil {
		return nil, err
	}
	return Read(unpacked)
})

// Nearest names the place at these coordinates. False if there is none nearby.
func Nearest(lat, lon float64, language string) (Place, bool, error) {
	list, err := load()
	if err != nil {
		return Place{}, false, fmt.Errorf("list of places: %w", err)
	}
	place, ok := list.Nearest(lat, lon, language)
	return place, ok, nil
}

// Nearest names the place at these coordinates. False if there is none nearby.
func (l *List) Nearest(lat, lon float64, language string) (Place, bool) {
	at := At(lat, lon, 0, 0)
	// Meridians come closer together towards the poles, so a cell gets narrower
	high := Far * perKm / steps
	wide := 180.0
	if shrunk := math.Cos(min(math.Abs(lat)+high, 90) * math.Pi / 180); shrunk > high/180 {
		wide = high / shrunk
	}
	bottom := max(int(math.Floor(lat-high))+90, 0)
	top := min(int(math.Floor(lat+high))+90, rows-1)
	left, right := int(math.Floor(lon-wide))+180, int(math.Floor(lon+wide))+180
	if right-left >= cols {
		left, right = 0, cols-1
	}

	best, distance := -1, math.Inf(1)
	for row := bottom; row <= top; row++ {
		for c := left; c <= right; c++ {
			cell := row*cols + (c+cols)%cols // across the date line
			for i := l.first[cell]; i < l.first[cell+1]; i++ {
				p := l.points[i]
				dLon := int(p.Lon) - int(at.Lon)
				if dLon > 180*steps {
					dLon -= 360 * steps
				} else if dLon < -180*steps {
					dLon += 360 * steps
				}
				y := float64(p.Lat - at.Lat)
				x := float64(dLon) * math.Cos(float64(p.Lat+at.Lat)/2/steps*math.Pi/180)
				d := math.Sqrt(x*x+y*y) / perKm
				if d <= Far && d-p.reach() < distance {
					best, distance = int(i), d-p.reach()
				}
			}
		}
	}
	if best < 0 {
		return Place{}, false
	}
	spoken := max(slices.Index(Languages, language), 0)
	entry := l.points[best].name()
	region := l.region[l.regions[entry]]
	return Place{Name: l.text(l.names[entry*len(Languages)+spoken]), Region: region.Names[spoken], Country: region.Country}, true
}

func (l *List) text(at uint32) string {
	return string(l.texts[at+1 : at+1+uint32(l.texts[at])])
}

// Write puts a list into the form Read understands. Points and texts are
// sorted, so the same input always makes the same file.
func Write(w io.Writer, points []Point, entries []Entry, regions []Region) error {
	var out bytes.Buffer
	number := func(n int) { out.Write(binary.AppendUvarint(nil, uint64(n))) }
	var failed error
	text := func(s string) {
		if len(s) > math.MaxUint8 {
			failed = fmt.Errorf("name too long: %q", s)
			return
		}
		out.WriteByte(byte(len(s)))
		out.WriteString(s)
	}

	out.WriteString(magic)
	number(len(Languages))
	number(len(regions))
	for _, r := range regions {
		text(r.Country)
		for i := range Languages {
			text(r.Names[i])
		}
	}

	// Cell by cell. Names are numbered as they come up, most are simply the next one
	sorted := slices.Clone(points)
	slices.SortFunc(sorted, func(a, b Point) int {
		if c := cellOf(a) - cellOf(b); c != 0 {
			return c
		}
		if a.Lat != b.Lat {
			return int(a.Lat) - int(b.Lat)
		}
		if a.Lon != b.Lon {
			return int(a.Lon) - int(b.Lon)
		}
		return int(a.entry) - int(b.entry)
	})
	renamed := make([]int, len(entries))
	inOrder := make([]Entry, 0, len(entries))
	for i, p := range sorted {
		if renamed[p.name()] == 0 {
			inOrder = append(inOrder, entries[p.name()])
			renamed[p.name()] = len(inOrder)
		}
		sorted[i].rename(renamed[p.name()] - 1)
	}
	entries = inOrder
	if len(entries) > entryMax {
		return fmt.Errorf("%d names, there is only room for %d", len(entries), entryMax)
	}

	all := map[string]int{}
	for _, e := range entries {
		for _, name := range e.Names {
			all[name] = 0
		}
	}
	texts := make([]string, 0, len(all))
	for name := range all {
		texts = append(texts, name)
	}
	slices.Sort(texts)
	number(len(texts))
	for i, name := range texts {
		all[name] = i
		text(name)
	}
	number(len(entries))
	for _, e := range entries {
		number(int(e.Region))
		for _, name := range e.Names {
			number(all[name])
		}
	}

	number(len(sorted))
	cell, known := 0, 0
	var before Point
	for i, p := range sorted {
		// How many cells further, then the way from the point before or from the corner of the new cell
		skipped := cellOf(p) - cell
		if skipped > 0 || i == 0 {
			cell += skipped
			before = corner(cell)
		}
		number(skipped)
		number(int(p.Lat - before.Lat))
		number(int(p.Lon - corner(cell).Lon))
		out.WriteByte(byte(p.entry >> 24))
		if p.name() == known {
			number(0)
			known++
		} else {
			number(p.name() + 1)
		}
		before = p
	}
	if failed != nil {
		return failed
	}
	_, err := w.Write(out.Bytes())
	return err
}

type reader struct {
	*bufferedReader
	err error
}

type bufferedReader struct {
	from io.Reader
	buf  []byte
	pos  int
}

func (b *bufferedReader) ReadByte() (byte, error) {
	if b.pos == len(b.buf) {
		n, err := io.ReadAtLeast(b.from, b.buf[:cap(b.buf)], 1)
		if err != nil {
			return 0, err
		}
		b.buf, b.pos = b.buf[:n], 0
	}
	b.pos++
	return b.buf[b.pos-1], nil
}

func (r *reader) byte() byte {
	if r.err != nil {
		return 0
	}
	var b byte
	b, r.err = r.ReadByte()
	return b
}

func (r *reader) number() int {
	if r.err != nil {
		return 0
	}
	var n uint64
	n, r.err = binary.ReadUvarint(r)
	return int(n)
}

func (r *reader) text() string {
	b := make([]byte, r.byte())
	for i := range b {
		b[i] = r.byte()
	}
	return string(b)
}

// Read loads a list, piece by piece: unpacked at once the file would need its
// size in memory a second time.
func Read(from io.Reader) (*List, error) {
	r := &reader{bufferedReader: &bufferedReader{from: from, buf: make([]byte, 0, 64<<10)}}
	for i := range len(magic) {
		if r.byte() != magic[i] {
			return nil, errors.Join(errors.New("not a list of places"), r.err)
		}
	}
	if n := r.number(); n != len(Languages) {
		return nil, fmt.Errorf("list in %d languages, wanted %d: make it anew with cmd/place-list", n, len(Languages))
	}
	l := &List{region: make([]Region, r.number())}
	for i := range l.region {
		l.region[i] = Region{Country: r.text(), Names: make([]string, len(Languages))}
		for j := range Languages {
			l.region[i].Names[j] = r.text()
		}
	}
	at := make([]uint32, r.number())
	l.texts = make([]byte, 0, 16*len(at))
	for i := range at {
		at[i] = uint32(len(l.texts))
		n := r.byte()
		l.texts = append(l.texts, n)
		for range n {
			l.texts = append(l.texts, r.byte())
		}
	}
	l.texts = slices.Clip(slices.Clone(l.texts))
	entries := r.number()
	l.names, l.regions = make([]uint32, entries*len(Languages)), make([]uint16, entries)
	for i := range entries {
		l.regions[i] = uint16(r.number())
		for j := range Languages {
			if n := r.number(); n < len(at) {
				l.names[i*len(Languages)+j] = at[n]
			}
		}
		if r.err != nil || int(l.regions[i]) >= len(l.region) {
			return nil, errors.Join(errors.New("broken list of places"), r.err)
		}
	}
	l.points, l.first = make([]Point, r.number()), make([]uint32, rows*cols+1)
	cell, known := 0, 0
	var before Point
	for i := range l.points {
		if skipped := r.number(); skipped > 0 || i == 0 {
			cell += skipped
			before = corner(cell)
		}
		p := Point{Lat: before.Lat + int32(r.number()), Lon: corner(cell).Lon + int32(r.number())}
		p.entry = uint32(r.byte()) << 24
		if n := r.number(); n > 0 {
			p.rename(n - 1)
		} else {
			p.rename(known)
			known++
		}
		if r.err != nil || p.name() >= entries || cell >= rows*cols || cellOf(p) != cell {
			return nil, errors.Join(errors.New("broken list of places"), r.err)
		}
		l.points[i] = p
		l.first[cell+1]++
		before = p
	}
	for c := range rows * cols {
		l.first[c+1] += l.first[c]
	}
	return l, r.err
}

// Len is how many points the list has.
func (l *List) Len() int { return len(l.points) }
