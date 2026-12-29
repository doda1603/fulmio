import { plural, t } from '@lingui/core/macro';
import { startTransition, useActionState, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
	createReading,
	deleteReading,
	METER_TYPE_ICONS,
	todayString,
	updateReading,
	type ConsumptionMeter,
	type ConsumptionPrediction,
	type ConsumptionReading
} from '$lib/consumptionService';
import { dateOnly, daysBetween, displayDate, fmtNum, parseDecimal, relativeDay, toInputValue } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { BottomSheet, SheetBody, SheetHeader } from '../ui/BottomSheet';
import { SheetButtons, SheetError } from './SheetParts';
import { dateInput, input, label, METER_TYPE_TINT } from './ui';

type Register = 'value' | 'feed_in' | 'production';

interface Entry extends Record<Register, string> {
	note: string;
	showNote: boolean;
}

interface Props {
	open: boolean;
	meters: ConsumptionMeter[];
	predictions: Record<string, ConsumptionPrediction | null | undefined>;
	/** All readings of the (single) meter — enables exact deltas for back-dated entries. */
	history?: ConsumptionReading[];
	edit?: ConsumptionReading | null;
	onClose: () => void;
	onSaved: (message: string) => void;
}

/** What an entry is compared with. */
interface Context {
	date: string;
	edit: ConsumptionReading | null;
	history?: ConsumptionReading[];
}

function entryOf(edit: ConsumptionReading | null): Entry {
	return {
		value: toInputValue(edit?.value),
		feed_in: toInputValue(edit?.feed_in_value),
		production: toInputValue(edit?.production_value),
		note: edit?.note ?? '',
		showNote: !!edit?.note
	};
}

function registers(m: ConsumptionMeter): Register[] {
	const list: Register[] = ['value'];
	if (m.feed_in_enabled) list.push('feed_in');
	if (m.feed_in_enabled && m.production_enabled) list.push('production');
	return list;
}

function pick(r: ConsumptionReading, reg: Register): number | null | undefined {
	return reg === 'value' ? r.value : reg === 'feed_in' ? r.feed_in_value : r.production_value;
}

/** The reading this entry is compared with: the newest one before the chosen date. */
function reference(m: ConsumptionMeter, reg: Register, { date, edit, history }: Context): { value: number; date: string } | null {
	if (history) {
		const editDate = edit ? dateOnly(edit.reading_date) : null;
		const found = history.findLast((r) => dateOnly(r.reading_date) < date && dateOnly(r.reading_date) !== editDate && pick(r, reg) != null);
		return found ? { value: pick(found, reg)!, date: dateOnly(found.reading_date) } : null;
	}
	const latest = {
		value: { v: m.latest_value, d: m.latest_date },
		feed_in: { v: m.latest_feed_in, d: m.latest_feed_in_date },
		production: { v: m.latest_production, d: m.latest_production_date }
	}[reg];
	if (latest.v == null || !latest.d || dateOnly(latest.d) >= date) return null;
	return { value: latest.v, date: dateOnly(latest.d) };
}

function replacesExisting(m: ConsumptionMeter, { date, edit, history }: Context): boolean {
	if (edit && date === dateOnly(edit.reading_date)) return false;
	if (history) return history.some((r) => dateOnly(r.reading_date) === date);
	return !!m.latest_date && dateOnly(m.latest_date) === date;
}

interface Check {
	expected: number | null;
	message: string | null;
	tone: 'ok' | 'warn' | 'error';
}

/** Says while typing what the figure means: usage since the last reading, or what looks wrong. */
function check(m: ConsumptionMeter, reg: Register, raw: string, dailyRate: number | null | undefined, context: Context): Check {
	const ref = reference(m, reg, context);
	const rate = reg === 'value' && dailyRate != null && dailyRate > 0 ? dailyRate : null;
	const days = ref ? daysBetween(ref.date, context.date) : null;
	const expected = ref && rate != null && days != null ? ref.value + rate * days : null;
	const value = parseDecimal(raw);

	if (raw.trim() && value == null) return { expected, message: t`Bitte eine Zahl eingeben, z.B. ${toInputValue(12345.6)}`, tone: 'error' };
	if (value == null || !ref) return { expected, message: null, tone: 'ok' };

	const delta = value - ref.value;
	if (delta < 0) {
		return { expected, message: t`Kleiner als der letzte Stand (${fmtNum(ref.value)} am ${displayDate(ref.date, false)}). Tippfehler oder Zählerwechsel?`, tone: 'warn' };
	}
	let message = t`+${fmtNum(delta)} ${reg === 'value' ? m.unit : 'kWh'} seit ${displayDate(ref.date, false)}`;
	if (!days || days <= 0) return { expected, message, tone: 'ok' };
	message += ` · ${t`Ø ${fmtNum(delta / days)}/Tag`}`;
	if (rate != null && delta > rate * days * 3 && delta - rate * days > 5) {
		return { expected, message: t`${message} – gut ${fmtNum(delta / (rate * days), 0)}× so viel wie üblich`, tone: 'warn' };
	}
	return { expected, message, tone: 'ok' };
}

