package services

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func ptr[T any](v T) *T { return &v }

func TestPrecipKindOfHour(t *testing.T) {
	cases := []struct {
		name             string
		rain, snow, temp *float64
		code             *int
		want             precipKind
	}{
		{"rain", ptr(1.2), ptr(0.0), ptr(8.0), nil, precipRain},
		{"snow", ptr(0.0), ptr(0.8), ptr(-1.0), nil, precipSnow},
		{"both", ptr(0.5), ptr(0.4), ptr(1.0), nil, precipSleet},
		{"rain close to freezing", ptr(0.5), ptr(0.0), ptr(1.0), nil, precipSleet},
		{"freezing rain", ptr(0.5), ptr(0.0), ptr(-1.0), ptr(66), precipFreezing},
		{"dry and cold", ptr(0.0), ptr(0.0), ptr(-3.0), ptr(3), precipSnow},
		{"dry and just above zero", nil, nil, ptr(1.5), nil, precipSleet},
		{"dry and mild", nil, nil, ptr(9.0), nil, precipRain},
		{"nothing known", nil, nil, nil, nil, precipUnknown},
	}
	for _, c := range cases {
		if got := precipKindOfHour(c.rain, c.snow, c.temp, c.code); got != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got.noun(), c.want.noun())
		}
	}
}

func TestFormatNowcastBody(t *testing.T) {
	if got := formatNowcastBody(german, precipRain, 18, "München"); got != "Regen in 18 Minuten an München." {
		t.Fatalf("got %q", got)
	}
	if got := formatNowcastBody(german, precipFreezing, 12, ""); got != "Gefrierender Regen in 12 Minuten an deinem Ort. Vorsicht, es kann glatt werden." {
		t.Fatalf("got %q", got)
	}
}

type fakePrecipTypes string

func (f fakePrecipTypes) GetPrecipType(lat, lon float64) (string, bool) { return string(f), f != "" }

func TestImminentPrecipKindAsksTheRadarThenTheForecast(t *testing.T) {
	now := time.Date(2026, 12, 22, 9, 40, 0, 0, time.UTC)
	hour := now.Truncate(time.Hour)
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		// 10:00 covers 9 to 10 with rain, 11:00 covers 10 to 11 with snow.
		return 200, fmt.Sprintf(`{"utc_offset_seconds":3600,"hourly":{"time":[%d,%d],"precipitation":[1,1],"rain":[1,0],"showers":[0,0],"snowfall":[0,0.7],"temperature_2m":[4,-1],"weather_code":[61,73]}}`,
			hour.Add(time.Hour).Unix(), hour.Add(2*time.Hour).Unix()), nil
	}}
	n, _ := newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)
	fav := &models.Favorite{ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"}

	if got := n.imminentPrecipKind(fav, now.Add(15*time.Minute), now); got != precipRain {
		t.Fatalf("9:55: got %s", got.noun())
	}
	if got := n.imminentPrecipKind(fav, now.Add(35*time.Minute), now); got != precipSnow {
		t.Fatalf("10:15: got %s", got.noun())
	}
	n.SetPrecipTypes(fakePrecipTypes("none"))
	if got := n.imminentPrecipKind(fav, now.Add(35*time.Minute), now); got != precipSnow {
		t.Fatalf("radar without a type: got %s", got.noun())
	}
	n.SetPrecipTypes(fakePrecipTypes("graupel"))
	if got := n.imminentPrecipKind(fav, now.Add(35*time.Minute), now); got != precipGraupel {
		t.Fatalf("radar with a type: got %s", got.noun())
	}

	rt.handler = func(req *http.Request) (int, string, error) { return 503, "", nil }
	n, _ = newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)
	if got := n.imminentPrecipKind(fav, now.Add(35*time.Minute), now); got != precipUnknown {
		t.Fatalf("without any source: got %s", got.noun())
	}
}

func TestImminentRainFallbackNeedsAnAmountAndNamesSnow(t *testing.T) {
	now := time.Date(2026, 12, 22, 9, 20, 0, 0, time.UTC)
	at := now.Truncate(time.Hour).Add(time.Hour)
	fav := &models.Favorite{ID: "f1", Name: "Freiburg", Latitude: 48.0, Longitude: 7.85, Timezone: "Europe/Berlin"}
	sub := models.PushSubscription{ID: "s1", UserID: "u1", Endpoint: "e1"}
	push := func(hourly string) []sentPush {
		rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
			return 200, fmt.Sprintf(`{"utc_offset_seconds":3600,"hourly":{"time":[%d],%s}}`, at.Unix(), hourly), nil
		}}
		n, sent := newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)
		n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, fav, now)
		return *sent
	}

	if got := push(`"precipitation":[0],"precipitation_probability":[90]`); len(got) != 0 {
		t.Fatalf("a high chance without an amount must stay silent, got %+v", got)
	}
	got := push(`"precipitation":[0.6],"rain":[0],"showers":[0],"snowfall":[0.5],"temperature_2m":[-1],"weather_code":[73]`)
	if len(got) != 1 {
		t.Fatalf("got %+v", got)
	}
	if got[0].payload.Title != "🌨️ Schnee in Kürze" || strings.Contains(got[0].payload.Body, "Schirm") {
		t.Fatalf("got %+v", got[0].payload)
	}
}
