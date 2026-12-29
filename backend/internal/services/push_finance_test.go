package services

import (
	"sort"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

type fakeFinanceReminders struct {
	rows   map[string]models.FinanceReminder
	marked map[string]string
}

func (f *fakeFinanceReminders) RemindersForUsers(userIDs []string) (map[string]models.FinanceReminder, error) {
	out := map[string]models.FinanceReminder{}
	for _, id := range userIDs {
		if r, ok := f.rows[id]; ok && r.Enabled {
			out[id] = r
		}
	}
	return out, nil
}

func (f *fakeFinanceReminders) MarkReminderSent(userID, month string) error {
	f.marked[userID] = month
	r := f.rows[userID]
	r.SentMonth = month
	f.rows[userID] = r
	return nil
}

func TestFinanceRemindersGoOutOnceOnTheirDay(t *testing.T) {
	now := time.Now().UTC()
	clock := now.Format("15:04")
	sub := func(user, endpoint string) models.PushSubscription {
		return models.PushSubscription{ID: endpoint, UserID: user, Endpoint: endpoint, TimeZone: "UTC", Enabled: true}
	}
	store := &fakePushStore{subs: []models.PushSubscription{
		sub("due", "due-phone"), sub("due", "due-laptop"), sub("other-day", "other"), sub("off", "off"), sub("none", "none"),
	}}
	otherDay := now.Day()%28 + 1
	reminders := &fakeFinanceReminders{
		rows: map[string]models.FinanceReminder{
			"due":       {UserID: "due", Enabled: true, Day: now.Day(), At: clock},
			"other-day": {UserID: "other-day", Enabled: true, Day: otherDay, At: clock},
			"off":       {UserID: "off", Enabled: false, Day: now.Day(), At: clock},
		},
		marked: map[string]string{},
	}
	if now.Day() > models.FinanceReminderMaxDay {
		t.Skip("today is past the last day a reminder can have")
	}

	var reached []string
	n := &PushNotifier{pushRepo: store, financeRemind: reminders, sendFn: func(endpoint, _, _ string, payload NotificationPayload) error {
		if payload.Url != "/finanzplan#monatsabschluss" {
			t.Errorf("url = %q", payload.Url)
		}
		reached = append(reached, endpoint)
		return nil
	}}
	n.checkFinanceReminders(store.subs, []string{"due", "other-day", "off", "none"})
	sort.Strings(reached)
	if want := []string{"due-laptop", "due-phone"}; len(reached) != 2 || reached[0] != want[0] || reached[1] != want[1] {
		t.Fatalf("reached %v, want %v", reached, want)
	}
	if reminders.marked["due"] != now.Format("2006-01") || len(reminders.marked) != 1 {
		t.Fatalf("marked %v", reminders.marked)
	}

	// The next tick (or a restart) sends nothing again this month
	reached = nil
	n.checkFinanceReminders(store.subs, []string{"due", "other-day", "off", "none"})
	if len(reached) != 0 {
		t.Fatalf("sent twice: %v", reached)
	}
}
