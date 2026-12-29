package services

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

// pushSubscriptionStore is the part of the push repository the notifier needs.
type pushSubscriptionStore interface {
	GetByUser(userID string) ([]models.PushSubscription, error)
	GetEnabled() ([]models.PushSubscription, error)
	UpdateLastSent(id string, ts time.Time) error
	GetPreferencesForUsers(userIDs []string) (map[string]models.PushPreferences, error)
	GetAlertsSent(userIDs []string, now time.Time) (map[string]map[string]models.PushAlertSent, error)
	SaveAlertSent(alert models.PushAlertSent) error
	PruneAlertsSent(before time.Time) error
	DeleteGone(endpoint string) error
}

// pushFavoriteStore is the part of the favorite repository the notifier needs.
type pushFavoriteStore interface {
	GetPrimaryFavorite(userID string) (*models.Favorite, error)
	GetPrimaryFavorites(userIDs []string) (map[string]*models.Favorite, error)
}

type PushNotifier struct {
	pushRepo        pushSubscriptionStore
	favoriteRepo    pushFavoriteStore
	userRepo        *repository.UserRepository
	consumptionRepo *repository.ConsumptionRepository
	shoppingNotify  shoppingNotificationStore // nil = no messages about shopping trips
	financeRemind   financeReminderStore      // nil = no Monatsabschluss reminders
	warningsSvc     *WeatherWarningsService
	nowcastSvc      *DWDRadarNowcastService
	konradSvc       *DWDKonrad3DService
	sunshineSvc     *SunshineService // calibrated sunshine for today; nil = Open-Meteo's own
	pollenSvc       *DWDPollenService
	meteoalarmSvc   *MeteoalarmService
	precipTypes     precipTypeSource   // nil = type from the hourly forecast
	dayConsensus    dayConsensusSource // nil = report from the default model
	nextWarningScan time.Time          // first scan is offset, see warningScanFirstDelay
	imminentMu      sync.Mutex
	imminentSent    map[string]time.Time // userID -> last imminent-rain push
	cellMu          sync.Mutex
	cellSent        map[string]time.Time // userID -> last thunderstorm-cell push
	precipMu        sync.Mutex
	precipCache     map[string]*precipForecast // location -> throttled Open-Meteo fallback data
	httpClient      *http.Client               // Open-Meteo; nil = default client
	fcm             *fcmSender                 // nil = no messages to the app for Android
	apns            *apnsSender                // nil = no messages to the app for iOS
	sendFn          func(endpoint, p256dh, auth string, payload NotificationPayload) error
}

// NewPushNotifier creates a push notifier with optional DWD warnings integration.
func NewPushNotifier(
	pushRepo *repository.PushRepository,
	favoriteRepo *repository.FavoriteRepository,
	userRepo *repository.UserRepository,
	consumptionRepo *repository.ConsumptionRepository,
	warningsSvc *WeatherWarningsService,
	nowcastSvc *DWDRadarNowcastService,
	konradSvc *DWDKonrad3DService,
	sunshineSvc *SunshineService,
	pollenSvc *DWDPollenService,
	meteoalarmSvc *MeteoalarmService,
) *PushNotifier {
	n := &PushNotifier{
		pushRepo:        pushRepo,
		userRepo:        userRepo,
		consumptionRepo: consumptionRepo,
		warningsSvc:     warningsSvc,
		nowcastSvc:      nowcastSvc,
		konradSvc:       konradSvc,
		sunshineSvc:     sunshineSvc,
		pollenSvc:       pollenSvc,
		meteoalarmSvc:   meteoalarmSvc,
		imminentSent:    make(map[string]time.Time),
		cellSent:        make(map[string]time.Time),
		precipCache:     make(map[string]*precipForecast),
		nextWarningScan: time.Now().Add(warningScanFirstDelay),
	}
	// Avoid a typed nil inside the interface: resolveFavoriteForPush checks for nil.
	if favoriteRepo != nil {
		n.favoriteRepo = favoriteRepo
	}
	var err error
	if n.fcm, err = newFCMSender(os.Getenv("FCM_SERVICE_ACCOUNT")); err != nil {
		log.Printf("push: no messages to the app for Android: %v", err)
	}
	if n.apns, err = newAPNsSender(os.Getenv("APNS_KEY"), os.Getenv("APNS_KEY_ID"), os.Getenv("APNS_TEAM_ID"), os.Getenv("APNS_TOPIC")); err != nil {
		log.Printf("push: no messages to the app for iOS: %v", err)
	}
	return n
}

