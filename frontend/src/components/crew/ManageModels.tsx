import { t } from '@lingui/core/macro';
import { useActionState, useDeferredValue, useState } from 'react';
import { pricePerMillion, searchModels, type AdminModel, type ManageApi, type ManageSetup } from '$lib/crew/adminApi';
import { answerCents, describeModel, formatCents, nameParts, ORDERS, tempoCandidates, topModels, type ModelOrder } from '$lib/crew/models';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { Facts, FactsNote, OrderChips, Traits } from './ModelCards';
import { attempt, press, Problem, Switch } from './parts';

interface Props {
	setup: ManageSetup;
	api: ManageApi;
	/** What the switches do */
	intro: string;
	/** Who may choose the ones that are switched on */
	choosers: string;
	/** Why a model cannot go, or what else stands behind it, by its id */
	uses: ReadonlyMap<string, { text: string; fixed: boolean }>;
	onChange: () => void;
}

/** Models agents can work with, in the whole app or on one server */
export function Models({ setup, api, intro, choosers, uses, onChange }: Props) {
	const [text, setText] = useState('');
	const wanted = useDeferredValue(text);
	const [measuredAt, setMeasuredAt] = useState(0);
	const catalog = useLoaded(`catalog-${measuredAt}`, () => api.catalog());
	const fixed = (id: string) => !!uses.get(id)?.fixed;
	const taken = new Set(setup.models.map((m) => m.id));
	const { session } = useCrew();
	const [problem, run, busy] = useActionState((_: string | null, action: () => Promise<unknown>) => attempt(action), null);

	const save = (models: Pick<AdminModel, 'id' | 'user_choice'>[]) =>
		press(() =>
			run(async () => {
				await session.run(() => api.saveModels(models));
				onChange();
			})
		);
	const add = (model: AdminModel) =>
		press(() =>
			run(async () => {
				await api.measure([model.id]);
				await session.run(() => api.saveModels([...setup.models, { id: model.id, user_choice: false }]));
				setText('');
				onChange();
			})
		);

	return (
		<>
			<p className="cw-note">{t`${intro} Preise und Abschalttermine aktualisieren sich von selbst, das Tempo misst Crew bei jeder Antwort mit.`}</p>
			<ul>
				{setup.models.map((model) => (
					<li key={model.id} className="cw-line" data-model="">
						<div className="min-w-0 flex-1">
							<ModelSummary model={model} note={uses.get(model.id)?.text} />
						</div>
						<Switch
							on={model.user_choice}
							label={t`${model.name}: ${choosers} dürfen es wählen`}
							disabled={busy}
							onChange={(user_choice) => save(setup.models.map((m) => (m.id === model.id ? { ...m, user_choice } : m)))}
						/>
						<button
							type="button"
							className="cw-icon"
							aria-label={t`${model.name} entfernen`}
							title={fixed(model.id) ? t`Ein Agent arbeitet damit` : t`Entfernen`}
							disabled={busy || fixed(model.id) || setup.models.length === 1}
							style={fixed(model.id) || setup.models.length === 1 ? { opacity: 0.35 } : undefined}
							onClick={() => save(setup.models.filter((m) => m.id !== model.id))}
						>
							<Icon name="trash" className="h-4 w-4" />
						</button>
					</li>
				))}
			</ul>
			{catalog.data && (
				<TopTen
					catalog={catalog.data}
					api={api}
					taken={taken}
					busy={busy}
					onAdd={add}
					onMeasured={() => {
						setMeasuredAt((n) => n + 1);
						onChange();
					}}
				/>
			)}
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Anderes Modell suchen`}</span>
				<input className="cw-input" type="search" placeholder={t`Anbieter oder Name`} value={text} onChange={(event) => setText(event.target.value)} />
			</label>
			{/* Not the one of the model before, while the next is being tried */}
			<Problem text={busy ? null : (problem ?? catalog.error)} />
			{busy && (
				<p className="cw-note" role="status">
					{t`Wird geprüft und gespeichert…`}
				</p>
			)}
			{catalog.data && wanted.trim() && (
				<ul>
					{searchModels(catalog.data, wanted, taken).map((model) => (
						<li key={model.id}>
							<button type="button" className="cw-act" disabled={busy} onClick={() => add(model)}>
								<Icon name="plus" className="h-4 w-4" />
								<span className="min-w-0 flex-1 py-2 text-left">
									<ModelSummary model={model} />
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</>
	);
}

/** Name, use and numbers of a model */
function ModelSummary({ model, note = '' }: { model: AdminModel; note?: string }) {
	const { maker, short } = nameParts(model.name);
	return (
		<span className="cw-summary block space-y-1.5">
			<span className="block">
				<span className="font-semibold">{short}</span>
				<span className="cw-label">{`${maker ? ` ${t`von ${maker}`}` : ''}${note ? ` · ${note}` : ''}`}</span>
				<span className="cw-note block">{describeModel(model)}</span>
			</span>
			<Facts model={model} />
			<Traits model={model} />
			<span className="cw-label block">{t`${pricePerMillion(model.prompt_price)} gelesen, ${pricePerMillion(model.completion_price)} geschrieben je Mio. Token`}</span>
		</span>
	);
}

const TOP_ORDERS = ORDERS.filter((o) => o.id !== 'cheap');

/** The best of everything OpenRouter has, to pick from. Only what the settings allow is in the catalog. */
function TopTen({ catalog, api, taken, busy, onAdd, onMeasured }: { catalog: readonly AdminModel[]; api: ManageApi; taken: ReadonlySet<string>; busy: boolean; onAdd: (model: AdminModel) => void; onMeasured: () => void }) {
	const [order, setOrder] = useState<ModelOrder>('value');
	const rated = catalog.filter((m) => m.score > 0).length;
	const top = topModels(catalog, order);
	const candidates = tempoCandidates(catalog, taken);
	const [problem, measure, measuring] = useActionState(
		() =>
			attempt(async () => {
				await api.measure(candidates.map((m) => m.id));
				onMeasured();
			}),
		null
	);
	return (
		<section className="space-y-3">
			<h3 className="text-lg font-extrabold" style={{ fontStretch: '112%' }}>
				{t`Top 10`}
			</h3>
			<OrderChips order={order} orders={TOP_ORDERS} onChange={setOrder} />
			{order === 'quick' && (
				<div className="space-y-2">
					{top.length === 0 && <p className="cw-note">{t`Noch hat Crew nichts gemessen.`}</p>}
					<button type="button" className="cw-btn" data-kind="plain" disabled={busy || measuring} onClick={() => press(measure)}>
						{measuring ? t`Misst, das dauert rund eine halbe Minute…` : t`Tempo jetzt messen`}
					</button>
					<p className="cw-note">{t`Fragt ${candidates.length} Modelle je zweimal, so wie ein Agent im Gespräch: deine und die mit dem besten Preis. Kostet höchstens ${formatCents(2 * candidates.reduce((sum, m) => sum + answerCents(m), 0))}.`}</p>
					<Problem text={problem} />
				</div>
			)}
			<ol>
				{top.map((model, i) => (
					<li key={model.id} className="cw-line" data-model="ranked">
						<span className="cw-rank" aria-hidden="true">
							{i + 1}
						</span>
						<div className="min-w-0 flex-1">
							<ModelSummary model={model} note={taken.has(model.id) ? t`schon dabei` : ''} />
						</div>
						{taken.has(model.id) ? (
							// Keeps the place of the button, so that the numbers stand below each other
							<span className="cw-icon" aria-hidden="true">
								<Icon name="check" />
							</span>
						) : (
							<button type="button" className="cw-icon" aria-label={t`${nameParts(model.name).short} hinzufügen`} title={t`Hinzufügen`} disabled={busy} onClick={() => onAdd(model)}>
								<Icon name="plus" />
							</button>
						)}
					</li>
				))}
			</ol>
			<p className="cw-note">{t`Verglichen werden nur die ${rated} von ${catalog.length} Modellen, die unabhängig bewertet sind. Ein neues prüft Crew vor dem Hinzufügen mit einer kurzen Anfrage.`}</p>
			<FactsNote />
		</section>
	);
}
