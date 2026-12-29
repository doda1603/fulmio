package models

import (
	"reflect"
	"testing"
)

func TestModuleKeys(t *testing.T) {
	p := ModulePermissions{Weather: true, ShoppingList: true, ConsumptionTracker: true}
	got := p.ModuleKeys()
	want := []string{"weather", "shopping_list", "consumption_tracker"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ModuleKeys() = %v, want %v", got, want)
	}
	all := allModulesEnabled().ModuleKeys()
	if len(all) != reflect.TypeOf(ModulePermissions{}).NumField() || all[0] != "weather" || all[len(all)-1] != "crew" {
		t.Errorf("ModuleKeys() for all modules = %v", all)
	}
	if keys := (ModulePermissions{}).ModuleKeys(); len(keys) != 0 {
		t.Errorf("empty permissions should have no keys, got %v", keys)
	}
}

func TestInviteEnabledModules(t *testing.T) {
	invited := ModulePermissions{Weather: true, Courses: true}
	selected := ModulePermissions{Weather: true, Courses: false, Forex: false}
	got := InviteEnabledModules(invited, selected)

	if !got.Weather {
		t.Error("invited + selected module must be enabled")
	}
	if got.Courses {
		t.Error("invited but deselected module must be disabled")
	}
	if !got.Forex || !got.FinancePlan || !got.Crew {
		t.Error("not invited modules must stay enabled so later admin grants take effect")
	}

	u := User{ModulePermissions: invited, EnabledModules: got}
	eff := u.EffectiveModules()
	if eff.Forex || eff.Courses || !eff.Weather {
		t.Errorf("unexpected effective modules: %+v", eff)
	}
	u.ModulePermissions.Forex = true
	if !u.EffectiveModules().Forex {
		t.Error("module granted later by admin must become effective immediately")
	}
}

func TestEnabledWithin(t *testing.T) {
	allowed := ModulePermissions{Weather: true, FinancePlan: true}
	selected := ModulePermissions{Weather: false, FinancePlan: true, Crew: false}
	got := EnabledWithin(allowed, selected)

	v, a, s := reflect.ValueOf(got), reflect.ValueOf(allowed), reflect.ValueOf(selected)
	for i := 0; i < v.NumField(); i++ {
		name := v.Type().Field(i).Name
		want := !a.Field(i).Bool() || s.Field(i).Bool()
		if v.Field(i).Bool() != want {
			t.Errorf("%s = %v, want %v", name, v.Field(i).Bool(), want)
		}
	}
	if got.Weather || !got.FinancePlan || !got.Crew {
		t.Errorf("unexpected selection: %+v", got)
	}

	// Unlocking Crew later makes it effective without a new selection.
	u := User{ModulePermissions: allowed, EnabledModules: got}
	u.ModulePermissions.Crew = true
	if !u.EffectiveModules().Crew || u.EffectiveModules().Weather {
		t.Errorf("effective after unlock = %+v", u.EffectiveModules())
	}
}