func genericWeatherPayload(say i18n.Say) NotificationPayload {
	return NotificationPayload{
		Title: say("Täglicher Wetterbericht"),
		Body:  say("Öffne die App, um deinen heutigen Wetterbericht zu sehen."),
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepDay,
	}
}

// resolveFavoriteForPush returns the default favorite, or the first available favorite (like the weather app).
func (n *PushNotifier) resolveFavoriteForPush(userID string) (*models.Favorite, error) {
	if n.favoriteRepo == nil {
		return nil, nil
	}
	return n.favoriteRepo.GetPrimaryFavorite(userID)
}

func (n *PushNotifier) buildPayloadForUser(say i18n.Say, userID string, fav *models.Favorite) NotificationPayload {
	payload := genericWeatherPayload(say)
	if fav == nil {
		return payload
	}

	if p, err := n.buildTodayNarrative(say, userID, fav); err == nil && strings.TrimSpace(p.Body) != "" {
		return p
	} else if err != nil {
		log.Printf("push: narrative failed user=%s fav=%s (%s): %v",
			userID, fav.ID, fav.GetDisplayName(), err)
	} else {
		log.Printf("push: narrative empty body user=%s fav=%s (%s)",
			userID, fav.ID, fav.GetDisplayName())
	}

	if p, err := n.buildTodaySummary(say, userID, fav); err == nil && strings.TrimSpace(p.Body) != "" {
		return p
	} else if err != nil {
		log.Printf("push: summary failed user=%s fav=%s (%s): %v",
			userID, fav.ID, fav.GetDisplayName(), err)
	}

	payload.Body = say("Wetter für %s: Heute ansehen.", fav.GetDisplayName())
	return payload
}

func openMeteoForecastURL(fav *models.Favorite, hourly, daily string, forecastDays int) string {
	tz := strings.TrimSpace(fav.Timezone)
	if tz == "" {
		tz = "auto"
	}
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(fav.Latitude, 'f', 6, 64))
	q.Set("longitude", strconv.FormatFloat(fav.Longitude, 'f', 6, 64))
	q.Set("timezone", tz)
	q.Set("forecast_days", strconv.Itoa(forecastDays))
	if hourly != "" {
		q.Set("hourly", hourly)
	}
	if daily != "" {
		q.Set("daily", daily)
	}
	return "https://api.open-meteo.com/v1/forecast?" + q.Encode()
}

// SendNow sends today's weather notification immediately to all enabled subscriptions of the user
func (n *PushNotifier) SendNow(userID string) error {
	subs, err := n.pushRepo.GetByUser(userID)
	if err != nil {
		return err
	}

	fav, _ := n.resolveFavoriteForPush(userID)
	say := sayFor(subs)
	payload := n.buildPayloadForUser(say, userID, fav)

	for _, sub := range subs {
		if !sub.Enabled {
			continue
		}
		p := payload
		if n.userRepo != nil {
			if user, err := n.userRepo.GetUserByID(userID); err == nil && user != nil {
				p.Body = say("Hallo %s, %s", user.Username, payload.Body)
			}
		}
		if err := n.sendPush(sub.Endpoint, sub.P256DH, sub.Auth, p); err != nil {
			log.Printf("sendNow: failed for user %s endpoint %s: %v", userID, sub.Endpoint, err)
			continue
		}
	}
	return nil
}

