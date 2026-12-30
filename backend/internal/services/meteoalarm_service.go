package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"

	"fulmio/backend/internal/models"
)

const (
	meteoalarmFeedURL   = "https://feeds.meteoalarm.org/api/v1/warnings/feeds-"
	meteoalarmUserAgent = "Fulmio/1.0 (weather warnings)"
	meteoalarmTTL       = 10 * time.Minute
	meteoalarmErrorTTL  = 2 * time.Minute
	meteoalarmBodyLimit = 32 << 20

	meteoalarmReverseURL = "https://nominatim.openstreetmap.org/reverse"
	meteoalarmNamesTTL   = 7 * 24 * time.Hour
	// Coarse on purpose: regions do not need the exact spot, and the public
	// service gets no more of the location than necessary.
	meteoalarmNameCell = 0.1

	// AbroadScopeLocal marks a warning matched to the place itself,
	// AbroadScopeCountry one that only applies somewhere in the same country.
	AbroadScopeLocal   = "local"
	AbroadScopeCountry = "country"
)

// meteoalarmCountries maps country names as they appear in location data to
// the feed name. Germany is missing on purpose: the DWD covers it in detail.
var meteoalarmCountries = map[string]string{
	"at": "austria", "austria": "austria", "österreich": "austria",
	"be": "belgium", "belgium": "belgium", "belgien": "belgium",
	"ba": "bosnia-herzegovina", "bosnia and herzegovina": "bosnia-herzegovina", "bosnia & herzegovina": "bosnia-herzegovina", "bosnien und herzegowina": "bosnia-herzegovina",
	"bg": "bulgaria", "bulgaria": "bulgaria", "bulgarien": "bulgaria",
	"hr": "croatia", "croatia": "croatia", "kroatien": "croatia",
	"cy": "cyprus", "cyprus": "cyprus", "zypern": "cyprus",
	"cz": "czechia", "czechia": "czechia", "czech republic": "czechia", "tschechien": "czechia",
	"dk": "denmark", "denmark": "denmark", "dänemark": "denmark",
	"ee": "estonia", "estonia": "estonia", "estland": "estonia",
	"fi": "finland", "finland": "finland", "finnland": "finland",
	"fr": "france", "france": "france", "frankreich": "france",
	"gr": "greece", "greece": "greece", "griechenland": "greece",
	"hu": "hungary", "hungary": "hungary", "ungarn": "hungary",
	"is": "iceland", "iceland": "iceland", "island": "iceland",
	"ie": "ireland", "ireland": "ireland", "irland": "ireland",
	"it": "italy", "italy": "italy", "italien": "italy",
	"lv": "latvia", "latvia": "latvia", "lettland": "latvia",
	"lt": "lithuania", "lithuania": "lithuania", "litauen": "lithuania",
	"lu": "luxembourg", "luxembourg": "luxembourg", "luxemburg": "luxembourg",
	"mt": "malta", "malta": "malta",
	"md": "moldova", "republik moldau": "moldova", "moldova": "moldova", "moldau": "moldova",
	"me": "montenegro", "montenegro": "montenegro",
	"nl": "netherlands", "netherlands": "netherlands", "niederlande": "netherlands",
	"no": "norway", "norway": "norway", "norwegen": "norway",
	"pl": "poland", "poland": "poland", "polen": "poland",
	"pt": "portugal", "portugal": "portugal",
	"ro": "romania", "romania": "romania", "rumänien": "romania",
	"rs": "serbia", "serbia": "serbia", "serbien": "serbia",
	"sk": "slovakia", "slovakia": "slovakia", "slowakei": "slovakia",
	"si": "slovenia", "slovenia": "slovenia", "slowenien": "slovenia",
	"es": "spain", "spain": "spain", "spanien": "spain",
	"se": "sweden", "sweden": "sweden", "schweden": "sweden",
	"ch": "switzerland", "switzerland": "switzerland", "schweiz": "switzerland",
	"ua": "ukraine", "ukraine": "ukraine",
	"gb": "united-kingdom", "uk": "united-kingdom", "united kingdom": "united-kingdom", "vereinigtes königreich": "united-kingdom", "großbritannien": "united-kingdom",
}

// AbroadPlace is a location outside Germany. Names holds place, district and
// region, whatever is known.
type AbroadPlace struct {
	Latitude, Longitude float64
	Country             string
	Names               []string
}

// meteoalarmEntry is one warning with what is needed to match it to a place.
type meteoalarmEntry struct {
	warning WeatherWarning
	areas   []string // normalized area names
}

// MeteoalarmService loads the warnings of European weather services.
type MeteoalarmService struct {
	client     *http.Client
	now        func() time.Time
	feedURL    string
	reverseURL string
	reverse    *gate
	feeds      *sunCache[[]meteoalarmEntry]
	localNames *sunCache[[]string]
}