/** Feed-in or production typed in, but not the grid reading they belong to. */
function lacksValue(entry: Entry): boolean {
	return parseDecimal(entry.value) == null && (entry.feed_in.trim() !== '' || entry.production.trim() !== '');
}

export function ReadingSheet({ open, ...form }: Props) {
	return (
		<BottomSheet open={open} size={form.meters.length > 1 ? 'lg' : 'md'} onClose={form.onClose}>
			<ReadingForm {...form} />
		</BottomSheet>
	);
}

function ReadingForm({ meters, predictions, history, edit = null, onClose, onSaved }: Omit<Props, 'open'>) {
	const [date, setDate] = useState(() => (edit ? dateOnly(edit.reading_date) : todayString()));
	const [entries, setEntries] = useState<Record<string, Entry>>(() => Object.fromEntries(meters.map((m) => [m.id, entryOf(edit)])));
	const [confirmDelete, setConfirmDelete] = useState(false);

	const context: Context = { date, edit, history };
	const many = meters.length > 1;
	const filled = meters.filter((m) => parseDecimal(entries[m.id].value) != null);
	const hasErrors = meters.some((m) => {
		const entry = entries[m.id];
		return lacksValue(entry) || registers(m).some((reg) => check(m, reg, entry[reg], predictions[m.id]?.daily_rate, context).tone === 'error');
	});

	// With a single meter the figure can be typed right away, once the sheet has slid in.
	const form = useRef<HTMLFormElement>(null);
	const focusFirst = useEffectEvent(() => {
		if (!many) form.current?.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.focus();
	});
	useEffect(() => {
		const timer = setTimeout(focusFirst, 250);
		return () => clearTimeout(timer);
	}, []);

	function savedMessage(): string {
		if (edit) return t`Ablesung aktualisiert`;
		return filled.length === 1 ? t`Ablesung für ${filled[0].name} gespeichert` : plural(filled.length, { one: '# Ablesung gespeichert', other: '# Ablesungen gespeichert' });
	}

	function sendReading(m: ConsumptionMeter): Promise<ConsumptionReading> {
		const entry = entries[m.id];
		const req = {
			reading_date: date,
			value: parseDecimal(entry.value)!,
			note: entry.note.trim() || null,
			feed_in_value: m.feed_in_enabled ? parseDecimal(entry.feed_in) : null,
			production_value: m.feed_in_enabled && m.production_enabled ? parseDecimal(entry.production) : null
		};
		return edit ? updateReading(m.id, dateOnly(edit.reading_date), req) : createReading(m.id, req);
	}

	async function send(): Promise<void> {
		await Promise.all(filled.map(sendReading));
		onSaved(savedMessage());
	}

	async function sendDelete(): Promise<void> {
		if (!edit) return;
		await deleteReading(meters[0].id, dateOnly(edit.reading_date));
		onSaved(t`Ablesung gelöscht`);
	}

	const [saveError, save, saving] = useActionState(() => failureOf(send, t`Speichern fehlgeschlagen`), null);
	const [deleteError, remove, deleting] = useActionState(() => failureOf(sendDelete, t`Löschen fehlgeschlagen`), null);

	const busy = saving || deleting;

	return (
		<>
			<SheetHeader
				title={edit ? t`Ablesung bearbeiten` : many ? t`Zähler ablesen` : t`${meters[0].name} ablesen`}
				description={edit ? `${meters[0].name} · ${displayDate(edit.reading_date)}` : many ? t`Trag ein, was du abgelesen hast – leere Zähler werden übersprungen.` : undefined}
			/>
			<SheetBody>
				<form ref={form} id="reading-form" className="space-y-4 pt-1" onSubmit={submitTo(save)}>
					<div>
						<label htmlFor="reading-date" className={label}>{t`Ablesedatum`}</label>
						<input id="reading-date" type="date" max={todayString()} value={date} onChange={(e) => setDate(e.target.value)} className={dateInput} required />
					</div>

					{meters.map((m) => (
						<MeterEntry
							key={m.id}
							meter={m}
							entry={entries[m.id]}
							onChange={(change) => setEntries((all) => ({ ...all, [m.id]: { ...all[m.id], ...change } }))}
							framed={many}
							dailyRate={predictions[m.id]?.daily_rate}
							context={context}
						/>
					))}

					<SheetError message={busy ? null : (deleteError ?? saveError)} />
				</form>
			</SheetBody>
			<SheetButtons
				form="reading-form"
				saving={busy}
				disabled={filled.length === 0 || hasErrors}
				submitText={!edit && many && filled.length > 0 ? t`${filled.length} speichern` : t`Speichern`}
				deleteText={confirmDelete ? t`Wirklich löschen?` : t`Löschen`}
				onDelete={edit ? () => (confirmDelete ? startTransition(remove) : setConfirmDelete(true)) : undefined}
				onClose={onClose}
			/>
		</>
	);
}

