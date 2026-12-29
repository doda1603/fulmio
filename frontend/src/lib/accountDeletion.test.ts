import { describe, expect, it } from 'vitest';
import { lossesFor } from './accountDeletion';
import type { ModulePermissions, User } from './authService';

const user = (permissions: Partial<ModulePermissions>, enabled: Partial<ModulePermissions> = {}): User => ({
	id: 'u',
	username: 'u',
	module_permissions: permissions as ModulePermissions,
	enabled_modules: enabled as ModulePermissions
});
const titles = (who: User | null) => lossesFor(who).map((loss) => loss.title);

describe('lossesFor', () => {
	it('nennt ohne Konto alles', () => {
		expect(titles(null)).toEqual(['Crew', 'Einkaufsliste', 'Finanzplan', 'Verbrauchstracker', 'Alles Übrige']);
	});

	it('lässt Module weg, die es für das Konto nie gab', () => {
		expect(titles(user({ crew: false, finance_plan: false, consumption_tracker: false }))).toEqual(['Einkaufsliste', 'Alles Übrige']);
	});

	it('nennt ein abgewähltes Modul trotzdem, denn seine Daten sind noch da', () => {
		expect(titles(user({ consumption_tracker: true }, { consumption_tracker: false }))).toContain('Verbrauchstracker');
	});
});