// NewMeteoalarmService creates the service.
func NewMeteoalarmService() *MeteoalarmService {
	return &MeteoalarmService{
		client:     &http.Client{Timeout: 30 * time.Second},
		now:        time.Now,
		feedURL:    meteoalarmFeedURL,
		reverseURL: meteoalarmReverseURL,
		reverse:    nominatim,
		feeds:      newSunCache[[]meteoalarmEntry](meteoalarmTTL, meteoalarmErrorTTL),
		localNames: newSunCache[[]string](meteoalarmNamesTTL, time.Hour),
	}
}

// meteoalarmFeedName returns the feed for a country name or ISO code.
func meteoalarmFeedName(country string) (string, bool) {
	feed, ok := meteoalarmCountries[strings.ToLower(strings.TrimSpace(country))]
	return feed, ok
}

// favoriteAbroad describes a favorite for Meteoalarm; false inside Germany or
// when its country is unknown.
func favoriteAbroad(fav *models.Favorite) (AbroadPlace, bool) {
	country := ""
	if fav.CountryCode != nil {
		country = *fav.CountryCode
	} else if fav.Country != nil {
		country = *fav.Country
	}
	if _, ok := meteoalarmFeedName(country); !ok {
		return AbroadPlace{}, false
	}
	place := AbroadPlace{Latitude: fav.Latitude, Longitude: fav.Longitude, Country: country, Names: []string{fav.Name}}
	for _, name := range []*string{fav.Admin1Name, fav.Admin2Name, fav.Admin3Name, fav.Admin1, fav.Admin2, fav.Admin3} {
		if name != nil {
			place.Names = append(place.Names, *name)
		}
	}
	return place, true
}

// GetWarnings returns active warnings of the place's country, those matched to
// the place first. An unknown country or Germany returns nothing.
func (s *MeteoalarmService) GetWarnings(place AbroadPlace) ([]WeatherWarning, error) {
	feed, ok := meteoalarmFeedName(place.Country)
	if !ok {
		return []WeatherWarning{}, nil
	}
	entries, err := s.feeds.get(feed, s.now, func() ([]meteoalarmEntry, error) { return s.fetchFeed(feed) })
	if err != nil {
		return nil, err
	}

	// Weather services name regions in their own language, the app in German:
	// "Lombardia", not "Mailand". Failures only make the match less complete.
	local, err := s.regionNames(place.Latitude, place.Longitude)
	if err != nil {
		log.Printf("meteoalarm region names: %v", err)
	}
	names := make([]string, 0, len(place.Names)+len(local))
	for _, name := range append(append([]string{}, place.Names...), local...) {
		if n := normalizeAreaName(name); n != "" {
			names = append(names, n)
		}
	}
	now := s.now()
	out := make([]WeatherWarning, 0, len(entries))
	for _, entry := range entries {
		w := entry.warning
		if !w.Expires.IsZero() && now.After(w.Expires) {
			continue
		}
		w.Scope = AbroadScopeCountry
		if warningContainsPoint(w, place.Longitude, place.Latitude) || areaMatches(entry.areas, names) {
			w.Scope = AbroadScopeLocal
		}
		out = append(out, w)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if (out[i].Scope == AbroadScopeLocal) != (out[j].Scope == AbroadScopeLocal) {
			return out[i].Scope == AbroadScopeLocal
		}
		return models.SeverityRank(out[i].Severity) > models.SeverityRank(out[j].Severity)
	})
	return out, nil
}

// regionNames looks up the region of a point in the local language.
func (s *MeteoalarmService) regionNames(lat, lon float64) ([]string, error) {
	clat := math.Round(lat/meteoalarmNameCell) * meteoalarmNameCell
	clon := math.Round(lon/meteoalarmNameCell) * meteoalarmNameCell
	key := fmt.Sprintf("%.1f,%.1f", clat, clon)
	return s.localNames.get(key, s.now, func() ([]string, error) { return s.fetchRegionNames(clat, clon) })
}

