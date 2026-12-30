package api

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

// Reports: anybody can put a message or a person in front of the operator, who
// decides. Both sides learn what came of it, nobody who has reported it.

const (
	crewReportsTick = time.Hour
	// Hour of the day, in German time, in which the operator is reminded of what is open
	crewReportsReminder = 10

	// What can be deleted along with a message, see AdminSettleReport
	crewWholeChannel = "channel"
	crewWholeServer  = "server"
)

// Report: POST /api/crew/reports
func (h *CrewHandler) Report(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		MessageID int64  `json:"message_id"`
		RequestID string `json:"request_id"`
		UserID    string `json:"user_id"`
		Reason    string `json:"reason"`
		Note      string `json:"note"`
		// Of an encrypted message: its text and what proves it
		Text  string `json:"text"`
		Files string `json:"files"`
		Key   string `json:"key"`
	}
	if !crewBind(c, &input) {
		return
	}
	note, fits := crewReportText(input.Note)
	switch {
	case !models.IsCrewReportReason(input.Reason):
		fail(c, http.StatusBadRequest, "Bitte wähle einen Grund")
		return
	case !fits:
		fail(c, http.StatusBadRequest, "Die Beschreibung ist zu lang (höchstens 500 Zeichen)")
		return
	case input.Reason == "other" && note == "":
		fail(c, http.StatusBadRequest, "Bitte beschreibe kurz, worum es geht")
		return
	}
	err := h.repo.Report(repository.CrewReportDraft{ReporterID: user.ID, MessageID: input.MessageID, RequestID: input.RequestID, PersonID: input.UserID, Reason: input.Reason, Note: note, Text: input.Text, Files: input.Files, Key: input.Key})
	if err != nil {
		crewFail(c, err)
		return
	}
	h.tellOperator()
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func crewReportText(text string) (string, bool) {
	clean, fits := models.CleanCrewBody(strings.TrimSpace(text))
	return clean, fits && len([]rune(clean)) <= models.CrewMaxReportNote
}

// tellOperator brings the number at the settings up to date and sends a push
// message. It says nothing about the content, that stays in the app.
func (h *CrewHandler) tellOperator() {
	if id := h.operator(); id != "" {
		h.hub.ToUsers([]string{id}, crewEvent{Type: "sync"})
		h.pusher.AnnounceReport(id)
	}
}

func (h *CrewHandler) operator() string {
	operator, err := h.users.GetUserByUsername(models.SuperadminName())
	if err != nil || operator == nil || !operator.IsSuperadmin() {
		log.Printf("crew: reports wait, but there is no superadmin to tell: %v", err)
		return ""
	}
	return operator.ID
}

// Reports: GET /api/crew/reports
func (h *CrewHandler) Reports(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	mine, err := h.repo.ReportsBy(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	about, err := h.repo.ReportsAbout(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"mine": mine, "about": about})
}

// SeeReports: POST /api/crew/reports/seen
func (h *CrewHandler) SeeReports(c *gin.Context) {
	if user, ok := crewUser(c); ok {
		h.safetyDone(c, user, h.repo.SeeReports(user.ID))
	}
}

