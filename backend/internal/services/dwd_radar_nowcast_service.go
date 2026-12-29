package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"runtime/debug"
	"sort"
	"sync"
	"time"

	"github.com/shyrmapp/radolan"

	"fulmio/backend/internal/safe"
)

const (
	dwdRVLatestURL    = "https://opendata.dwd.de/weather/radar/composite/rv/composite_rv_LATEST.tar"
	dwdRVDirectoryURL = "https://opendata.dwd.de/weather/radar/composite/rv/"
	dwdRVRefreshEvery = 5 * time.Minute
	dwdRVStaleAfter   = 6 * time.Minute
	dwdRVRetryAfter   = 60 * time.Second
	dwdRVWetThreshold = 0.1 // mm / 5 min

	dwdRVPointCacheMax  = 5000
	dwdRVPointCacheKeep = dwdRVPointCacheMax * 9 / 10 // size after pruning
	dwdRVPointCacheTTL  = 10 * time.Minute
)

var rvFilenameRe = regexp.MustCompile(`composite_rv_(\d{8}_\d{4})\.tar`)

// rvCoverageGrid carries the DE1200 projection of the RV product (Format 5),
// so coverage can be checked without downloaded frames.
var rvCoverageGrid = radolan.NewDummy("RV", 5, 1100, 1200)

const nowcastOutsideMessage = "Standort außerhalb des DWD-Radargebiets"

// NowcastStep is one 5-minute radar precipitation value at a point.
type NowcastStep struct {
	Time          time.Time `json:"time"`
	Precipitation float64   `json:"precipitation"` // mm per 5 minutes
	RateMmH       float64   `json:"rateMmH"`
}

// NowcastResult is the point-JSON returned to devices.
type NowcastResult struct {
	Available    bool          `json:"available"`
	Message      string        `json:"message,omitempty"`
	Source       string        `json:"source,omitempty"`
	IssuedAt     *time.Time    `json:"issuedAt,omitempty"`
	NowcastUntil *time.Time    `json:"nowcastUntil,omitempty"`
	Unit         string        `json:"unit,omitempty"`
	Steps        []NowcastStep `json:"steps,omitempty"`
	// PrecipType is the HymecNG radar classification at the point
	// (none, unknown, drizzle, rain, freezing_drizzle, freezing_rain,
	// sleet, snow, graupel, hail); empty when unavailable.
	PrecipType string `json:"precipType,omitempty"`
}

// ImminentRain is a soon-to-start precipitation event from nowcast steps.
type ImminentRain struct {
	Start   time.Time
	Minutes int
}

type nowcastPointEntry struct {
	result   NowcastResult
	storedAt time.Time
}

type nowcastFrame struct {
	forecastTime time.Time
	captureTime  time.Time
	grid         *rvGrid
}

// nowcastRefreshCall is the one running download+parse; others wait on done.
type nowcastRefreshCall struct {
	done chan struct{}
	err  error
}

// DWDRadarNowcastService downloads the DWD RV composite once and serves point queries.
type DWDRadarNowcastService struct {
	client *http.Client
	// fetchFrames downloads and parses the newest RV archive (replaceable in tests).
	fetchFrames func() ([]nowcastFrame, error)
	// renderMap crops the map frames around a point (replaceable in tests).
	renderMap func(lat, lon float64) NowcastMapResult
	// now is the clock for the point cache (replaceable in tests).
	now func() time.Time

	mu          sync.RWMutex
	frames      []nowcastFrame
	fetchedAt   time.Time
	issuedAt    time.Time
	lastAttempt time.Time
	inFlight    *nowcastRefreshCall

	pointMu    sync.Mutex
	pointCache map[string]nowcastPointEntry
	pointKey   string

	mapMu      sync.Mutex
	mapCache   map[string]nowcastMapEntry
	mapKey     string
	mapFlights map[string]*nowcastMapCall
	mapRender  chan struct{} // limits concurrent map renders
}

