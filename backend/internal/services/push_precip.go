package services

import (
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// precipTypeSource names the precipitation type the radar sees at a point
// (DWDHymecNGService).
type precipTypeSource interface {
	GetPrecipType(lat, lon float64) (string, bool)
}

// SetPrecipTypes connects the notifier to the radar classification. Without it
// the type comes from the hourly forecast alone.
func (n *PushNotifier) SetPrecipTypes(source precipTypeSource) {
	n.precipTypes = source
}

// precipKind is what falls, in the words of the weather page
// (frontend/src/lib/weather/precipKind.ts).
type precipKind int

const (
	precipUnknown precipKind = iota
	precipDrizzle
	precipRain
	precipSleet
	precipSnow
	precipGraupel
	precipFreezing
	precipHail
)

func (k precipKind) noun() string {
	switch k {
	case precipDrizzle:
		return "Nieselregen"
	case precipRain:
		return "Regen"
	case precipSleet:
		return "Schneeregen"
	case precipSnow:
		return "Schnee"
	case precipGraupel:
		return "Graupel"
	case precipFreezing:
		return "gefrierender Regen"
	case precipHail:
		return "Hagel"
	}
	return "Niederschlag"
}

// capitalized starts a sentence with the noun.
func capitalized(noun string) string {
	first, size := utf8.DecodeRuneInString(noun)
	return string(unicode.ToUpper(first)) + noun[size:]
}

func (k precipKind) icon() string {
	switch k {
	case precipSleet, precipSnow, precipGraupel:
		return "🌨️"
	case precipFreezing:
		return "🧊"
	}
	return "🌧️"
}

// advice is the short hint behind the time: no umbrella helps against snow or ice.
func (k precipKind) advice() string {
	switch k {
	case precipSnow, precipGraupel:
		return "warm und mit festen Schuhen raus"
	case precipSleet:
		return "Regenjacke und feste Schuhe"
	case precipFreezing:
		return "Vorsicht, es kann glatt werden"
	case precipHail:
		return "am besten drinnen bleiben"
	}
	return "Schirm einpacken"
}

// precipKindOfRadar maps the type strings of GetPrecipType. "none" and
// "unknown" say nothing about what is about to fall.
func precipKindOfRadar(precipType string) precipKind {
	switch precipType {
	case "drizzle":
		return precipDrizzle
	case "rain":
		return precipRain
	case "sleet":
		return precipSleet
	case "snow":
		return precipSnow
	case "graupel":
		return precipGraupel
	case "freezing_rain", "freezing_drizzle":
		return precipFreezing
	case "hail":
		return precipHail
	}
	return precipUnknown
}

func isFreezingRainCode(code int) bool {
	return code == 56 || code == 57 || code == 66 || code == 67
}

// precipKindOfHour follows the symbols of the app (getWeatherIconPng in
// icons.ts): rain and snow together, or rain close to freezing, is sleet.
// rain includes showers. Without amounts the temperature decides.
func precipKindOfHour(rain, snowfall, temperature *float64, code *int) precipKind {
	if code != nil && isFreezingRainCode(*code) {
		return precipFreezing
	}
	hasRain := rain != nil && *rain >= 0.1
	hasSnow := snowfall != nil && *snowfall >= 0.1
	switch {
	case hasRain && hasSnow:
		return precipSleet
	case hasSnow:
		return precipSnow
	case hasRain:
		if temperature != nil && *temperature >= -1 && *temperature <= 2 {
			return precipSleet
		}
		return precipRain
	case temperature == nil:
		return precipUnknown
	case *temperature <= 0:
		return precipSnow
	case *temperature <= 2:
		return precipSleet
	}
	return precipRain
}

// sumOf adds two optional amounts, nil only when both are missing.
func sumOf(a, b *float64) *float64 {
	if a == nil {
		return b
	}
	if b == nil {
		return a
	}
	sum := *a + *b
	return &sum
}

// kindAt is the type of the hour with index i.
func (f *precipForecast) kindAt(i int) precipKind {
	return precipKindOfHour(
		sumOf(widgetValueAt(f.rain, i), widgetValueAt(f.showers, i)),
		widgetValueAt(f.snow, i),
		widgetValueAt(f.temp, i),
		widgetCode(widgetValueAt(f.code, i)),
	)
}

// kindFor is the type at a moment. Hourly amounts cover the hour before their
// timestamp, so the first one at or after t counts.
func (f *precipForecast) kindFor(t time.Time) precipKind {
	for i, ts := range f.times {
		if ts >= t.Unix() {
			return f.kindAt(i)
		}
	}
	return precipUnknown
}

func formatNowcastBody(kind precipKind, minutes int, place string) string {
	place = strings.TrimSpace(place)
	if place == "" {
		place = "deinem Ort"
	}
	body := fmt.Sprintf("%s in %d Minuten an %s.", capitalized(kind.noun()), minutes, place)
	if kind == precipFreezing {
		body += " Vorsicht, es kann glatt werden."
	}
	return body
}
