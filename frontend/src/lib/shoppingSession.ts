/**
 * The shopping list while its page is open: loads and polls, takes changes to the queue,
 * runs trips, undo and points. Without any markup, the page subscribes to `getView` and
 * calls the methods. What is on the screen for itself (sheets, menu, order of the aisles)
 * stays with the page.
 */
import { plural, t } from '@lingui/core/macro';
import { locale } from './i18n/language';
import { get } from './store';
import { currentUser } from './authService';
import { rewardBetween, type Reward } from './shoppingGamification';
import { learnHabits, NO_HABITS } from './shoppingHabits';
import { parseItemInput, splitItemInput } from './shoppingInput';
import {
	BACKGROUND_TIMEOUT_MS,
	createShoppingList,
	deleteShoppingList,
	deleteTemplate,
	fetchListState,
	fetchPurchaseEvents,
	fetchShoppingLists,
	fetchTemplates,
	isGone,
	isOnline,
	leaveShoppingList,
	readCachedShoppers,
	readCachedShoppingList,
	readCachedShoppingLists,
	readCachedTemplates,
	readDueHiddenUntil,
	saveTemplate,
	setShoppingTrip,
	ShoppingApiError,
	updateShoppingList,
	writeCachedShoppers,
	writeCachedShoppingList,
	writeCachedShoppingLists,
	writeCachedTemplates,
	writeDueHiddenUntil,
	type ShoppingList,
	type ShoppingListItem,
	type ShoppingListState
} from './shoppingListService';
import { readCachedHabits, writeCachedHabits } from './shoppingHabitsCache';
import { applyOps, confirmOp, newItemId, opItemId, type ItemChanges, type ShoppingChange } from './shoppingOps';
import type { QueueEvent } from './shoppingQueue';
import { shoppingQueue } from './shoppingSync';
import type { PlannedItem, ShoppingTemplate, TemplateItem } from './shoppingTemplates';
import { arrivals, arrivalsMessage, tripMessage } from './shoppingTrip';
import { createShoppingView, defaultListLabel, RECENT_DONE_MS, type ShoppingState, type ShoppingView } from './shoppingView';
import { createScreenKeeper } from './ui/screenOn';
import { toast } from './ui/toast';

export const POLL_INTERVAL_MS = 15_000;
export const UNDO_TIMEOUT_MS = 5_000;
export const COMPLETE_ANIMATION_MS = 380;
const FLASH_MS = 1_500;
const REWARD_TOAST_MS = 4_000;
const TRIP_TOAST_MS = 5_000;
/** The screen stays on this long after the last check-off. */
const SCREEN_ON_IDLE_MS = 10 * 60_000;
/** Column width in the database. */
const MAX_NAME_LENGTH = 255;
const LAST_LIST_KEY = 'shopping_last_list_id';
/** ?list=default in links to the default list, which has no id. */
const DEFAULT_LIST_PARAM = 'default';
/** "Ausblenden" is for the list being written now, not for the next one. */
const DUE_HIDDEN_MS = 2 * 86_400_000;
/** The app often stays open for days, then the purchases since are missing. */
const EVENTS_MAX_AGE_MS = 6 * 60 * 60_000;

const NOBODY: ReadonlySet<string> = new Set();

/** What the sheet of an item hands back. No category means it stays. */
export interface ItemEdit {
	name: string;
	quantity: string;
	category?: string;
}

export interface SessionOptions {
	userId: string;
	username: string;
	/** Accounts that share the default list. */
	sharesDefault: boolean;
	/** List named in the address. */
	wantedList: string | null;
	/** Puts the open list into the address, null is the default list. */
	showInUrl: (listId: string | null) => void;
}

export type ShoppingSession = ReturnType<typeof createShoppingSession>;

/** The server's own words only where it refused something. "Failed to fetch" helps nobody. */
function errorMessage(err: unknown, fallback: string): string {
	return err instanceof ShoppingApiError && err.status < 500 && err.message ? err.message : fallback;
}

function sameName(a: string, b: string): boolean {
	return a.trim().toLocaleLowerCase('de-DE') === b.trim().toLocaleLowerCase('de-DE');
}