// NewDWDRadarNowcastService creates the service (no fetch until Start/GetNowcast).
func NewDWDRadarNowcastService() *DWDRadarNowcastService {
	s := &DWDRadarNowcastService{
		client:     &http.Client{Timeout: 60 * time.Second},
		now:        time.Now,
		pointCache: make(map[string]nowcastPointEntry),
		mapCache:   make(map[string]nowcastMapEntry),
		mapFlights: make(map[string]*nowcastMapCall),
		mapRender:  make(chan struct{}, nowcastMapMaxRenders),
	}
	s.fetchFrames = s.downloadAndParse
	s.renderMap = s.extractMap
	return s
}

// NowcastCovers reports whether lat/lon lies inside the DE1200 RV grid.
func NowcastCovers(lat, lon float64) bool {
	_, _, ok := rvGridIndex(lat, lon)
	return ok
}

// rvGridIndex returns the DE1200 cell of lat/lon; ok=false outside the grid.
func rvGridIndex(lat, lon float64) (ix, iy int, ok bool) {
	if math.IsNaN(lat) || math.IsNaN(lon) || math.IsInf(lat, 0) || math.IsInf(lon, 0) {
		return 0, 0, false
	}
	x, y := rvCoverageGrid.Project(lat, lon)
	if math.IsNaN(x) || math.IsNaN(y) {
		return 0, 0, false
	}
	ix, iy = int(math.Round(x)), int(math.Round(y))
	return ix, iy, ix >= 0 && iy >= 0 && ix < rvCoverageGrid.Dx && iy < rvCoverageGrid.Dy
}

// Start refreshes immediately and then every 5 minutes.
func (s *DWDRadarNowcastService) Start(ctx context.Context) {
	go func() {
		if err := safe.Do("dwd radar nowcast refresh", s.refresh); err != nil {
			log.Printf("dwd radar nowcast initial refresh: %v", err)
		}
		ticker := time.NewTicker(dwdRVRefreshEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := safe.Do("dwd radar nowcast refresh", s.refresh); err != nil {
					log.Printf("dwd radar nowcast refresh: %v", err)
				}
			}
		}
	}()
}

// GetNowcast returns 5-minute precipitation at lat/lon. Outside DE1200: available=false.
func (s *DWDRadarNowcastService) GetNowcast(lat, lon float64) NowcastResult {
	if !NowcastCovers(lat, lon) {
		return NowcastResult{Available: false, Message: nowcastOutsideMessage}
	}
	if err := s.ensureFresh(); err != nil {
		s.mu.RLock()
		empty := len(s.frames) == 0
		s.mu.RUnlock()
		if empty {
			return NowcastResult{Available: false, Message: "Radardaten momentan nicht verfügbar"}
		}
	}

	key := pointCacheKey(lat, lon)
	s.mu.RLock()
	issued := s.issuedAt
	s.mu.RUnlock()
	cacheGen := issued.UTC().Format(time.RFC3339)

	s.pointMu.Lock()
	if s.pointKey != cacheGen {
		s.pointCache = make(map[string]nowcastPointEntry)
		s.pointKey = cacheGen
	}
	if cached, ok := s.pointCache[key]; ok && s.now().Sub(cached.storedAt) < dwdRVPointCacheTTL {
		s.pointMu.Unlock()
		return cached.result
	}
	s.pointMu.Unlock()

	result := s.extractPoint(lat, lon)

	s.pointMu.Lock()
	if s.pointKey == cacheGen {
		s.storePointLocked(key, result)
	}
	s.pointMu.Unlock()
	return result
}

// storePointLocked caches a point result. Only when the cache is full it drops
// expired and then oldest entries down to dwdRVPointCacheKeep, so the O(n)
// cleanup runs once per ~500 inserts. Caller holds pointMu.
func (s *DWDRadarNowcastService) storePointLocked(key string, result NowcastResult) {
	now := s.now()
	if _, exists := s.pointCache[key]; !exists && len(s.pointCache) >= dwdRVPointCacheMax {
		for k, e := range s.pointCache {
			if now.Sub(e.storedAt) >= dwdRVPointCacheTTL {
				delete(s.pointCache, k)
			}
		}
		if excess := len(s.pointCache) - dwdRVPointCacheKeep; excess > 0 {
			type aged struct {
				key      string
				storedAt time.Time
			}
			all := make([]aged, 0, len(s.pointCache))
			for k, e := range s.pointCache {
				all = append(all, aged{k, e.storedAt})
			}
			sort.Slice(all, func(i, j int) bool { return all[i].storedAt.Before(all[j].storedAt) })
			for _, a := range all[:excess] {
				delete(s.pointCache, a.key)
			}
		}
	}
	s.pointCache[key] = nowcastPointEntry{result: result, storedAt: now}
}

