package services

import (
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/safe"
)

const dwdCAPAtomURL = "https://www.dwd.de/DWD/warnungen/cap-feed/de/atom.xml"

// WeatherWarning is an official CAP-based alert for API consumers.
type WeatherWarning struct {
	ID          string        `json:"id"`
	Headline    string        `json:"headline"`
	Description string        `json:"description"`
	Instruction string        `json:"instruction,omitempty"`
	Event       string        `json:"event"`
	Severity    string        `json:"severity"`
	Urgency     string        `json:"urgency"`
	Onset       time.Time     `json:"onset"`
	Expires     time.Time     `json:"expires"`
	Source      string        `json:"source"`
	Official    bool          `json:"official"`
	Polygons    [][][]float64 `json:"polygons,omitempty"` // all area polygons, each as [lon, lat] pairs
	Area        string        `json:"area,omitempty"`     // region name, set for warnings from abroad
	Scope       string        `json:"scope,omitempty"`    // abroad: "local" or "country"
	Group       string        `json:"group,omitempty"`    // DWD hazard group, shared by all levels of a hazard

	areas   []warningArea // per-area polygons and holes for point matching
	english *warningText  // abroad: the same in English, if the weather service wrote it as well
}

// warningText is what a warning says, in one language.
type warningText struct{ event, headline, description, instruction string }

// In gives the warning in a language, as far as the weather service wrote it. Meteoalarm often has
// English next to its own language, the DWD writes German only.
func (w WeatherWarning) In(language string) WeatherWarning {
	return w.spoken(i18n.In(language))
}

func (w WeatherWarning) spoken(say i18n.Say) WeatherWarning {
	if w.english == nil || say.German() {
		return w
	}
	w.Event, w.Headline, w.Description, w.Instruction = w.english.event, w.english.headline, w.english.description, w.english.instruction
	return w
}

// warningArea is one CAP <area>: its polygons minus DWD EXCLUDE_POLYGON holes
// (enclaves such as Kempten inside Kreis Oberallgäu).
type warningArea struct {
	polygons [][][]float64
	excludes [][][]float64
}

const (
	capFetchConcurrency = 4
	capFetchTimeout     = 10 * time.Second
	warningsRefreshMax  = 60 * time.Second
	warningsRetryAfter  = time.Minute
)

// WeatherWarningsService loads DWD CAP alerts.
type WeatherWarningsService struct {
	client     *http.Client
	atomURL    string
	now        func() time.Time
	mu         sync.RWMutex
	cached     []WeatherWarning
	byURL      map[string]*WeatherWarning // last good result per CAP link (nil = no active warning)
	nextFetch  time.Time
	cacheValid bool
	cacheTTL   time.Duration

	flightMu sync.Mutex
	flight   *warningsRefresh
}

// warningsRefresh is a single in-flight refresh shared by concurrent callers.
type warningsRefresh struct {
	done chan struct{}
	out  []WeatherWarning
	err  error
}

// NewWeatherWarningsService creates the service.
func NewWeatherWarningsService() *WeatherWarningsService {
	return &WeatherWarningsService{
		client: &http.Client{
			Timeout: 30 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 10 || !isDWDCAPURL(req.URL.String()) {
					return fmt.Errorf("redirect to %s not allowed", req.URL.Host)
				}
				return nil
			},
		},
		atomURL:  dwdCAPAtomURL,
		now:      time.Now,
		cacheTTL: 5 * time.Minute,
	}
}

type capAtomFeed struct {
	XMLName xml.Name       `xml:"feed"`
	Entries []capAtomEntry `xml:"entry"`
}

type capAtomEntry struct {
	Title   string        `xml:"title"`
	Updated string        `xml:"updated"`
	Links   []capAtomLink `xml:"link"`
}

type capAtomLink struct {
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
	Type string `xml:"type,attr"`
}

type capAlert struct {
	XMLName    xml.Name  `xml:"alert"`
	Identifier string    `xml:"identifier"`
	Info       []capInfo `xml:"info"`
}

type capInfo struct {
	Language    string    `xml:"language"`
	Event       string    `xml:"event"`
	Headline    string    `xml:"headline"`
	Description string    `xml:"description"`
	Instruction string    `xml:"instruction"`
	Severity    string    `xml:"severity"`
	Urgency     string    `xml:"urgency"`
	Onset       string    `xml:"onset"`
	Expires     string    `xml:"expires"`
	Area        []capArea `xml:"area"`

	EventCode []capGeocode `xml:"eventCode"`
}

type capArea struct {
	Polygons []string     `xml:"polygon"`
	Geocodes []capGeocode `xml:"geocode"`
}

