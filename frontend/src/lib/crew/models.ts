import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import type { ModelFacts } from './types';

/**
 * What the choice of a model shows: strength, price and speed, each in a unit somebody can
 * imagine. Strength is measured by Artificial Analysis, speed by Crew itself with the answers of
 * its agents, the rest is worked out here.
 */

/** A usual answer in Crew: the last messages and the rules are read, a few paragraphs written. */
const READ_TOKENS = 2500;
const WRITTEN_TOKENS = 500;

/** Compared with the strongest model there is to choose from */
const STRONG = 0.75;
const SOLID = 0.5;
const CHEAP_CENTS = 0.1;
const DEAR_CENTS = 0.5;
const QUICK_SECONDS = 1;

/** Price of a usual answer in US cents, as OpenRouter bills it */
export const answerCents = (m: ModelFacts): number => 100 * (READ_TOKENS * m.prompt_price + WRITTEN_TOKENS * m.completion_price);

/** Seconds until the first sentence is there, null if nobody has measured it */
export const sentenceSeconds = (m: ModelFacts): number | null => (m.sentence_ms > 0 ? m.sentence_ms / 1000 : null);

/** 0 to 1 against the strongest, null without a rating */
export const strengthOf = (m: ModelFacts): number | null => (m.score > 0 ? m.score / Math.max(m.top_score, m.score) : null);

export const isQuick = (m: ModelFacts): boolean => (sentenceSeconds(m) ?? Infinity) <= QUICK_SECONDS;

/** "Anthropic: Claude Haiku 5.5" in its two parts */
export function nameParts(name: string): { maker: string; short: string } {
	const [, maker = '', short = name] = /^([^:]+): (.+)$/.exec(name) ?? [];
	return { maker, short };
}

export type ModelOrder = 'value' | 'strong' | 'quick' | 'cheap';

export const ORDERS: { id: ModelOrder; label: string; note: string }[] = [
	{ id: 'value', label: t`Preis-Leistung`, note: t`Leistung geteilt durch Preis. Es zählen nur Modelle, die mindestens halb so stark sind wie das stärkste.` },
	{ id: 'strong', label: t`Stärkste`, note: t`Nach der Leistung, der Preis spielt keine Rolle.` },
	{ id: 'quick', label: t`Zum Reden`, note: t`Wer in Crew am schnellsten den ersten Satz fertig hat. Mitschreiben und Sprechen übernehmen im Sprachkanal andere Modelle.` },
	{ id: 'cheap', label: t`Günstigste`, note: t`Nach dem Preis einer üblichen Antwort.` }
];

const isSolid = (m: ModelFacts) => (strengthOf(m) ?? 0) >= SOLID;

/** Larger is better. Models that do not count for an order get null and stand at the end. */
function merit(m: ModelFacts, order: ModelOrder): number | null {
	switch (order) {
		case 'value':
			return isSolid(m) ? m.score / Math.max(answerCents(m), 1e-6) : null;
		case 'strong':
			return m.score > 0 ? m.score : null;
		case 'quick': {
			const seconds = sentenceSeconds(m);
			return seconds === null ? null : -seconds;
		}
		case 'cheap':
			return -answerCents(m);
	}
}

/** Sorts what somebody can choose from. Nothing is left out, whatever cannot be compared comes last. */
export function sortModels<T extends ModelFacts>(models: readonly T[], order: ModelOrder): T[] {
	return models
		.map((model) => ({ model, worth: merit(model, order) }))
		.sort((a, b) => (b.worth ?? -Infinity) - (a.worth ?? -Infinity) || answerCents(a.model) - answerCents(b.model) || a.model.name.localeCompare(b.model.name))
		.map(({ model }) => model);
}

/** The best of the whole catalog. A weak model is no recommendation, however fast or cheap it is. */
export function topModels<T extends ModelFacts>(catalog: readonly T[], order: ModelOrder, limit = 10): T[] {
	return sortModels(catalog.filter((m) => !m.gone && merit(m, order) !== null && (order === 'strong' || isSolid(m))), order).slice(0, limit);
}

/** Whom it is worth asking how fast they are: good value, and everything that is there already. */
export function tempoCandidates<T extends ModelFacts>(catalog: readonly T[], taken: ReadonlySet<string>, limit = 20): T[] {
	const here = catalog.filter((m) => taken.has(m.id));
	const more = topModels(catalog, 'value', limit).filter((m) => !taken.has(m.id));
	return [...here, ...more].slice(0, limit);
}

/** What it is good for, in one sentence. Only from numbers, nobody's opinion. */
export function describeModel(m: ModelFacts): string {
	const strength = strengthOf(m);
	const cents = answerCents(m);
	if (strength === null) return cents <= CHEAP_CENTS ? t`Günstig, aber noch nicht unabhängig bewertet.` : t`Noch nicht unabhängig bewertet.`;
	if (strength >= STRONG) return cents >= DEAR_CENTS ? t`Für knifflige Aufgaben, kostet dafür mehr.` : t`Sehr stark für seinen Preis.`;
	if (strength >= SOLID) {
		if (cents <= CHEAP_CENTS) return t`Guter Allrounder für den Alltag, günstig.`;
		return cents >= DEAR_CENTS ? t`Solide, aber für den Preis gibt es Stärkeres.` : t`Solide für die meisten Aufgaben.`;
	}
	return cents <= CHEAP_CENTS ? t`Für einfache Aufgaben, dafür günstig.` : t`Eher schwach für seinen Preis.`;
}

const small = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const oneDigit = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(locale);

export function formatCents(cents: number): string {
	if (cents <= 0) return t`kostenlos`;
	return cents < 0.01 ? t`unter ${small.format(0.01)} ct` : t`${cents < 1 ? small.format(cents) : oneDigit.format(cents)} ct`;
}

export const formatSeconds = (seconds: number): string => `${oneDigit.format(seconds)} s`;

/** How many usual answers some money is good for, rounded down so that it promises nothing. Null if that says nothing. */
export function answersFor(m: ModelFacts, dollars: number): string | null {
	const cents = answerCents(m);
	if (dollars <= 0 || cents <= 0) return null;
	const count = Math.floor((dollars * 100) / cents + 1e-9);
	const step = 10 ** Math.max(0, String(count).length - (count < 100 ? 2 : 1));
	return whole.format(Math.floor(count / step) * step);
}

export function answersPerDay(m: ModelFacts, dollars: number): string | null {
	const count = answersFor(m, dollars);
	return count === null ? null : count === '0' ? t`reicht nicht für eine Antwort am Tag` : t`rund ${count} am Tag`;
}

const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });

/** Says that a model ends. Far away it is not worth mentioning. */
export function endOf(m: ModelFacts, now = new Date()): string | null {
	if (m.gone) return t`Wird nicht mehr angeboten`;
	if (!m.expires) return null;
	const end = new Date(`${m.expires}T12:00`);
	const days = (end.getTime() - now.getTime()) / 86_400_000;
	if (Number.isNaN(days) || days > 90) return null;
	return days < 0 ? t`Ist abgeschaltet` : t`Wird am ${day.format(end)} abgeschaltet`;
}