// ensureFresh refreshes stale data at most once per dwdRVRetryAfter. While a
// refresh runs, callers keep the last good frames; only without any frames
// they wait for the running refresh.
func (s *DWDRadarNowcastService) ensureFresh() error {
	s.mu.Lock()
	empty := len(s.frames) == 0
	if !empty && time.Since(s.fetchedAt) <= dwdRVStaleAfter {
		s.mu.Unlock()
		return nil
	}
	if call := s.inFlight; call != nil {
		s.mu.Unlock()
		if !empty {
			return nil
		}
		<-call.done
		return call.err
	}
	if time.Since(s.lastAttempt) < dwdRVRetryAfter {
		s.mu.Unlock()
		return nil
	}
	return s.runRefreshLocked()
}

// refresh downloads and parses the latest RV archive or joins a running refresh.
func (s *DWDRadarNowcastService) refresh() error {
	s.mu.Lock()
	if call := s.inFlight; call != nil {
		s.mu.Unlock()
		<-call.done
		return call.err
	}
	return s.runRefreshLocked()
}

// runRefreshLocked starts the single download+parse. The caller holds s.mu;
// it is released here before downloading.
// A panic while downloading or parsing becomes an error; it is not re-raised
// because ticker and push scheduler run in goroutines without recovery.
func (s *DWDRadarNowcastService) runRefreshLocked() (err error) {
	call := &nowcastRefreshCall{done: make(chan struct{})}
	s.inFlight = call
	s.lastAttempt = time.Now()
	s.mu.Unlock()

	defer func() {
		if r := recover(); r != nil {
			log.Printf("dwd radar nowcast refresh panic: %v\n%s", r, debug.Stack())
			err = fmt.Errorf("rv nowcast refresh panic: %v", r)
		}
		call.err = err
		s.mu.Lock()
		s.inFlight = nil
		s.mu.Unlock()
		close(call.done)
	}()

	frames, err := s.fetchFrames()
	if err != nil {
		return err
	}
	s.storeFrames(frames)
	// The previous frames and the HDF5 parse buffers are garbage now; hand
	// them back to the OS right away instead of keeping the peak resident.
	debug.FreeOSMemory()
	return nil
}

func (s *DWDRadarNowcastService) downloadAndParse() ([]nowcastFrame, error) {
	body, err := s.downloadLatest()
	if err != nil {
		return nil, err
	}
	defer body.Close()

	frames, err := parseRVArchive(body)
	if err != nil {
		return nil, fmt.Errorf("parse RV archive: %w", err)
	}
	return frames, nil
}

func (s *DWDRadarNowcastService) storeFrames(frames []nowcastFrame) {
	issued := frames[0].captureTime
	if issued.IsZero() {
		issued = frames[0].forecastTime
	}

	s.mu.Lock()
	s.frames = frames
	s.fetchedAt = time.Now()
	s.issuedAt = issued
	s.mu.Unlock()

	s.pointMu.Lock()
	s.pointCache = make(map[string]nowcastPointEntry)
	s.pointKey = issued.UTC().Format(time.RFC3339)
	s.pointMu.Unlock()

	s.mapMu.Lock()
	s.mapCache = make(map[string]nowcastMapEntry)
	s.mapKey = issued.UTC().Format(time.RFC3339)
	s.mapMu.Unlock()

	log.Printf("dwd radar nowcast loaded %d frames issued=%s until=%s",
		len(frames), issued.UTC().Format(time.RFC3339), frames[len(frames)-1].forecastTime.UTC().Format(time.RFC3339))
}

