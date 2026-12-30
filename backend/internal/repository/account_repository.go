package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"slices"

	"github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"
)

// AccountRepository removes what belongs to an account when it is deleted.
type AccountRepository struct {
	db *sqlx.DB
}

func NewAccountRepository(db *sqlx.DB) *AccountRepository { return &AccountRepository{db: db} }

type accountAction int

const (
	eraseRow   accountAction = iota // the row goes
	blankID                         // the row belongs to others too, the account is taken out of it
	nullID                          // the same for columns that are empty as NULL
	leaveThere                      // stays, with the reason next to it
)

type accountColumn struct {
	table, column string
	action        accountAction
}

// accountColumns names every column that holds the ID of an account, and what
// happens to it. TestAccountColumnsCoverSchema fails for a new column that is
// missing here. Crew, the finance plan and shared shopping lists hand things
// over first (CrewRepository.DeleteUserData, FinancePlanRepository.DeleteUserData,
// handOverLists), for them this is the rest.
var accountColumns = []accountColumn{
	// Weather, push and widget
	{"favorites", "user_id", eraseRow},
	{"favorites_sort_settings", "user_id", eraseRow},
	{"weather_consensus_weights", "user_id", eraseRow},
	{"weather_widget_tokens", "user_id", eraseRow},
	{"push_subscriptions", "user_id", eraseRow},
	{"push_preferences", "user_id", eraseRow},
	{"push_alerts_sent", "user_id", eraseRow},

	{"consumption_readings", "user_id", eraseRow},
	{"consumption_meter_prices", "user_id", eraseRow},
	{"consumption_meters", "user_id", eraseRow},
	{"consumption_locations", "user_id", eraseRow},

	{"user_courses", "user_id", eraseRow},
	{"forex_favorites", "user_id", eraseRow},
	{"forex_selection", "user_id", eraseRow},
	{"forex_prefs", "user_id", eraseRow},

	{"shopping_list_shares", "user_id", eraseRow},
	{"shopping_list_shares", "invited_by", blankID},
	{"shopping_lists", "owner_id", eraseRow},
	{"shopping_list_items", "user_id", eraseRow}, // only set on the list without a name
	{"shopping_list_items", "created_by", nullID},
	{"shopping_purchase_events", "owner_user_id", eraseRow},
	{"shopping_purchase_events", "purchased_by", blankID},
	{"shopping_trips", "user_id", eraseRow},
	{"shopping_templates", "created_by", blankID},
	{"shopping_notifications", "user_id", eraseRow},

	{"finance_plan_members", "user_id", eraseRow},
	{"finance_plan_reminders", "user_id", eraseRow},
	{"finance_plan_keys", "user_id", eraseRow},
	{"finance_plan_versions", "saved_by", nullID},
	{"finance_plans", "data_updated_by", nullID},
	{"finance_plans", "created_by", blankID},

	{"crew_members", "user_id", eraseRow},
	{"crew_server_members", "user_id", eraseRow},
	{"crew_mentions", "user_id", eraseRow},
	{"crew_reactions", "user_id", eraseRow},
	{"crew_memories", "by_id", eraseRow},
	{"crew_skills", "by_id", blankID}, // an accepted skill belongs to the channel
	{"crew_jobs", "created_by", eraseRow},
	{"crew_runs", "asked_by", blankID}, // what the agents cost stays countable
	{"crew_runs", "payer", blankID},
	{"crew_avatars", "created_by", blankID}, // a channel may still use the picture
	{"crew_agents", "owner_id", eraseRow},
	{"crew_server_ai", "owner_id", eraseRow},
	{"crew_server_invites", "user_id", eraseRow},
	{"crew_server_invites", "by_id", eraseRow},
	{"crew_servers", "invite_by", blankID},
	{"crew_requests", "from_id", eraseRow},
	{"crew_requests", "to_id", eraseRow},
	{"crew_reports", "reporter_id", blankID}, // the report still has to be looked at
	{"crew_reports", "target_id", eraseRow},
	{"ai_consents", "user_id", eraseRow},
	{"crew_filters", "user_id", eraseRow},
	{"crew_typing_off", "user_id", eraseRow},
	{"crew_receipts_off", "user_id", eraseRow},
	{"crew_call_people", "user_id", eraseRow},
	{"crew_calls", "caller_id", blankID},       // the line stays with the others, like the one about joining
	{"crew_identities", "user_id", leaveThere}, // public keys for somebody who keeps an encrypted conversation, see forgetKeys
	{"account_keys", "user_id", eraseRow},
	{"crew_blocks", "user_id", eraseRow},
	{"crew_blocks", "blocked_id", eraseRow},
	{"crew_channels", "owner_id", blankID},
	{"crew_channels", "key_ok_for", blankID},
	{"crew_images", "uploader_id", leaveThere}, // gone by then, together with their files
	{"crew_messages", "author_id", leaveThere}, // emptied by then, devices still have to learn that they are gone
	{"crew_channels", "pair", leaveThere},      // the other person keeps the conversation, nobody can look the ID up anymore

	{"user_invites", "created_by", nullID},
	{"user_invite_uses", "user_id", eraseRow},
	{"module_usage_logs", "user_id", eraseRow},
}

// Erase removes the account with everything that is left of it. Whatever Crew
// and the finance plan have to hand over must have happened before. The account
// itself goes last: if something fails, it is still there to try again, and all
// steps can be repeated.
func (r *AccountRepository) Erase(userID string) error {
	if userID == "" {
		return errors.New("erase account: no id")
	}
	if err := r.handOverLists(userID); err != nil {
		return err
	}
	if err := r.eraseKnown(userID); err != nil {
		return err
	}
	r.eraseRetired(userID)
	if _, err := r.db.Exec(`DELETE FROM users WHERE id = ?`, userID); err != nil {
		return fmt.Errorf("erase account: %w", err)
	}
	// A request that was under way may have written something in between
	if err := r.eraseKnown(userID); err != nil {
		log.Printf("[Account] second pass: %v", err)
	}
	return nil
}

