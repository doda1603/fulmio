package models

import (
	"strings"
	"sync/atomic"
)

// superadminName is the one account from the SUPERADMIN environment variable.
var superadminName atomic.Pointer[string]

// SetSuperadmin names the superadmin account. The right comes from the server
// settings only, nobody can hand it out in the app.
func SetSuperadmin(username string) {
	name := strings.TrimSpace(username)
	superadminName.Store(&name)
}

// SuperadminName is the name from the server settings, empty without one.
func SuperadminName() string {
	if name := superadminName.Load(); name != nil {
		return *name
	}
	return ""
}

// IsSuperadmin reports whether the account runs the app: it decides about reports
// in Crew and sets the limits. It reads nothing there that was not reported to it.
// It has to be an admin as well: if the account were deleted and somebody
// registered its name again, the name alone would be enough.
func (u *User) IsSuperadmin() bool {
	name := superadminName.Load()
	return u != nil && u.IsAdmin && name != nil && *name != "" && strings.EqualFold(*name, u.Username)
}