func (s *DWDRadarNowcastService) downloadLatest() (io.ReadCloser, error) {
	resp, err := s.client.Get(dwdRVLatestURL)
	if err == nil && resp.StatusCode == http.StatusOK {
		return resp.Body, nil
	}
	if resp != nil {
		resp.Body.Close()
	}

	url, err := s.resolveNewestArchiveURL()
	if err != nil {
		return nil, err
	}
	resp, err = s.client.Get(url)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("DWD RV download %s: HTTP %d", url, resp.StatusCode)
	}
	return resp.Body, nil
}

func (s *DWDRadarNowcastService) resolveNewestArchiveURL() (string, error) {
	resp, err := s.client.Get(dwdRVDirectoryURL)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("DWD RV directory: HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return "", err
	}
	matches := rvFilenameRe.FindAllStringSubmatch(string(raw), -1)
	if len(matches) == 0 {
		return "", errors.New("no composite_rv archives in DWD directory")
	}
	sort.Slice(matches, func(i, j int) bool {
		return matches[i][1] > matches[j][1]
	})
	return dwdRVDirectoryURL + matches[0][0], nil
}

func (s *DWDRadarNowcastService) extractPoint(lat, lon float64) NowcastResult {
	s.mu.RLock()
	frames := s.frames
	issued := s.issuedAt
	s.mu.RUnlock()

	if len(frames) == 0 {
		return NowcastResult{Available: false, Message: "Radardaten momentan nicht verfügbar"}
	}

	ix, iy, ok := rvGridIndex(lat, lon)
	if !ok {
		return NowcastResult{Available: false, Message: nowcastOutsideMessage}
	}

	steps := make([]NowcastStep, 0, len(frames))
	covered := false
	for _, f := range frames {
		mm, ok := samplePrecipMm(f.grid, ix, iy, 1)
		if !ok {
			continue
		}
		covered = true
		if mm < 0 {
			mm = 0
		}
		steps = append(steps, NowcastStep{
			Time:          f.forecastTime.UTC(),
			Precipitation: round3(mm),
			RateMmH:       round3(mm * 12),
		})
	}
	if !covered || len(steps) == 0 {
		return NowcastResult{Available: false, Message: nowcastOutsideMessage}
	}

	until := steps[len(steps)-1].Time
	issuedCopy := issued.UTC()
	return NowcastResult{
		Available:    true,
		Source:       "DWD RV",
		IssuedAt:     &issuedCopy,
		NowcastUntil: &until,
		Unit:         "mm_per_5min",
		Steps:        steps,
	}
}

// FindImminentRain returns a rain start 10–45 minutes ahead if currently dry.
func FindImminentRain(steps []NowcastStep, now time.Time) (ImminentRain, bool) {
	if len(steps) == 0 {
		return ImminentRain{}, false
	}
	const wet = dwdRVWetThreshold
	nowUTC := now.UTC()

	currentWet := false
	for _, st := range steps {
		if st.Time.After(nowUTC) {
			break
		}
		if st.Precipitation >= wet {
			currentWet = true
		} else {
			currentWet = false
		}
	}
	if currentWet {
		return ImminentRain{}, false
	}

	for _, st := range steps {
		if st.Precipitation < wet {
			continue
		}
		mins := int(math.Round(st.Time.Sub(nowUTC).Minutes()))
		if mins < 10 || mins > 45 {
			continue
		}
		return ImminentRain{Start: st.Time, Minutes: mins}, true
	}
	return ImminentRain{}, false
}

func samplePrecipMm(grid *rvGrid, cx, cy, radius int) (float64, bool) {
	if grid == nil {
		return 0, false
	}
	max := float32(0)
	found := false
	for dy := -radius; dy <= radius; dy++ {
		for dx := -radius; dx <= radius; dx++ {
			v := grid.At(cx+dx, cy+dy)
			if radolan.IsNaN(v) {
				continue
			}
			found = true
			if v > max {
				max = v
			}
		}
	}
	return float64(max), found
}

func pointCacheKey(lat, lon float64) string {
	return fmt.Sprintf("%.2f,%.2f", roundCoord(lat), roundCoord(lon))
}

func roundCoord(v float64) float64 {
	return math.Round(v*100) / 100
}

func round3(v float64) float64 {
	return math.Round(v*1000) / 1000
}
