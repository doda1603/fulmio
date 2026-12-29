import { plural, t } from '@lingui/core/macro';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { User } from '$lib/authService';
import { usePushDevice } from '$lib/push/usePushDevice';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { useStoredChoice } from '$lib/react/useStoredChoice';
import { isOwnOrder, NO_HABITS } from '$lib/shoppingHabits';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { opItemId } from '$lib/shoppingOps';
import { createShoppingSession, type ShoppingSession } from '$lib/shoppingSession';
import type { ShoppingTemplate } from '$lib/shoppingTemplates';
import { defaultListLabel, groupItems, heroCaption, type ShoppingView } from '$lib/shoppingView';
import { roomOnTop } from '$lib/ui/roomOnTop';
import { revealDelta } from '$lib/ui/keyboardInset';
import { Icon } from '../ui/Icon';
import { ShoppingAislesSheet, type AisleMode } from './ShoppingAislesSheet';
import { ShoppingComposer } from './ShoppingComposer';
import { ShoppingDueStrip } from './ShoppingDueStrip';
import { ShoppingHeader, type MenuEntry } from './ShoppingHeader';
import { ShoppingHero, type SyncState } from './ShoppingHero';
import { ShoppingItemSheet } from './ShoppingItemSheet';
import { ConfirmDialog, NameDialog, type Naming, type Question } from './ShoppingListDialogs';
import { ShoppingListPicker } from './ShoppingListPicker';
import { ShoppingNotifySheet } from './ShoppingNotifySheet';
import { ShoppingOpenList, type ViewMode } from './ShoppingOpenList';
import { ShoppingPurchasedList } from './ShoppingPurchasedList';
import { ShoppingReturnList } from './ShoppingReturnList';
import { ShoppingShareSheet } from './ShoppingShareSheet';
import { ShoppingStats } from './ShoppingStats';
import { ShoppingTemplatesSheet } from './ShoppingTemplatesSheet';
import { ShoppingToasts } from './ShoppingToasts';
import { ShoppingTripBar } from './ShoppingTripBar';
import { card } from './ui';

interface Props {
	user: User | null;
	/** List named in the address, `default` is the one without an id. */
	wantedList: string | null;
	/** Puts the open list into the address, null is the default list. */
	showInUrl: (listId: string | null) => void;
}

const VIEW_MODES: [ViewMode, ViewMode] = ['aisles', 'custom'];
const AISLE_MODES: [AisleMode, AisleMode] = ['learned', 'usual'];

/** A change that is not through after this long shows as pending. Usually it takes a blink. */
const SLOW_SYNC_MS = 2_500;

export function ShoppingPage({ user, ...address }: Props) {
	if (!user) {
		return (
			<main className="sl-main mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-8">
				<div className={`${card} mx-auto max-w-md p-8 text-center`}>
					<h1 className="m-0 text-lg font-semibold text-(--sl-ink)">{t`Lade Benutzer …`}</h1>
					<p className="m-0 mt-2 text-sm text-(--sl-ink-3)">{t`Bitte melde dich an, um deine Einkaufsliste zu sehen.`}</p>
				</div>
			</main>
		);
	}
	const sharesDefault = Boolean(user.is_admin || user.shares_default_list);
	// Another account, or another default list: everything starts anew
	return <Page key={`${user.id}:${sharesDefault}`} userId={user.id} username={user.username} sharesDefault={sharesDefault} {...address} />;
}

interface PageProps extends Omit<Props, 'user'> {
	userId: string;
	username: string;
	sharesDefault: boolean;
}

type Sheet = 'lists' | 'share' | 'stats' | 'aisles' | 'notify' | { template: ShoppingTemplate | null };

