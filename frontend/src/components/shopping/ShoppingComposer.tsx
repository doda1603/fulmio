import { plural, t } from '@lingui/core/macro';
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type SubmitEvent, type TouchEvent } from 'react';
import { getCategory, guessCategory } from '$lib/shoppingCategories';
import { frequentItems, parseItemInput, rankSuggestions, splitItemInput } from '$lib/shoppingInput';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { matchTemplates, type ShoppingTemplate } from '$lib/shoppingTemplates';
import { Icon } from '../ui/Icon';
import { btnRound, kicker } from './ui';

interface Props {
	purchasedItems: ShoppingListItem[];
	templates: ShoppingTemplate[];
	/** Adds everything typed or pasted, possibly several items at once. False if nothing was added. */
	onSubmitText: (text: string) => boolean;
	/** Puts a previously bought item back on the list, optionally with a new quantity. */
	onReactivate: (item: ShoppingListItem, quantity: string | null) => void;
	/** Opens a template to put its ingredients on the list. */
	onTemplate: (template: ShoppingTemplate) => void;
	/** A tap is about to open the keyboard: the last moment to move the bar out of its way. */
	onBeforeKeyboard: () => void;
}

type Option = { id: string; template: ShoppingTemplate } | { id: string; template: null; item: ShoppingListItem };

const MAX_SUGGESTIONS = 6;
const MAX_FREQUENT = 10;
const MIN_NAME_LENGTH = 2;
/** A finger that moved further than this scrolls, it does not tap. */
const TAP_SLOP_PX = 10;

/** Phones have no key to put the keyboard away, so the bar offers one. */
const hasTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

function optionsFor(text: string, purchasedItems: ShoppingListItem[], templates: ShoppingTemplate[]): Option[] {
	const parts = splitItemInput(text);
	const asItem = (item: ShoppingListItem): Option => ({ id: item.id, template: null, item });
	if (!text.trim()) return frequentItems(purchasedItems, MAX_FREQUENT).map(asItem);
	if (parts.length !== 1) return [];
	const { name } = parseItemInput(parts[0]);
	const known = name.length >= MIN_NAME_LENGTH ? rankSuggestions(name, purchasedItems, MAX_SUGGESTIONS) : [];
	return [...matchTemplates(parts[0], templates).map((template) => ({ id: `template:${template.id}`, template })), ...known.map(asItem)];
}

/** What the text will become, shown below it. */
function previewOf(text: string) {
	const entries = splitItemInput(text).map(parseItemInput);
	if (entries.length > 1) return { text: t`${entries.length} Artikel: ${entries.map((entry) => entry.name).join(', ')}`, category: null };
	const [entry] = entries;
	if (!entry?.name) return null;
	return { text: [entry.name, entry.quantity].filter(Boolean).join(' · '), category: getCategory(guessCategory(entry.name)) };
}

/** Keeps the focus in the field: a tap on a control of the bar must not close the keyboard. */
function keepFocus(event: MouseEvent) {
	event.preventDefault();
}