type NotificationPayload struct {
	Title string            `json:"title"`
	Body  string            `json:"body"`
	Icon  string            `json:"icon"`
	Url   string            `json:"url"`
	Data  map[string]string `json:"data,omitempty"`
	// Tag makes a message replace the one before with the same tag
	Tag string `json:"tag,omitempty"`
	// AppBadge is the number at the icon of the app from now on. Nil leaves it alone.
	AppBadge *int `json:"app_badge,omitempty"`
	// Waiting lists the tags still worth showing, by their beginning: a phone that was in a pocket
	// closes what has been read elsewhere meanwhile. Nil says nothing about it.
	Waiting []string `json:"waiting,omitzero"`
	// TTL is how long the push service keeps the message for a device that is
	// off or without a connection. Zero means pushKeepDefault.
	TTL time.Duration `json:"-"`
	// Urgent messages also wake a phone that saves its battery. Only for what
	// is meant for this one person or cannot wait.
	Urgent bool `json:"-"`
}

const (
	pushKeepDefault = time.Hour
	// A missed message still counts days later, after a holiday too.
	pushKeepMessage = 7 * 24 * time.Hour
	// Nobody is on the line any more after that.
	pushKeepCall = 45 * time.Second
	// What is about to happen: rain, thunderstorms, jumps of a market.
	pushKeepSoon = 30 * time.Minute
	// Worth knowing until the evening of the same day.
	pushKeepDay = 10 * time.Hour
	// Reminders without a fixed hour.
	pushKeepReminder = 3 * 24 * time.Hour
)

func (p NotificationPayload) keepSeconds() int {
	if p.TTL <= 0 {
		return int(pushKeepDefault / time.Second)
	}
	return int(p.TTL / time.Second)
}

// topic lets the push service replace a message that is still waiting with the
// newest of the same tag, so a phone that was off gets one per channel and not
// all of them. The header allows 32 characters of base64url.
func (p NotificationPayload) topic() string {
	if p.Tag == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(p.Tag))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:32]
}

// StartDailyScheduler starts a background loop that checks every minute
// and sends a daily notification at 8:00 local time of the device timezone (variant A)
func (n *PushNotifier) StartDailyScheduler(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				log.Println("Push daily scheduler stopped")
				return
			case <-ticker.C:
				if err := safe.Do("push scheduler tick", n.runTick); err != nil {
					log.Printf("push scheduler error: %v", err)
				}
			}
		}
	}()
}

// runTick loads the enabled subscriptions once and runs all push checks on them.
func (n *PushNotifier) runTick() error {
	subs, err := n.pushRepo.GetEnabled()
	if err != nil {
		return err
	}
	favs := n.newTickFavorites(subs)
	prefs, err := n.pushRepo.GetPreferencesForUsers(favs.userIDs)
	if err != nil {
		return err
	}
	n.prepareReports(subs, favs, prefs)
	n.checkAndSend(subs, favs, prefs)
	n.checkImminentRainAlerts(subs, favs, prefs)
	n.checkThunderstormCellAlerts(subs, favs, prefs)
	n.checkWarningAlerts(subs, favs, prefs)
	n.checkPollenAlerts(subs, favs, prefs)
	n.checkReadingReminders(subs)
	n.checkFinanceReminders(subs, favs.userIDs)
	return nil
}

// localTime returns the current time in the subscription's zone.
func localTime(sub models.PushSubscription) time.Time {
	loc, err := time.LoadLocation(sub.TimeZone)
	if err != nil {
		loc = time.UTC
	}
	return time.Now().In(loc)
}

// tickFavorites loads the primary favorites of all subscribed users at most
// once per tick (lazily, in one batch query).
type tickFavorites struct {
	n       *PushNotifier
	userIDs []string
	loaded  bool
	favs    map[string]*models.Favorite
	err     error
}

func (n *PushNotifier) newTickFavorites(subs []models.PushSubscription) *tickFavorites {
	seen := make(map[string]bool, len(subs))
	ids := make([]string, 0, len(subs))
	for _, sub := range subs {
		if !seen[sub.UserID] {
			seen[sub.UserID] = true
			ids = append(ids, sub.UserID)
		}
	}
	return &tickFavorites{n: n, userIDs: ids}
}

func (t *tickFavorites) get(userID string) (*models.Favorite, error) {
	if t.n.favoriteRepo == nil {
		return nil, nil
	}
	if !t.loaded {
		t.loaded = true
		t.favs, t.err = t.n.favoriteRepo.GetPrimaryFavorites(t.userIDs)
		if t.err != nil {
			log.Printf("push: loading favorites failed: %v", t.err)
		}
	}
	if t.err != nil {
		return nil, t.err
	}
	return t.favs[userID], nil
}

