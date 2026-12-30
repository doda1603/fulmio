import { t } from '@lingui/core/macro';
import type { CrewFile, CrewImage, CrewMessage, CrewRequest } from './types';

/** Reports to the operator of the app. The server knows the same reasons (models/crew_reports.go). */
export const REASONS = [
	{ id: 'insult', label: t`Beleidigung oder Belästigung` },
	{ id: 'threat', label: t`Drohung oder Hass` },
	{ id: 'sexual', label: t`Sexuelle Inhalte` },
	{ id: 'children', label: t`Gefährdung von Kindern` },
	{ id: 'violence', label: t`Gewalt oder Selbstverletzung` },
	{ id: 'spam', label: t`Spam oder Betrug` },
	{ id: 'illegal', label: t`Etwas anderes Verbotenes` },
	{ id: 'other', label: t`Etwas anderes` }
] as const;

export type Reason = (typeof REASONS)[number]['id'];
export type Decision = '' | 'none' | 'removed' | 'locked' | 'both';
/** What the operator deletes: nothing, the message, or the place it is in along with it */
export type Removal = '' | 'message' | 'channel' | 'server';

export const MAX_NOTE = 500;

/** What somebody reports */
export type Subject =
	/** `direct`: from between two people, where the operator sees nothing else */
	| { kind: 'message'; message: CrewMessage; direct: boolean }
	| { kind: 'request'; request: CrewRequest }
	| { kind: 'person'; person: { id: string; name: string } };

/** What the one who has reported it sees, and the one it is about once something was done */
export interface CrewReport {
	id: string;
	kind: 'message' | 'person' | 'request';
	reason: string;
	target_name?: string;
	quote: string;
	decision: Decision;
	answer: string;
	created_at: string;
	decided_at: string | null;
	seen: boolean;
}

export interface OwnReports {
	mine: CrewReport[];
	about: CrewReport[];
}

/** What the operator gets */
export interface ReportCase extends CrewReport {
	target_name: string;
	note: string;
	/** Empty if the account is gone meanwhile */
	reporter_name: string;
	target_id: string;
	target_kind: 'user' | 'agent';
	channel_id: string;
	channel_kind: '' | 'text' | 'voice' | 'direct';
	channel_name: string;
	server_name: string;
	message_id: number;
	gone: boolean;
	open_too: number;
	earlier: number;
	locked: boolean;
	images: CrewImage[];
	files: CrewFile[];
	/** Of an encrypted message what its text says about them, with the keys. Only as long as the report is open. */
	sealed_files?: string;
}

export interface Lockout {
	locked: boolean;
	reason?: string;
	quote?: string;
	at?: string;
}

export const reasonLabel = (id: string) => REASONS.find((reason) => reason.id === id)?.label ?? t`Etwas anderes`;

/** Somebody may need help faster than anybody reads this */
export const isUrgent = (reason: string | null) => reason === 'threat' || reason === 'children' || reason === 'violence';

/** What a report is about, in one line. An agent only ever has messages. */
export function reportTitle({ kind, target_name }: Pick<CrewReport, 'kind' | 'target_name'>): string {
	const name = target_name || t`Gelöschtes Konto`;
	return kind === 'message' ? t`Nachricht von ${name}` : kind === 'request' ? t`Anfrage von ${name}` : name;
}

/** For the one who has reported it */
export function outcome({ decision, target_name }: Pick<CrewReport, 'decision' | 'target_name'>): string {
	const name = target_name || t`Die Person`;
	switch (decision) {
		case '':
			return t`Wird noch geprüft`;
		case 'none':
			return t`Geprüft, kein Verstoß`;
		case 'removed':
			return t`Die Nachricht wurde gelöscht`;
		case 'locked':
			return t`${name} wurde aus Crew ausgeschlossen`;
		case 'both':
			return t`Die Nachricht wurde gelöscht und ${name} aus Crew ausgeschlossen`;
	}
}

/** For the one it is about */
export const consequence = ({ decision }: Pick<CrewReport, 'decision'>) => (decision === 'locked' ? t`Du wurdest aus Crew ausgeschlossen` : t`Der Betreiber hat eine Nachricht von dir gelöscht`);

/** Where it happened */
export function placeOfCase({ channel_kind, channel_name, server_name, channel_id }: Pick<ReportCase, 'channel_kind' | 'channel_name' | 'server_name' | 'channel_id'>): string {
	if (!channel_id) return '';
	if (channel_kind === 'direct') return t`in einer Direktnachricht`;
	if (!channel_kind) return t`in einem Kanal, den es nicht mehr gibt`;
	const channel = `${channel_kind === 'voice' ? '' : '#'}${channel_name}`;
	return t`in ${channel} · ${server_name}`;
}

/** What the button of the operator says, so that nobody has to guess what follows */
export function settleLabel(remove: Removal, lock: boolean): string {
	switch (remove) {
		case 'message':
			return lock ? t`Nachricht löschen und Person ausschließen` : t`Nachricht löschen`;
		case 'channel':
			return lock ? t`Kanal löschen und Person ausschließen` : t`Kanal löschen`;
		case 'server':
			return lock ? t`Server löschen und Person ausschließen` : t`Server löschen`;
		default:
			return lock ? t`Person ausschließen` : t`Kein Verstoß, schließen`;
	}
}

/** What can still be deleted. Between two people never more than the message that was reported. */
export function removalsOf({ kind, gone, channel_kind }: Pick<ReportCase, 'kind' | 'gone' | 'channel_kind'>): Removal[] {
	if (kind !== 'message') return [];
	const message: Removal[] = gone ? [] : ['message'];
	return channel_kind === 'text' || channel_kind === 'voice' ? [...message, 'channel', 'server'] : message;
}