// Lockout tells somebody who was locked out why. It is the one question of Crew
// that is open without the module.
// GET /api/crew/lockout
func (h *CrewHandler) Lockout(c *gin.Context) {
	value, _ := c.Get("user")
	user, ok := value.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}
	about, err := h.repo.ReportsAbout(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	if !user.ModulePermissions.Crew {
		for _, report := range about {
			if report.Decision == models.CrewDecisionLocked || report.Decision == models.CrewDecisionBoth {
				c.JSON(http.StatusOK, gin.H{"locked": true, "reason": report.Reason, "quote": report.Quote, "at": report.DecidedAt})
				return
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{"locked": false})
}

// ---- For the superadmin

// AdminReports: GET /api/crew/admin/reports
func (h *CrewHandler) AdminReports(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	open, settled, err := h.repo.Cases()
	if err != nil {
		crewFail(c, err)
		return
	}
	locked := map[string]bool{}
	for _, list := range [][]models.CrewReportCase{open, settled} {
		for i := range list {
			id := list[i].TargetID
			if _, known := locked[id]; !known && list[i].TargetKind == models.CrewAuthorUser {
				person, err := h.users.GetUserByID(id)
				if err != nil {
					crewFail(c, err)
					return
				}
				locked[id] = person != nil && !person.ModulePermissions.Crew
			}
			list[i].Locked = locked[id]
		}
	}
	c.JSON(http.StatusOK, gin.H{"open": open, "settled": settled})
}

// AdminSettleReport: PUT /api/crew/admin/reports/:id
func (h *CrewHandler) AdminSettleReport(c *gin.Context) {
	admin, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	var input struct {
		Remove bool `json:"remove"`
		// Whole takes the place the message is in along: "channel", "server" or nothing
		Whole  string `json:"whole"`
		Lock   bool   `json:"lock"`
		Answer string `json:"answer"`
	}
	if !crewBind(c, &input) {
		return
	}
	if input.Whole != "" && input.Whole != crewWholeChannel && input.Whole != crewWholeServer {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	answer, fits := crewReportText(input.Answer)
	if !fits {
		fail(c, http.StatusBadRequest, "Die Antwort ist zu lang (höchstens 500 Zeichen)")
		return
	}
	report, err := h.repo.Case(c.Param("id"))
	if err == nil && report.DecidedAt.Valid {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	remove := (input.Remove || input.Whole != "") && report.Kind == models.CrewReportMessage
	if input.Lock {
		if err := h.lockOut(report, admin); err != nil {
			crewFail(c, err)
			return
		}
	}
	if remove && input.Whole != "" {
		if err := h.removePlace(report, input.Whole == crewWholeServer); err != nil && !errors.Is(err, repository.ErrCrewNotFound) { // its owner was faster
			crewFail(c, err)
			return
		}
	} else if remove && !report.Gone {
		sent, err := h.repo.ModerateMessage(report.MessageID, admin.ID)
		if err == nil {
			h.keeper.Wake()
			h.announce(sent)
			h.sync(sent.Channel.ID)
		} else if !errors.Is(err, repository.ErrCrewNotFound) { // its author was faster
			crewFail(c, err)
			return
		}
	}
	decision := models.CrewDecisionOf(remove, input.Lock)
	reporters, err := h.repo.Settle(report, decision, answer)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{admin.ID}, crewEvent{Type: "sync"})
	h.settled(reporters, decision)
	if report.TargetKind == models.CrewAuthorUser && decision != models.CrewDecisionNone {
		h.hub.ToUsers([]string{report.TargetID}, crewEvent{Type: "sync"})
		h.pusher.AnnounceConsequence(report.TargetID, decision)
	}
	if input.Lock {
		h.hub.Dismiss(report.TargetID)
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "decision": decision})
}

// settled tells those who have reported something what became of it.
func (h *CrewHandler) settled(reporters []string, decision string) {
	h.hub.ToUsers(reporters, crewEvent{Type: "sync"})
	for _, id := range reporters {
		if id != "" { // whoever it was has deleted their account
			h.pusher.AnnounceSettled(id, decision)
		}
	}
}

// removePlace deletes the channel or the server a report comes from, for everybody.
func (h *CrewHandler) removePlace(report models.CrewReportCase, wholeServer bool) error {
	members, err := h.repo.MemberIDs(report.ChannelID)
	if err != nil {
		return err
	}
	if wholeServer {
		access, err := h.repo.Whole(report.ChannelID)
		if err != nil {
			return err
		}
		if members, err = h.repo.ServerMemberIDs(access.Channel.ServerID); err != nil {
			return err
		}
	}
	place, err := h.repo.ModeratePlace(report, wholeServer)
	if err != nil {
		return err
	}
	if wholeServer {
		h.serverGone(place.ServerID, members, place.Channels)
	} else {
		h.channelGone(report.ChannelID, members)
	}
	h.settled(place.Reporters, models.CrewDecisionRemoved)
	return nil
}

// lockOut takes Crew away from somebody. The rest of the app stays, and an admin
// can give it back in the list of users.
func (h *CrewHandler) lockOut(report models.CrewReportCase, admin *models.User) error {
	if report.TargetKind != models.CrewAuthorUser || report.TargetID == admin.ID {
		return repository.ErrCrewForbidden
	}
	person, err := h.users.GetUserByID(report.TargetID)
	if err != nil {
		return err
	}
	if person == nil {
		return repository.ErrCrewNotFound
	}
	permissions := person.ModulePermissions
	permissions.Crew = false
	h.engine.StopFor(person.ID)
	return h.users.SetModulePermissions(person.ID, permissions)
}

// StartReportWatch forgets settled reports after a while and reminds the
// operator once a day of those that are open.
func (h *CrewHandler) StartReportWatch(ctx context.Context) {
	safe.Go("crew reports", func() {
		ticker := time.NewTicker(crewReportsTick)
		defer ticker.Stop()
		for {
			safe.Func("crew reports", func() { h.watchReports(time.Now()) })
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}

func (h *CrewHandler) watchReports(now time.Time) {
	if err := h.repo.SweepReports(now.AddDate(0, 0, -models.CrewReportKeepDays)); err != nil {
		log.Printf("crew: %v", err)
	}
	if now.In(models.CrewZone()).Hour() != crewReportsReminder {
		return
	}
	open, err := h.repo.OpenReports()
	if err != nil {
		log.Printf("crew: %v", err)
	} else if open > 0 {
		if id := h.operator(); id != "" {
			h.pusher.RemindReports(id, open)
		}
	}
}