// subsByUser groups subscriptions per user, keeping their order.
func subsByUser(subs []models.PushSubscription) [][]models.PushSubscription {
	index := make(map[string]int, len(subs))
	var groups [][]models.PushSubscription
	for _, sub := range subs {
		i, ok := index[sub.UserID]
		if !ok {
			i = len(groups)
			index[sub.UserID] = i
			groups = append(groups, nil)
		}
		groups[i] = append(groups[i], sub)
	}
	return groups
}

// sayFor speaks the language of the account the devices belong to.
func sayFor(devices []models.PushSubscription) i18n.Say {
	if len(devices) == 0 {
		return i18n.In(models.DefaultLanguage)
	}
	return i18n.In(devices[0].Language)
}

// sendToDevices pushes to all of a user's devices and reports whether at least
// one got it. Throttles apply per user, so every device has to be served at once.
func (n *PushNotifier) sendToDevices(subs []models.PushSubscription, payload NotificationPayload, what string) bool {
	delivered := false
	for _, sub := range subs {
		if err := n.sendPush(sub.Endpoint, sub.P256DH, sub.Auth, payload); err != nil {
			log.Printf("%s push failed user=%s: %v", what, sub.UserID, err)
			continue
		}
		delivered = true
	}
	return delivered
}

// checkImminentRainAlerts notifies when precipitation is expected in ~30–60 minutes (max once per 3h per user).
func (n *PushNotifier) checkImminentRainAlerts(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	for _, userSubs := range subsByUser(subs) {
		p := prefs[userSubs[0].UserID]
		if !p.RainEnabled || p.InQuietHours(localTime(userSubs[0])) {
			continue
		}
		n.tryImminentRainForUser(userSubs, favs)
	}
}

func (n *PushNotifier) tryImminentRainForUser(subs []models.PushSubscription, favs *tickFavorites) {
	userID := subs[0].UserID
	n.imminentMu.Lock()
	if t, ok := n.imminentSent[userID]; ok && time.Since(t) < 3*time.Hour {
		n.imminentMu.Unlock()
		return
	}
	n.imminentMu.Unlock()

	fav, err := favs.get(userID)
	if err != nil || fav == nil {
		return
	}

	now := localTime(subs[0])

	if n.tryImminentRainFromNowcast(subs, fav, now) {
		return
	}
	n.tryImminentRainFromOpenMeteo(subs, fav, now)
}

func (n *PushNotifier) markImminentSent(userID string) {
	n.imminentMu.Lock()
	n.imminentSent[userID] = time.Now()
	n.imminentMu.Unlock()
}

const (
	konradPushEtaMaxMin    = 30
	konradPushClosestKm    = 10.0
	konradPushDedupeWindow = 2 * time.Hour
)

// checkThunderstormCellAlerts notifies when a radar-tracked convective cell is
// about to hit the user's favorite location (max once per 2h per user).
func (n *PushNotifier) checkThunderstormCellAlerts(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	if n.konradSvc == nil {
		return
	}
	for _, userSubs := range subsByUser(subs) {
		p := prefs[userSubs[0].UserID]
		if !p.StormEnabled {
			continue
		}
		n.tryThunderstormCellForUser(userSubs, favs, p.InQuietHours(localTime(userSubs[0])))
	}
}

func (n *PushNotifier) tryThunderstormCellForUser(subs []models.PushSubscription, favs *tickFavorites, quiet bool) {
	userID := subs[0].UserID
	n.cellMu.Lock()
	if t, ok := n.cellSent[userID]; ok && time.Since(t) < konradPushDedupeWindow {
		n.cellMu.Unlock()
		return
	}
	n.cellMu.Unlock()

	fav, err := favs.get(userID)
	if err != nil || fav == nil {
		return
	}

	result := n.konradSvc.GetCellsForPoint(fav.Latitude, fav.Longitude)
	if !result.Available {
		return
	}
	cell, ok := findPushRelevantCell(result.Cells, quiet)
	if !ok {
		return
	}

	say := sayFor(subs)
	title := say("⛈️ Gewitter in Kürze")
	if cell.Overhead {
		title = say("⛈️ Gewitterzelle über dir")
	}
	payload := NotificationPayload{
		Title: title,
		Body:  formatKonradCellBody(say, cell, fav.GetDisplayName()),
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepSoon, Urgent: true,
	}
	if !n.sendToDevices(subs, payload, "thunderstorm cell") {
		return
	}
	n.cellMu.Lock()
	n.cellSent[userID] = time.Now()
	n.cellMu.Unlock()
}

