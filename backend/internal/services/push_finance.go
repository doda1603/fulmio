package services

import (
	"log"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// financeReminderStore is the part of the finance plan repository the notifier needs.
type financeReminderStore interface {
	RemindersForUsers(userIDs []string) (map[string]models.FinanceReminder, error)
	MarkReminderSent(userID, month string) error
}

// SetFinanceReminders connects the notifier to the monthly Finanzplan
// reminders. Without it none goes out.
func (n *PushNotifier) SetFinanceReminders(store financeReminderStore) {
	n.financeRemind = store
}

// financeReminderPayload names no month and no number: the plan is encrypted,
// the server knows nothing of it. The page opens the Monatsabschluss itself.
func financeReminderPayload(say i18n.Say) NotificationPayload {
	return NotificationPayload{
		Title: say("Monatsabschluss im Finanzplan"),
		Body:  say("Kontostände eintragen, Ausgaben aus den Töpfen buchen und sehen, wie der Monat gegenüber dem Plan lief."),
		Icon:  "/icon-192.png",
		Url:   "/finanzplan#monatsabschluss",
		TTL:   pushKeepReminder,
	}
}

// checkFinanceReminders sends the monthly reminder on the user's day and time
// (time zone of the first device). Quiet hours do not apply, the user picked the time.
func (n *PushNotifier) checkFinanceReminders(subs []models.PushSubscription, userIDs []string) {
	if n.financeRemind == nil || len(userIDs) == 0 {
		return
	}
	reminders, err := n.financeRemind.RemindersForUsers(userIDs)
	if err != nil {
		log.Printf("finance reminder: %v", err)
		return
	}
	if len(reminders) == 0 {
		return
	}
	for _, devices := range subsByUser(subs) {
		userID := devices[0].UserID
		rem, ok := reminders[userID]
		local := localTime(devices[0])
		if !ok || !rem.Due(local) {
			continue
		}
		// Marked before sending: a failing push service must not mean a try every minute.
		if err := n.financeRemind.MarkReminderSent(userID, local.Format("2006-01")); err != nil {
			log.Printf("finance reminder user=%s: %v", userID, err)
			continue
		}
		if !n.userHasFinancePlan(userID) {
			continue
		}
		n.sendToDevices(devices, financeReminderPayload(sayFor(devices)), "finance reminder")
	}
}

// userHasFinancePlan checks the module right, only for users about to get a reminder.
func (n *PushNotifier) userHasFinancePlan(userID string) bool {
	if n.userRepo == nil {
		return true
	}
	user, err := n.userRepo.GetUserByID(userID)
	if err != nil || user == nil {
		return false
	}
	return user.EffectiveModules().FinancePlan
}
