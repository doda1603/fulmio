import { t } from '@lingui/core/macro';

/**
 * Names that are stored in the plan: accounts and categories. They stay German in there in every
 * language, because calculations go by them ("Sparkonto") and people who share a plan may have
 * chosen different languages. Only what is shown gets translated. Names somebody typed stay as they are.
 */
const ANZEIGE: Record<string, string> = {
	Fixkostenkonto: t`Fixkostenkonto`,
	Haushaltskonto: t`Haushaltskonto`,
	Rücklagenkonto: t`Rücklagenkonto`,
	Sparkonto: t`Sparkonto`,
	'Eigenes Konto': t`Eigenes Konto`,
	Gehalt: t`Gehalt`,
	Nebeneinkommen: t`Nebeneinkommen`,
	Kapitalerträge: t`Kapitalerträge`,
	Wohnen: t`Wohnen`,
	Energie: t`Energie`,
	Lebensmittel: t`Lebensmittel`,
	Mobilität: t`Mobilität`,
	Versicherungen: t`Versicherungen`,
	'Abos & Verträge': t`Abos & Verträge`,
	Gesundheit: t`Gesundheit`,
	Hund: t`Hund`,
	Freizeit: t`Freizeit`,
	Urlaub: t`Urlaub`,
	Anschaffungen: t`Anschaffungen`,
	Steuern: t`Steuern`,
	Sonstiges: t`Sonstiges`,
	// Categories from the templates and those the calculation makes up itself
	Elterngeld: t`Elterngeld`,
	Kind: t`Kind`,
	Kindergeld: t`Kindergeld`,
	Kredit: t`Kredit`,
	Kredite: t`Kredite`,
	Rente: t`Rente`,
	Sparen: t`Sparen`,
	Verkauf: t`Verkauf`,
	Vermögenswerte: t`Vermögenswerte`,
	Zieletappen: t`Zieletappen`,
	'Lebenshaltung im Ruhestand': t`Lebenshaltung im Ruhestand`,
	'Ohne Kategorie': t`Ohne Kategorie`,
};

/** The way back, only for names that look different here: German stays exactly as it was typed */
const GESPEICHERT = new Map(
	Object.entries(ANZEIGE)
		.filter(([name, anzeige]) => anzeige !== name)
		.map(([name, anzeige]) => [anzeige.toLowerCase(), name])
);

/** Stored account or category → what the page shows */
export const anzeigeName = (name: string): string => ANZEIGE[name] ?? name;

/** What somebody typed or picked → what is stored */
export const gespeicherterName = (eingabe: string): string => GESPEICHERT.get(eingabe.trim().toLowerCase()) ?? eingabe.trim();
