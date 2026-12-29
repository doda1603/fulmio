import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useState, type ReactNode } from 'react';
import {
	createMeter,
	deleteMeter,
	METER_TYPE_ICONS,
	METER_TYPE_LABELS,
	METER_TYPE_UNITS,
	updateMeter,
	type ConsumptionLocation,
	type ConsumptionMeter,
	type MeterType
} from '$lib/consumptionService';
import { example, parseDecimal, toInputValue } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { DEFAULT_TILT, PV_ORIENTATIONS, PV_ORIENTATION_LABELS, type PvOrientation } from '$lib/solarForecast';
import { BottomSheet, SheetBody, SheetHeader } from '../ui/BottomSheet';
import { SheetButtons, SheetError } from './SheetParts';
import { input, label } from './ui';

interface Props {
	open: boolean;
	/** Meter to edit; null creates a new one in locationId. */
	meter: ConsumptionMeter | null;
	locationId: string;
	locations: ConsumptionLocation[];
	onClose: () => void;
	onSaved: (meter: ConsumptionMeter, message: string) => void;
	onDeleted: (meterId: string) => void;
}

const METER_TYPES: MeterType[] = ['electricity', 'water', 'gas', 'heat', 'other'];

const TILT_PRESETS: { value: string; text: string; sub: string }[] = [
	{ value: '', text: t`Weiß nicht`, sub: `≈ ${DEFAULT_TILT}°` },
	{ value: '10', text: t`Flach`, sub: '≈ 10°' },
	{ value: '30', text: t`Mittel`, sub: '≈ 30°' },
	{ value: '45', text: t`Steil`, sub: '≈ 45°' }
];

/** What stands in the fields. Numbers stay text until they are saved. */
interface Fields {
	type: MeterType;
	name: string;
	unit: string;
	number: string;
	price: string;
	baseFee: string;
	target: string;
	locationId: string;
	archived: boolean;
	feedIn: boolean;
	tariffCent: string;
	peakKw: string;
	production: boolean;
	orientation: PvOrientation | null;
	tilt: string;
}

function fieldsOf(m: ConsumptionMeter | null, locationId: string): Fields {
	return {
		type: m?.meter_type ?? 'electricity',
		name: m?.name ?? '',
		unit: m?.unit ?? METER_TYPE_UNITS.electricity,
		number: m?.meter_number ?? '',
		price: toInputValue(m?.price_per_unit),
		baseFee: toInputValue(m?.base_fee_month),
		target: toInputValue(m?.target_per_year),
		locationId: m?.location_id ?? locationId,
		archived: m?.archived ?? false,
		feedIn: m?.feed_in_enabled ?? false,
		tariffCent: m?.feed_in_tariff != null ? toInputValue(Math.round(m.feed_in_tariff * 10000) / 100) : '',
		peakKw: toInputValue(m?.pv_peak_kw),
		production: m?.production_enabled ?? false,
		orientation: m?.pv_orientation ?? null,
		tilt: m?.pv_tilt != null ? String(m.pv_tilt) : ''
	};
}

export function MeterFormSheet({ open, ...form }: Props) {
	return (
		<BottomSheet open={open} onClose={form.onClose}>
			<MeterForm {...form} />
		</BottomSheet>
	);
}