// findPushRelevantCell picks the first cell that will hit the point soon and
// carries severe-weather signals. During quiet hours only hail or rotation count.
func findPushRelevantCell(cells []KonradCellAssessment, quiet bool) (KonradCellAssessment, bool) {
	for _, c := range cells {
		triggered := c.Overhead ||
			(c.Approaching && c.EtaMinutes <= konradPushEtaMaxMin && c.ClosestApproachKm <= konradPushClosestKm)
		if !triggered {
			continue
		}
		if quiet && !c.Hail && !c.Mesocyclone {
			continue
		}
		if c.Hail || c.Gust || c.HeavyRain || c.Mesocyclone || c.LightningRate > 0 {
			return c, true
		}
	}
	return KonradCellAssessment{}, false
}

func formatKonradCellBody(say i18n.Say, cell KonradCellAssessment, place string) string {
	place = strings.TrimSpace(place)
	if place == "" {
		place = say("deinen Ort")
	}
	var body string
	if cell.Overhead {
		body = say("Gewitterzelle direkt über %s.", place)
	} else {
		body = say("Gewitterzelle erreicht %s in ca. %d Minuten.", place, cell.EtaMinutes)
	}
	if cell.Hail {
		body += say(" Hagel möglich.")
	} else if cell.HeavyRain {
		body += say(" Starkregen möglich.")
	}
	return body
}

func (n *PushNotifier) tryImminentRainFromNowcast(subs []models.PushSubscription, fav *models.Favorite, now time.Time) bool {
	if n.nowcastSvc == nil {
		return false
	}
	result := n.nowcastSvc.GetNowcast(fav.Latitude, fav.Longitude)
	if !result.Available {
		return false
	}
	event, ok := FindImminentRain(result.Steps, now)
	if !ok {
		return true // radar available but no upcoming start — do not fall back to hourly NWP
	}
	say, kind := sayFor(subs), n.imminentPrecipKind(fav, event.Start, now)
	payload := NotificationPayload{
		Title: kind.icon() + " " + say("%s in Kürze", capitalized(say(kind.noun()))),
		Body:  formatNowcastBody(say, kind, event.Minutes, fav.GetDisplayName()),
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepSoon, Urgent: true,
	}
	if n.sendToDevices(subs, payload, "imminent rain") {
		n.markImminentSent(subs[0].UserID)
	}
	return true
}

// imminentPrecipKind asks the radar first. Its classification is of now, so
// before the first drops it is usually empty and the hourly forecast decides.
func (n *PushNotifier) imminentPrecipKind(fav *models.Favorite, start, now time.Time) precipKind {
	if n.precipTypes != nil {
		if precipType, ok := n.precipTypes.GetPrecipType(fav.Latitude, fav.Longitude); ok {
			if kind := precipKindOfRadar(precipType); kind != precipUnknown {
				return kind
			}
		}
	}
	if fc := n.precipForecastFor(fav, now); fc != nil {
		return fc.kindFor(start)
	}
	return precipUnknown
}

const precipFallbackRefresh = 15 * time.Minute

// precipForecast is the cached hourly Open-Meteo forecast for one location.
type precipForecast struct {
	fetchedAt time.Time
	loc       *time.Location // display zone of the forecast location
	times     []int64        // unix seconds
	prec      []*float64
	rain      []*float64
	showers   []*float64
	snow      []*float64 // cm
	temp      []*float64
	code      []*float64
}

func precipCacheKey(fav *models.Favorite) string {
	return fmt.Sprintf("%.4f,%.4f|%s", fav.Latitude, fav.Longitude, strings.TrimSpace(fav.Timezone))
}