function including(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
	return new Set(set).add(id);
}

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
	return new Set([...set].filter((entry) => entry !== id));
}

function rememberListId(id: string | null) {
	try {
		if (id) localStorage.setItem(LAST_LIST_KEY, id);
		else localStorage.removeItem(LAST_LIST_KEY);
	} catch {}
}

function lastListId(): string | null {
	try {
		return localStorage.getItem(LAST_LIST_KEY);
	} catch {
		return null;
	}
}

export function createShoppingSession({ userId, username, sharesDefault, wantedList, showInUrl }: SessionOptions) {
	const work = createShoppingView({ userId, sharesDefault });
	let view: ShoppingView = work({
		snapshot: [],
		snapshotKnown: false,
		listId: null,
		hiddenIds: NOBODY,
		queued: get(shoppingQueue.queued),
		stuck: get(shoppingQueue.stuck),
		online: isOnline(),
		loading: true,
		lists: [],
		currentList: null,
		defaultOpen: null,
		shoppers: [],
		newIds: NOBODY,
		templates: [],
		events: [],
		eventsLoading: false,
		eventsError: null,
		habits: NO_HABITS,
		dueHiddenUntil: 0,
		editingId: null,
		completingIds: NOBODY,
		flash: null,
		undo: null,
		now: Date.now()
	});
	const listeners = new Set<() => void>();

	function set(change: Partial<ShoppingState>) {
		view = work({ ...view, ...change });
		for (const listener of listeners) listener();
	}

	// Bookkeeping for background refreshes and delayed deletes, nothing the page shows.
	let opened = false;
	let running = false;
	let dragging = false;
	/** Only the last request for a list counts. */
	let loadRequest = 0;
	let refreshing = false;
	let tripBusy = false;
	/** Goes up when the own trip starts or ends, so an older answer cannot undo it. */
	let tripVersion = 0;
	/** Goes up when the lists change here, so an older answer cannot undo it. */
	let listsVersion = 0;
	let listsFailed = false;
	/** List from the link or the last visit, until it is open or the user picks another. */
	let wantedListId: string | null = null;
	let undoTimer: ReturnType<typeof setTimeout> | undefined;
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	let undoCounter = 0;
	let eventsLoadedAt = 0;
	const pendingDeletes = new Map<string, { item: ShoppingListItem; listId: string | null; timer: ReturnType<typeof setTimeout> }>();
	const screen = createScreenKeeper(SCREEN_ON_IDLE_MS);

	/** Signing out empties the copies on this device. An answer still on its way must not fill them again. */
	const signedIn = () => get(currentUser)?.id === userId;
	const currentListId = () => view.currentList?.id ?? null;

	/** Queues a change of the open list. It shows at once and is sent in the background. */
	function change(what: ShoppingChange, listId: string | null = view.listId) {
		shoppingQueue.add({ ...what, list_id: listId ?? '' });
	}

	/** A queued change went through or was refused: the snapshot follows. */
	function onQueueEvent(event: QueueEvent) {
		const { op } = event;
		const id = opItemId(op);
		if (event.type === 'sent') {
			const known = view.snapshot.some((item) => item.id === id);
			const inThisList = event.item ? (event.item.list_id || null) === view.listId : known || op.type === 'reorder';
			if (inThisList) set({ snapshot: confirmOp(view.snapshot, op, event.item) });
			return;
		}
		if (op.type === 'createItem') {
			toast.error(t`„${op.name}“ konnte nicht hinzugefügt werden`);
		} else if (isGone(event.error)) {
			const gone = view.snapshot.find((item) => item.id === id);
			set({ snapshot: view.snapshot.filter((item) => item.id !== id) });
			// Already gone from the snapshot when the refresh was faster, or part of another list
			if (op.type !== 'deleteItem') toast.info(gone ? t`„${gone.name}“ wurde inzwischen gelöscht` : t`Ein Artikel, den du geändert hast, wurde inzwischen gelöscht`);
		} else {
			toast.error(errorMessage(event.error, t`Eine Änderung konnte nicht gespeichert werden`));
		}
	}

	// ---------- Laden ----------

	/** Shows the open list: first the copy on this device, then what the server says. */
	async function loadItems() {
		const listId = currentListId();
		if (view.listId !== listId || !view.snapshotKnown) {
			const kept = readCachedShoppingList(listId);
			set({
				snapshot: kept ?? [],
				snapshotKnown: kept !== null,
				listId,
				habits: readCachedHabits(listId) ?? NO_HABITS,
				dueHiddenUntil: readDueHiddenUntil(listId),
				shoppers: readCachedShoppers(listId),
				templates: readCachedTemplates(listId),
				newIds: NOBODY
			});
		}
		const request = ++loadRequest;
		const isLast = () => request === loadRequest && signedIn();
		const version = shoppingQueue.version();
		const trip = tripVersion;
		set({ loading: true });
		try {
			// With nothing to show yet, wait as long as the server needs to wake up
			const data = await fetchListState(listId, view.snapshotKnown ? BACKGROUND_TIMEOUT_MS : undefined);
			if (!isLast()) return;
			acceptState(data, listId, trip === tripVersion, version === shoppingQueue.version() || !view.snapshotKnown);
		} catch (err) {
			if (isLast() && !view.snapshotKnown) toast.error(errorMessage(err, t`Einkaufsliste konnte nicht geladen werden`));
		} finally {
			if (request === loadRequest) set({ loading: false });
		}
		// A change went through in the meantime, the answer may be from before it
		if (isLast() && version !== shoppingQueue.version()) void refresh();
	}

	/** Takes over an answer, or the part of it that nothing here has overtaken meanwhile. */
	function acceptState({ items: next, shoppers }: ShoppingListState, listId: string | null, takeShoppers: boolean, takeItems: boolean) {
		const tripBefore = view.myTrip?.since;
		if (takeShoppers) {
			set({ shoppers });
			writeCachedShoppers(shoppers, listId);
		}
		if (!takeItems) return;
		// Only if the items shown so far are from this trip as well: the copy on this device may be days old
		if (view.snapshotKnown && view.myTrip && view.myTrip.since === tripBefore) {
			announce(arrivals(applyOps(view.snapshot, view.ops, listId), applyOps(next, view.ops, listId)));
		}
		set({ snapshot: next, snapshotKnown: true });
		writeCachedShoppingList(next, listId);
	}

	/** Others added something while the user is out: say so, the phone may be in the pocket. */
	function announce(added: ShoppingListItem[]) {
		if (!added.length) return;
		set({ newIds: new Set([...view.newIds, ...added.map((item) => item.id)]) });
		navigator.vibrate?.([30, 60, 30]);
		toast.info(arrivalsMessage(added), TRIP_TOAST_MS);
	}

	/** Quiet refresh for live updates from other members; skipped while the user is busy. */
	async function refresh() {
		if (!opened || view.loading || refreshing || !view.online || view.editingId || dragging || view.completingIds.size > 0) return;
		const version = shoppingQueue.version();
		const trip = tripVersion;
		const listId = currentListId();
		refreshing = true;
		try {
			const data = await fetchListState(listId, BACKGROUND_TIMEOUT_MS);
			if (listId !== view.listId || !signedIn()) return;
			acceptState(data, listId, trip === tripVersion, version === shoppingQueue.version() && !view.editingId && !dragging);
		} catch {
			// Live updates are best effort
		} finally {
			refreshing = false;
		}
	}

	// ---------- Listen ----------

	function setLists(lists: ShoppingList[]) {
		listsVersion += 1;
		set({ lists });
		writeCachedShoppingLists(lists);
	}

	/** Gets the lists from the server. Without a connection the ones known so far stay. */
	async function loadLists() {
		const version = listsVersion;
		let fresh: ShoppingList[];
		try {
			fresh = await fetchShoppingLists();
		} catch {
			listsFailed = true;
			return;
		}
		listsFailed = false;
		if (version !== listsVersion || !signedIn()) return;
		setLists(fresh);
		const open = view.currentList;
		if (!open || !running) return;
		const known = fresh.find((list) => list.id === open.id);
		if (known) {
			set({ currentList: known });
		} else {
			await selectList(null);
			toast.info(t`„${open.name}“ gibt es nicht mehr oder du bist kein Mitglied mehr`);
		}
	}

	/** Once the connection is back: gets the lists and opens the one that was wanted at the start. */
	async function recoverLists() {
		if (!listsFailed || !view.online) return;
		await loadLists();
		const wanted = wantedListId && !view.currentList ? view.lists.find((list) => list.id === wantedListId) : null;
		if (wanted) await selectList(wanted);
	}

	/** What is open on the default list, which has no entry in the lists of the server. */
	async function countDefaultList() {
		if (!view.currentList) return;
		const count = (kept: ShoppingListItem[]) => applyOps(kept, view.ops, null).filter((item) => !item.is_purchased).length;
		const kept = readCachedShoppingList(null);
		set({ defaultOpen: kept ? count(kept) : null });
		const version = shoppingQueue.version();
		try {
			const fresh = await fetchListState(null, BACKGROUND_TIMEOUT_MS);
			if (version !== shoppingQueue.version() || !signedIn()) return;
			writeCachedShoppingList(fresh.items, null);
			set({ defaultOpen: count(fresh.items) });
		} catch {
			// No connection: the copy on this device
		}
	}

	async function selectList(list: ShoppingList | null) {
		wantedListId = null;
		if ((list?.id ?? null) === currentListId()) return;
		commitAllDeletes();
		set({ editingId: null, currentList: list, events: [] });
		rememberListId(list?.id ?? null);
		showInUrl(list?.id ?? null);
		void loadEvents();
		void loadTemplates();
		await loadItems();
	}

	/** True when the list is there, the sheet can close then. */
	async function createList(name: string): Promise<boolean> {
		try {
			const created = await createShoppingList(name);
			const list: ShoppingList = { ...created, is_owner: true, members: created.members ?? [] };
			setLists([list, ...view.lists]);
			void selectList(list).then(() => toast.success(t`Liste erstellt`));
			return true;
		} catch (err) {
			toast.error(errorMessage(err, t`Speichern fehlgeschlagen`));
			return false;
		}
	}

	async function renameList(id: string, name: string): Promise<boolean> {
		try {
			const updated = await updateShoppingList(id, name);
			patchList(id, () => ({ name: updated.name ?? name }));
			return true;
		} catch (err) {
			toast.error(errorMessage(err, t`Speichern fehlgeschlagen`));
			return false;
		}
	}

	/** Changes a list as it is now, not as it was when the request was sent. */
	function patchList(id: string, patch: (list: ShoppingList) => Partial<ShoppingList>) {
		const change = (list: ShoppingList) => (list.id === id ? { ...list, ...patch(list) } : list);
		if (view.currentList) set({ currentList: change(view.currentList) });
		setLists(view.lists.map(change));
	}

	async function giveUpList(list: ShoppingList, request: (id: string) => Promise<void>, done: string, failed: string) {
		try {
			await request(list.id);
			setLists(view.lists.filter((entry) => entry.id !== list.id));
			await selectList(null);
			toast.success(done);
		} catch (err) {
			toast.error(errorMessage(err, failed));
		}
	}

	// ---------- Shopping together ----------

	/** Starts or ends the own trip. The others hear of the start, so this needs a connection. */
	async function setTrip(shopping: boolean) {
		if (tripBusy) return;
		const listId = currentListId();
		tripBusy = true;
		tripVersion += 1;
		try {
			// The message says how many items are open, so what was just typed goes first
			if (shopping) await shoppingQueue.sync();
			const result = await setShoppingTrip(listId, shopping);
			if (signedIn()) writeCachedShoppers(result.shoppers, listId);
			if (listId !== currentListId()) return;
			set({ now: Date.now(), shoppers: result.shoppers, newIds: NOBODY });
			if (shopping) {
				screen.keep();
				const heard = !result.others.length || result.already_told || result.notified.length > 0;
				(heard ? toast.success : toast.info)(tripMessage(result), TRIP_TOAST_MS);
			} else {
				screen.release();
			}
		} catch (err) {
			toast.error(
				errorMessage(err, shopping ? t`Keine Verbindung, die anderen erfahren gerade nichts davon` : t`Keine Verbindung. Nach drei Stunden endet der Einkauf von selbst`),
				TRIP_TOAST_MS
			);
		} finally {
			tripVersion += 1;
			tripBusy = false;
		}
	}

	// ---------- Vorlagen ----------

	/** Best effort: without a connection the copy on this device stays. */
	async function loadTemplates() {
		const listId = currentListId();
		try {
			const fresh = await fetchTemplates(listId);
			if (listId === currentListId() && signedIn()) setTemplates(fresh, listId);
		} catch {}
	}

	function setTemplates(next: ShoppingTemplate[], listId: string | null) {
		const templates = [...next].sort((a, b) => a.name.localeCompare(b.name, locale));
		set({ templates });
		writeCachedTemplates(templates, listId);
	}

	/** Null when it could not be saved. */
	async function storeTemplate(id: string | null, name: string, ingredients: TemplateItem[]): Promise<ShoppingTemplate | null> {
		const listId = currentListId();
		try {
			const saved = await saveTemplate(listId, id ?? newItemId(), name, ingredients);
			setTemplates([...view.templates.filter((entry) => entry.id !== saved.id), saved], listId);
			return saved;
		} catch (err) {
			toast.error(errorMessage(err, t`Keine Verbindung, die Vorlage ist noch nicht gespeichert`));
			return null;
		}
	}

	async function removeTemplate(template: ShoppingTemplate): Promise<boolean> {
		const listId = currentListId();
		try {
			await deleteTemplate(listId, template.id);
		} catch (err) {
			if (!isGone(err)) {
				toast.error(errorMessage(err, t`Keine Verbindung, die Vorlage ist noch da`));
				return false;
			}
		}
		setTemplates(view.templates.filter((entry) => entry.id !== template.id), listId);
		return true;
	}

	function applyTemplate(template: ShoppingTemplate, planned: PlannedItem[]) {
		for (const entry of planned) putOnList(entry.name, entry.quantity);
		toast.success(t`${template.name}: ${plural(planned.length, { one: '# Zutat', other: '# Zutaten' })} auf der Liste`);
	}

	// ---------- Points and statistics ----------

	async function loadEvents() {
		const listId = currentListId();
		set({ eventsLoading: true, eventsError: null });
		try {
			const events = await fetchPurchaseEvents(listId ?? undefined);
			if (currentListId() !== listId || !signedIn()) return;
			eventsLoadedAt = Date.now();
			const habits = learnHabits(events);
			set({ events, habits });
			writeCachedHabits(habits, listId);
		} catch (err) {
			if (currentListId() === listId) set({ eventsError: errorMessage(err, t`Statistik konnte nicht geladen werden`) });
		} finally {
			set({ eventsLoading: false });
		}
	}

	/** Logs the purchase locally right away, so points, badges and level-ups show without a round trip. */
	function logPurchase(item: ShoppingListItem): Reward | null {
		const before = view.myStats;
		set({
			events: [
				...view.events,
				{ name: item.name, category: item.category ?? null, purchased_by: userId, purchased_by_name: username, purchased_at: new Date().toISOString() }
			]
		});
		if (!view.myStats) return null;
		const reward = rewardBetween(before, view.myStats);
		for (const badge of reward.badges) {
			toast.success(t`${badge.emoji} Abzeichen „${badge.label}“ freigeschaltet`, REWARD_TOAST_MS);
		}
		if (reward.levelUp) {
			toast.success(t`🎉 Level ${reward.levelUp.level} erreicht: ${reward.levelUp.title}`, REWARD_TOAST_MS);
		}
		return reward;
	}

	/** Unchecking within the trip window takes the purchase back, like the backend does. */
	function unlogPurchase(item: ShoppingListItem) {
		const cutoff = Date.now() - RECENT_DONE_MS;
		const last = view.events.findLastIndex((event) => sameName(event.name, item.name) && Date.parse(event.purchased_at) >= cutoff);
		if (last !== -1) set({ events: view.events.filter((_, index) => index !== last) });
	}

	// ---------- Feedback ----------

	function showUndo(message: string, action: () => void) {
		clearTimeout(undoTimer);
		undoCounter += 1;
		set({ undo: { id: undoCounter, message, action } });
		undoTimer = setTimeout(() => set({ undo: null }), UNDO_TIMEOUT_MS);
	}

	function runUndo() {
		const action = view.undo?.action;
		clearTimeout(undoTimer);
		set({ undo: null });
		action?.();
	}

	/** Lights up a row, the page scrolls it into view. */
	function flash(id: string) {
		clearTimeout(flashTimer);
		set({ flash: { id } });
		flashTimer = setTimeout(() => set({ flash: null }), FLASH_MS);
	}

	// ---------- Artikel ----------

	function setPurchased(id: string, next: boolean): boolean {
		const item = view.items.find((entry) => entry.id === id);
		if (!item) return false;
		if (item.is_purchased === next) return true;
		if (!next) unlogPurchase(item);
		change({ type: 'setPurchased', id, is_purchased: next });
		return true;
	}

	function completeItem(item: ShoppingListItem) {
		if (view.completingIds.has(item.id)) return;
		navigator.vibrate?.(12);
		screen.keep();
		set({ completingIds: including(view.completingIds, item.id) });
		// Short pause so the check mark is visible before the item moves to "Im Wagen"
		setTimeout(() => {
			set({ completingIds: without(view.completingIds, item.id) });
			if (!setPurchased(item.id, true)) return;
			const reward = logPurchase(item);
			showUndo(reward ? t`„${item.name}“ erledigt · +${reward.points} P` : t`„${item.name}“ erledigt`, () => setPurchased(item.id, false));
			if (!view.activeItems.length) screen.release();
		}, COMPLETE_ANIMATION_MS);
	}

	function setUnavailable(item: ShoppingListItem, unavailable: boolean) {
		change({ type: 'setUnavailable', id: item.id, unavailable });
	}

	/** "Gab's nicht": out of the way now, on the list again for the next trip. */
	function markMissing(item: ShoppingListItem) {
		if (view.inStore) screen.keep();
		setUnavailable(item, true);
		showUndo(t`„${item.name}“ gab’s nicht`, () => setUnavailable(item, false));
	}

	function bringBack(item: ShoppingListItem) {
		setUnavailable(item, false);
		flash(item.id);
	}

	function updateQuantity(item: ShoppingListItem, quantity: string) {
		change({ type: 'updateItem', id: item.id, changes: { quantity } });
	}

	function reactivate(item: ShoppingListItem, quantity: string | null = null) {
		if (!setPurchased(item.id, false)) return;
		if (quantity && quantity !== item.quantity) updateQuantity(item, quantity);
		flash(item.id);
	}

	/** From "Bald wieder fällig". Without scrolling to the row: the next tap is for the chip beside it. */
	function addDue(entries: ShoppingListItem[]) {
		for (const item of entries) setPurchased(item.id, false);
	}

	function hideDue() {
		const { listId } = view;
		const hideUntil = (until: number) => {
			if (listId === view.listId) set({ dueHiddenUntil: until });
			writeDueHiddenUntil(until, listId);
		};
		hideUntil(Date.now() + DUE_HIDDEN_MS);
		showUndo(t`Zwei Tage ausgeblendet`, () => hideUntil(0));
	}

	/** Finds an item by name, including one that is deleted but still undoable. */
	function findByName(name: string): ShoppingListItem | undefined {
		const found = view.items.find((entry) => sameName(entry.name, name));
		if (found) return found;
		const deleted = [...pendingDeletes.values()].find((entry) => sameName(entry.item.name, name));
		if (deleted) cancelDelete(deleted.item.id);
		return deleted?.item;
	}

	/**
	 * Puts a name on the list: as a new item, back from the purchased ones, or with another
	 * quantity on the one that is there. `changed` is false if it stands there like this already.
	 */
	function putOnList(name: string, quantity: string | null): { id: string; changed: boolean; name: string } {
		const existing = findByName(name);
		if (!existing) {
			const id = newItemId();
			change({ type: 'createItem', temp_id: id, name, quantity });
			return { id, changed: true, name };
		}
		const { id } = existing;
		const wasAside = view.asideItems.some((entry) => entry.id === id);
		if (existing.is_purchased) setPurchased(id, false);
		else if (wasAside) setUnavailable(existing, false);
		const newQuantity = quantity && quantity !== existing.quantity ? quantity : null;
		if (newQuantity) updateQuantity(existing, newQuantity);
		return { id, changed: existing.is_purchased || wasAside || newQuantity !== null, name: existing.name };
	}

	/** Adds what was typed or pasted. False when nothing was added, so the add bar can hand the text back. */
	function addText(text: string): boolean {
		const entries = splitItemInput(text)
			.map(parseItemInput)
			.filter((entry) => entry.name);
		if (!entries.length) return true;
		if (entries.some((entry) => entry.name.length > MAX_NAME_LENGTH)) {
			toast.error(t`Der Name ist zu lang`);
			return false;
		}
		const results = entries.map((entry) => putOnList(entry.name, entry.quantity));
		flash(results.at(-1)!.id);
		const added = results.filter((result) => result.changed).length;
		if (entries.length > 1) {
			if (added > 0) toast.success(t`${added} Artikel hinzugefügt`);
		} else if (!added) {
			toast.info(t`„${results[0].name}“ steht schon auf der Liste`);
		}
		return true;
	}

	/** False when the fields cannot be saved like this, the sheet stays open then. */
	function saveEdit(item: ShoppingListItem, edit: ItemEdit): boolean {
		const name = edit.name.trim();
		if (!name) {
			toast.error(t`Der Name darf nicht leer sein.`);
			return false;
		}
		const duplicate = view.items.find((entry) => entry.id !== item.id && sameName(entry.name, name));
		if (duplicate) {
			toast.error(duplicate.is_purchased ? t`„${duplicate.name}“ gibt es schon unter den erledigten.` : t`„${duplicate.name}“ steht schon auf der Liste.`);
			return false;
		}

		const changes: ItemChanges = {};
		const quantity = edit.quantity.trim();
		if (name !== item.name) changes.name = name;
		if (quantity !== (item.quantity ?? '')) changes.quantity = quantity;
		if (edit.category !== undefined) changes.category = edit.category;
		if (Object.keys(changes).length) change({ type: 'updateItem', id: item.id, changes });
		set({ editingId: null });
		return true;
	}

	// Deletes are delayed so they can be undone; only then they reach the server.
	function deleteItem(item: ShoppingListItem) {
		set({ hiddenIds: including(view.hiddenIds, item.id), editingId: view.editingId === item.id ? null : view.editingId });
		const timer = setTimeout(() => commitDelete(item.id), UNDO_TIMEOUT_MS);
		pendingDeletes.set(item.id, { item, listId: view.listId, timer });
		showUndo(t`„${item.name}“ gelöscht`, () => {
			if (cancelDelete(item.id)) flash(item.id);
		});
	}

	function cancelDelete(id: string): boolean {
		const entry = pendingDeletes.get(id);
		if (!entry) return false;
		clearTimeout(entry.timer);
		unhide(id);
		return true;
	}

	function commitDelete(id: string) {
		const entry = pendingDeletes.get(id);
		if (!entry) return;
		clearTimeout(entry.timer);
		change({ type: 'deleteItem', id }, entry.listId);
		unhide(id);
	}

	function unhide(id: string) {
		pendingDeletes.delete(id);
		set({ hiddenIds: without(view.hiddenIds, id) });
	}

	function commitAllDeletes() {
		for (const id of [...pendingDeletes.keys()]) commitDelete(id);
	}

	// ---------- Abgleich ----------

	/** Sends the queue and says how it went, for the button and when the connection comes back. */
	async function syncNow(): Promise<boolean> {
		const count = view.ops.length;
		const clear = await shoppingQueue.sync();
		if (clear && count > 0) toast.info(t`Änderungen synchronisiert`);
		return clear;
	}

	/** The connection or the app is back: sends what waits, then looks what others did. */
	function catchUp(send: () => Promise<boolean>) {
		if (view.online && view.ops.length > 0) void send().then(refresh);
		else void refresh();
		void recoverLists();
	}

	/** First visit of the page: finds the list to show and loads all that belongs to it. */
	async function open() {
		await shoppingQueue.load();
		set({ lists: readCachedShoppingLists() ?? [] });
		if (wantedList === DEFAULT_LIST_PARAM) rememberListId(null);
		else wantedListId = wantedList || lastListId();
		const findWanted = () => view.lists.find((list) => list.id === wantedListId) ?? null;
		set({ currentList: findWanted() });
		if (wantedListId && !view.currentList) {
			await loadLists();
			set({ currentList: findWanted() });
			if (!view.currentList && listsFailed) {
				toast.info(t`Deine letzte Liste ist gerade nicht erreichbar, das hier ist „${defaultListLabel({ userId, sharesDefault })}“`);
			}
		} else {
			void loadLists();
		}
		if (!signedIn()) return;
		// A list opened with a link counts as the last one as well
		if (view.currentList) rememberListId(view.currentList.id);
		void loadEvents();
		void loadTemplates();
		void shoppingQueue.sync();
		await loadItems();
	}

	/** Starts loading and polling. The returned function ends it when the page is left. */
	function start(): () => void {
		running = true;
		const onOnline = () => {
			set({ online: true });
			void syncNow().then(refresh);
			void recoverLists();
		};
		const onOffline = () => set({ online: false });
		const onVisibilityChange = () => {
			if (document.visibilityState !== 'visible') return commitAllDeletes();
			set({ now: Date.now(), online: isOnline() });
			catchUp(syncNow);
			if (eventsLoadedAt && view.now - eventsLoadedAt > EVENTS_MAX_AGE_MS) void loadEvents();
			screen.resume();
		};
		const poll = setInterval(() => {
			if (document.visibilityState !== 'visible') return;
			set({ now: Date.now() });
			catchUp(shoppingQueue.sync);
		}, POLL_INTERVAL_MS);
		const unsubscribe = [
			shoppingQueue.queued.subscribe((queued) => set({ queued })),
			shoppingQueue.stuck.subscribe((stuck) => set({ stuck })),
			shoppingQueue.subscribe(onQueueEvent)
		];
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);
		window.addEventListener('pagehide', commitAllDeletes);
		document.addEventListener('visibilitychange', onVisibilityChange);
		if (!opened) {
			opened = true;
			void open();
		}
		return () => {
			running = false;
			clearInterval(poll);
			for (const stop of unsubscribe) stop();
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
			window.removeEventListener('pagehide', commitAllDeletes);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			commitAllDeletes();
			clearTimeout(undoTimer);
			clearTimeout(flashTimer);
			screen.release();
		};
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		start,
		async sendByHand() {
			if (!(await syncNow())) toast.info(t`Noch keine Verbindung, die Änderungen bleiben gespeichert`);
		},

		addText,
		completeItem,
		reactivate,
		markMissing,
		bringBack,
		addDue,
		hideDue,
		deleteItem,
		deleteForGood(items: ShoppingListItem[]) {
			for (const item of items) change({ type: 'deleteItem', id: item.id });
		},
		edit: (id: string | null) => set({ editingId: id }),
		saveEdit,
		reorder: (ids: string[]) => change({ type: 'reorder', item_ids: ids }),
		/** While something is dragged, an answer from the server must not move the rows. */
		setDragging: (state: boolean) => void (dragging = state),
		runUndo,

		selectList,
		/** How much is open on the others changes while this page is. */
		refreshLists() {
			void loadLists();
			void countDefaultList();
		},
		createList,
		renameList,
		patchList,
		deleteList: (list: ShoppingList) => giveUpList(list, deleteShoppingList, t`Liste gelöscht`, t`Fehler beim Löschen`),
		leaveList: (list: ShoppingList) => giveUpList(list, leaveShoppingList, t`Liste verlassen`, t`Fehler beim Verlassen`),

		setTrip,
		loadEvents,
		loadTemplates,
		storeTemplate,
		removeTemplate,
		applyTemplate
	};
}