type capGeocode struct {
	ValueName string `xml:"valueName"`
	Value     string `xml:"value"`
}

// GetWarningsForPoint returns active official warnings containing lat/lon.
func (s *WeatherWarningsService) GetWarningsForPoint(ctx context.Context, lat, lon float64) ([]WeatherWarning, error) {
	all, err := s.loadAll(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]WeatherWarning, 0)
	for _, w := range all {
		if warningContainsPoint(w, lon, lat) {
			out = append(out, w)
		}
	}
	return out, nil
}

func warningContainsPoint(w WeatherWarning, lon, lat float64) bool {
	if len(w.areas) > 0 {
		for _, a := range w.areas {
			if anyPolygonContains(a.polygons, lon, lat) && !anyPolygonContains(a.excludes, lon, lat) {
				return true
			}
		}
		return false
	}
	return anyPolygonContains(w.Polygons, lon, lat)
}

func anyPolygonContains(polys [][][]float64, lon, lat float64) bool {
	for _, poly := range polys {
		if len(poly) >= 3 && warningPointInPolygon(lon, lat, poly) {
			return true
		}
	}
	return false
}

// GetAllWarnings returns all active warnings (for map overlay).
func (s *WeatherWarningsService) GetAllWarnings(ctx context.Context) ([]WeatherWarning, error) {
	return s.loadAll(ctx)
}

// GetWarningsNear returns active warnings with an area within km of the point,
// for map overlays that need only their own surroundings.
func (s *WeatherWarningsService) GetWarningsNear(ctx context.Context, lat, lon, km float64) ([]WeatherWarning, error) {
	all, err := s.loadAll(ctx)
	if err != nil {
		return nil, err
	}
	box := nearbyBox(lat, lon, km)
	out := make([]WeatherWarning, 0)
	for _, w := range all {
		for _, poly := range w.Polygons {
			if box.intersects(poly) {
				out = append(out, w)
				break
			}
		}
	}
	return out, nil
}

// lonLatBox is a simple lon/lat rectangle; it is good enough to preselect
// warnings for a map view.
type lonLatBox struct {
	minLon, minLat, maxLon, maxLat float64
}

func nearbyBox(lat, lon, km float64) lonLatBox {
	dLat := km / 111.0
	dLon := km / (111.0 * math.Max(math.Cos(lat*math.Pi/180), 0.1))
	return lonLatBox{minLon: lon - dLon, minLat: lat - dLat, maxLon: lon + dLon, maxLat: lat + dLat}
}

func (b lonLatBox) intersects(poly [][]float64) bool {
	if len(poly) == 0 {
		return false
	}
	minLon, minLat := math.Inf(1), math.Inf(1)
	maxLon, maxLat := math.Inf(-1), math.Inf(-1)
	for _, p := range poly {
		minLon, maxLon = math.Min(minLon, p[0]), math.Max(maxLon, p[0])
		minLat, maxLat = math.Min(minLat, p[1]), math.Max(maxLat, p[1])
	}
	return minLon <= b.maxLon && maxLon >= b.minLon && minLat <= b.maxLat && maxLat >= b.minLat
}

func (s *WeatherWarningsService) loadAll(ctx context.Context) ([]WeatherWarning, error) {
	s.mu.RLock()
	if s.cacheValid && s.now().Before(s.nextFetch) {
		out := activeWarnings(s.cached, s.now())
		s.mu.RUnlock()
		return out, nil
	}
	s.mu.RUnlock()

	// Single flight: concurrent callers share one refresh. The refresh runs
	// detached from the caller's context so a cancelled request does not
	// abort it for everyone else.
	s.flightMu.Lock()
	f := s.flight
	if f == nil {
		f = &warningsRefresh{done: make(chan struct{})}
		s.flight = f
		go func() {
			// A panic would leave f.done open and every waiting caller hanging.
			f.err = safe.Do("weather warnings refresh", func() (err error) {
				f.out, err = s.refresh()
				return err
			})
			s.flightMu.Lock()
			s.flight = nil
			s.flightMu.Unlock()
			close(f.done)
		}()
	}
	s.flightMu.Unlock()

	select {
	case <-f.done:
		if f.err != nil {
			return nil, f.err
		}
		return append([]WeatherWarning(nil), f.out...), nil
	case <-ctx.Done():
		s.mu.RLock()
		defer s.mu.RUnlock()
		if s.cacheValid {
			return activeWarnings(s.cached, s.now()), nil
		}
		return nil, ctx.Err()
	}
}

