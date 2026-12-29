import type { ModulePermissions, User } from './authService';
import type { IconName } from './icons/glyphs';

/** What the page about deleting an account says. The server decides it in account_repository.go. */
export interface Loss {
	icon: IconName;
	title: string;
	text: string;
}

const LOSSES: [keyof ModulePermissions | null, Loss][] = [
	[
		'crew',
		{
			icon: 'chats-circle',
			title: 'Crew',
			text: 'Deine Nachrichten, Bilder, Dateien und Reaktionen verschwinden bei allen, auch in Direktnachrichten. Deine eigenen KI-Agenten gehen mit. Server, die dir gehören, übernimmt jemand anderes, Moderatoren zuerst. Bist du dort allein, werden sie gelöscht.'
		}
	],
	['shopping_list', { icon: 'shopping-cart-simple', title: 'Einkaufsliste', text: 'Deine Listen und was du gekauft hast. Eine geteilte Liste gehört danach jemand anderem darauf.' }],
	['finance_plan', { icon: 'compass', title: 'Finanzplan', text: 'Ein Plan nur für dich, samt aller früheren Stände. Einen gemeinsamen Plan behalten die anderen.' }],
	['consumption_tracker', { icon: 'gauge', title: 'Verbrauchstracker', text: 'Alle Zähler, Zählerstände und Preise.' }],
	[null, { icon: 'gear-six', title: 'Alles Übrige', text: 'Orte, Favoriten, Einstellungen, Meldungen auf allen Geräten, Widgets und was von früheren Modulen noch da ist.' }]
];

/**
 * What somebody loses. Modules an admin has unlocked count even if they are switched off, there may
 * be something in them. Without an account the page tells everything.
 */
export function lossesFor(user: User | null): Loss[] {
	return LOSSES.filter(([module]) => !module || !user || user.module_permissions?.[module] !== false).map(([, loss]) => loss);
}