export function ShoppingComposer({ purchasedItems, templates, onSubmitText, onReactivate, onTemplate, onBeforeKeyboard }: Props) {
	const [text, setText] = useState('');
	const [focused, setFocused] = useState(false);
	/** Chosen with the arrow keys, counts only for the options it was chosen from. */
	const [choice, setChoice] = useState({ among: '', index: -1 });
	const input = useRef<HTMLInputElement>(null);
	const tapStart = useRef<{ x: number; y: number } | null>(null);

	const typing = text.trim().length > 0;
	const options = optionsFor(text, purchasedItems, templates);
	const optionsTitle = !typing ? t`Oft gekauft` : options.some((option) => option.template) ? t`Vorschläge` : t`Schon mal gekauft`;
	const showOptions = focused && options.length > 0;
	const among = [text, ...options.map((option) => option.id)].join('\n');
	const activeIndex = choice.among === among ? choice.index : -1;
	const parts = splitItemInput(text);
	const quantity = parts.length === 1 ? parseItemInput(parts[0]).quantity : null;
	const preview = focused ? previewOf(text) : null;

	/**
	 * The field empties at once and keeps the focus, so the next item can be typed while
	 * this one is on its way. Phones only open the keyboard for a tap, not for a later focus().
	 */
	function submit(value: string) {
		if (!value.trim()) return;
		input.current?.focus();
		// Nothing was added: give the text back.
		setText(onSubmitText(value) ? '' : value);
	}

	function pick(option: Option) {
		setText('');
		if (option.template) {
			input.current?.blur();
			onTemplate(option.template);
		} else {
			onReactivate(option.item, quantity);
			input.current?.focus();
		}
	}

	function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (showOptions && activeIndex >= 0) pick(options[activeIndex]);
		else submit(text);
	}

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			input.current?.blur();
		} else if (showOptions && event.key === 'ArrowDown') {
			event.preventDefault();
			setChoice({ among, index: (activeIndex + 1) % options.length });
		} else if (showOptions && event.key === 'ArrowUp') {
			event.preventDefault();
			setChoice({ among, index: activeIndex <= 0 ? options.length - 1 : activeIndex - 1 });
		}
	}

	function handlePaste(event: ClipboardEvent) {
		const pasted = event.clipboardData.getData('text');
		// A text input would swallow the line breaks of a pasted list, so it is added right away.
		if (!/\r?\n/.test(pasted.trim())) return;
		event.preventDefault();
		submit(pasted);
	}

	// A field at the bottom edge lies where the keyboard will be. Phones then scroll
	// the whole page to show it, and the list jumps away under the finger. So the tap
	// is taken over: first the bar moves up (onBeforeKeyboard), then the field gets
	// the focus, already clear of the keyboard, and the page stays where it is.
	function handleTouchStart(event: TouchEvent) {
		const touch = event.touches[0];
		tapStart.current = focused || event.touches.length > 1 ? null : { x: touch.clientX, y: touch.clientY };
	}

	function handleTouchEnd(event: TouchEvent) {
		const start = tapStart.current;
		tapStart.current = null;
		const touch = event.changedTouches[0];
		if (!start || focused || !touch) return;
		if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > TAP_SLOP_PX) return;
		// Without this the browser would click where the field was before it moved.
		event.preventDefault();
		onBeforeKeyboard();
		input.current?.focus({ preventScroll: true });
	}

	return (
		// Phone: options sit above the field, right over the keyboard. Desktop: they drop down below it.
		<div className="relative flex flex-col gap-2">
			{showOptions && (
				<div className="sl-options md:absolute md:inset-x-0 md:top-full md:z-30 md:mt-2 md:rounded-[1.25rem] md:p-3">
					<p className={`${kicker} m-0 mb-1.5 hidden md:block`}>{optionsTitle}</p>
					<ul
						className="-mx-3 m-0 flex list-none gap-2 overflow-x-auto px-3 py-0.5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0 [&::-webkit-scrollbar]:hidden"
						role="listbox"
						aria-label={optionsTitle}
					>
						{options.map((option, index) => (
							<li key={option.id} className="shrink-0" role="option" aria-selected={index === activeIndex}>
								<button
									type="button"
									tabIndex={-1}
									className={`sl-suggest inline-flex h-10 items-center gap-1.5 rounded-full pl-2.5 pr-3.5 text-sm font-medium text-(--sl-ink) transition active:scale-[0.97] ${index === activeIndex ? 'sl-suggest-on' : ''}`}
									onMouseDown={keepFocus}
									onClick={() => pick(option)}
								>
									<OptionLabel option={option} quantity={quantity} />
								</button>
							</li>
						))}
					</ul>
				</div>
			)}

			<form className="flex items-end gap-2" onSubmit={handleSubmit}>
				{focused && hasTouch && (
					<button type="button" className={`${btnRound} !h-12 !w-12`} aria-label={t`Tastatur schließen`} onMouseDown={keepFocus} onClick={() => input.current?.blur()}>
						<Icon name="caret-down" className="h-5 w-5" />
					</button>
				)}
				<div className="sl-field min-w-0 flex-1 rounded-[1.5rem] px-4">
					<input
						ref={input}
						value={text}
						onChange={(event) => setText(event.target.value)}
						type="text"
						aria-label={t`Artikel hinzufügen`}
						placeholder={t`Artikel hinzufügen, z.B. 2 Milch`}
						autoComplete="off"
						autoCapitalize="sentences"
						enterKeyHint="enter"
						className="block h-12 w-full bg-transparent text-base text-(--sl-ink) placeholder:text-(--sl-ink-4) focus:outline-none"
						onTouchStart={handleTouchStart}
						onTouchEnd={handleTouchEnd}
						onFocus={() => setFocused(true)}
						onBlur={() => setFocused(false)}
						onKeyDown={handleKeyDown}
						onPaste={handlePaste}
					/>
					{preview && (
						<p className="m-0 -mt-1.5 flex items-center gap-1.5 pb-2 text-xs text-(--sl-ink-3)" aria-live="polite">
							<span className="min-w-0 truncate">{preview.text}</span>
							{preview.category && (
								<span className="inline-flex shrink-0 items-center gap-1">
									· <Icon name={preview.category.icon} className="h-3.5 w-3.5" />
									{preview.category.label}
								</span>
							)}
						</p>
					)}
				</div>
				<button
					type="submit"
					className="sl-volt flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-50 disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--sl-focus)"
					disabled={!typing}
					aria-label={t`Hinzufügen`}
					onMouseDown={keepFocus}
				>
					<Icon name="plus" className="h-6 w-6" />
				</button>
			</form>
		</div>
	);
}

function OptionLabel({ option, quantity }: { option: Option; quantity: string | null }) {
	const note = option.template ? plural(option.template.items.length, { one: '# Zutat', other: '# Zutaten' }) : quantity || option.item.quantity;
	return (
		<>
			<Icon name={option.template ? 'cooking-pot' : 'plus'} className="h-4 w-4 text-(--sl-ink-3)" />
			<span className="max-w-44 truncate">{option.template ? option.template.name : option.item.name}</span>
			{note && <span className="text-xs tabular-nums text-(--sl-ink-3)">{note}</span>}
		</>
	);
}