function Page(options: PageProps) {
	const { userId } = options;
	const [session] = useState(() => createShoppingSession(options));
	const view = useSyncExternalStore(session.subscribe, session.getView);
	useEffect(() => session.start(), [session]);

	const [sheet, setSheet] = useState<Sheet | null>(null);
	const [naming, setNaming] = useState<Naming | null>(null);
	const [question, setQuestion] = useState<Question | null>(null);
	const [viewMode, setViewMode] = useStoredChoice('shopping_view_mode', VIEW_MODES);
	const [aisleMode, setAisleMode] = useStoredChoice('shopping_aisle_mode', AISLE_MODES);

	const { currentList, myTrip, othersOut, purchasedItems, asideItems, recentlyDone, olderPurchased, habits } = view;
	const learnedOrder = aisleMode === 'learned' && isOwnOrder(habits.aisles);
	const groups = groupItems(view.activeItems, viewMode === 'custom' ? null : learnedOrder ? habits.aisles : NO_HABITS.aisles);
	const { sync, pendingIds, pendingCount } = useSyncState(view);
	const { dock, liftDock } = useDock(view);
	const { way: push } = usePushDevice();

	// Sharing needs a list of its own. It can go while the sheet is open: another member deleted it.
	if (sheet === 'share' && !currentList) setSheet(null);

	// Someone is out and the user learns it only now: worth knowing whether this device gets messages

	const closeSheet = () => setSheet(null);
	const templates = typeof sheet === 'object' ? sheet : null;

	function openLists() {
		setSheet('lists');
		session.refreshLists();
	}

	function openStats() {
		setSheet('stats');
		void session.loadEvents();
	}

	function openTemplates(template: ShoppingTemplate | null = null) {
		setSheet({ template });
		if (!template) void session.loadTemplates();
	}

	function askForNewList() {
		setSheet(null);
		setNaming({ mode: 'create', name: '', onSubmit: session.createList });
	}

	function askToClear(items: ShoppingListItem[]) {
		setQuestion({
			title: t`Erledigte löschen?`,
			message: plural(items.length, { one: '# erledigter Artikel wird endgültig gelöscht und nicht mehr vorgeschlagen.', other: '# erledigte Artikel werden endgültig gelöscht und nicht mehr vorgeschlagen.' }),
			confirmLabel: t`Alle löschen`,
			onConfirm: () => session.deleteForGood(items)
		});
	}

	const menu: MenuEntry[][] = [
		[
			{ icon: 'cooking-pot', text: t`Vorlagen`, onClick: () => openTemplates() },
			{ icon: 'trophy', text: t`Punkte & Statistik`, onClick: openStats },
			{ icon: 'path', text: t`Reihenfolge der Gänge`, onClick: () => setSheet('aisles') },
			...(view.isShared ? [{ icon: 'bell', text: t`Benachrichtigungen`, onClick: () => setSheet('notify') } as const] : []),
			{ icon: 'list-bullets', text: t`Liste wechseln`, onClick: openLists },
			{ icon: 'plus', text: t`Neue Liste`, onClick: askForNewList },
			...(currentList?.is_owner ? manageEntries(session, currentList, () => setSheet('share'), setNaming) : [])
		],
		[
			...(purchasedItems.length > 0 ? [{ icon: 'trash', text: t`Erledigte löschen`, danger: true, onClick: () => askToClear(purchasedItems) } as const] : []),
			...(currentList ? [endEntry(session, currentList, setQuestion)] : [])
		]
	];

	return (
		<>
			<main className="sl-main mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-8">
				<ShoppingHeader title={view.listTitle} menu={menu} onSwitchList={openLists} />

				<ShoppingHero
					view={view}
					sync={sync}
					pendingCount={pendingCount}
					caption={heroCaption(view, viewMode === 'custom' ? null : groups.length)}
					onSend={session.sendByHand}
					onOpenStats={openStats}
				>
					{view.isShared && (
						<ShoppingTripBar mine={myTrip} others={othersOut} offerPush={push !== null && push !== 'on' && push !== 'unsupported' && push !== 'app'} onTrip={session.setTrip} onOpenPush={() => setSheet('notify')} />
					)}
				</ShoppingHero>

				<div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
					<div className="flex min-w-0 flex-col gap-5">
						{/* Add bar: in the page on desktop, on phones fixed above the bottom navigation
						    and above the keyboard as soon as it opens */}
						<div className="sl-dock" ref={dock}>
							<ShoppingComposer
								purchasedItems={purchasedItems}
								templates={view.templates}
								onSubmitText={session.addText}
								onReactivate={session.reactivate}
								onTemplate={openTemplates}
								onBeforeKeyboard={liftDock}
							/>
						</div>

						<ShoppingDueStrip due={view.due} onAdd={session.addDue} onHide={session.hideDue} />

						<ShoppingOpenList
							session={session}
							view={view}
							userId={userId}
							groups={groups}
							mode={viewMode}
							learnedOrder={learnedOrder}
							pendingIds={pendingIds}
							onMode={setViewMode}
							onOpenAisles={() => setSheet('aisles')}
							onOpenStats={openStats}
							onOpenTemplates={() => openTemplates()}
						/>

						{asideItems.length > 0 && (
							<ShoppingReturnList
								id="sl-aside-title"
								title={t`Gab’s nicht`}
								items={asideItems}
								pendingIds={pendingIds}
								mark={<Icon name="prohibit" className="h-5 w-5 text-(--sl-ink-3)" />}
								nameClass="text-(--sl-ink-2)"
								action={(name) => t`„${name}“ doch wieder auf die Liste setzen`}
								onReturn={session.bringBack}
							>
								<p className="m-0 mt-2 px-1 text-xs text-(--sl-ink-3)">{plural(asideItems.length, { one: 'Beim nächsten Einkauf steht es wieder auf der Liste.', other: 'Beim nächsten Einkauf stehen sie wieder auf der Liste.' })}</p>
							</ShoppingReturnList>
						)}
					</div>

					<div className="flex min-w-0 flex-col gap-4">
						{recentlyDone.length > 0 && (
							<ShoppingReturnList
								id="sl-done-title"
								title={t`Im Wagen`}
								items={recentlyDone}
								pendingIds={pendingIds}
								highlightId={view.flash?.id}
								mark={
									<span className="sl-check sl-check-on">
										<Icon name="check" className="h-3.5 w-3.5" />
									</span>
								}
								nameClass="text-(--sl-ink-3) line-through"
								action={(name) => t`„${name}“ wieder auf die Liste setzen`}
								tooltip={t`Wieder auf die Liste`}
								onReturn={session.reactivate}
							/>
						)}
						<ShoppingPurchasedList
							items={olderPurchased}
							pendingIds={pendingIds}
							onReactivate={session.reactivate}
							onDelete={session.deleteItem}
							onClearAll={() => askToClear(olderPurchased)}
						/>
					</div>
				</div>
			</main>

			<ShoppingToasts undo={view.undo} atTop={sheet !== null || naming !== null || question !== null || view.editingItem !== null} onUndo={session.runUndo} />

			<ShoppingItemSheet
				item={view.editingItem}
				onSave={session.saveEdit}
				onDelete={session.deleteItem}
				onMissing={(item, edit) => {
					if (session.saveEdit(item, edit)) session.markMissing(item);
				}}
				onClose={() => session.edit(null)}
			/>
			{currentList && <ShoppingShareSheet open={sheet === 'share'} list={currentList} onPatch={session.patchList} onClose={closeSheet} />}
			<ShoppingStats
				open={sheet === 'stats'}
				events={view.events}
				stats={view.shopperStats}
				loading={view.eventsLoading}
				error={view.eventsError}
				userId={userId}
				listTitle={view.listTitle}
				isShared={view.isShared}
				onClose={closeSheet}
			/>
			<ShoppingAislesSheet open={sheet === 'aisles'} habits={habits} mode={aisleMode} onModeChange={setAisleMode} onClose={closeSheet} />
			<ShoppingNotifySheet open={sheet === 'notify'} onClose={closeSheet} />
			<ShoppingTemplatesSheet
				open={templates !== null}
				start={templates?.template ?? null}
				templates={view.templates}
				items={view.items}
				isShared={view.isShared}
				onApply={(template, planned) => {
					closeSheet();
					session.applyTemplate(template, planned);
				}}
				onSave={session.storeTemplate}
				onDelete={session.removeTemplate}
				onClose={closeSheet}
			/>
			<ShoppingListPicker
				open={sheet === 'lists'}
				lists={view.lists}
				currentList={currentList}
				defaultLabel={defaultListLabel(options)}
				userId={userId}
				openCount={(list) => openCount(view, list?.id ?? null)}
				onClose={closeSheet}
				onSelect={(list) => {
					closeSheet();
					void session.selectList(list);
				}}
				onCreate={askForNewList}
			/>
			<NameDialog naming={naming} onClose={() => setNaming(null)} />
			<ConfirmDialog question={question} onClose={() => setQuestion(null)} />
		</>
	);
}