// refresh reloads the feed. Failed CAP downloads keep their previous entry;
// if everything fails, the previous state is served instead of an error.
func (s *WeatherWarningsService) refresh() ([]WeatherWarning, error) {
	ctx, cancel := context.WithTimeout(context.Background(), warningsRefreshMax)
	defer cancel()

	urls, err := s.fetchCAPLinks(ctx)
	if err != nil {
		return s.keepStale(fmt.Errorf("atom feed: %w", err))
	}

	type capResult struct {
		w   *WeatherWarning
		err error
	}
	results := make([]capResult, len(urls))
	sem := make(chan struct{}, capFetchConcurrency)
	var wg sync.WaitGroup
	for i, u := range urls {
		wg.Add(1)
		go func(i int, u string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			cctx, ccancel := context.WithTimeout(ctx, capFetchTimeout)
			defer ccancel()
			var w *WeatherWarning
			err := safe.Do("warning CAP", func() (err error) {
				w, err = s.fetchCAP(cctx, u)
				return err
			})
			results[i] = capResult{w: w, err: err}
		}(i, u)
	}
	wg.Wait()

	s.mu.RLock()
	prev := s.byURL
	s.mu.RUnlock()

	failed := 0
	byURL := make(map[string]*WeatherWarning, len(urls))
	for i, u := range urls {
		r := results[i]
		if r.err != nil {
			failed++
			log.Printf("[Warnings] CAP %s: %v", u, r.err)
			if old, ok := prev[u]; ok {
				byURL[u] = old
			}
			continue
		}
		byURL[u] = r.w
	}
	if len(urls) > 0 && failed == len(urls) {
		return s.keepStale(fmt.Errorf("all %d CAP downloads failed", failed))
	}

	warnings := make([]WeatherWarning, 0, len(urls))
	seen := make(map[string]bool, len(urls))
	for _, u := range urls {
		w := byURL[u]
		if w == nil || seen[w.ID] {
			continue
		}
		seen[w.ID] = true
		warnings = append(warnings, *w)
	}
	now := s.now()
	warnings = activeWarnings(warnings, now)

	s.mu.Lock()
	defer s.mu.Unlock()
	s.cached = warnings
	s.byURL = byURL
	s.cacheValid = true
	s.nextFetch = now.Add(s.cacheTTL)
	if failed > 0 {
		// Retry the failed downloads sooner than the regular TTL.
		s.nextFetch = now.Add(warningsRetryAfter)
	}
	return append([]WeatherWarning(nil), warnings...), nil
}

// keepStale returns the previous state after a total failure, or the error
// if nothing has been cached yet. Errors never produce an empty cache entry.
func (s *WeatherWarningsService) keepStale(cause error) ([]WeatherWarning, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.cacheValid {
		return nil, cause
	}
	now := s.now()
	log.Printf("[Warnings] refresh failed, serving previous state: %v", cause)
	s.nextFetch = now.Add(warningsRetryAfter)
	return activeWarnings(s.cached, now), nil
}

func activeWarnings(in []WeatherWarning, now time.Time) []WeatherWarning {
	out := make([]WeatherWarning, 0, len(in))
	for _, w := range in {
		if !w.Expires.IsZero() && now.After(w.Expires) {
			continue
		}
		out = append(out, w)
	}
	return out
}

// fetchCAPLinks reads the Atom feed and returns the CAP links to load.
func (s *WeatherWarningsService) fetchCAPLinks(ctx context.Context) ([]string, error) {
	feed, err := s.fetchAtom(ctx)
	if err != nil {
		return nil, err
	}
	urls := make([]string, 0, len(feed.Entries))
	seen := make(map[string]bool, len(feed.Entries))
	for _, e := range feed.Entries {
		title := strings.ToUpper(e.Title)
		if strings.Contains(title, "AUFHEBUNG") || strings.Contains(title, "ALLCLEAR") {
			continue
		}
		capURL := ""
		for _, l := range e.Links {
			if l.Rel == "alternate" || strings.Contains(l.Type, "cap") {
				capURL = l.Href
				break
			}
		}
		if capURL == "" && len(e.Links) > 0 {
			capURL = e.Links[0].Href
		}
		if capURL == "" || seen[capURL] {
			continue
		}
		if !isDWDCAPURL(capURL) {
			log.Printf("[Warnings] skipping CAP link outside dwd.de: %q", capURL)
			continue
		}
		seen[capURL] = true
		urls = append(urls, capURL)
	}
	return urls, nil
}

// isDWDCAPURL allows only https links on dwd.de or its subdomains.
func isDWDCAPURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "dwd.de" || strings.HasSuffix(host, ".dwd.de")
}