function MeterForm({ meter, locationId, locations, onClose, onSaved, onDeleted }: Omit<Props, 'open'>) {
	const [fields, setFields] = useState(() => fieldsOf(meter, locationId));
	const [confirmDelete, setConfirmDelete] = useState(false);

	const set = (change: Partial<Fields>) => setFields((f) => ({ ...f, ...change }));

	function pickType(type: MeterType): void {
		// Follow the type's default unit unless the user typed their own.
		const followed = fields.unit === METER_TYPE_UNITS[fields.type] || !fields.unit;
		set({ type, unit: followed ? METER_TYPE_UNITS[type] : fields.unit });
	}

	async function send(): Promise<void> {
		const { type, orientation, archived } = fields;

		let problem: string | null = null;
		function optionalNumber(raw: string, fieldName: string): number | null {
			if (!raw.trim()) return null;
			const value = parseDecimal(raw);
			if (value == null || value < 0) problem = t`${fieldName}: bitte eine gültige Zahl eingeben`;
			return value;
		}
		const price = optionalNumber(fields.price, t`Arbeitspreis`);
		const baseFee = optionalNumber(fields.baseFee, t`Grundgebühr`);
		const target = optionalNumber(fields.target, t`Jahresziel`);
		const tariff = optionalNumber(fields.tariffCent, t`Einspeisevergütung`);
		const peak = optionalNumber(fields.peakKw, t`Anlagengröße`);
		const tilt = optionalNumber(fields.tilt, t`Neigung`);
		if (!problem && tilt != null && tilt > 90) problem = t`Neigung: bitte 0 bis 90 Grad eingeben`;
		if (problem) throw new Error(problem);

		const solar = type === 'electricity' && fields.feedIn;
		const req = {
			location_id: fields.locationId || locationId,
			name: fields.name.trim(),
			meter_type: type,
			unit: fields.unit.trim(),
			meter_number: fields.number.trim() || null,
			price_per_unit: price,
			base_fee_month: baseFee,
			target_per_year: target,
			feed_in_enabled: solar,
			feed_in_tariff: solar && tariff != null ? tariff / 100 : null,
			production_enabled: solar && fields.production,
			pv_peak_kw: solar ? peak : null,
			pv_orientation: solar ? orientation : null,
			pv_tilt: solar && tilt != null ? Math.round(tilt) : null
		};

		if (meter) {
			const updated = await updateMeter(meter.id, { ...req, archived });
			onSaved(updated, archived && !meter.archived ? t`${updated.name} archiviert` : t`Zähler gespeichert`);
		} else {
			const created = await createMeter(req);
			onSaved(created, t`${created.name} angelegt`);
		}
	}

	async function sendDelete(): Promise<void> {
		if (!meter) return;
		await deleteMeter(meter.id);
		onDeleted(meter.id);
	}

	const [saveError, save, saving] = useActionState(() => failureOf(send, t`Speichern fehlgeschlagen`), null);
	const [deleteError, remove, deleting] = useActionState(() => failureOf(sendDelete, t`Löschen fehlgeschlagen`), null);

	const busy = saving || deleting;

	return (
		<>
			<SheetHeader title={meter ? t`Zähler bearbeiten` : t`Neuer Zähler`} />
			<SheetBody>
				<form id="meter-form" className="space-y-4 pt-1" onSubmit={submitTo(save)}>
					<div>
						<span className={label}>{t`Art`}</span>
						<div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={t`Art des Zählers`}>
							{METER_TYPES.map((t) => (
								<button
									key={t}
									type="button"
									role="radio"
									aria-checked={fields.type === t}
									onClick={() => pickType(t)}
									className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[11px] font-medium transition ${
										fields.type === t
											? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/60 dark:bg-amber-500/10 dark:text-amber-200'
											: 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800'
									}`}
								>
									<span className="text-xl leading-none" aria-hidden="true">
										{METER_TYPE_ICONS[t]}
									</span>
									{METER_TYPE_LABELS[t]}
								</button>
							))}
						</div>
					</div>

					<TextField id="m-name" label={t`Name`} value={fields.name} onChange={(name) => set({ name })} placeholder={t`z.B. Hauptzähler Keller`} required />

					<div className="grid grid-cols-2 gap-3">
						<TextField id="m-unit" label={t`Einheit`} value={fields.unit} onChange={(unit) => set({ unit })} required />
						<TextField id="m-number" label={t`Zählernummer`} value={fields.number} onChange={(number) => set({ number })} placeholder={t`optional`} />
					</div>

					{!meter ? (
						<div className="grid grid-cols-2 gap-3">
							<TextField id="m-price" label={t`Arbeitspreis (€/${fields.unit || t`Einheit`})`} decimal value={fields.price} onChange={(price) => set({ price })} placeholder={example(0.32)} />
							<TextField id="m-fee" label={t`Grundgebühr (€/Monat)`} decimal value={fields.baseFee} onChange={(baseFee) => set({ baseFee })} placeholder={example(12.5, 2)} />
						</div>
					) : (
						<p className="rounded-xl bg-gray-50 px-3.5 py-2.5 text-xs text-gray-500 dark:bg-gray-800/60 dark:text-gray-400">
							<Trans>
								Preise und Tarifwechsel pflegst du im Tab <strong className="font-semibold">Preise</strong> des Zählers.
							</Trans>
						</p>
					)}

					<TextField
						id="m-target"
						label={
							<>
								{t`Jahresziel`} <span className="font-normal text-gray-400">{t`(optional, ${fields.unit || t`Einheit`}/Jahr)`}</span>
							</>
						}
						decimal
						value={fields.target}
						onChange={(target) => set({ target })}
						placeholder={example(2500)}
					/>

					{fields.type === 'electricity' && <SolarFields fields={fields} set={set} />}

					{meter && (
						<>
							{locations.length > 1 && (
								<div>
									<label htmlFor="m-location" className={label}>{t`Standort`}</label>
									<select id="m-location" value={fields.locationId} onChange={(e) => set({ locationId: e.target.value })} className={input}>
										{locations.map((loc) => (
											<option key={loc.id} value={loc.id}>{`${loc.icon ?? '🏠'} ${loc.name}`}</option>
										))}
									</select>
								</div>
							)}
							<div className="rounded-2xl border border-gray-200 p-4 dark:border-gray-700/70">
								<Toggle
									checked={fields.archived}
									onToggle={() => set({ archived: !fields.archived })}
									label={t`Archiviert`}
									hint={t`Alte oder ausgebaute Zähler: bleiben mit allen Ablesungen erhalten, tauchen aber nicht mehr in Übersicht und Ablesen auf.`}
								/>
							</div>
						</>
					)}

					<SheetError message={busy ? null : (deleteError ?? saveError)} />
				</form>
			</SheetBody>
			<SheetButtons
				form="meter-form"
				saving={busy}
				disabled={!fields.name.trim() || !fields.unit.trim()}
				submitText={meter ? t`Speichern` : t`Anlegen`}
				deleteText={confirmDelete ? t`Mit allen Ablesungen löschen?` : t`Löschen`}
				onDelete={meter ? () => (confirmDelete ? startTransition(remove) : setConfirmDelete(true)) : undefined}
				onClose={onClose}
			/>
		</>
	);
}

function SolarFields({ fields, set }: { fields: Fields; set: (change: Partial<Fields>) => void }) {
	const { feedIn, orientation, tilt } = fields;
	return (
		<div className="space-y-4 rounded-2xl border border-amber-200/70 bg-amber-50/60 p-4 dark:border-amber-500/20 dark:bg-amber-500/5">
			<Toggle
				checked={feedIn}
				onToggle={() => set({ feedIn: !feedIn })}
				label={t`☀️ Solar-Einspeisung erfassen`}
				hint={t`Für Zweirichtungszähler: zusätzlich den Einspeise-Stand (2.8.0) ablesen. Wird getrennt ausgewertet und nie mit deinem Verbrauch oder den Kosten verrechnet.`}
			/>
			{feedIn && (
				<>
					<div className="grid grid-cols-2 gap-3">
						<TextField id="m-tariff" label={t`Einspeisevergütung (ct/kWh)`} decimal value={fields.tariffCent} onChange={(tariffCent) => set({ tariffCent })} placeholder={example(7.94)} />
						<TextField id="m-kwp" label={t`Anlagengröße (kWp)`} decimal value={fields.peakKw} onChange={(peakKw) => set({ peakKw })} placeholder={example(9.8)} />
					</div>
					<p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t`Mit der Anlagengröße schätzt die Sonnenprognose deine Leistung in kW.`}</p>
					<div>
						<span className={label}>{t`Ausrichtung der Module`}</span>
						<div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t`Ausrichtung der Module`}>
							{PV_ORIENTATIONS.map((o) => (
								<Chip key={o} selected={orientation === o} onPick={() => set({ orientation: orientation === o ? null : o })} text={PV_ORIENTATION_LABELS[o]} />
							))}
						</div>
						<p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
							{orientation === 'EW'
								? t`Je zur Hälfte nach Osten und Westen: mehr Strom morgens und abends, dafür weniger Mittagsspitze.`
								: orientation == null
									? t`Ohne Angabe rechnet die Prognose mit Süd.`
									: t`Bestimmt, zu welcher Tageszeit deine Anlage am meisten liefert.`}
						</p>
					</div>
					<div>
						<span className={label}>{t`Neigung der Module`}</span>
						<div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={t`Neigung der Module`}>
							{TILT_PRESETS.map((p) => (
								<Chip key={p.value} selected={tilt.trim() === p.value} onPick={() => set({ tilt: p.value })} text={p.text} sub={p.sub} />
							))}
						</div>
						<div className="mt-2 flex items-center gap-2">
							<label htmlFor="m-tilt" className="text-xs text-gray-500 dark:text-gray-400">{t`oder genau`}</label>
							<input
								id="m-tilt"
								type="text"
								inputMode="numeric"
								value={tilt}
								onChange={(e) => set({ tilt: e.target.value })}
								placeholder="–"
								className="w-20 rounded-xl border border-gray-200 bg-white px-2 py-1.5 text-center text-base text-gray-900 placeholder:text-gray-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
							/>
							<span className="text-xs text-gray-500 dark:text-gray-400">{t`Grad`}</span>
						</div>
						{!tilt.trim() && (
							<p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
								{t`Kein Problem – die Prognose nimmt ${DEFAULT_TILT}° an. Die Neigung macht nur wenige Prozent aus, die Ausrichtung ist viel wichtiger. Normale Satteldächer haben meist 30–45°.`}
							</p>
						)}
					</div>
					<Toggle
						checked={fields.production}
						onToggle={() => set({ production: !fields.production })}
						label={t`PV-Erzeugung ebenfalls ablesen`}
						hint={t`Gesamterzeugung vom Wechselrichter oder Erzeugungszähler – damit siehst du Eigenverbrauch und Autarkie.`}
					/>
				</>
			)}
		</div>
	);
}

interface TextFieldProps {
	id: string;
	label: ReactNode;
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	required?: boolean;
	/** Number with comma: phones show the digits. */
	decimal?: boolean;
}

function TextField({ id, label: labelText, value, onChange, placeholder, required, decimal }: TextFieldProps) {
	return (
		<div>
			<label htmlFor={id} className={label}>
				{labelText}
			</label>
			<input id={id} type="text" inputMode={decimal ? 'decimal' : undefined} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} required={required} className={input} />
		</div>
	);
}

function Chip({ selected, onPick, text, sub }: { selected: boolean; onPick: () => void; text: string; sub?: string }) {
	return (
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			onClick={onPick}
			className={`rounded-xl border px-2 py-2 text-xs font-medium transition ${
				selected
					? 'border-amber-400 bg-white text-amber-800 dark:border-amber-500/60 dark:bg-amber-500/10 dark:text-amber-200'
					: 'border-gray-200 bg-white/60 text-gray-600 hover:bg-white dark:border-gray-700 dark:bg-transparent dark:text-gray-300 dark:hover:bg-gray-800'
			}`}
		>
			{text}
			{sub && <span className="block text-[10px] font-normal opacity-70">{sub}</span>}
		</button>
	);
}

function Toggle({ checked, onToggle, label: labelText, hint }: { checked: boolean; onToggle: () => void; label: string; hint: string }) {
	return (
		<button type="button" role="switch" aria-checked={checked} aria-label={labelText} onClick={onToggle} className="flex w-full items-start gap-3 text-left">
			<span className="min-w-0 flex-1">
				<span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{labelText}</span>
				<span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
			</span>
			<span className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-amber-500' : 'bg-gray-300 dark:bg-gray-600'}`} aria-hidden="true">
				<span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[1.375rem]' : 'left-0.5'}`} />
			</span>
		</button>
	);
}