// precipForecastFor returns the hourly fallback forecast for the favorite,
// fetching it from Open-Meteo at most every 15 minutes per location.
func (n *PushNotifier) precipForecastFor(fav *models.Favorite, now time.Time) *precipForecast {
	key := precipCacheKey(fav)
	n.precipMu.Lock()
	defer n.precipMu.Unlock()
	if n.precipCache == nil {
		n.precipCache = make(map[string]*precipForecast)
	}
	cached := n.precipCache[key]
	if cached != nil && now.Sub(cached.fetchedAt) < precipFallbackRefresh {
		return cached
	}
	for k, f := range n.precipCache {
		if now.Sub(f.fetchedAt) > 2*time.Hour {
			delete(n.precipCache, k)
		}
	}

	fresh, err := n.fetchPrecipForecast(fav)
	if err != nil {
		log.Printf("imminent rain fallback fetch failed fav=%s: %v", fav.ID, err)
		if cached == nil {
			// Remember the failed attempt so we do not retry every minute.
			n.precipCache[key] = &precipForecast{fetchedAt: now}
			return nil
		}
		cached.fetchedAt = now
		n.precipCache[key] = cached
		return cached
	}
	fresh.fetchedAt = now
	n.precipCache[key] = fresh
	return fresh
}

func (n *PushNotifier) fetchPrecipForecast(fav *models.Favorite) (*precipForecast, error) {
	// Two days: shortly before midnight the next hour belongs to tomorrow.
	apiURL := openMeteoForecastURL(fav, "precipitation,rain,showers,snowfall,temperature_2m,weather_code", "", 2) + "&timeformat=unixtime"
	var data struct {
		UTCOffsetSeconds int `json:"utc_offset_seconds"`
		Hourly           struct {
			Time    []int64    `json:"time"`
			Prec    []*float64 `json:"precipitation"`
			Rain    []*float64 `json:"rain"`
			Showers []*float64 `json:"showers"`
			Snow    []*float64 `json:"snowfall"`
			Temp    []*float64 `json:"temperature_2m"`
			Code    []*float64 `json:"weather_code"`
		} `json:"hourly"`
	}
	if err := n.getOpenMeteo(apiURL, &data); err != nil {
		return nil, err
	}

	// Times are absolute (unix); the clock time in the push text is shown in
	// the favorite's zone, the same zone the forecast was requested in.
	loc, err := time.LoadLocation(strings.TrimSpace(fav.Timezone))
	if err != nil || strings.TrimSpace(fav.Timezone) == "" {
		loc = time.FixedZone("", data.UTCOffsetSeconds)
	}
	return &precipForecast{
		loc:     loc,
		times:   data.Hourly.Time,
		prec:    data.Hourly.Prec,
		rain:    data.Hourly.Rain,
		showers: data.Hourly.Showers,
		snow:    data.Hourly.Snow,
		temp:    data.Hourly.Temp,
		code:    data.Hourly.Code,
	}, nil
}

func (n *PushNotifier) tryImminentRainFromOpenMeteo(subs []models.PushSubscription, fav *models.Favorite, now time.Time) {
	fc := n.precipForecastFor(fav, now)
	if fc == nil {
		return
	}

	for i, ts := range fc.times {
		t := time.Unix(ts, 0).In(fc.loc)
		mins := t.Sub(now).Minutes()
		if mins < 25 || mins > 55 {
			continue
		}
		// The amount decides, not the probability: both disagree often, and
		// in the mountains hours without a drop have a chance above 50 %.
		if prec := widgetValueAt(fc.prec, i); prec == nil || *prec < 0.1 {
			continue
		}

		say, kind := sayFor(subs), fc.kindAt(i)
		payload := NotificationPayload{
			Title: kind.icon() + " " + say("%s in Kürze", capitalized(say(kind.noun()))),
			Body:  say("Gegen %02d:%02d Uhr an %s — %s.", t.Hour(), t.Minute(), fav.GetDisplayName(), say(kind.advice())),
			Icon:  "/icon-192.png",
			Url:   "/weather",
			TTL:   pushKeepSoon, Urgent: true,
		}
		if n.sendToDevices(subs, payload, "imminent rain") {
			n.markImminentSent(subs[0].UserID)
		}
		return
	}
}