func (s *WeatherWarningsService) fetchAtom(ctx context.Context) (*capAtomFeed, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.atomURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("atom feed status %d", resp.StatusCode)
	}
	var feed capAtomFeed
	if err := xml.NewDecoder(resp.Body).Decode(&feed); err != nil {
		return nil, err
	}
	return &feed, nil
}

var capLinkRe = regexp.MustCompile(`cap-feed/de/([^"]+\.xml)`)

func (s *WeatherWarningsService) fetchCAP(ctx context.Context, capURL string) (*WeatherWarning, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, capURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("cap status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var alert capAlert
	if err := xml.Unmarshal(body, &alert); err != nil {
		return nil, err
	}
	info, ok := pickCAPInfo(alert.Info)
	if !ok {
		return nil, fmt.Errorf("empty cap info")
	}
	onset, _ := parseCAPTime(info.Onset)
	expires, _ := parseCAPTime(info.Expires)
	if !expires.IsZero() && s.now().After(expires) {
		return nil, nil
	}
	var polys [][][]float64
	var areas []warningArea
	for _, a := range info.Area {
		var area warningArea
		for _, raw := range a.Polygons {
			if p := parseCAPPolygon(raw); len(p) >= 3 {
				area.polygons = append(area.polygons, p)
			}
		}
		if len(area.polygons) == 0 {
			continue
		}
		for _, g := range a.Geocodes {
			if strings.TrimSpace(g.ValueName) != "EXCLUDE_POLYGON" {
				continue
			}
			if p := parseCAPPolygon(g.Value); len(p) >= 3 {
				area.excludes = append(area.excludes, p)
			}
		}
		polys = append(polys, area.polygons...)
		areas = append(areas, area)
	}
	group := ""
	for _, code := range info.EventCode {
		if strings.TrimSpace(code.ValueName) == "GROUP" {
			group = strings.TrimSpace(code.Value)
			break
		}
	}
	id := alert.Identifier
	if id == "" {
		if m := capLinkRe.FindStringSubmatch(capURL); len(m) > 1 {
			id = m[1]
		} else {
			id = capURL
		}
	}
	return &WeatherWarning{
		ID:          id,
		Headline:    info.Headline,
		Description: info.Description,
		Instruction: info.Instruction,
		Event:       info.Event,
		Severity:    info.Severity,
		Urgency:     info.Urgency,
		Onset:       onset,
		Expires:     expires,
		Source:      "DWD",
		Official:    true,
		Group:       group,
		Polygons:    polys,
		areas:       areas,
	}, nil
}

// pickCAPInfo selects one language block per alert (German preferred), so
// multilingual CAP files do not produce duplicate warnings.
func pickCAPInfo(infos []capInfo) (capInfo, bool) {
	if len(infos) == 0 {
		return capInfo{}, false
	}
	for _, info := range infos {
		if strings.EqualFold(strings.TrimSpace(info.Language), "de-DE") {
			return info, true
		}
	}
	for _, info := range infos {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(info.Language)), "de") {
			return info, true
		}
	}
	return infos[0], true
}

func parseCAPTime(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, fmt.Errorf("empty time")
	}
	layouts := []string{
		time.RFC3339,
		"2006-01-02T15:04:05-07:00",
		"2006-01-02T15:04:05Z",
	}
	for _, l := range layouts {
		if t, err := time.Parse(l, s); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unparsed time: %s", s)
}

func parseCAPPolygon(s string) [][]float64 {
	parts := strings.Fields(s)
	out := make([][]float64, 0, len(parts))
	for _, p := range parts {
		coords := strings.Split(p, ",")
		if len(coords) != 2 {
			continue
		}
		lat, _ := strconv.ParseFloat(strings.TrimSpace(coords[0]), 64)
		lon, _ := strconv.ParseFloat(strings.TrimSpace(coords[1]), 64)
		out = append(out, []float64{lon, lat})
	}
	return out
}

// Ray-casting point in polygon (lon, lat).
func warningPointInPolygon(lon, lat float64, polygon [][]float64) bool {
	n := len(polygon)
	if n < 3 {
		return false
	}
	inside := false
	j := n - 1
	for i := 0; i < n; i++ {
		xi, yi := polygon[i][0], polygon[i][1]
		xj, yj := polygon[j][0], polygon[j][1]
		if ((yi > lat) != (yj > lat)) && (lon < (xj-xi)*(lat-yi)/(yj-yi+1e-12)+xi) {
			inside = !inside
		}
		j = i
	}
	return inside
}