interface MeterEntryProps {
	meter: ConsumptionMeter;
	entry: Entry;
	onChange: (change: Partial<Entry>) => void;
	/** One of several meters: each gets its own box. */
	framed: boolean;
	dailyRate: number | null | undefined;
	context: Context;
}

function MeterEntry({ meter: m, entry, onChange, framed, dailyRate, context }: MeterEntryProps) {
	const regs = registers(m);
	return (
		<fieldset className={`rounded-2xl ${framed ? 'border border-gray-200 p-3.5 dark:border-gray-700/70' : ''}`}>
			{(framed || m.feed_in_enabled) && (
				<>
					<legend className="sr-only">{m.name}</legend>
					<div className="mb-3 flex items-center gap-3">
						<span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg ${METER_TYPE_TINT[m.meter_type]}`} aria-hidden="true">
							{METER_TYPE_ICONS[m.meter_type]}
						</span>
						<div className="min-w-0">
							<p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{m.name}</p>
							<p className="truncate text-xs text-gray-500 dark:text-gray-400">
								{m.latest_value != null && m.latest_date ? t`Zuletzt ${fmtNum(m.latest_value)} ${m.unit} · ${relativeDay(m.latest_date)}` : t`Noch keine Ablesung`}
							</p>
						</div>
					</div>
				</>
			)}

			<div className={`grid gap-3 ${regs.length > 1 ? 'sm:grid-cols-2' : ''}`}>
				{regs.map((reg) => (
					<div key={reg} className={reg === 'value' && regs.length === 3 ? 'sm:col-span-2' : ''}>
						<RegisterField meter={m} register={reg} value={entry[reg]} onChange={(text) => onChange({ [reg]: text })} check={check(m, reg, entry[reg], dailyRate, context)} />
					</div>
				))}
			</div>

			{lacksValue(entry) && (
				<p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
					{t`Bitte auch den Bezug eintragen – er gehört zu jeder Ablesung.`}
				</p>
			)}
			{parseDecimal(entry.value) != null && replacesExisting(m, context) && (
				<p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t`Ersetzt die vorhandene Ablesung vom ${displayDate(context.date)}.`}</p>
			)}

			{entry.showNote ? (
				<div className="mt-3">
					<label htmlFor={`r-${m.id}-note`} className={label}>{t`Notiz`}</label>
					<input id={`r-${m.id}-note`} type="text" value={entry.note} onChange={(e) => onChange({ note: e.target.value })} placeholder={t`z.B. Ablesung durch Versorger`} className={input} />
				</div>
			) : (
				<button type="button" className="mt-2 text-xs font-medium text-amber-700 hover:underline dark:text-amber-400" onClick={() => onChange({ showNote: true })}>
					{t`+ Notiz`}
				</button>
			)}
		</fieldset>
	);
}

const REGISTER_LABEL: Record<Register, { text: string; hint: string }> = {
	value: { text: t`Bezug aus dem Netz`, hint: '(1.8.0)' },
	feed_in: { text: t`☀️ Einspeisung`, hint: '(2.8.0)' },
	production: { text: t`PV-Erzeugung`, hint: t`(optional)` }
};

const FIELD_TONE: Record<Check['tone'], string> = { error: 'border-red-400 dark:border-red-500', warn: 'border-amber-400', ok: '' };

const MESSAGE_TONE: Record<Check['tone'], string> = {
	error: 'text-red-600 dark:text-red-400',
	warn: 'text-amber-700 dark:text-amber-300',
	ok: 'text-emerald-700 dark:text-emerald-400'
};

interface RegisterFieldProps {
	meter: ConsumptionMeter;
	register: Register;
	value: string;
	onChange: (value: string) => void;
	check: Check;
}

function RegisterField({ meter: m, register, value, onChange, check: { expected, message, tone } }: RegisterFieldProps) {
	const id = `r-${m.id}-${register}`;
	const { text, hint } = REGISTER_LABEL[register];
	return (
		<>
			<label htmlFor={id} className={label}>
				{m.feed_in_enabled ? (
					<>
						{text} <span className="font-normal text-gray-400">{hint}</span>
					</>
				) : (
					t`Zählerstand`
				)}
			</label>
			<div className="relative">
				<input
					id={id}
					type="text"
					inputMode="decimal"
					autoComplete="off"
					enterKeyHint="next"
					value={value}
					onChange={(e) => onChange(e.target.value)}
					placeholder={expected != null ? t`≈ ${fmtNum(expected, 0)} erwartet` : t`z.B. ${toInputValue(12345.6)}`}
					className={`${input} pr-14 tabular-nums ${FIELD_TONE[tone]}`}
				/>
				<span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-gray-400">{register === 'value' ? m.unit : 'kWh'}</span>
			</div>
			{message && (
				<p className={`mt-1 text-xs ${MESSAGE_TONE[tone]}`} role={tone === 'ok' ? undefined : 'alert'}>
					{message}
				</p>
			)}
		</>
	);
}