/** For the picker: the open list as it is here, the others as the server or the copy has them. */
function openCount({ currentList, activeItems, asideItems, lists, defaultOpen }: ShoppingView, id: string | null): number | null {
	if (id === (currentList?.id ?? null)) return activeItems.length + asideItems.length;
	return id === null ? defaultOpen : (lists.find((list) => list.id === id)?.open_count ?? null);
}

type CurrentList = NonNullable<ShoppingView['currentList']>;

/** What only the owner of a list can do. */
function manageEntries(session: ShoppingSession, { id, name }: CurrentList, onShare: () => void, onName: (naming: Naming) => void): MenuEntry[] {
	return [
		{ icon: 'users', text: t`Teilen & Mitglieder`, onClick: onShare },
		{
			icon: 'pencil-simple',
			text: t`Umbenennen`,
			onClick: () => onName({ mode: 'rename', name, onSubmit: (next) => session.renameList(id, next) })
		}
	];
}

/** The way out of a list: owners delete it for everyone, members leave it. */
function endEntry(session: ShoppingSession, list: CurrentList, ask: (question: Question) => void): MenuEntry {
	if (list.is_owner) {
		return {
			icon: 'trash',
			text: t`Liste löschen`,
			danger: true,
			onClick: () =>
				ask({
					title: t`Liste löschen?`,
					message: t`„${list.name}“ und alle Artikel darin werden für alle Mitglieder gelöscht.`,
					confirmLabel: t`Liste löschen`,
					onConfirm: () => session.deleteList(list)
				})
		};
	}
	return {
		icon: 'sign-out',
		text: t`Liste verlassen`,
		danger: true,
		onClick: () =>
			ask({
				title: t`Liste verlassen?`,
				message: t`Du siehst „${list.name}“ danach nicht mehr. Die Besitzerin oder der Besitzer kann dich erneut einladen.`,
				confirmLabel: t`Verlassen`,
				onConfirm: () => session.leaveList(list)
			})
	};
}

