package models

import (
	"database/sql"
	"encoding/json"
	"reflect"
	"strings"
	"time"
)

// Invite is an admin-created invitation link that grants a fixed set of modules
type Invite struct {
	ID                   string            `json:"id" db:"id"`
	Label                string            `json:"label" db:"label"`
	ModulePermissions    ModulePermissions `json:"module_permissions" db:"-"`
	ModulePermissionsRaw sql.NullString    `json:"-" db:"module_permissions"`
	MaxUses              int               `json:"max_uses" db:"max_uses"`
	UseCount             int               `json:"use_count" db:"use_count"`
	ExpiresAt            NullTime          `json:"expires_at" db:"expires_at"`
	RevokedAt            NullTime          `json:"revoked_at" db:"revoked_at"`
	CreatedBy            string            `json:"created_by" db:"created_by"`
	CreatedAt            time.Time         `json:"created_at" db:"created_at"`
	// Status is computed in SQL: "active" | "expired" | "used_up" | "revoked"
	Status string      `json:"status" db:"status"`
	UsedBy []InviteUse `json:"used_by" db:"-"`
}

// InviteUse records a registration via an invite
type InviteUse struct {
	InviteID string    `json:"-" db:"invite_id"`
	UserID   string    `json:"user_id" db:"user_id"`
	Username string    `json:"username" db:"username"`
	UsedAt   time.Time `json:"used_at" db:"used_at"`
}

// ParseModulePermissions decodes the raw JSON; invalid/missing data grants nothing
func (i *Invite) ParseModulePermissions() {
	i.ModulePermissions = ModulePermissions{}
	if i.ModulePermissionsRaw.Valid && i.ModulePermissionsRaw.String != "" {
		_ = json.Unmarshal([]byte(i.ModulePermissionsRaw.String), &i.ModulePermissions)
	}
}

// ModuleKeys returns the JSON keys of all modules that are true, in struct order.
// Derived via reflection so that new modules are picked up automatically.
func (p ModulePermissions) ModuleKeys() []string {
	v := reflect.ValueOf(p)
	t := v.Type()
	keys := make([]string, 0, t.NumField())
	for i := 0; i < t.NumField(); i++ {
		if v.Field(i).Kind() != reflect.Bool || !v.Field(i).Bool() {
			continue
		}
		name, _, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
		if name != "" && name != "-" {
			keys = append(keys, name)
		}
	}
	return keys
}

// InviteEnabledModules builds enabled_modules for an invited user: invited modules follow
// the user's selection, all other modules stay true so that modules the admin unlocks later
// become effective immediately (effective = permissions && enabled).
func InviteEnabledModules(invited, selected ModulePermissions) ModulePermissions {
	return EnabledWithin(invited, selected)
}

// EnabledWithin keeps the user's choice for the modules they may use and switches every
// other module on. enabled_modules is only a preference: access is permissions && enabled,
// so a module the admin unlocks later shows up at once instead of arriving switched off.
// Reflection, like ModuleKeys, so that a new module needs no change here.
func EnabledWithin(allowed, selected ModulePermissions) ModulePermissions {
	var out ModulePermissions
	a, s, o := reflect.ValueOf(allowed), reflect.ValueOf(selected), reflect.ValueOf(&out).Elem()
	for i := 0; i < o.NumField(); i++ {
		if o.Field(i).Kind() != reflect.Bool {
			continue
		}
		o.Field(i).SetBool(!a.Field(i).Bool() || s.Field(i).Bool())
	}
	return out
}