// reportWindow is how long after the report time the push may still go out.
const reportWindow = 5 * time.Minute

func (n *PushNotifier) checkAndSend(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	for _, sub := range subs {
		nowLocal := localTime(sub)

		if prefs[sub.UserID].IsReportDue(nowLocal, reportWindow) {
			var lastDate string
			if sub.LastSent != nil {
				lastDate = sub.LastSent.In(nowLocal.Location()).Format("2006-01-02")
			}
			if lastDate == nowLocal.Format("2006-01-02") {
				continue
			}

			fav, _ := favs.get(sub.UserID)
			say := i18n.In(sub.Language)
			payload := n.buildPayloadForUser(say, sub.UserID, fav)

			p := payload
			if n.userRepo != nil {
				if user, err := n.userRepo.GetUserByID(sub.UserID); err == nil && user != nil {
					p.Body = say("Hallo %s, %s", user.Username, payload.Body)
				}
			}
			if err := n.sendPush(sub.Endpoint, sub.P256DH, sub.Auth, p); err != nil {
				log.Printf("send web push failed for user %s: %v", sub.UserID, err)
				continue
			}

			_ = n.pushRepo.UpdateLastSent(sub.ID, time.Now())
		}
	}
}

const (
	readingReminderStaleDays    = 35 // no reading logged in this many days...
	readingReminderCooldownDays = 7  // ...and no reminder sent in this many days
	readingReminderHour         = 18
)

// checkReadingReminders notifies each user, once a day around 18:00 local
// time, about consumption meters that haven't had a reading logged in a
// while (Verbrauchstracker "Ablese-Erinnerung").
func (n *PushNotifier) checkReadingReminders(subs []models.PushSubscription) {
	if n.consumptionRepo == nil {
		return
	}

	notified := make(map[string]bool, len(subs))
	for _, sub := range subs {
		if notified[sub.UserID] {
			continue
		}
		loc, err := time.LoadLocation(sub.TimeZone)
		if err != nil {
			loc = time.UTC
		}
		nowLocal := time.Now().In(loc)
		if nowLocal.Hour() != readingReminderHour || nowLocal.Minute() != 0 {
			continue
		}
		notified[sub.UserID] = true
		n.sendReadingReminder(sub)
	}
}

func (n *PushNotifier) sendReadingReminder(sub models.PushSubscription) {
	due, err := n.consumptionRepo.GetMetersDueForReminder(sub.UserID, readingReminderStaleDays, readingReminderCooldownDays)
	if err != nil || len(due) == 0 {
		return
	}

	ids := make([]string, 0, len(due))
	names := make([]string, 0, len(due))
	for _, m := range due {
		ids = append(ids, m.ID)
		names = append(names, m.Name)
	}

	say := i18n.In(sub.Language)
	body := say("%s wurde seit über einem Monat nicht abgelesen. Jetzt Zählerstand erfassen?", names[0])
	if len(due) > 1 {
		body = say("%d Zähler warten auf eine Ablesung: %s.", len(due), strings.Join(names, ", "))
	}

	payload := NotificationPayload{
		Title: say("📋 Ablese-Erinnerung"),
		Body:  body,
		Icon:  "/icon-192.png",
		Url:   "/verbrauch",
		TTL:   pushKeepReminder,
	}
	if err := n.sendPush(sub.Endpoint, sub.P256DH, sub.Auth, payload); err != nil {
		log.Printf("reading reminder push failed user=%s: %v", sub.UserID, err)
		return
	}
	_ = n.consumptionRepo.MarkReminderSent(ids)
}

// SendNotificationToUser sends a push notification to all subscriptions of a user
func (n *PushNotifier) SendNotificationToUser(userID string, payload NotificationPayload) error {
	subs, err := n.pushRepo.GetByUser(userID)
	if err != nil {
		return err
	}

	for _, sub := range subs {
		if !sub.Enabled {
			continue
		}
		if err := n.sendPush(sub.Endpoint, sub.P256DH, sub.Auth, payload); err != nil {
			log.Printf("Failed to send push to subscription %s: %v", sub.ID, err)
		}
	}
	return nil
}

