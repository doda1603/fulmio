import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { answerCents, answersPerDay, describeModel, endOf, formatCents, formatSeconds, isQuick, nameParts, ORDERS, sentenceSeconds, sortModels, type ModelOrder } from '$lib/crew/models';
import type { ModelFacts } from '$lib/crew/types';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';

/** Strength, price and speed next to each other, so that two models can be compared at a glance. */
export function Facts({ model, daily = 0 }: { model: ModelFacts; daily?: number }) {
	const seconds = sentenceSeconds(model);
	const budget = answersPerDay(model, daily);
	return (
		<dl className="cw-facts">
			<div>
				<dt>{t`Leistung`}</dt>
				<dd>
					{model.score > 0 ? (
						<>
							{model.score}
							<span className="cw-meter" aria-hidden="true">
								<i style={{ width: `${Math.round((100 * model.score) / Math.max(model.top_score, model.score))}%` }} />
							</span>
						</>
					) : (
						t({ message: 'offen', context: 'not rated yet' })
					)}
				</dd>
			</div>
			<div>
				<dt>{t`Je Antwort`}</dt>
				<dd>{formatCents(answerCents(model))}</dd>
				{budget && <dd className="cw-fact-more">{budget}</dd>}
			</div>
			<div>
				<dt>{t`Erster Satz`}</dt>
				<dd>{seconds === null ? t`nicht gemessen` : t`nach ${formatSeconds(seconds)}`}</dd>
			</div>
		</dl>
	);
}

/** What sets a model apart. Searching the web is no such thing: OpenRouter does it for all of them. */
export function Traits({ model }: { model: ModelFacts }) {
	const end = endOf(model);
	const quick = isQuick(model);
	if (!model.images && !quick && !end) return null;
	return (
		<span className="flex flex-wrap gap-1.5">
			{model.images && (
				<span className="cw-trait">
					<Icon name="image" className="h-3.5 w-3.5" />
					{t`sieht Bilder`}
				</span>
			)}
			{quick && (
				<span className="cw-trait">
					<Icon name="microphone" className="h-3.5 w-3.5" />
					{t`schnell zum Reden`}
				</span>
			)}
			{end && (
				<span className="cw-trait" data-warn="">
					{end}
				</span>
			)}
		</span>
	);
}

export function OrderChips({ order, orders = ORDERS, onChange }: { order: ModelOrder; orders?: typeof ORDERS; onChange: (order: ModelOrder) => void }) {
	return (
		<div className="space-y-2">
			<div className="flex flex-wrap gap-1.5" role="group" aria-label={t`Sortieren nach`}>
				{orders.map((o) => (
					<button key={o.id} type="button" className="cw-chip" aria-pressed={o.id === order} onClick={() => onChange(o.id)}>
						{o.label}
					</button>
				))}
			</div>
			<p className="cw-note">{ORDERS.find((o) => o.id === order)!.note}</p>
		</div>
	);
}

/** Where the numbers come from. The rating may only be shown with its source. */
export function FactsNote() {
	return (
		<p className="cw-note">
			<Trans>
				Leistung: Intelligence Index von{' '}
				<a href="https://artificialanalysis.ai" target="_blank" rel="noopener noreferrer" className="underline">
					Artificial Analysis
				</a>
				, 0 bis 100, nicht eigens für Deutsch. Preis: geschätzt für eine übliche Antwort in US-Cent, mit Websuche kommt rund 0,5 ct je Suche dazu. Erster Satz: in Crew gemessen, im Gespräch kommen Mitschreiben und Stimme dazu.
			</Trans>
		</p>
	);
}

/** What counts if nobody chooses a model */
export interface ModelDefault {
	title: string;
	note: string;
	/** The model behind it, if this account may know it */
	model?: ModelFacts;
}

interface FieldProps {
	label: string;
	models: readonly ModelFacts[];
	value: string;
	standard?: ModelDefault;
	onOpen: () => void;
}

/** Takes the place of a select: shows what is chosen, a tap opens the cards. */
export function ModelField({ label, models, value, standard, onOpen }: FieldProps) {
	const chosen = models.find((m) => m.id === value);
	const shown = chosen ?? standard?.model;
	const title = chosen ? nameParts(chosen.name).short : (standard?.title ?? (value || t`Bitte wählen`));
	const seconds = shown && sentenceSeconds(shown);
	const facts = shown && [!chosen && nameParts(shown.name).short, t`${formatCents(answerCents(shown))} je Antwort`, seconds && t`erster Satz nach ${formatSeconds(seconds)}`].filter(Boolean).join(' · ');
	return (
		<div>
			<span className="cw-label mb-1.5 block">{label}</span>
			<button type="button" className="cw-input flex items-center gap-2 text-left" aria-label={t`${label}: ${title}. Ändern`} onClick={onOpen}>
				<span className="min-w-0 flex-1">
					<span className="block truncate">{title}</span>
					{facts && <span className="cw-label block truncate">{facts}</span>}
				</span>
				<Icon name="caret-right" className="h-4 w-4" />
			</button>
		</div>
	);
}

interface ListProps {
	title: string;
	models: readonly ModelFacts[];
	value: string;
	standard?: ModelDefault;
	/** In a voice channel speed comes first */
	start?: ModelOrder;
	daily?: number;
	onChoose: (id: string) => void;
	onBack: () => void;
}

/** All models somebody can choose from, as cards. Takes the place of the form it belongs to. */
export function ModelList({ title, models, value, standard, start = 'value', daily, onChoose, onBack }: ListProps) {
	const [order, setOrder] = useState(start);
	const choose = (id: string) => {
		onChoose(id);
		onBack();
	};
	return (
		<>
			<SheetHeader title={title} />
			<SheetBody>
				<div className="space-y-4">
					{models.length > 1 && <OrderChips order={order} onChange={setOrder} />}
					<ul className="space-y-2">
						{standard && (
							<li>
								<button type="button" className="cw-choice cw-model" aria-pressed={!value} onClick={() => choose('')}>
									<span className="min-w-0 flex-1">
										<span className="block font-semibold">{standard.title}</span>
										<span className="cw-note block">{standard.model ? t`${standard.note} Zurzeit ${nameParts(standard.model.name).short}.` : standard.note}</span>
									</span>
								</button>
							</li>
						)}
						{sortModels(models, order).map((model) => {
							const { maker, short } = nameParts(model.name);
							return (
								<li key={model.id}>
									<button type="button" className="cw-choice cw-model" aria-pressed={model.id === value} onClick={() => choose(model.id)}>
										<span className="min-w-0 flex-1 space-y-2">
											<span className="block">
												<span className="font-semibold">{short}</span>
												{maker && <span className="cw-label">{` ${t`von ${maker}`}`}</span>}
												<span className="cw-note block">{describeModel(model)}</span>
											</span>
											<Facts model={model} daily={daily} />
											<Traits model={model} />
										</span>
									</button>
								</li>
							);
						})}
					</ul>
					<FactsNote />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onBack}>
					{t`Zurück`}
				</button>
			</SheetFooter>
		</>
	);
}
