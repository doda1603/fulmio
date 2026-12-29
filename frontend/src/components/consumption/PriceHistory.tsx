import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { createPricePeriod, deletePricePeriod, getPricePeriods, todayString } from '$lib/consumptionService';
import { displayDate, example, fmtEuro, parseDecimal } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { btnPrimary, btnSecondary, card, dateInput, input, label } from './ui';

interface Props {
	meterId: string;
	unit: string;
}

export function PriceHistory({ meterId, unit }: Props) {
	const [version, setVersion] = useState(0);
	const [showForm, setShowForm] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const { data, pending, error: loadError } = useLoaded(`${meterId}/${version}`, () => getPricePeriods(meterId));
	const periods = data ?? [];
	const newestFirst = [...periods].reverse();
	const today = todayString();
	const current = newestFirst.find((p) => p.valid_from <= today) ?? null;
	const error = actionError ?? loadError;

	function reload(): void {
		setActionError(null);
		setVersion((v) => v + 1);
	}

	async function remove(id: string): Promise<void> {
		if (confirmDeleteId !== id) {
			setConfirmDeleteId(id);
			return;
		}
		const problem = await failureOf(() => deletePricePeriod(meterId, id), t`Fehler beim Löschen`);
		if (problem) {
			setActionError(problem);
			return;
		}
		setConfirmDeleteId(null);
		reload();
	}

	return (
		<div className="space-y-4">
			{current && (
				<div className={`${card} flex flex-wrap items-center gap-x-6 gap-y-2 p-4 sm:p-5`}>
					<div>
						<p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t`Aktueller Arbeitspreis`}</p>
						<p className="text-xl font-bold text-gray-900 dark:text-gray-100">{current.price_per_unit != null ? `${fmtEuro(current.price_per_unit, 4)}/${unit}` : '–'}</p>
					</div>
					<div>
						<p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t`Grundgebühr`}</p>
						<p className="text-xl font-bold text-gray-900 dark:text-gray-100">{current.base_fee_month != null ? t`${fmtEuro(current.base_fee_month, 2)}/Monat` : '–'}</p>
					</div>
				</div>
			)}

			<div className={`${card} overflow-hidden`}>
				<div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
					<div>
						<h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t`Preisverlauf`}</h3>
						<p className="text-xs text-gray-500 dark:text-gray-400">{t`Kosten werden für jeden Zeitraum mit dem damals gültigen Tarif berechnet.`}</p>
					</div>
					{!showForm && (
						<button
							type="button"
							onClick={() => setShowForm(true)}
							className="shrink-0 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
						>
							{t`+ Tarifwechsel`}
						</button>
					)}
				</div>

				{showForm && (
					<PriceForm
						meterId={meterId}
						unit={unit}
						onCancel={() => setShowForm(false)}
						onSaved={() => {
							setShowForm(false);
							reload();
						}}
					/>
				)}

				<ErrorLine message={error} />

				{pending ? (
					<div className="flex justify-center py-8">
						<div className="h-6 w-6 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
					</div>
				) : periods.length === 0 ? (
					<p className="border-t border-gray-100 px-4 py-6 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400 sm:px-5">
						{t`Noch keine Preise hinterlegt – ohne Preis gibt es keine Kostenschätzung.`}
					</p>
				) : (
					<ul className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
						{newestFirst.map((p) => (
							<li key={p.id} className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5">
								<div className="min-w-0">
									<p className="text-sm font-medium text-gray-900 dark:text-gray-100">
										{p.price_per_unit != null ? `${fmtEuro(p.price_per_unit, 4)}/${unit}` : '–'}{' '}
										{p.base_fee_month != null && <span className="font-normal text-gray-400">· {t`${fmtEuro(p.base_fee_month, 2)}/Monat`}</span>}{' '}
										{current?.id === p.id && (
											<span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{t`aktuell`}</span>
										)}
									</p>
									<p className="truncate text-xs text-gray-500 dark:text-gray-400">
										{p.valid_from === '1970-01-01' ? t`gültig ab Beginn` : t`gültig ab ${displayDate(p.valid_from)}`} {p.note && <span className="text-gray-400">· {p.note}</span>}
									</p>
								</div>
								<button
									type="button"
									onClick={() => remove(p.id)}
									onBlur={() => setConfirmDeleteId((id) => (id === p.id ? null : id))}
									aria-label={t`Preiseintrag löschen`}
									className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
										confirmDeleteId === p.id
											? 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400'
											: 'text-gray-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20'
									}`}
								>
									{confirmDeleteId === p.id ? t`Löschen?` : '✕'}
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
		</div>
	);
}

interface PriceFormProps {
	meterId: string;
	unit: string;
	onCancel: () => void;
	onSaved: () => void;
}

/** Appears empty each time, its fields live only as long as it is open. */
function PriceForm({ meterId, unit, onCancel, onSaved }: PriceFormProps) {
	const [validFrom, setValidFrom] = useState(todayString);
	const [priceText, setPriceText] = useState('');
	const [feeText, setFeeText] = useState('');
	const [note, setNote] = useState('');

	const price = parseDecimal(priceText);
	const fee = parseDecimal(feeText);

	async function send(): Promise<void> {
		await createPricePeriod(meterId, { valid_from: validFrom, price_per_unit: price, base_fee_month: fee, note: note.trim() || null });
		onSaved();
	}

	const [error, save, saving] = useActionState(() => failureOf(send, t`Fehler beim Speichern`), null);

	return (
		<>
			<form onSubmit={submitTo(save)} className="space-y-3 border-t border-gray-100 p-4 dark:border-gray-800 sm:p-5">
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
					<div>
						<label htmlFor="pp-date" className={label}>{t`Gültig ab`}</label>
						<input id="pp-date" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className={dateInput} />
					</div>
					<div>
						<label htmlFor="pp-price" className={label}>{t`Arbeitspreis (€/${unit})`}</label>
						<input id="pp-price" type="text" inputMode="decimal" value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder={example(0.32)} className={input} />
					</div>
					<div>
						<label htmlFor="pp-fee" className={label}>{t`Grundgebühr (€/Monat)`}</label>
						<input id="pp-fee" type="text" inputMode="decimal" value={feeText} onChange={(e) => setFeeText(e.target.value)} placeholder={example(12.5, 2)} className={input} />
					</div>
				</div>
				<div>
					<label htmlFor="pp-note" className={label}>{t`Notiz`}</label>
					<input id="pp-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t`z.B. neuer Anbieter`} className={input} />
				</div>
				<div className="flex justify-end gap-2">
					<button type="button" className={btnSecondary} onClick={onCancel}>{t`Abbrechen`}</button>
					<button type="submit" className={btnPrimary} disabled={saving || (price == null && fee == null)}>{saving ? t`Speichere…` : t`Speichern`}</button>
				</div>
			</form>
			<ErrorLine message={saving ? null : error} />
		</>
	);
}

function ErrorLine({ message }: { message: string | null }) {
	return message && <p className="mx-4 mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">{message}</p>;
}
