import { plural, t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import type { ShoppingListItem } from '$lib/shoppingListService';
import {
	MAX_TEMPLATE_ITEMS,
	MAX_TEMPLATE_NAME,
	TEMPLATE_EXAMPLES,
	parseTemplateText,
	planTemplate,
	templateText,
	type PlannedItem,
	type ShoppingTemplate,
	type TemplateItem
} from '$lib/shoppingTemplates';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { btnPrimary, btnText, chip, input, kicker, label } from './ui';

interface SheetProps {
	/** Template to show right away, from the add bar. */
	start: ShoppingTemplate | null;
	templates: ShoppingTemplate[];
	/** Everything on the list, to say what is on it already. */
	items: ShoppingListItem[];
	isShared: boolean;
	onApply: (template: ShoppingTemplate, planned: PlannedItem[]) => void;
	/** Null when it could not be saved, the reason is on the screen then. */
	onSave: (id: string | null, name: string, items: TemplateItem[]) => Promise<ShoppingTemplate | null>;
	onDelete: (template: ShoppingTemplate) => Promise<boolean>;
}

/** What the form starts with: a template to change, an example, or nothing. */
type Draft = Pick<ShoppingTemplate, 'name' | 'items'>;
type View = { name: 'list' } | { name: 'use'; template: ShoppingTemplate } | { name: 'edit'; template: ShoppingTemplate | null; draft: Draft };

/** Up to this many templates, the examples stand below them. */
const EXAMPLES_UNTIL = 3;
const EMPTY_DRAFT: Draft = { name: '', items: [] };

const lower = (name: string) => name.toLocaleLowerCase('de-DE');

export function ShoppingTemplatesSheet({ open, onClose, ...sheet }: SheetProps & { open: boolean; onClose: () => void }) {
	return (
		<ShoppingDialog open={open} onClose={onClose}>
			<Templates {...sheet} />
		</ShoppingDialog>
	);
}

function Templates({ start, templates, items, isShared, onApply, onSave, onDelete }: SheetProps) {
	const [view, setView] = useState<View>(start ? { name: 'use', template: start } : { name: 'list' });
	const showList = () => setView({ name: 'list' });
	const use = (template: ShoppingTemplate) => setView({ name: 'use', template });

	if (view.name === 'use') return <UseTemplate key={view.template.id} template={view.template} items={items} onApply={onApply} onBack={showList} />;
	if (view.name === 'edit') {
		return (
			<EditTemplate
				template={view.template}
				draft={view.draft}
				openItems={items.filter((item) => !item.is_purchased)}
				onSave={onSave}
				onSaved={use}
				onDelete={onDelete}
				onBack={showList}
			/>
		);
	}
	return <TemplateList templates={templates} isShared={isShared} onUse={use} onEdit={(template, draft) => setView({ name: 'edit', template, draft })} />;
}

interface ListProps {
	templates: ShoppingTemplate[];
	isShared: boolean;
	onUse: (template: ShoppingTemplate) => void;
	onEdit: (template: ShoppingTemplate | null, draft: Draft) => void;
}

function TemplateList({ templates, isShared, onUse, onEdit }: ListProps) {
	const taken = new Set(templates.map((template) => lower(template.name)));
	const examples = templates.length < EXAMPLES_UNTIL ? TEMPLATE_EXAMPLES.filter((example) => !taken.has(lower(example.name))) : [];

	return (
		<DialogContent
			title={t`Vorlagen`}
			footer={
				<button type="button" className={`${btnPrimary} w-full`} onClick={() => onEdit(null, EMPTY_DRAFT)}>
					<Icon name="plus" className="h-5 w-5" />
					{t`Neue Vorlage`}
				</button>
			}
		>
			<div className="flex flex-col gap-2 pt-1">
				{!templates.length && (
					<p className="m-0 text-sm leading-snug text-(--sl-ink-3)">
						{t`Eine Vorlage setzt alles für ein Gericht oder einen Abend auf einmal auf die Liste.`} {isShared && t`Alle auf dieser Liste können sie benutzen.`}
					</p>
				)}
				{templates.map((template) => (
					<div key={template.id} className="sl-option flex items-center rounded-2xl">
						<button
							type="button"
							className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl py-2 pl-3 text-left focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
							onClick={() => onUse(template)}
						>
							<span className="sl-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-(--sl-ink-2)">
								<Icon name="cooking-pot" className="h-5 w-5" />
							</span>
							<span className="min-w-0 flex-1">
								<span className="block truncate text-[15px] font-semibold text-(--sl-ink)">{template.name}</span>
								<span className="block truncate text-[13px] text-(--sl-ink-3)">{template.items.map((item) => item.name).join(', ')}</span>
							</span>
						</button>
						<button
							type="button"
							className="flex h-14 w-12 shrink-0 items-center justify-center rounded-2xl text-(--sl-ink-3) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
							aria-label={t`Vorlage „${template.name}“ ändern`}
							title={t`Ändern`}
							onClick={() => onEdit(template, template)}
						>
							<Icon name="pencil-simple" className="h-[18px] w-[18px]" />
						</button>
					</div>
				))}
				{examples.length > 0 && (
					<>
						<p className={`${kicker} m-0 px-1 pt-2`}>{t`Zum Anfangen`}</p>
						<div className="flex flex-wrap gap-2">
							{examples.map((example) => (
								<button key={example.name} type="button" className={chip(false)} onClick={() => onEdit(null, example)}>
									<Icon name="plus" className="h-4 w-4 text-(--sl-ink-3)" />
									{example.name}
								</button>
							))}
						</div>
					</>
				)}
			</div>
		</DialogContent>
	);
}

interface UseProps {
	template: ShoppingTemplate;
	items: ShoppingListItem[];
	onApply: (template: ShoppingTemplate, planned: PlannedItem[]) => void;
	onBack: () => void;
}

/** What the row says about the list as it is. */
function note(entry: PlannedItem): string {
	if (entry.state === 'there') return t`steht schon drauf`;
	const { onList, quantity } = entry;
	if (entry.state === 'more') return onList ? t`steht mit ${onList ?? ''} drauf, wird ${quantity ?? ''}` : t`steht drauf, wird ${quantity ?? ''}`;
	return quantity ?? '';
}

function UseTemplate({ template, items, onApply, onBack }: UseProps) {
	/** Names that stay off the list this time. */
	const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
	const planned = planTemplate(template, items).map((entry) => ({ ...entry, on: entry.state !== 'there' && !left.has(entry.name) }));
	const chosen = planned.filter((entry) => entry.on);

	function toggle({ name }: PlannedItem) {
		setLeft(left.has(name) ? new Set([...left].filter((entry) => entry !== name)) : new Set([...left, name]));
	}

	return (
		<DialogContent
			title={template.name}
			description={t`Wähle ab, was du noch zu Hause hast.`}
			footer={
				<>
					<button type="button" className={`${btnText} mr-auto !px-2`} onClick={onBack}>
						{t`Alle Vorlagen`}
					</button>
					<button type="button" className={btnPrimary} disabled={!chosen.length} onClick={() => onApply(template, chosen)}>
						{chosen.length ? t`${chosen.length} auf die Liste` : t`Nichts ausgewählt`}
					</button>
				</>
			}
		>
			<ul className="m-0 list-none p-0">
				{planned.map((entry, index) => (
					<li key={index} className="border-b border-(--sl-line) last:border-b-0">
						<button
							type="button"
							role="checkbox"
							aria-checked={entry.on}
							disabled={entry.state === 'there'}
							className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
							onClick={() => toggle(entry)}
						>
							<span className={`sl-check shrink-0 ${entry.on ? 'sl-check-on' : ''}`}>
								<Icon name="check" className="h-3.5 w-3.5" />
							</span>
							<span className={`min-w-0 flex-1 break-words text-[15px] ${entry.on ? 'font-medium text-(--sl-ink)' : 'text-(--sl-ink-3)'}`}>{entry.name}</span>
							<span className="max-w-[55%] shrink-0 text-right text-[13px] leading-snug tabular-nums text-(--sl-ink-3)">{note(entry)}</span>
						</button>
					</li>
				))}
			</ul>
		</DialogContent>
	);
}

interface EditProps {
	/** Null while a new one is written. */
	template: ShoppingTemplate | null;
	draft: Draft;
	openItems: ShoppingListItem[];
	onSave: SheetProps['onSave'];
	onSaved: (template: ShoppingTemplate) => void;
	onDelete: SheetProps['onDelete'];
	onBack: () => void;
}

function EditTemplate({ template, draft, openItems, onSave, onSaved, onDelete, onBack }: EditProps) {
	const [name, setName] = useState(draft.name);
	const [text, setText] = useState(() => templateText(draft.items));
	const [askDelete, setAskDelete] = useState(false);
	const [busy, startTransition] = useTransition();

	const parsed = parseTemplateText(text);
	const tooMany = parsed.length > MAX_TEMPLATE_ITEMS;
	const ready = !busy && name.trim() !== '' && parsed.length > 0 && !tooMany;
	const count = plural(parsed.length, { one: '# Zutat', other: '# Zutaten' });

	const save = () =>
		startTransition(async () => {
			const saved = await onSave(template?.id ?? null, name.trim(), parsed);
			if (saved) onSaved(saved);
		});

	const remove = (gone: ShoppingTemplate) =>
		startTransition(async () => {
			if (await onDelete(gone)) onBack();
		});

	return (
		<DialogContent
			title={template ? t`Vorlage ändern` : t`Neue Vorlage`}
			footer={
				<>
					{template ? (
						<button
							type="button"
							className="mr-auto inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-(--sl-down) transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
							disabled={busy}
							onClick={() => (askDelete ? remove(template) : setAskDelete(true))}
						>
							<Icon name="trash" className="h-[18px] w-[18px]" />
							{askDelete ? t`Wirklich löschen` : t`Löschen`}
						</button>
					) : (
						<button type="button" className={btnText} onClick={onBack}>
							{t`Abbrechen`}
						</button>
					)}
					<button type="submit" form="template-form" className={btnPrimary} disabled={!ready}>
						{t`Speichern`}
					</button>
				</>
			}
		>
			<form
				id="template-form"
				className="flex flex-col gap-4 pt-1"
				onSubmit={(event) => {
					event.preventDefault();
					if (ready) save();
				}}
			>
				<div>
					<label htmlFor="template-name" className={label}>
						{t`Name`}
					</label>
					<input
						id="template-name"
						type="text"
						maxLength={MAX_TEMPLATE_NAME}
						className={input}
						placeholder={t`z.B. Lasagne`}
						autoComplete="off"
						autoCapitalize="sentences"
						enterKeyHint="next"
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
				</div>
				<div>
					<div className="flex items-end justify-between gap-3">
						<label htmlFor="template-items" className={label}>
							{t`Zutaten, eine je Zeile`}
						</label>
						<span className={`mb-1.5 text-xs tabular-nums ${tooMany ? 'text-(--sl-down)' : 'text-(--sl-ink-3)'}`} aria-live="polite">
							{tooMany ? t`höchstens ${MAX_TEMPLATE_ITEMS}` : parsed.length ? count : ''}
						</span>
					</div>
					<textarea
						id="template-items"
						rows={9}
						className={`${input} resize-none leading-relaxed`}
						placeholder={[t`500g Hackfleisch`, t`2 Zwiebeln`, t`Butter`].join('\n')}
						autoComplete="off"
						autoCapitalize="sentences"
						value={text}
						onChange={(event) => setText(event.target.value)}
					/>
				</div>
				{!text.trim() && openItems.length > 0 && (
					<button type="button" className={`${chip(false)} self-start`} onClick={() => setText(templateText(openItems))}>
						<Icon name="copy" className="h-4 w-4 text-(--sl-ink-3)" />
						{t`Offene Artikel übernehmen (${openItems.length})`}
					</button>
				)}
			</form>
		</DialogContent>
	);
}