// pushStatusError is a push service's answer outside 2xx.
type pushStatusError struct {
	code int
	body string
}

func (e *pushStatusError) Error() string {
	return fmt.Sprintf("push http %d: %s", e.code, e.body)
}

// pushGone reports whether the push service says the subscription no longer
// exists: 410 Gone, or 404 from services that answer so for unknown ones.
func pushGone(err error) bool {
	var se *pushStatusError
	return errors.As(err, &se) && (se.code == http.StatusGone || se.code == http.StatusNotFound)
}

// sendPush delivers one notification. A subscription the push service
// reports as gone is deleted, before it was tried again at every tick.
func (n *PushNotifier) sendPush(endpoint, p256dh, auth string, payload NotificationPayload) error {
	var err error
	installation := models.AppInstallation(endpoint)
	device, apple := models.ParseAppleDevice(endpoint)
	switch {
	case !n.canSend(endpoint):
		// Without the keys nothing leaves the server
	case n.sendFn != nil:
		err = n.sendFn(endpoint, p256dh, auth, payload)
	case installation != "":
		err = n.fcm.send(installation, p256dh, auth, payload)
	case apple:
		err = n.apns.send(device, p256dh, auth, payload)
	default:
		err = n.postWebPush(endpoint, p256dh, auth, payload)
	}
	if pushGone(err) && n.pushRepo != nil {
		if delErr := n.pushRepo.DeleteGone(endpoint); delErr != nil {
			log.Printf("push: delete gone subscription: %v", delErr)
		} else {
			log.Printf("push: removed a subscription the push service no longer knows")
		}
	}
	return err
}

// defaultPushSubject tells the push services whom to ask about our messages.
// VAPID_SUBJECT replaces it. Never empty: Apple refuses messages without one.
const defaultPushSubject = "https://superapp-io32.onrender.com"

// canSend reports whether the server has the keys for this kind of device.
func (n *PushNotifier) canSend(endpoint string) bool {
	if n.sendFn != nil {
		return true
	}
	if models.AppInstallation(endpoint) != "" {
		return n.fcm != nil
	}
	if _, apple := models.ParseAppleDevice(endpoint); apple {
		return n.apns != nil
	}
	return os.Getenv("VAPID_PUBLIC_KEY") != "" && os.Getenv("VAPID_PRIVATE_KEY") != ""
}

func (n *PushNotifier) postWebPush(endpoint, p256dh, auth string, payload NotificationPayload) error {
	pub := os.Getenv("VAPID_PUBLIC_KEY")
	priv := os.Getenv("VAPID_PRIVATE_KEY")
	subject := os.Getenv("VAPID_SUBJECT")
	if subject == "" {
		subject = defaultPushSubject
	}
	// Subscribe rejects other addresses; this also covers rows stored before.
	if !models.IsAllowedPushEndpoint(endpoint) {
		return fmt.Errorf("web push: endpoint is not a known push service")
	}

	sub := &webpush.Subscription{
		Endpoint: endpoint,
		Keys: webpush.Keys{
			P256dh: p256dh,
			Auth:   auth,
		},
	}

	b, _ := json.Marshal(payload)

	urgency := webpush.UrgencyNormal
	if payload.Urgent {
		urgency = webpush.UrgencyHigh
	}
	resp, err := webpush.SendNotification(b, sub, &webpush.Options{
		HTTPClient:      webPushClient,
		Subscriber:      subject,
		VAPIDPublicKey:  pub,
		VAPIDPrivateKey: priv,
		TTL:             payload.keepSeconds(),
		Topic:           payload.topic(),
		Urgency:         urgency,
	})
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return &pushStatusError{code: resp.StatusCode, body: string(body)}
	}
	return nil
}

// webPushClient bounds every push request: without it webpush-go uses a
// client without timeout, and one push service that never answers would
// stall the scheduler goroutine for every user. Push services answer
// directly, a redirect is not followed.
var webPushClient = &http.Client{
	Timeout: 15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}