func (s *MeteoalarmService) fetchRegionNames(lat, lon float64) ([]string, error) {
	q := url.Values{}
	q.Set("format", "jsonv2")
	q.Set("lat", strconv.FormatFloat(lat, 'f', 1, 64))
	q.Set("lon", strconv.FormatFloat(lon, 'f', 1, 64))
	q.Set("zoom", "8") // county level, no street or house
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.reverseURL+"?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", meteoalarmUserAgent)
	if err := s.reverse.wait(ctx); err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("reverse geocoding: HTTP %d", resp.StatusCode)
	}
	var raw struct {
		Address map[string]string `json:"address"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&raw); err != nil {
		return nil, err
	}
	names := make([]string, 0, 4)
	for _, field := range []string{"state", "region", "province", "county", "state_district"} {
		if name := raw.Address[field]; name != "" {
			names = append(names, name)
		}
	}
	return names, nil
}

// areaAffixes are words around region names that differ between sources.
var areaAffixes = []string{
	"politischer bezirk ", "bezirk ", "provincia di ", "provincia del ", "province of ", "citta metropolitana di ",
	"departement de la ", "departement de l'", "departement du ", "departement de ", "kreis ", "comarca de ", "regione ",
}

// normalizeAreaName lowers a name and drops accents, administrative words and
// punctuation, so "Politischer Bezirk Kitzbühel" and "Kitzbühel" compare equal.
func normalizeAreaName(name string) string {
	stripped, _, err := transform.String(transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC), name)
	if err != nil {
		stripped = name
	}
	stripped = strings.ToLower(strings.TrimSpace(stripped))
	for _, affix := range areaAffixes {
		stripped = strings.TrimPrefix(stripped, affix)
	}
	return strings.Join(strings.FieldsFunc(stripped, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }), " ")
}

// areaMatches wants the whole name. Parts are not enough: "Savoie" is not
// "Haute-Savoie", and a warning for the neighbour must not count as local.
func areaMatches(areas, names []string) bool {
	for _, area := range areas {
		for _, name := range names {
			if area == name {
				return true
			}
		}
	}
	return false
}

type meteoalarmFeed struct {
	Warnings []struct {
		Alert struct {
			Identifier string           `json:"identifier"`
			MsgType    string           `json:"msgType"`
			Info       []meteoalarmInfo `json:"info"`
		} `json:"alert"`
	} `json:"warnings"`
}

type meteoalarmInfo struct {
	Language    string `json:"language"`
	Event       string `json:"event"`
	Headline    string `json:"headline"`
	Description string `json:"description"`
	Instruction string `json:"instruction"`
	Severity    string `json:"severity"`
	Urgency     string `json:"urgency"`
	Onset       string `json:"onset"`
	Expires     string `json:"expires"`
	Parameter   []struct {
		ValueName string `json:"valueName"`
		Value     string `json:"value"`
	} `json:"parameter"`
	Area []struct {
		AreaDesc string   `json:"areaDesc"`
		Polygon  []string `json:"polygon"`
	} `json:"area"`
}

// pickMeteoalarmInfo prefers German, then English, then the first block.
func pickMeteoalarmInfo(infos []meteoalarmInfo) (meteoalarmInfo, bool) {
	if len(infos) == 0 {
		return meteoalarmInfo{}, false
	}
	for _, prefix := range []string{"de", "en"} {
		for _, info := range infos {
			if strings.HasPrefix(strings.ToLower(info.Language), prefix) {
				return info, true
			}
		}
	}
	return infos[0], true
}

// englishText is the English block next to the picked one, nil without one.
func englishText(infos []meteoalarmInfo, picked meteoalarmInfo) *warningText {
	for _, info := range infos {
		if strings.HasPrefix(strings.ToLower(info.Language), "en") && info.Language != picked.Language && info.Event+info.Headline != "" {
			return &warningText{info.Event, info.Headline, info.Description, info.Instruction}
		}
	}
	return nil
}

// isGreenAwareness skips "no warning" entries some services publish.
func isGreenAwareness(info meteoalarmInfo) bool {
	for _, p := range info.Parameter {
		if p.ValueName == "awareness_level" {
			return strings.Contains(strings.ToLower(p.Value), "green")
		}
	}
	return false
}

func (s *MeteoalarmService) fetchFeed(feed string) ([]meteoalarmEntry, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.feedURL+feed, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", meteoalarmUserAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("meteoalarm %s: HTTP %d", feed, resp.StatusCode)
	}
	var raw meteoalarmFeed
	if err := json.NewDecoder(io.LimitReader(resp.Body, meteoalarmBodyLimit)).Decode(&raw); err != nil {
		return nil, fmt.Errorf("meteoalarm %s: %w", feed, err)
	}

	entries := make([]meteoalarmEntry, 0, len(raw.Warnings))
	for _, item := range raw.Warnings {
		if strings.EqualFold(item.Alert.MsgType, "Cancel") {
			continue
		}
		info, ok := pickMeteoalarmInfo(item.Alert.Info)
		if !ok || isGreenAwareness(info) {
			continue
		}
		onset, _ := parseCAPTime(info.Onset)
		expires, _ := parseCAPTime(info.Expires)
		w := WeatherWarning{
			ID:          item.Alert.Identifier,
			Headline:    info.Headline,
			Description: info.Description,
			Instruction: info.Instruction,
			Event:       info.Event,
			Severity:    info.Severity,
			Urgency:     info.Urgency,
			Onset:       onset,
			Expires:     expires,
			Source:      "Meteoalarm",
			Official:    true,
			english:     englishText(item.Alert.Info, info),
		}
		entry := meteoalarmEntry{}
		labels := make([]string, 0, len(info.Area))
		for _, area := range info.Area {
			labels = append(labels, area.AreaDesc)
			entry.areas = append(entry.areas, normalizeAreaName(area.AreaDesc))
			var geo warningArea
			for _, poly := range area.Polygon {
				if p := parseCAPPolygon(poly); len(p) >= 3 {
					geo.polygons = append(geo.polygons, p)
				}
			}
			if len(geo.polygons) > 0 {
				w.areas = append(w.areas, geo)
				w.Polygons = append(w.Polygons, geo.polygons...)
			}
		}
		w.Area = truncateRunes(strings.Join(labels, ", "), 120)
		entry.warning = w
		entries = append(entries, entry)
	}
	return entries, nil
}