/** Whether changes hang, and which items they are about. One that goes through at once is not worth a word. */
function useSyncState({ ops, online, stuck }: ShoppingView): { sync: SyncState; pendingIds: ReadonlySet<string>; pendingCount: number } {
	const hasOps = ops.length > 0;
	const [slow, setSlow] = useState(false);

	useEffect(() => {
		if (!hasOps) return;
		const timer = setTimeout(() => setSlow(true), SLOW_SYNC_MS);
		return () => {
			clearTimeout(timer);
			setSlow(false);
		};
	}, [hasOps]);

	const waiting = hasOps && (!online || stuck || slow) ? ops : [];
	const pendingCount = new Set(waiting.map((op) => opItemId(op) ?? op.type)).size;
	return {
		sync: !online ? 'offline' : pendingCount > 0 ? 'pending' : 'live',
		pendingIds: new Set(waiting.map(opItemId).filter((id) => id !== null)),
		pendingCount
	};
}

// ---------- Input bar and keyboard ----------

const LIFT_MS = 1_000;
/** Sticky bar of the app at the top, plus some air. */
const TOP_BAR_PX = 64;
const REVEAL_GAP_PX = 8;
/** A new row is still sliding open when it is measured, this is its height once it is done. */
const ROW_MIN_PX = 56;

/** The wrapper of the module, keyboardInset keeps --kb and --vv-* on it. */
const rootOf = (dock: HTMLElement) => dock.closest<HTMLElement>('.sl-root')!;

/**
 * Scrolls a row into the part of the list that is really in view: below the top
 * bar, above the add bar and the keyboard. `scrollIntoView` does not know the
 * keyboard and put new items behind it. Measured against the add bar, which sits
 * at the lower edge of the visible part: Safari reports positions from there,
 * Chrome from the layout viewport, and this way both come out right.
 */
function reveal(row: Element, dock: HTMLElement, behavior: ScrollBehavior) {
	const rect = row.getBoundingClientRect();
	let bandTop = TOP_BAR_PX + roomOnTop();
	let bandBottom = window.innerHeight - 3 * REVEAL_GAP_PX;
	if (getComputedStyle(dock).position === 'fixed') {
		const dockRect = dock.getBoundingClientRect();
		bandBottom = dockRect.top - REVEAL_GAP_PX;
		if (rootOf(dock).hasAttribute('data-keyboard') && window.visualViewport) {
			bandTop = dockRect.bottom - window.visualViewport.height + REVEAL_GAP_PX;
		}
	}
	const top = revealDelta(rect.top, Math.max(rect.bottom, rect.top + ROW_MIN_PX), bandTop, bandBottom);
	if (top) window.scrollBy({ top, behavior });
}

/** The add bar: makes room for its height, gets it out of the way of the keyboard, keeps rows clear of it. */
function useDock({ flash }: ShoppingView) {
	const dock = useRef<HTMLDivElement>(null);
	const liftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const behavior = useReducedMotion() ? 'auto' : 'smooth';

	useLayoutEffect(() => {
		const node = dock.current!;
		const root = rootOf(node);
		const measure = () => root.style.setProperty('--sl-dock-h', `${node.clientHeight}px`);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => {
			observer.disconnect();
			clearTimeout(liftTimer.current);
		};
	}, []);

	useEffect(() => {
		const row = flash && document.querySelector(`[data-sort-item="${CSS.escape(flash.id)}"]`);
		if (row) reveal(row, dock.current!, behavior);
	}, [flash, behavior]);

	/**
	 * Moves the add bar to where the keyboard will end, just before it opens. Set on
	 * the element at once, not through state: the browser looks at the layout the
	 * moment the field gets the focus. From then on `data-keyboard` and `--kb` place
	 * the bar; the class only bridges the time until the keyboard is measured, and
	 * falls away by itself if none comes (hardware keyboard).
	 */
	function liftDock() {
		if (!window.matchMedia('(max-width: 767.98px)').matches) return;
		const root = rootOf(dock.current!);
		root.classList.add('sl-lift');
		clearTimeout(liftTimer.current);
		liftTimer.current = setTimeout(() => root.classList.remove('sl-lift'), LIFT_MS);
	}

	return { dock, liftDock };
}