func (r *AccountRepository) eraseKnown(userID string) error {
	if _, err := r.db.Exec(`DELETE FROM shopping_templates WHERE scope = ?`, "default:"+userID); err != nil {
		return fmt.Errorf("erase account: %w", err)
	}
	for _, c := range accountColumns {
		var query string
		switch c.action {
		case eraseRow:
			query = `DELETE FROM ` + c.table + ` WHERE ` + c.column + ` = ?`
		case blankID:
			query = `UPDATE ` + c.table + ` SET ` + c.column + ` = '' WHERE ` + c.column + ` = ?`
		case nullID:
			query = `UPDATE ` + c.table + ` SET ` + c.column + ` = NULL WHERE ` + c.column + ` = ?`
		default:
			continue
		}
		if _, err := r.db.Exec(query, userID); err != nil && !noSuchTable(err) {
			return fmt.Errorf("erase account: %s.%s: %w", c.table, c.column, err)
		}
	}
	return nil
}

// noSuchTable is true for a table this database never had. The one of the
// favorites is older than EnsureSchema and not created anywhere.
func noSuchTable(err error) bool {
	var answer *mysql.MySQLError
	return errors.As(err, &answer) && answer.Number == 1146
}

// eraseRetired clears the tables of modules that no longer exist. They are still
// in the database and hold journals, tasks or budgets, but no code knows them.
// A failure is only logged: nobody should be stuck with an account because of a
// table nobody uses.
func (r *AccountRepository) eraseRetired(userID string) {
	found := []struct {
		Table  string `db:"t"`
		Column string `db:"c"`
	}{}
	err := r.db.Select(&found, `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c FROM information_schema.COLUMNS c
		JOIN information_schema.TABLES x ON x.TABLE_SCHEMA = c.TABLE_SCHEMA AND x.TABLE_NAME = c.TABLE_NAME AND x.TABLE_TYPE = 'BASE TABLE'
		WHERE c.TABLE_SCHEMA = DATABASE() AND c.DATA_TYPE IN ('char', 'varchar') AND c.COLUMN_NAME IN ('user_id', 'owner_user_id', 'partner_user_id', 'created_by', 'updated_by')
		ORDER BY c.COLUMN_NAME IN ('created_by', 'updated_by'), c.TABLE_NAME`)
	if err != nil {
		log.Printf("[Account] retired tables: %v", err)
		return
	}
	for _, f := range found {
		if slices.ContainsFunc(accountColumns, func(c accountColumn) bool { return c.table == f.Table }) {
			continue
		}
		query := "DELETE FROM `" + f.Table + "` WHERE `" + f.Column + "` = ?"
		if f.Column == "created_by" || f.Column == "updated_by" { // shared once, the others may still have rows in it
			query = "UPDATE `" + f.Table + "` SET " + f.Column + " = '' WHERE " + f.Column + " = ?"
		}
		if _, err := r.db.Exec(query, userID); err != nil {
			log.Printf("[Account] retired table %s: %v", f.Table, err)
		}
	}
}

// handOverLists gives shared shopping lists to whoever has been on them the
// longest. Lists nobody else uses go with everything on them.
func (r *AccountRepository) handOverLists(userID string) error {
	lists := []string{}
	if err := r.db.Select(&lists, `SELECT id FROM shopping_lists WHERE owner_id = ?`, userID); err != nil {
		return fmt.Errorf("erase account: lists: %w", err)
	}
	for _, id := range lists {
		if err := r.handOverList(id, userID); err != nil {
			return fmt.Errorf("erase account: list: %w", err)
		}
	}
	return nil
}

func (r *AccountRepository) handOverList(listID, userID string) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var heir string
	err = tx.Get(&heir, `SELECT s.user_id FROM shopping_list_shares s JOIN users u ON u.id = s.user_id
		WHERE s.list_id = ? AND s.user_id <> ? ORDER BY s.created_at, s.user_id LIMIT 1`, listID, userID)
	queries := []string{
		`UPDATE shopping_lists SET owner_id = ? WHERE id = ?`,
		`DELETE FROM shopping_list_shares WHERE user_id = ? AND list_id = ?`,
	}
	args := []any{heir, listID}
	if errors.Is(err, sql.ErrNoRows) {
		queries, args = []string{
			`DELETE FROM shopping_list_items WHERE list_id = ?`,
			`DELETE FROM shopping_purchase_events WHERE list_id = ?`,
			`DELETE FROM shopping_list_shares WHERE list_id = ?`,
			`DELETE FROM shopping_trips WHERE scope = ?`,
			`DELETE FROM shopping_templates WHERE scope = ?`,
			`DELETE FROM shopping_lists WHERE id = ?`,
		}, []any{listID}
	} else if err != nil {
		return err
	}
	for _, query := range queries {
		if _, err := tx.Exec(query, args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// OnlyAdmin says whether nobody could run the app anymore without this account.
func (r *AccountRepository) OnlyAdmin(userID string) (bool, error) {
	var others int
	if err := r.db.Get(&others, `SELECT COUNT(*) FROM users WHERE is_admin = TRUE AND id <> ?`, userID); err != nil {
		return false, fmt.Errorf("count admins: %w", err)
	}
	return others == 0, nil
}
