import { language, locale } from '../i18n/language';
import { t } from '@lingui/core/macro';

/**
 * Who runs the app, for the legal pages. Name and address come from the environment of the build,
 * see frontend/.env.example: they do not belong into the code, which others may read one day.
 */
export interface Operator {
	name: string;
	street: string;
	city: string;
	/** Not needed, but besides the mail address there has to be a second quick way to get in touch */
	phone: string;
	/** Where the server stands */
	region: string;
	/** Who runs the database, and where */
	database: string;
	/** How long copies of the database are kept */
	backups: string;
}

export type OperatorField = keyof Operator;

export const FIELD_NAMES: Record<OperatorField, string> = {
	name: t`Vor- und Nachname`,
	street: t`Straße und Hausnummer`,
	city: t`PLZ und Ort`,
	phone: t`Telefonnummer`,
	region: t`Standort des Servers bei Render`,
	database: t`Anbieter und Land der Datenbank`,
	backups: t`Dauer der Sicherungen`
};

const NEEDED: readonly OperatorField[] = ['name', 'street', 'city', 'region', 'database', 'backups'];

export function operatorFrom(env: Record<string, unknown>, shown: string = language): Operator {
	const one = (key: string) => (typeof env[key] === 'string' ? (env[key] as string).trim() : '');
	// What is a description, not a name, can have a version per language: VITE_LEGAL_REGION_EN
	const read = (key: string) => one(`${key}_${shown.toUpperCase()}`) || one(key);
	return {
		name: read('VITE_LEGAL_NAME'),
		street: read('VITE_LEGAL_STREET'),
		city: read('VITE_LEGAL_CITY'),
		phone: read('VITE_LEGAL_PHONE'),
		region: read('VITE_LEGAL_REGION'),
		database: read('VITE_LEGAL_DATABASE'),
		backups: read('VITE_LEGAL_BACKUPS')
	};
}

/** What still has to be filled in before the pages may count */
export const missingIn = (operator: Operator): string[] => NEEDED.filter((field) => !operator[field]).map((field) => FIELD_NAMES[field]);

export const operator = operatorFrom(import.meta.env);

/** Until everything is there, the pages are drafts and nothing links to them. */
export const legalReady = missingIn(operator).length === 0;

export const CONTACT = 'superapp93@protonmail.com';

/** Goes up with every change of the texts */
export const LEGAL_DATE = new Date(2026, 11, 29).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

/** Youngest age for an account, the one from which somebody may agree to things online by themselves (Art. 8 DSGVO) */
export const MIN_AGE = 16;

export const LEGAL_PAGES = [
	{ href: '/impressum', label: t`Impressum` },
	{ href: '/datenschutz', label: t`Datenschutz` },
	{ href: '/nutzungsbedingungen', label: t`Nutzungsbedingungen` }
] as const;
